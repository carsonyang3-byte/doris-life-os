#!/usr/bin/env python3
"""
微信读书 → Supabase 同步脚本

使用官方微信读书 Skills / Agent API（API Key），不再使用 Cookie。

官方入口：
  POST https://i.weread.qq.com/api/agent/gateway
  Authorization: Bearer $WEREAD_API_KEY
  Body: {"api_name": "...", "skill_version": "1.0.7", ...业务参数平铺}

写入：
  - doris_library          Library 书目（与现有前端 LibraryItem 兼容）
  - doris_weread_snapshot  完整个人阅读快照（结构化 JSON，供后续阅读页使用）

运行方式：
  GitHub Actions 定时任务
  手动：WEREAD_API_KEY=wrk-xxx SUPABASE_URL=xxx SUPABASE_KEY=xxx python scripts/weread_sync.py
  演练：python scripts/weread_sync.py --dry-run
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional
from zoneinfo import ZoneInfo

import requests

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("weread-sync")

GATEWAY_URL = "https://i.weread.qq.com/api/agent/gateway"
SKILL_VERSION = "1.0.7"
SUPABASE_TABLE = "app_data"
LIBRARY_KEY = "doris_library"
SNAPSHOT_KEY = "doris_weread_snapshot"
NOTEBOOK_PAGE_SIZE = 100
REVIEW_PAGE_SIZE = 50
FRIEND_PAGE_SIZE = 20
FRIEND_MAX_PAGES = 5
RECOMMEND_COUNT = 12
MONTHLY_HISTORY = 12
ANNUAL_HISTORY = 3
REQUEST_GAP_SEC = 0.18
MAX_RETRIES = 3
TZ_SHANGHAI = ZoneInfo("Asia/Shanghai")
SEMVER_RE = re.compile(r"^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$")
AUTH_ERRCODES = {-2012, 401, 403}


class WereadAuthError(RuntimeError):
    """API Key 缺失、格式不对或被网关拒绝。"""


class WereadApiError(RuntimeError):
    """网关返回业务错误。"""


def today_shanghai() -> str:
    return datetime.now(TZ_SHANGHAI).strftime("%Y-%m-%d")


def unix_to_date(value: Any) -> Optional[str]:
    try:
        ts = int(value)
    except (TypeError, ValueError):
        return None
    if ts > 1_000_000_000_000:
        ts //= 1000
    if ts < 1_000_000_000:
        return None
    return datetime.fromtimestamp(ts, TZ_SHANGHAI).strftime("%Y-%m-%d")


def month_base_times(count: int = MONTHLY_HISTORY) -> list[int]:
    now = datetime.now(TZ_SHANGHAI)
    year, month = now.year, now.month
    stamps: list[int] = []
    for _ in range(count):
        start = datetime(year, month, 1, tzinfo=TZ_SHANGHAI)
        stamps.append(int(start.timestamp()))
        month -= 1
        if month == 0:
            month = 12
            year -= 1
    return stamps


def year_base_times(count: int = ANNUAL_HISTORY) -> list[int]:
    year = datetime.now(TZ_SHANGHAI).year
    return [int(datetime(year - i, 1, 1, tzinfo=TZ_SHANGHAI).timestamp()) for i in range(count)]


def get_env_or_raise(name: str) -> str:
    val = (os.environ.get(name) or "").strip()
    if not val:
        raise WereadAuthError(
            f"缺少环境变量 {name}。请在 GitHub 仓库 Settings → Secrets 中配置同名 secret。"
        )
    return val


def require_api_key() -> str:
    key = (os.environ.get("WEREAD_API_KEY") or "").strip()
    if not key:
        raise WereadAuthError(
            "缺少 WEREAD_API_KEY。请到 https://weread.qq.com/r/weread-skills "
            "获取 API Key（格式 wrk-xxxx），并写入仓库 secret WEREAD_API_KEY。"
        )
    if not key.startswith("wrk-"):
        raise WereadAuthError(
            "WEREAD_API_KEY 格式无效：官方 API Key 应以 wrk- 开头。"
            "请到 https://weread.qq.com/r/weread-skills 重新获取。"
        )
    return key


def parse_skill_version_hint(upgrade_info: Any) -> Optional[str]:
    exact: list[str] = []
    prose: list[str] = []
    if isinstance(upgrade_info, str):
        prose.append(upgrade_info)
    elif isinstance(upgrade_info, dict):
        for field in ("version", "skill_version", "latest_version", "target_version"):
            value = upgrade_info.get(field)
            if isinstance(value, str):
                exact.append(value)
        message = upgrade_info.get("message")
        if isinstance(message, str):
            prose.append(message)
    for candidate in exact:
        trimmed = candidate.strip()
        if SEMVER_RE.match(trimmed):
            return trimmed
    for candidate in prose:
        for match in re.finditer(r"\d{1,3}\.\d{1,3}(?:\.\d{1,3})?", candidate):
            token = match.group(0)
            start, end = match.span()
            before = candidate[start - 1] if start > 0 else ""
            after = candidate[end] if end < len(candidate) else ""
            if not before.isdigit() and not after.isdigit() and SEMVER_RE.match(token):
                return token
    return None


def unwrap_gateway_payload(raw: Any) -> dict:
    if not isinstance(raw, dict):
        raise WereadApiError("微信读书网关返回了无法解析的内容")
    if raw.get("ok") is False:
        err = raw.get("errmsg") or raw.get("errcode") or "rejected"
        raise WereadApiError(f"微信读书网关拒绝请求: {err}")
    data = raw.get("data")
    if isinstance(data, dict):
        return data
    return raw


def payload_has_business_data(data: dict) -> bool:
    for key, value in data.items():
        if key in {"upgrade_info", "errcode", "errmsg"}:
            continue
        if value in (None, "", [], {}):
            continue
        return True
    return False


def pick(src: Any, *keys: str) -> dict:
    if not isinstance(src, dict):
        return {}
    return {key: src[key] for key in keys if key in src and src[key] is not None}


# ══════════════════════════════════════════
#  官方 Agent API
# ══════════════════════════════════════════

class WereadClient:
    """微信读书官方 Agent API 客户端。"""

    def __init__(
        self,
        api_key: str,
        session: Optional[requests.Session] = None,
        sleeper: Callable[[float], None] = time.sleep,
        skill_version: str = SKILL_VERSION,
    ):
        self.api_key = api_key
        self.session = session or requests.Session()
        self.sleeper = sleeper
        self.skill_version = skill_version
        self.session.headers.update(
            {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            }
        )

    def call(self, api_name: str, **params: Any) -> dict:
        last_error: Optional[Exception] = None
        for attempt in range(1, MAX_RETRIES + 1):
            body = {"api_name": api_name, "skill_version": self.skill_version}
            for key, value in params.items():
                if value is not None:
                    body[key] = value
            try:
                resp = self.session.post(GATEWAY_URL, json=body, timeout=25)
            except requests.RequestException as exc:
                last_error = exc
                logger.warning("请求 %s 失败（第 %s/%s 次）: %s", api_name, attempt, MAX_RETRIES, exc)
                self.sleeper(2 * attempt)
                continue

            if resp.status_code in (401, 403):
                raise WereadAuthError(
                    "微信读书拒绝了当前 WEREAD_API_KEY（可能无效、过期或被停用）。"
                    "请到 https://weread.qq.com/r/weread-skills 重新获取，并更新仓库 secret。"
                )
            if resp.status_code == 429:
                last_error = WereadApiError("微信读书请求过于频繁")
                logger.warning("请求 %s 被限流，第 %s/%s 次重试", api_name, attempt, MAX_RETRIES)
                self.sleeper(5 * attempt)
                continue
            if resp.status_code >= 500:
                last_error = WereadApiError(f"微信读书网关 HTTP {resp.status_code}")
                logger.warning("网关 HTTP %s，第 %s/%s 次重试", resp.status_code, attempt, MAX_RETRIES)
                self.sleeper(2 * attempt)
                continue
            if resp.status_code >= 400:
                raise WereadApiError(
                    f"微信读书网关 HTTP {resp.status_code}: {resp.text[:180]}"
                )

            try:
                raw = resp.json()
            except ValueError as exc:
                raise WereadApiError("微信读书网关返回了非 JSON 内容") from exc

            data = unwrap_gateway_payload(raw)
            errcode = data.get("errcode")
            if isinstance(errcode, int) and errcode != 0:
                errmsg = data.get("errmsg") or errcode
                if errcode in AUTH_ERRCODES:
                    raise WereadAuthError(
                        f"微信读书鉴权失败（errcode={errcode}）：{errmsg}。"
                        "请检查仓库 secret WEREAD_API_KEY 是否有效。"
                    )
                raise WereadApiError(f"微信读书接口 {api_name} 失败（errcode={errcode}）：{errmsg}")

            upgrade = data.get("upgrade_info")
            if upgrade:
                hint = parse_skill_version_hint(upgrade)
                if hint and hint != self.skill_version:
                    logger.info("网关提示 Skill 版本可更新到 %s（当前 %s）", hint, self.skill_version)
                    if not payload_has_business_data(data):
                        self.skill_version = hint
                        logger.info("本次回包没有业务数据，改用 %s 重试 %s", hint, api_name)
                        continue
                elif not payload_has_business_data(data):
                    raise WereadApiError(
                        f"微信读书接口 {api_name} 要求升级 Skill 版本，但回包未给出可用版本号"
                    )
            return data

        raise WereadApiError(f"调用 {api_name} 失败，已重试 {MAX_RETRIES} 次: {last_error}")

    def pause(self) -> None:
        self.sleeper(REQUEST_GAP_SEC)

    def get_profile(self) -> dict:
        return self.call("/user")

    def get_shelf(self) -> dict:
        data = self.call("/shelf/sync")
        books = data.get("books") or []
        albums = data.get("albums") or []
        logger.info("书架获取成功: %s 本电子书, %s 个有声书专辑", len(books), len(albums))
        return data

    def get_notebooks(self) -> dict:
        books: list[dict] = []
        last_sort: Optional[int] = None
        meta: dict[str, Any] = {}
        while True:
            params: dict[str, Any] = {"count": NOTEBOOK_PAGE_SIZE}
            if last_sort is not None:
                params["lastSort"] = last_sort
            data = self.call("/user/notebooks", **params)
            meta = {
                "totalBookCount": data.get("totalBookCount"),
                "totalNoteCount": data.get("totalNoteCount"),
            }
            page = data.get("books") or []
            books.extend(page)
            if not page or not data.get("hasMore"):
                break
            sort_value = page[-1].get("sort")
            if sort_value is None:
                break
            last_sort = int(sort_value)
            self.pause()
        logger.info("笔记本概览: %s 本有笔记的书", len(books))
        return {**meta, "books": books}

    def get_bookmarks(self, book_id: str) -> dict:
        return self.call("/book/bookmarklist", bookId=book_id)

    def get_my_reviews(self, book_id: str) -> list[dict]:
        reviews: list[dict] = []
        synckey = 0
        while True:
            data = self.call(
                "/review/list/mine",
                bookid=book_id,
                synckey=synckey,
                count=REVIEW_PAGE_SIZE,
            )
            page = data.get("reviews") or []
            reviews.extend(page)
            if not page or not data.get("hasMore"):
                break
            next_key = data.get("synckey")
            if next_key in (None, synckey):
                break
            synckey = next_key
            self.pause()
        return reviews

    def get_book_info(self, book_id: str) -> dict:
        return self.call("/book/info", bookId=book_id)

    def get_progress(self, book_id: str) -> dict:
        return self.call("/book/getprogress", bookId=book_id)

    def get_readinfo(self, book_id: str) -> dict:
        return self.call("/book/readinfo", bookId=book_id)

    def get_chapters(self, book_id: str) -> dict:
        return self.call("/book/chapterinfo", bookId=book_id)

    def get_album_info(self, album_id: str) -> dict:
        return self.call("/album/info", albumId=album_id)

    def get_readdata(self, mode: str, base_time: Optional[int] = None) -> dict:
        return self.call("/readdata/detail", mode=mode, baseTime=base_time)

    def get_friends_reading(self) -> list[dict]:
        items: list[dict] = []
        max_idx: Optional[int] = None
        for _ in range(FRIEND_MAX_PAGES):
            params: dict[str, Any] = {"count": FRIEND_PAGE_SIZE}
            if max_idx is not None:
                params["maxIdx"] = max_idx
            data = self.call("/discover/interact/type3", **params)
            page = data.get("items") or []
            items.extend(page)
            if not data.get("hasMore"):
                break
            next_idx = data.get("nextMaxIdx")
            if next_idx in (None, 0, max_idx):
                break
            max_idx = next_idx
            self.pause()
        return items

    def get_recommendations(self) -> list[dict]:
        data = self.call(
            "/book/recommend",
            count=RECOMMEND_COUNT,
            context="同步个人阅读数据：获取为你推荐书单",
        )
        return data.get("books") or []


# ══════════════════════════════════════════
#  演练用假数据
# ══════════════════════════════════════════

class MockWereadClient:
    """不访问网络的演练客户端，用来验证合并逻辑。"""

    def pause(self) -> None:
        return None

    def get_profile(self) -> dict:
        return {
            "userVid": 10001,
            "name": "Doris",
            "avatar": "https://example.com/avatar.png",
            "signature": "读书使人充实",
        }

    def get_shelf(self) -> dict:
        return {
            "books": [
                {
                    "bookId": "3300024285",
                    "title": "被讨厌的勇气",
                    "author": "岸见一郎",
                    "cover": "https://example.com/cover1.jpg",
                    "category": "心理",
                    "finishReading": 1,
                    "readUpdateTime": 1717200000,
                    "secret": 0,
                    "isTop": False,
                },
                {
                    "bookId": "695233",
                    "title": "三体全集（全三册）",
                    "author": "刘慈欣",
                    "cover": "https://example.com/cover2.jpg",
                    "category": "精品小说-科幻小说",
                    "finishReading": 0,
                    "readUpdateTime": 1712799586,
                    "secret": 0,
                    "isTop": True,
                },
            ],
            "albums": [
                {
                    "albumInfo": {
                        "albumId": "3110025983",
                        "name": "示例有声书",
                        "authorName": "演播者",
                        "cover": "https://example.com/album.jpg",
                        "trackCount": 12,
                    },
                    "albumInfoExtra": {"albumId": "3110025983", "secret": 0},
                }
            ],
            "mp": None,
            "archive": [{"name": "心理成长", "bookIds": ["3300024285"], "albumIds": []}],
        }

    def get_notebooks(self) -> dict:
        return {
            "totalBookCount": 1,
            "totalNoteCount": 2,
            "books": [
                {
                    "bookId": "3300024285",
                    "book": {"bookId": "3300024285", "title": "被讨厌的勇气", "author": "岸见一郎"},
                    "reviewCount": 1,
                    "noteCount": 1,
                    "bookmarkCount": 0,
                    "readingProgress": 100,
                    "markedStatus": 1,
                    "sort": 1717200000,
                }
            ],
        }

    def get_bookmarks(self, book_id: str) -> dict:
        if book_id != "3300024285":
            return {"updated": [], "chapters": []}
        return {
            "updated": [
                {
                    "bookmarkId": "3300024285_1_10-20",
                    "markText": "人的烦恼皆源于人际关系。",
                    "createTime": 1717200000,
                    "chapterUid": 1,
                    "range": "10-20",
                    "type": 1,
                }
            ],
            "chapters": [{"chapterUid": 1, "chapterIdx": 1, "title": "第一夜"}],
        }

    def get_my_reviews(self, book_id: str) -> list[dict]:
        if book_id != "3300024285":
            return []
        return [
            {
                "review": {
                    "reviewId": "r1",
                    "content": "课题分离很有用。",
                    "abstract": "要不要得到别人的认可，是别人的课题。",
                    "createTime": 1717286400,
                    "type": 1,
                    "star": 0,
                    "chapterName": "第一夜",
                }
            }
        ]

    def get_book_info(self, book_id: str) -> dict:
        return {
            "bookId": book_id,
            "title": "被讨厌的勇气" if book_id == "3300024285" else "三体全集（全三册）",
            "author": "岸见一郎" if book_id == "3300024285" else "刘慈欣",
            "category": "心理" if book_id == "3300024285" else "精品小说-科幻小说",
            "publisher": "机械工业出版社",
            "isbn": "",
            "wordCount": 120000,
            "newRating": 860,
            "intro": "示例简介",
        }

    def get_progress(self, book_id: str) -> dict:
        finished = book_id == "3300024285"
        return {
            "bookId": book_id,
            "book": {
                "progress": 100 if finished else 15,
                "chapterUid": 1,
                "readingTime": 7200,
                "recordReadingTime": 7200,
                "isStartReading": 1,
                "updateTime": 1717200000,
                **({"finishTime": 1717200000} if finished else {}),
            },
        }

    def get_readinfo(self, book_id: str) -> dict:
        return {
            "readingProgress": 100 if book_id == "3300024285" else 15,
            "readingTime": 7200,
            "finishedDate": 1717200000 if book_id == "3300024285" else None,
            "noteCount": 2 if book_id == "3300024285" else 0,
            "readDetail": {"totalReadingTime": 7200, "totalReadDay": 4},
        }

    def get_chapters(self, book_id: str) -> dict:
        return {
            "bookId": book_id,
            "chapters": [{"chapterUid": 1, "chapterIdx": 1, "title": "第一章", "wordCount": 3000, "level": 1}],
        }

    def get_album_info(self, album_id: str) -> dict:
        return {
            "albumInfo": {
                "albumId": album_id,
                "name": "示例有声书",
                "authorName": "演播者",
                "trackCount": 12,
            },
            "albumInfoExtra": {"listenTime": 1800, "trackProgress": 40, "secret": 0},
        }

    def get_readdata(self, mode: str, base_time: Optional[int] = None) -> dict:
        return {
            "mode": mode,
            "baseTime": base_time or 0,
            "totalReadTime": 3600,
            "readDays": 3,
            "dayAverageReadTime": 1200,
            "readStat": [{"stat": "读过", "counts": "2本"}],
            "preferCategoryWord": "偏好阅读心理",
        }

    def get_friends_reading(self) -> list[dict]:
        return [
            {
                "updateTime": 1717200000,
                "book": {"bookId": "695233", "title": "三体全集（全三册）", "author": "刘慈欣"},
                "users": [{"name": "朋友A"}],
            }
        ]

    def get_recommendations(self) -> list[dict]:
        return [
            {
                "bookId": "3300164559",
                "title": "奇特的一生",
                "author": "格拉宁",
                "category": "个人成长",
                "reason": "根据阅读偏好推荐",
            }
        ]


# ══════════════════════════════════════════
#  Supabase 读写
# ══════════════════════════════════════════

class SupabaseClient:
    """Supabase REST API 客户端"""

    def __init__(self, url: str, key: str, session: Optional[requests.Session] = None):
        self.base = f"{url.rstrip('/')}/rest/v1"
        self.session = session or requests.Session()
        self.headers = {
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        }

    def fetch_data(self, storage_key: str = LIBRARY_KEY) -> Any:
        url = f"{self.base}/{SUPABASE_TABLE}?key=eq.{storage_key}&select=value"
        resp = self.session.get(url, headers=self.headers, timeout=15)
        if resp.status_code != 200:
            raise RuntimeError(f"读取 Supabase {storage_key} 失败: HTTP {resp.status_code}")
        rows = resp.json()
        if not rows:
            return [] if storage_key == LIBRARY_KEY else None
        raw = rows[0].get("value")
        if isinstance(raw, (list, dict)):
            return raw
        if isinstance(raw, str) and raw:
            return json.loads(raw)
        return [] if storage_key == LIBRARY_KEY else None

    def upsert_data(self, data: Any, storage_key: str = LIBRARY_KEY) -> None:
        now = datetime.now(timezone.utc).isoformat()
        payload = {
            "key": storage_key,
            "value": json.dumps(data, ensure_ascii=False),
            "updated_at": now,
        }
        put_url = f"{self.base}/{SUPABASE_TABLE}?key=eq.{storage_key}"
        headers = {**self.headers, "Prefer": "resolution=merge-duplicates"}
        resp = self.session.put(put_url, headers=headers, json=payload, timeout=30)
        if resp.status_code not in (200, 201, 204):
            logger.warning("PUT %s 失败 (%s)，尝试 POST...", storage_key, resp.status_code)
            resp = self.session.post(
                self.base + "/" + SUPABASE_TABLE, headers=headers, json=payload, timeout=30
            )
            resp.raise_for_status()
        size = len(data) if isinstance(data, list) else 1
        logger.info("数据写入成功: key=%s, %s 条记录", storage_key, size)


# ══════════════════════════════════════════
#  结构化整理
# ══════════════════════════════════════════

def safe_fetch(label: str, fn: Callable[[], Any], default: Any = None) -> Any:
    try:
        return fn()
    except WereadAuthError:
        raise
    except Exception as exc:
        logger.warning("%s 失败: %s", label, exc)
        return default


def merge_highlights(existing: Optional[list], incoming: list[dict]) -> list[dict]:
    seen: set[str] = set()
    out: list[dict] = []
    for row in list(existing or []) + list(incoming):
        if not isinstance(row, dict):
            continue
        text = str(row.get("text") or "").strip()
        if len(text) < 2:
            continue
        key = text[:300]
        if key in seen:
            continue
        seen.add(key)
        out.append({"text": text, "time": str(row.get("time") or today_shanghai())})
    return out


def library_highlights_from_notes(bookmarks: list[dict], reviews: list[dict]) -> list[dict]:
    highlights: list[dict] = []
    for row in bookmarks:
        text = str(row.get("markText") or "").strip()
        if len(text) < 2:
            continue
        highlights.append(
            {
                "text": text,
                "time": unix_to_date(row.get("createTime") or row.get("updateTime")) or today_shanghai(),
            }
        )
    for wrap in reviews:
        review = wrap.get("review") if isinstance(wrap, dict) else None
        if not isinstance(review, dict):
            review = wrap if isinstance(wrap, dict) else {}
        abstract = str(review.get("abstract") or "").strip()
        content = str(review.get("content") or "").strip()
        text = abstract or content
        if abstract and content and content not in abstract:
            text = f"{abstract}\n{content}"
        if len(text) < 2:
            continue
        highlights.append(
            {"text": text, "time": unix_to_date(review.get("createTime")) or today_shanghai()}
        )
    return merge_highlights([], highlights)


def normalize_bookmark(row: dict) -> dict:
    return {
        **pick(row, "bookmarkId", "bookId", "chapterUid", "markText", "range", "createTime", "type", "colorStyle"),
        "createDate": unix_to_date(row.get("createTime")),
    }


def normalize_review(wrap: dict) -> dict:
    review = wrap.get("review") if isinstance(wrap.get("review"), dict) else wrap
    return {
        **pick(
            review,
            "reviewId",
            "bookId",
            "content",
            "abstract",
            "range",
            "type",
            "chapterUid",
            "chapterName",
            "chapterIdx",
            "createTime",
            "star",
            "isFinish",
        ),
        "createDate": unix_to_date(review.get("createTime")),
    }


def normalize_progress(payload: Optional[dict]) -> Optional[dict]:
    if not isinstance(payload, dict):
        return None
    book = payload.get("book") if isinstance(payload.get("book"), dict) else payload
    progress = book.get("progress")
    return {
        "progress": progress,
        "chapterUid": book.get("chapterUid"),
        "chapterOffset": book.get("chapterOffset"),
        "chapterIdx": book.get("chapterIdx"),
        "readingTime": book.get("readingTime") or book.get("recordReadingTime"),
        "recordReadingTime": book.get("recordReadingTime"),
        "isStartReading": book.get("isStartReading"),
        "updateTime": book.get("updateTime"),
        "updateDate": unix_to_date(book.get("updateTime")),
        "finishTime": book.get("finishTime"),
        "finishDate": unix_to_date(book.get("finishTime")),
        "finished": progress == 100,
    }


def normalize_readinfo(payload: Optional[dict]) -> Optional[dict]:
    if not isinstance(payload, dict):
        return None
    detail = payload.get("readDetail") if isinstance(payload.get("readDetail"), dict) else {}
    daily = []
    for row in detail.get("data") or []:
        if not isinstance(row, dict):
            continue
        daily.append(
            {
                "readDate": row.get("readDate"),
                "date": unix_to_date(row.get("readDate")),
                "readTime": row.get("readTime"),
            }
        )
    return {
        "readingBookDate": payload.get("readingBookDate"),
        "readingBookStartDate": unix_to_date(payload.get("readingBookDate")),
        "readingProgress": payload.get("readingProgress"),
        "markedStatus": payload.get("markedStatus"),
        "readingTime": payload.get("readingTime"),
        "finishedDate": payload.get("finishedDate"),
        "finishedDateText": unix_to_date(payload.get("finishedDate")),
        "noteCount": payload.get("noteCount"),
        "reviewCount": payload.get("reviewCount"),
        "underlineCount": payload.get("underlineCount"),
        "markCount": payload.get("markCount"),
        "readDetail": {
            "totalReadingTime": detail.get("totalReadingTime"),
            "totalReadDay": detail.get("totalReadDay"),
            "continueReadDays": detail.get("continueReadDays"),
            "beginReadingDate": unix_to_date(detail.get("beginReadingDate")),
            "lastReadingDate": unix_to_date(detail.get("lastReadingDate")),
            "avgReadingTime": detail.get("avgReadingTime"),
            "daily": daily,
        },
    }


def normalize_readdata(payload: Optional[dict], mode: str, base_time: Optional[int] = None) -> Optional[dict]:
    if not isinstance(payload, dict):
        return None
    longest = []
    for row in payload.get("readLongest") or []:
        if not isinstance(row, dict):
            continue
        book = row.get("book") if isinstance(row.get("book"), dict) else {}
        album = row.get("albumInfo") if isinstance(row.get("albumInfo"), dict) else {}
        longest.append(
            {
                "bookId": book.get("bookId"),
                "albumId": album.get("albumId"),
                "title": book.get("title") or album.get("name"),
                "author": book.get("author") or album.get("authorName"),
                "cover": book.get("cover") or album.get("cover"),
                "readTime": row.get("readTime"),
                "tags": row.get("tags") or [],
            }
        )
    return {
        "mode": mode,
        "baseTime": payload.get("baseTime", base_time),
        "totalReadTime": payload.get("totalReadTime"),
        "readDays": payload.get("readDays"),
        "dayAverageReadTime": payload.get("dayAverageReadTime"),
        "compare": payload.get("compare"),
        "readStat": payload.get("readStat") or [],
        "readTimes": payload.get("readTimes") or {},
        "dailyReadTimes": payload.get("dailyReadTimes") or {},
        "preferCategory": payload.get("preferCategory") or [],
        "preferCategoryWord": payload.get("preferCategoryWord"),
        "preferTime": payload.get("preferTime"),
        "preferTimeWord": payload.get("preferTimeWord"),
        "preferAuthor": payload.get("preferAuthor") or [],
        "preferPublisher": payload.get("preferPublisher") or [],
        "readRate": payload.get("readRate"),
        "wrReadTime": payload.get("wrReadTime"),
        "wrListenTime": payload.get("wrListenTime"),
        "readLongest": longest,
        "shareInfo": payload.get("shareInfo"),
    }


def shelf_status(book: dict, progress: Optional[dict] = None, notebook: Optional[dict] = None) -> str:
    if int(book.get("finishReading") or 0) == 1:
        return "completed"
    if progress and progress.get("progress") == 100:
        return "completed"
    if notebook:
        if int(notebook.get("markedStatus") or 0) == 1:
            return "completed"
        reading_progress = notebook.get("readingProgress")
        if isinstance(reading_progress, (int, float)) and reading_progress >= 100:
            return "completed"
    return "reading"


def merge_books(
    snapshot_books: list[dict],
    existing_items: list,
) -> list:
    """将微信读书书目合并到现有 Library 数据中，保持 LibraryItem 字段兼容。"""
    existing_by_id: dict[str, dict] = {}
    existing_by_title: dict[str, dict] = {}
    for item in existing_items:
        bid = item.get("wereadBookId")
        if bid:
            existing_by_id[str(bid)] = item
        title = str(item.get("title") or "").strip()
        if item.get("type") == "book" and title and title not in existing_by_title:
            existing_by_title[title] = item

    today = today_shanghai()
    max_id = max((item["id"] for item in existing_items if item.get("id")), default=0)
    next_id = max_id + 1
    result = list(existing_items)
    new_count = 0
    update_count = 0

    for book in snapshot_books:
        book_id = str(book.get("bookId") or "")
        title = str(book.get("title") or "").strip()
        if not book_id or not title:
            continue

        author = str(book.get("author") or "").strip()
        status = book.get("libraryStatus") or "reading"
        progress = (book.get("progress") or {}).get("progress")
        incoming_highlights = book.get("libraryHighlights") or []
        category = book.get("category")
        finished_date = (
            (book.get("progress") or {}).get("finishDate")
            or (book.get("readInfo") or {}).get("finishedDateText")
        )

        current = existing_by_id.get(book_id)
        if current is None:
            titled = existing_by_title.get(title)
            if titled is not None and not titled.get("wereadBookId"):
                current = titled

        if current is not None:
            idx = next(
                i
                for i, item in enumerate(result)
                if item is current or item.get("id") == current.get("id")
            )
            cur = result[idx]
            final_status = "completed" if cur.get("status") == "completed" else status
            merged_highlights = merge_highlights(cur.get("wereadHighlights"), incoming_highlights)
            updated = {
                **cur,
                "type": "book",
                "creator": author or cur.get("creator", ""),
                "status": final_status,
                "wereadBookId": book_id,
                "finishedDate": cur.get("finishedDate")
                or finished_date
                or (today if final_status == "completed" else None),
            }
            if category:
                updated["category"] = category
            if isinstance(progress, (int, float)):
                updated["wereadProgress"] = int(progress)
            if merged_highlights:
                updated["wereadHighlights"] = merged_highlights
            result[idx] = updated
            existing_by_id[book_id] = updated
            update_count += 1
        else:
            item = {
                "id": next_id,
                "type": "book",
                "title": title,
                "creator": author,
                "date": today,
                "rating": 0,
                "status": status,
                "wereadBookId": book_id,
                "finishedDate": finished_date or (today if status == "completed" else None),
            }
            if category:
                item["category"] = category
            if isinstance(progress, (int, float)):
                item["wereadProgress"] = int(progress)
            if incoming_highlights:
                item["wereadHighlights"] = incoming_highlights
            result.insert(0, item)
            existing_by_id[book_id] = item
            next_id += 1
            new_count += 1

    logger.info("Library 合并结果: %s 本新书, %s 本更新", new_count, update_count)
    return result


def collect_book_details(client: Any, shelf_book: dict, notebook: Optional[dict]) -> dict:
    book_id = str(shelf_book.get("bookId"))
    info = safe_fetch(f"书籍详情 {book_id}", lambda: client.get_book_info(book_id), {}) or {}
    client.pause()
    progress_raw = safe_fetch(f"阅读进度 {book_id}", lambda: client.get_progress(book_id), None)
    client.pause()
    readinfo_raw = safe_fetch(f"阅读明细 {book_id}", lambda: client.get_readinfo(book_id), None)
    client.pause()
    chapters_raw = safe_fetch(f"章节目录 {book_id}", lambda: client.get_chapters(book_id), {}) or {}
    client.pause()

    bookmarks: list[dict] = []
    bookmark_chapters: list[dict] = []
    reviews: list[dict] = []
    if notebook:
        if int(notebook.get("noteCount") or 0) > 0:
            bookmark_payload = safe_fetch(
                f"划线 {book_id}", lambda: client.get_bookmarks(book_id), {}
            ) or {}
            bookmarks = [
                normalize_bookmark(row)
                for row in (bookmark_payload.get("updated") or [])
                if isinstance(row, dict)
            ]
            bookmark_chapters = bookmark_payload.get("chapters") or []
            client.pause()
        if int(notebook.get("reviewCount") or 0) > 0:
            reviews = [
                normalize_review(row)
                for row in (safe_fetch(f"想法 {book_id}", lambda: client.get_my_reviews(book_id), []) or [])
                if isinstance(row, dict)
            ]
            client.pause()

    progress = normalize_progress(progress_raw)
    read_info = normalize_readinfo(readinfo_raw)
    library_highlights = library_highlights_from_notes(
        [{"markText": b.get("markText"), "createTime": b.get("createTime")} for b in bookmarks],
        [{"review": r} for r in reviews],
    )
    category = info.get("category") or shelf_book.get("category")
    status = shelf_status(shelf_book, progress, notebook)
    chapters = []
    for chapter in chapters_raw.get("chapters") or []:
        if isinstance(chapter, dict):
            chapters.append(
                pick(chapter, "chapterUid", "chapterIdx", "title", "wordCount", "level", "isMPChapter")
            )

    return {
        "bookId": book_id,
        "title": info.get("title") or shelf_book.get("title"),
        "author": info.get("author") or shelf_book.get("author"),
        "translator": info.get("translator"),
        "cover": info.get("cover") or shelf_book.get("cover"),
        "category": category,
        "intro": info.get("intro"),
        "publisher": info.get("publisher"),
        "publishTime": info.get("publishTime"),
        "isbn": info.get("isbn"),
        "wordCount": info.get("wordCount"),
        "newRating": info.get("newRating"),
        "newRatingCount": info.get("newRatingCount"),
        "newRatingDetail": info.get("newRatingDetail"),
        "readerLink": info.get("readerLink") or shelf_book.get("readerLink"),
        "deepLink": info.get("deepLink") or shelf_book.get("deepLink"),
        "secret": shelf_book.get("secret"),
        "isTop": shelf_book.get("isTop"),
        "finishReading": shelf_book.get("finishReading"),
        "readUpdateTime": shelf_book.get("readUpdateTime"),
        "readUpdateDate": unix_to_date(shelf_book.get("readUpdateTime")),
        "updateTime": shelf_book.get("updateTime"),
        "progress": progress,
        "readInfo": read_info,
        "notebook": pick(
            notebook or {},
            "reviewCount",
            "noteCount",
            "bookmarkCount",
            "readingProgress",
            "markedStatus",
            "sort",
        )
        or None,
        "highlights": bookmarks,
        "highlightChapters": bookmark_chapters,
        "reviews": reviews,
        "chapters": chapters,
        "libraryStatus": status,
        "libraryHighlights": library_highlights,
    }


def collect_album_details(client: Any, wrap: dict) -> dict:
    info = wrap.get("albumInfo") if isinstance(wrap.get("albumInfo"), dict) else {}
    extra = wrap.get("albumInfoExtra") if isinstance(wrap.get("albumInfoExtra"), dict) else {}
    album_id = str(info.get("albumId") or extra.get("albumId") or "")
    detail = {}
    if album_id:
        detail = safe_fetch(f"专辑详情 {album_id}", lambda: client.get_album_info(album_id), {}) or {}
        client.pause()
    detail_info = detail.get("albumInfo") if isinstance(detail.get("albumInfo"), dict) else {}
    detail_extra = detail.get("albumInfoExtra") if isinstance(detail.get("albumInfoExtra"), dict) else {}
    merged_info = {**info, **detail_info}
    merged_extra = {**extra, **detail_extra}
    return {
        "albumId": album_id,
        "name": merged_info.get("name"),
        "authorName": merged_info.get("authorName"),
        "cover": merged_info.get("cover"),
        "intro": merged_info.get("intro"),
        "trackCount": merged_info.get("trackCount"),
        "finish": merged_info.get("finish"),
        "finishStatus": merged_info.get("finishStatus"),
        "updateTime": merged_info.get("updateTime"),
        "secret": merged_extra.get("secret"),
        "isTop": merged_extra.get("isTop"),
        "lectureReadUpdateTime": merged_extra.get("lectureReadUpdateTime"),
        "trackId": merged_extra.get("trackId"),
        "trackProgress": merged_extra.get("trackProgress"),
        "listenTime": merged_extra.get("listenTime"),
        "totalDuration": merged_extra.get("totalDuration"),
        "relatedBookIds": merged_extra.get("relatedBookIds") or [],
    }


def collect_stats(client: Any) -> dict:
    current = {}
    for mode in ("weekly", "monthly", "annually", "overall"):
        payload = safe_fetch(f"阅读统计 {mode}", lambda m=mode: client.get_readdata(m), None)
        current[mode] = normalize_readdata(payload, mode)
        client.pause()

    monthly_history = []
    for stamp in month_base_times():
        payload = safe_fetch(
            f"阅读统计 monthly@{stamp}",
            lambda s=stamp: client.get_readdata("monthly", s),
            None,
        )
        monthly_history.append(normalize_readdata(payload, "monthly", stamp))
        client.pause()

    annually_history = []
    for stamp in year_base_times():
        payload = safe_fetch(
            f"阅读统计 annually@{stamp}",
            lambda s=stamp: client.get_readdata("annually", s),
            None,
        )
        annually_history.append(normalize_readdata(payload, "annually", stamp))
        client.pause()

    return {
        "current": current,
        "monthlyHistory": monthly_history,
        "annuallyHistory": annually_history,
    }


def build_snapshot(client: Any) -> dict:
    profile = safe_fetch("用户资料", client.get_profile, {}) or {}
    shelf = client.get_shelf()
    notebooks_payload = client.get_notebooks()
    notebooks = notebooks_payload.get("books") or []
    notebooks_by_id = {}
    for notebook in notebooks:
        book_id = str(notebook.get("bookId") or (notebook.get("book") or {}).get("bookId") or "")
        if book_id:
            notebooks_by_id[book_id] = notebook

    books = []
    for shelf_book in shelf.get("books") or []:
        if not isinstance(shelf_book, dict) or not shelf_book.get("bookId"):
            continue
        book_id = str(shelf_book["bookId"])
        logger.info("拉取书籍明细: %s", shelf_book.get("title") or book_id)
        books.append(collect_book_details(client, shelf_book, notebooks_by_id.get(book_id)))

    albums = []
    for wrap in shelf.get("albums") or []:
        if isinstance(wrap, dict):
            albums.append(collect_album_details(client, wrap))

    stats = collect_stats(client)
    friends = safe_fetch("朋友在读", client.get_friends_reading, []) or []
    recommendations = safe_fetch("个性化推荐", client.get_recommendations, []) or []

    mp = shelf.get("mp")
    archives = shelf.get("archive") or []
    snapshot = {
        "schemaVersion": 1,
        "syncedAt": datetime.now(timezone.utc).isoformat(),
        "source": "weread-agent-api",
        "skillVersion": getattr(client, "skill_version", SKILL_VERSION),
        "profile": pick(profile, "userVid", "name", "avatar", "signature"),
        "shelf": {
            "counts": {
                "ebooks": len(shelf.get("books") or []),
                "albums": len(shelf.get("albums") or []),
                "mp": 1 if mp else 0,
                "archives": len(archives),
                "totalVisible": len(shelf.get("books") or [])
                + len(shelf.get("albums") or [])
                + (1 if mp else 0),
            },
            "books": books,
            "albums": albums,
            "mp": mp,
            "archives": archives,
        },
        "notebooks": {
            "totalBookCount": notebooks_payload.get("totalBookCount"),
            "totalNoteCount": notebooks_payload.get("totalNoteCount"),
            "books": [
                {
                    "bookId": str(nb.get("bookId") or (nb.get("book") or {}).get("bookId") or ""),
                    "title": (nb.get("book") or {}).get("title"),
                    "author": (nb.get("book") or {}).get("author"),
                    "cover": (nb.get("book") or {}).get("cover"),
                    **pick(nb, "reviewCount", "noteCount", "bookmarkCount", "readingProgress", "markedStatus", "sort"),
                }
                for nb in notebooks
            ],
        },
        "stats": stats,
        "friendsReading": [
            {
                "updateTime": item.get("updateTime"),
                "updateDate": unix_to_date(item.get("updateTime")),
                "book": pick(item.get("book") or {}, "bookId", "title", "author", "cover"),
                "users": [
                    pick(user, "name", "avatar")
                    for user in (item.get("users") or [])
                    if isinstance(user, dict)
                ],
            }
            for item in friends
            if isinstance(item, dict)
        ],
        "recommendations": [
            pick(
                book,
                "bookId",
                "title",
                "author",
                "cover",
                "intro",
                "category",
                "reason",
                "readingCount",
                "newRating",
                "newRatingCount",
                "readerLink",
                "deepLink",
            )
            for book in recommendations
            if isinstance(book, dict)
        ],
        "unavailable": [
            "公开热门划线 /book/bestbookmarks（他人数据，非个人笔记）",
            "章节划线热度 /book/underlines（不含原文）",
            "书城搜索 /store/search（非个人数据）",
            "书签原文（官方接口只返回书签数量，不导出书签内容）",
            "旧 Cookie 接口中的阅读状态 3=想读 / 4=暂停（新书架接口不再提供）",
        ],
    }
    return snapshot


def snapshot_summary(snapshot: dict) -> dict:
    books = snapshot.get("shelf", {}).get("books") or []
    return {
        "ebookCount": len(books),
        "albumCount": len(snapshot.get("shelf", {}).get("albums") or []),
        "archiveCount": len(snapshot.get("shelf", {}).get("archives") or []),
        "notebookCount": len(snapshot.get("notebooks", {}).get("books") or []),
        "highlightCount": sum(len(book.get("highlights") or []) for book in books),
        "reviewCount": sum(len(book.get("reviews") or []) for book in books),
        "friendCardCount": len(snapshot.get("friendsReading") or []),
        "recommendationCount": len(snapshot.get("recommendations") or []),
    }


# ══════════════════════════════════════════
#  主流程
# ══════════════════════════════════════════

def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="同步微信读书到 Life OS")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="使用内置假数据演练合并，不访问微信读书或 Supabase",
    )
    return parser.parse_args(argv)


def main(argv: Optional[list[str]] = None) -> int:
    args = parse_args(argv)
    logger.info("=" * 40)
    logger.info("微信读书同步开始%s", "（dry-run）" if args.dry_run else "")
    logger.info("=" * 40)

    if args.dry_run:
        snapshot = build_snapshot(MockWereadClient())
        library = merge_books(snapshot["shelf"]["books"], [])
        print(
            json.dumps(
                {
                    "summary": snapshot_summary(snapshot),
                    "library": library,
                    "snapshotKeys": list(snapshot.keys()),
                    "profile": snapshot["profile"],
                    "statsModes": list((snapshot.get("stats") or {}).get("current") or {}),
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        logger.info("dry-run 完成，未写入任何远端数据")
        return 0

    api_key = require_api_key()
    supabase_url = get_env_or_raise("SUPABASE_URL")
    supabase_key = get_env_or_raise("SUPABASE_KEY")

    logger.info("→ 校验微信读书 API Key 并拉取个人阅读数据...")
    client = WereadClient(api_key)
    snapshot = build_snapshot(client)
    summary = snapshot_summary(snapshot)
    logger.info("同步摘要: %s", json.dumps(summary, ensure_ascii=False))

    logger.info("→ 获取现有 Library 数据...")
    supabase = SupabaseClient(supabase_url, supabase_key)
    existing = supabase.fetch_data(LIBRARY_KEY)
    if not isinstance(existing, list):
        raise RuntimeError("Supabase 中 doris_library 不是数组，已停止写入以免覆盖损坏数据")
    logger.info("现有记录: %s 条", len(existing))

    merged = merge_books(snapshot["shelf"]["books"], existing)

    if not summary["ebookCount"] and existing:
        logger.warning("书架没有返回电子书，保留现有 Library，避免写成空列表")
    elif not summary["ebookCount"] and not existing:
        logger.info("书架为空，仍写入快照")
    else:
        logger.info("→ 写入 Library...")
        supabase.upsert_data(merged, LIBRARY_KEY)

    logger.info("→ 写入完整阅读快照...")
    supabase.upsert_data(snapshot, SNAPSHOT_KEY)

    logger.info("=" * 40)
    logger.info("同步完成")
    logger.info("=" * 40)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except WereadAuthError as exc:
        logger.error("同步失败: %s", exc)
        sys.exit(1)
    except Exception as exc:
        logger.error("同步失败: %s", exc)
        raise
