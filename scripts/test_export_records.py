#!/usr/bin/env python3
import json
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from export_records import build_export, contains_secret, is_secret_key


FIXTURE_ROWS = [
    {"key": "__auth_password__", "value": {"password": "should-not-leak"}, "updated_at": "2026-01-01"},
    {"key": "life-os-gemini-key", "value": "should-not-leak", "updated_at": "2026-01-01"},
    {
        "key": "life-os-xiaobutong-2026-12-30",
        "value": json.dumps({"date": "2026-12-30", "text": "路边的树换了颜色", "photo": "data:image/jpeg;base64,abc"}),
        "updated_at": "2026-12-30",
    },
    {
        "key": "life-os-xiaobutong-2026-11-01",
        "value": json.dumps({"date": "2026-11-01", "text": "上个月的事"}),
        "updated_at": "2026-11-01",
    },
    {
        "key": "life-os-week-review-2026-12-28",
        "value": json.dumps({"weekKey": "2026-12-28", "quote": "一句", "difference": "", "keep": "早睡"}),
        "updated_at": "2026-12-31",
    },
    {
        "key": "life-os-journal-me",
        "value": json.dumps(
            [
                {"date": "2026-12-30", "title": "平常", "content": "普通的一天", "owner": "me"},
                {"date": "2026-10-01", "title": "旧", "content": "不在范围", "owner": "me"},
            ]
        ),
        "updated_at": "2026-12-30",
    },
    {
        "key": "life-os-journal-chenchen",
        "value": json.dumps([{"date": "2026-12-29", "content": "今天去公园", "owner": "chenchen"}]),
        "updated_at": "2026-12-29",
    },
    {
        "key": "doris_travel_plans",
        "value": json.dumps(
            [{"title": "短途", "startDate": "2026-12-28", "endDate": "2026-12-30", "coverImg": "data:image/jpeg;base64,abc"}]
        ),
        "updated_at": "2026-12-30",
    },
    {
        "key": "doris_library",
        "value": json.dumps(
            [
                {"type": "movie", "title": "一部电影", "date": "2026-12-31", "status": "completed"},
                {"type": "book", "title": "一本旧书", "date": "2026-12-31", "finishedDate": "2026-01-01", "status": "completed"},
                {"type": "book", "title": "这周读完", "date": "2026-12-31", "finishedDate": "2026-12-30", "status": "completed"},
            ]
        ),
        "updated_at": "2026-12-31",
    },
    {
        "key": "doris_weread_snapshot",
        "value": json.dumps(
            {
                "schemaVersion": 1,
                "syncedAt": "2026-12-31T00:00:00Z",
                "shelf": {
                    "counts": {"totalVisible": 1},
                    "books": [
                        {
                            "bookId": "b1",
                            "title": "庄子",
                            "author": "庄周",
                            "category": "哲学",
                            "progress": {"finished": True, "finishDate": "2026-12-20", "progress": 100},
                            "highlights": [
                                {"markText": "这是十二月的新划线内容", "createDate": "2026-12-30"},
                                {"markText": "这是十一月的旧划线内容", "createDate": "2026-11-02"},
                            ],
                        }
                    ],
                },
                "stats": {"current": {"annually": {"totalReadTime": 3600}}, "annuallyHistory": []},
            }
        ),
        "updated_at": "2026-12-31",
    },
    {
        "key": "garmin_health",
        "value": json.dumps(
            {
                "generatedAt": "2026-12-31",
                "days": [
                    {"date": "2026-12-30", "steps": 9000, "sleepH": 7.2, "restingHR": 60},
                    {"date": "2026-11-01", "steps": 1000, "sleepH": 6, "restingHR": 62},
                ],
            }
        ),
        "updated_at": "2026-12-31",
    },
    {
        "key": "life-os-habits",
        "value": json.dumps({"2026-12-30": {"阅读": True}, "2026-11-01": {"阅读": False}}),
        "updated_at": "2026-12-30",
    },
    {"key": "life-os-goals", "value": json.dumps([{"title": "旧目标", "year": 2026}]), "updated_at": "2026-12-30"},
]


class ExportRecordsTest(unittest.TestCase):
    def test_secret_keys(self):
        self.assertTrue(is_secret_key("__auth_password__"))
        self.assertTrue(is_secret_key("life-os-gemini-key"))
        self.assertFalse(is_secret_key("life-os-journal-me"))

    def test_date_range_and_secret_filter(self):
        export = build_export(FIXTURE_ROWS, date(2026, 12, 28), date(2026, 12, 31), "table")
        self.assertFalse(contains_secret(export))
        dumped = json.dumps(export, ensure_ascii=False)
        self.assertNotIn("should-not-leak", dumped)
        self.assertEqual(len(export["smallDifferences"]), 1)
        later = build_export(FIXTURE_ROWS, date(2026, 12, 31), date(2026, 12, 31), "table")
        self.assertEqual(later["smallDifferences"], [])
        self.assertEqual(len(later["weeklyReviews"]), 1)
        self.assertEqual(export["smallDifferences"][0]["text"], "路边的树换了颜色")
        self.assertTrue(export["smallDifferences"][0].get("hasPhoto"))
        self.assertNotIn("photo", export["smallDifferences"][0])
        self.assertEqual(len(export["weeklyReviews"]), 1)
        self.assertEqual(len(export["journals"]["me"]), 1)
        self.assertEqual(len(export["journals"]["chenchen"]), 1)
        self.assertEqual(len(export["travel"]["plans"]), 1)
        self.assertNotIn("coverImg", export["travel"]["plans"][0])
        self.assertEqual(len(export["library"]["films"]), 1)
        self.assertEqual(len(export["library"]["books"]), 1)
        self.assertEqual(export["library"]["books"][0]["title"], "这周读完")
        self.assertEqual(export["weread"]["highlightCount"], 1)
        self.assertEqual(export["garmin"]["summary"]["avgSteps"], 9000)
        self.assertEqual(list(export["habits"]["days"]), ["2026-12-30"])
        self.assertEqual(export["goals"]["paces"][0]["booksDone"], 1)


if __name__ == "__main__":
    unittest.main()
