#!/usr/bin/env python3
"""Export Life OS records for a date range as clean JSON.

Preferred path, after supabase/lifeos_agent_api.sql is applied:
  SUPABASE_URL=... SUPABASE_KEY=... LIFEOS_AGENT_TOKEN=... \\
    python scripts/export_records.py --from 2026-12-01 --to 2026-12-31

Fallback, while the RPC is not deployed:
  SUPABASE_URL=... SUPABASE_KEY=... \\
    python scripts/export_records.py --from 2026-12-01 --to 2026-12-31

The fallback uses the same publishable key as the site. It filters secrets out of
the JSON, but it is not a security boundary until table access is locked down.
Never commit the exported JSON.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from typing import Any

SECRET_KEYS = {
    "__auth_password__",
    "life-os-gemini-key",
}
SECRET_KEY_RE = re.compile(r"(password|secret|token|api-?key|gemini)", re.I)
DATE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})$")
ISO_WEEK_RE = re.compile(r"(\d{4}-W\d{2})$")
PHILOSOPHY_CATEGORY = re.compile(r"哲学|宗教|佛学|佛教")
PHILOSOPHY_TITLE = re.compile(r"哲学|佛学|佛教|禅|金刚经|坛经|道德经|心经|论语|庄子|老子|传习录")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Export Life OS records for a date range")
    parser.add_argument("--from", dest="date_from", required=True, help="Start date YYYY-MM-DD")
    parser.add_argument("--to", dest="date_to", required=True, help="End date YYYY-MM-DD")
    parser.add_argument("--out", help="Write JSON to this file instead of stdout")
    parser.add_argument(
        "--source",
        choices=("auto", "rpc", "table"),
        default="auto",
        help="auto tries the token RPC first, then falls back to reading app_data",
    )
    return parser.parse_args()


def parse_iso_date(value: str) -> date:
    return date.fromisoformat(value)


def in_range(value: str | None, start: date, end: date) -> bool:
    if not value:
        return False
    try:
        current = parse_iso_date(str(value)[:10])
    except ValueError:
        return False
    return start <= current <= end


def overlaps(start_a: date, end_a: date, start_b: date, end_b: date) -> bool:
    return start_a <= end_b and end_a >= start_b


def parse_stored(value: Any) -> Any:
    if isinstance(value, (dict, list)) or value is None:
        return value
    if isinstance(value, (int, float, bool)):
        return value
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return value
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            return value
    return value


def is_secret_key(key: str) -> bool:
    if not key or key.startswith("__") or key in SECRET_KEYS:
        return True
    return bool(SECRET_KEY_RE.search(key))


def monday_of(day: date) -> date:
    return day - timedelta(days=day.weekday())


def week_bounds(week_key: str) -> tuple[date, date] | None:
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", week_key):
        start = parse_iso_date(week_key)
        return start, start + timedelta(days=6)
    match = re.fullmatch(r"(\d{4})-W(\d{2})", week_key)
    if match:
        start = date.fromisocalendar(int(match.group(1)), int(match.group(2)), 1)
        return start, start + timedelta(days=6)
    return None


def strip_media(value: Any) -> Any:
    if isinstance(value, list):
        return [strip_media(item) for item in value]
    if not isinstance(value, dict):
        return value
    cleaned: dict[str, Any] = {}
    photo_count = 0
    for key, item in value.items():
        if key in {"photo", "coverImg", "avatar", "cover"} and isinstance(item, str) and item.startswith("data:"):
            photo_count += 1
            continue
        if key == "photos" and isinstance(item, list):
            cleaned["photoCount"] = len(item)
            continue
        cleaned[key] = strip_media(item)
    if photo_count and "photoCount" not in cleaned:
        cleaned["hasPhoto"] = True
    return cleaned


def request_json(url: str, key: str, method: str = "GET", body: dict | None = None) -> Any:
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"HTTP {exc.code}: {detail}") from exc


def fetch_rpc(base: str, key: str, token: str, start: date, end: date) -> list[dict[str, Any]]:
    payload = request_json(
        f"{base}/rest/v1/rpc/lifeos_export_records",
        key,
        method="POST",
        body={"p_token": token, "p_from": start.isoformat(), "p_to": end.isoformat()},
    )
    rows = payload.get("rows") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise RuntimeError("RPC did not return rows")
    return rows


def fetch_table(base: str, key: str) -> list[dict[str, Any]]:
    rows = request_json(f"{base}/rest/v1/app_data?select=key,value,updated_at", key)
    if not isinstance(rows, list):
        raise RuntimeError("app_data did not return a list")
    return rows


def index_rows(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    indexed: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = str(row.get("key") or "")
        if is_secret_key(key):
            continue
        indexed[key] = {
            "key": key,
            "value": parse_stored(row.get("value")),
            "updatedAt": row.get("updatedAt") or row.get("updated_at"),
        }
    return indexed


def as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def collect_prefixed(
    indexed: dict[str, dict[str, Any]],
    prefix: str,
    start: date,
    end: date,
    weekly: bool = False,
) -> list[dict[str, Any]]:
    items = []
    for key, row in indexed.items():
        if not key.startswith(prefix) or key.startswith("life-os-week-review-dismiss-"):
            continue
        stamp = key[len(prefix) :]
        include = False
        if weekly:
            bounds = week_bounds(stamp)
            include = bool(bounds and overlaps(bounds[0], bounds[1], start, end))
        elif DATE_RE.fullmatch(stamp):
            include = in_range(stamp, start, end)
        if not include:
            continue
        value = row["value"]
        if isinstance(value, dict):
            items.append(strip_media({"key": key, **value}))
        else:
            items.append({"key": key, "date": stamp, "value": value})
    items.sort(key=lambda item: str(item.get("date") or item.get("weekKey") or item.get("key") or ""))
    return items


def filter_dated_list(items: list[Any], start: date, end: date, field: str = "date") -> list[Any]:
    kept = []
    for item in items:
        if isinstance(item, dict) and in_range(str(item.get(field) or ""), start, end):
            kept.append(strip_media(item))
    return kept


def library_changes(items: list[Any], start: date, end: date) -> dict[str, list[Any]]:
    books, films, other = [], [], []
    for item in items:
        if not isinstance(item, dict):
            continue
        highlight_hit = False
        for highlight in item.get("wereadHighlights") or []:
            if isinstance(highlight, dict) and in_range(str(highlight.get("time") or ""), start, end):
                highlight_hit = True
                break
        # 书架同步会把很多书的 date 写成同一天，书目改动以读完日期和范围内划线为准。
        if item.get("type") == "book":
            matched = in_range(str(item.get("finishedDate") or ""), start, end) or highlight_hit
        else:
            matched = in_range(str(item.get("date") or ""), start, end) or in_range(str(item.get("finishedDate") or ""), start, end)
        if not matched:
            continue
        cleaned = strip_media(item)
        kind = item.get("type")
        if kind == "movie":
            films.append(cleaned)
        elif kind == "book":
            books.append(cleaned)
        else:
            other.append(cleaned)
    return {"books": books, "films": films, "other": other}


def weread_summary(snapshot: Any, start: date, end: date) -> dict[str, Any]:
    data = as_dict(snapshot)
    books = as_list(as_dict(data.get("shelf")).get("books"))
    highlights = []
    finished = []
    for book in books:
        if not isinstance(book, dict):
            continue
        title = book.get("title")
        author = book.get("author")
        progress = as_dict(book.get("progress"))
        finish = progress.get("finishDate") or book.get("finishDate")
        done = bool(progress.get("finished") or progress.get("progress") == 100 or book.get("finishReading") == 1)
        if done and in_range(str(finish or ""), start, end):
            finished.append(
                {
                    "bookId": book.get("bookId"),
                    "title": title,
                    "author": author,
                    "category": book.get("category"),
                    "finishDate": finish,
                }
            )
        for highlight in as_list(book.get("highlights")):
            if not isinstance(highlight, dict):
                continue
            stamp = highlight.get("createDate") or highlight.get("time")
            if not in_range(str(stamp or ""), start, end):
                continue
            text = str(highlight.get("markText") or highlight.get("text") or "").strip()
            if len(text) < 2:
                continue
            highlights.append(
                {
                    "bookId": book.get("bookId"),
                    "title": title,
                    "author": author,
                    "date": str(stamp)[:10],
                    "text": text,
                }
            )
    stats = as_dict(data.get("stats"))
    return {
        "syncedAt": data.get("syncedAt"),
        "schemaVersion": data.get("schemaVersion"),
        "shelfCounts": as_dict(as_dict(data.get("shelf")).get("counts")),
        "statsCurrent": stats.get("current"),
        "finishedBooks": finished,
        "newHighlights": highlights,
        "highlightCount": len(highlights),
    }


def garmin_summary(health: Any, start: date, end: date) -> dict[str, Any]:
    data = as_dict(health)
    days = [day for day in as_list(data.get("days")) if isinstance(day, dict) and in_range(str(day.get("date") or ""), start, end)]
    steps = [day["steps"] for day in days if isinstance(day.get("steps"), (int, float))]
    sleep = [day["sleepH"] for day in days if isinstance(day.get("sleepH"), (int, float))]
    resting = [day["restingHR"] for day in days if isinstance(day.get("restingHR"), (int, float))]
    return {
        "generatedAt": data.get("generatedAt"),
        "days": days,
        "summary": {
            "dayCount": len(days),
            "avgSteps": round(sum(steps) / len(steps)) if steps else None,
            "avgSleepH": round(sum(sleep) / len(sleep), 2) if sleep else None,
            "avgRestingHR": round(sum(resting) / len(resting), 1) if resting else None,
        },
        "activity": data.get("activity"),
        "cycle": data.get("cycle"),
        "fitnessAge": data.get("fitnessAge"),
        "vo2max": data.get("vo2max"),
    }


def year_fraction(year: int, today: date) -> float:
    start = date(year, 1, 1)
    end = date(year + 1, 1, 1)
    if today < start:
        return 0.0
    if today >= end:
        return 1.0
    return (today - start).days / (end - start).days


def pace_state(actual: float, expected: float, grace: float = 0.15) -> str:
    if expected <= 0:
        return "超前" if actual > 0 else "正常"
    if actual >= expected * (1 + grace):
        return "超前"
    if actual + 1e-6 < expected * (1 - grace):
        return "落后"
    return "正常"


def classify_book(book: dict[str, Any], tag: str | None) -> str:
    if tag == "count":
        return "yes"
    if tag == "skip":
        return "no"
    category = str(book.get("category") or "")
    title = str(book.get("title") or "")
    if PHILOSOPHY_CATEGORY.search(category) or PHILOSOPHY_TITLE.search(title) or "人生哲学" in category:
        return "yes"
    if not category:
        return "unsure"
    return "no"


def goals_progress(indexed: dict[str, dict[str, Any]], as_of: date) -> dict[str, Any]:
    year = as_of.year
    snapshot = as_dict(indexed.get("doris_weread_snapshot", {}).get("value"))
    journals = as_list(indexed.get("life-os-journal-me", {}).get("value"))
    trips = as_list(indexed.get("doris_travel_plans", {}).get("value"))
    tags = as_dict(indexed.get("doris_goal_book_tags", {}).get("value"))
    strength = as_dict(indexed.get("doris_strength_log", {}).get("value"))
    garmin = as_dict(indexed.get("garmin_health", {}).get("value"))
    stored_goals = as_list(indexed.get("life-os-goals", {}).get("value"))

    books = as_list(as_dict(snapshot.get("shelf")).get("books"))
    finished = []
    for book in books:
        if not isinstance(book, dict):
            continue
        progress = as_dict(book.get("progress"))
        finish = str(progress.get("finishDate") or "")
        done = bool(progress.get("finished") or progress.get("progress") == 100 or book.get("finishReading") == 1)
        if done and finish.startswith(str(year)):
            finished.append(book)
    counted = [book for book in finished if classify_book(book, tags.get(book.get("bookId"))) == "yes"]

    def months_with(kind: str) -> int:
        last_month = 12 if as_of.year > year else as_of.month
        done = 0
        for month in range(1, last_month + 1):
            prefix = f"{year}-{month:02d}"
            for entry in journals:
                if not isinstance(entry, dict) or not str(entry.get("date") or "").startswith(prefix):
                    continue
                tags_list = entry.get("tags") or []
                text = f"{entry.get('title') or ''} {entry.get('content') or ''}"
                if kind == "reading" and ("阅读觉察" in tags_list or re.search(r"读|书|哲学|佛|觉察|笔记", text)):
                    done += 1
                    break
                if kind == "ordinary" and ("平常日子" in tags_list or re.search(r"平常|普通的一天|平凡|日常", text)):
                    done += 1
                    break
        return done

    year_days = [
        day
        for day in as_list(garmin.get("days"))
        if isinstance(day, dict) and str(day.get("date") or "").startswith(str(year)) and isinstance(day.get("steps"), (int, float))
    ]
    avg_steps = sum(day["steps"] for day in year_days) / len(year_days) if year_days else 0
    weeks = strength.get("weeks") if isinstance(strength.get("weeks"), dict) else {}
    manual = strength.get("manual") if isinstance(strength.get("manual"), list) else []
    weeks_met = 0
    cursor = date(year, 1, 1)
    last = as_of if as_of.year == year else date(year, 12, 31)
    seen = set()
    while cursor <= last:
        week = monday_of(cursor).isoformat()
        if week not in seen:
            seen.add(week)
            garmin_count = int(weeks.get(week) or 0)
            manual_count = sum(1 for day in manual if isinstance(day, str) and monday_of(parse_iso_date(day)).isoformat() == week)
            if garmin_count + manual_count >= 2:
                weeks_met += 1
        cursor += timedelta(days=1)

    read_seconds = 0
    history = as_dict(snapshot.get("stats")).get("annuallyHistory")
    if isinstance(history, list):
        for row in history:
            if isinstance(row, dict) and row.get("baseTime"):
                stamp = datetime.fromtimestamp(int(row["baseTime"]), tz=timezone.utc).year
                if stamp == year and isinstance(row.get("totalReadTime"), (int, float)):
                    read_seconds = row["totalReadTime"]
    if not read_seconds and year == date.today().year:
        current = as_dict(as_dict(snapshot.get("stats")).get("current"))
        annually = as_dict(current.get("annually"))
        read_seconds = annually.get("totalReadTime") or 0

    trips_year = [trip for trip in trips if isinstance(trip, dict) and str(trip.get("startDate") or "").startswith(str(year))]
    quarters = {((int(str(trip.get("startDate"))[5:7]) - 1) // 3) for trip in trips_year if trip.get("startDate")}

    fraction = year_fraction(year, as_of)
    return {
        "asOf": as_of.isoformat(),
        "year": year,
        "storedGoals": stored_goals,
        "paces": [
            {
                "id": "philosophy",
                "title": "深入哲学和佛学",
                "booksDone": len(counted),
                "booksTarget": 6,
                "readingNoteMonths": months_with("reading"),
                "state": pace_state(len(counted), max(6 * fraction, 0.01)),
            },
            {
                "id": "health",
                "title": "身体健康",
                "strengthWeeksMet": weeks_met,
                "avgSteps": round(avg_steps) if year_days else None,
                "stepsTarget": 8000,
            },
            {
                "id": "reading",
                "title": "阅读和好奇",
                "hours": round(float(read_seconds) / 3600, 1),
                "hoursTarget": 250,
                "state": pace_state(float(read_seconds) / 3600, max(250 * fraction, 0.2)),
            },
            {
                "id": "present",
                "title": "活在当下",
                "ordinaryMonths": months_with("ordinary"),
                "tripQuarters": len(quarters),
            },
        ],
    }


def build_export(rows: list[dict[str, Any]], start: date, end: date, source: str) -> dict[str, Any]:
    indexed = index_rows(rows)
    habits = as_dict(indexed.get("life-os-habits", {}).get("value"))
    habit_slice = {day: marks for day, marks in habits.items() if in_range(day, start, end)}
    travel_plans = []
    for plan in as_list(indexed.get("doris_travel_plans", {}).get("value")):
        if not isinstance(plan, dict):
            continue
        start_text = str(plan.get("startDate") or "")[:10]
        end_text = str(plan.get("endDate") or start_text)[:10]
        try:
            plan_start = parse_iso_date(start_text)
            plan_end = parse_iso_date(end_text)
        except ValueError:
            continue
        if overlaps(plan_start, plan_end, start, end):
            travel_plans.append(strip_media(plan))

    return {
        "from": start.isoformat(),
        "to": end.isoformat(),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": source,
        "smallDifferences": collect_prefixed(indexed, "life-os-xiaobutong-", start, end),
        "weeklyReviews": collect_prefixed(indexed, "life-os-week-review-", start, end, weekly=True),
        "legacyReflections": {
            "daily": collect_prefixed(indexed, "life-os-reflect-daily-", start, end),
            "weekly": collect_prefixed(indexed, "life-os-reflect-weekly-", start, end, weekly=True),
            "awareness": collect_prefixed(indexed, "life-os-today-", start, end),
        },
        "journals": {
            "me": filter_dated_list(as_list(indexed.get("life-os-journal-me", {}).get("value")), start, end),
            "chenchen": filter_dated_list(as_list(indexed.get("life-os-journal-chenchen", {}).get("value")), start, end),
        },
        "travel": {
            "plans": travel_plans,
            "journals": filter_dated_list(as_list(indexed.get("doris_travel_journals", {}).get("value")), start, end),
        },
        "library": library_changes(as_list(indexed.get("doris_library", {}).get("value")), start, end),
        "weread": weread_summary(indexed.get("doris_weread_snapshot", {}).get("value"), start, end),
        "garmin": garmin_summary(indexed.get("garmin_health", {}).get("value"), start, end),
        "habits": {
            "list": indexed.get("life-os-habit-list", {}).get("value"),
            "days": habit_slice,
        },
        "goals": goals_progress(indexed, end),
        "bodyMetrics": filter_dated_list(as_list(indexed.get("doris_body_metrics", {}).get("value")), start, end),
        "money": filter_dated_list(as_list(indexed.get("life-os-money", {}).get("value")), start, end),
    }


def contains_secret(payload: Any) -> bool:
    text = json.dumps(payload, ensure_ascii=False)
    return "__auth_password__" in text or "life-os-gemini-key" in text


def main() -> int:
    args = parse_args()
    start = parse_iso_date(args.date_from)
    end = parse_iso_date(args.date_to)
    if end < start:
        print("结束日期不能早于开始日期", file=sys.stderr)
        return 2

    base = (os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_KEY") or os.environ.get("VITE_SUPABASE_KEY") or ""
    token = os.environ.get("LIFEOS_AGENT_TOKEN") or ""
    if not base or not key:
        print("缺少 SUPABASE_URL / SUPABASE_KEY", file=sys.stderr)
        return 2

    source = args.source
    rows: list[dict[str, Any]]
    if source == "table" or (source == "auto" and not token):
        rows = fetch_table(base, key)
        source = "table"
    else:
        if not token:
            print("RPC 模式需要 LIFEOS_AGENT_TOKEN", file=sys.stderr)
            return 2
        try:
            rows = fetch_rpc(base, key, token, start, end)
            source = "rpc"
        except Exception as exc:
            if args.source == "rpc":
                print(f"RPC 读取失败: {exc}", file=sys.stderr)
                return 1
            print(f"RPC 不可用，改用表格读取: {exc}", file=sys.stderr)
            rows = fetch_table(base, key)
            source = "table"

    export = build_export(rows, start, end, source)
    if contains_secret(export):
        print("导出结果里出现了不该返回的密钥字段，已中止", file=sys.stderr)
        return 1

    text = json.dumps(export, ensure_ascii=False, indent=2)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.write("\n")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
