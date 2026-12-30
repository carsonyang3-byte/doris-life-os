#!/usr/bin/env python3
"""weread_sync 的离线校验：鉴权、网关回包、Library 兼容合并、快照结构。"""

from __future__ import annotations

import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import weread_sync as ws  # noqa: E402


class FakeResponse:
    def __init__(self, status_code: int, payload):
        self.status_code = status_code
        self._payload = payload
        self.text = json.dumps(payload, ensure_ascii=False) if not isinstance(payload, str) else payload

    def json(self):
        if isinstance(self._payload, str):
            raise ValueError("not json")
        return self._payload


class WereadSyncTests(unittest.TestCase):
    def test_missing_api_key(self):
        with patch.dict(os.environ, {"WEREAD_API_KEY": ""}, clear=False):
            os.environ.pop("WEREAD_API_KEY", None)
            with self.assertRaises(ws.WereadAuthError) as ctx:
                ws.require_api_key()
            self.assertIn("WEREAD_API_KEY", str(ctx.exception))

    def test_invalid_api_key_format(self):
        with patch.dict(os.environ, {"WEREAD_API_KEY": "cookie-not-a-key"}):
            with self.assertRaises(ws.WereadAuthError) as ctx:
                ws.require_api_key()
            self.assertIn("wrk-", str(ctx.exception))

    def test_http_401_is_auth_error(self):
        session = Mock()
        session.post.return_value = FakeResponse(401, {"errmsg": "unauthorized"})
        session.headers = {}
        client = ws.WereadClient("wrk-test", session=session, sleeper=lambda _s: None)
        with self.assertRaises(ws.WereadAuthError) as ctx:
            client.get_shelf()
        self.assertIn("WEREAD_API_KEY", str(ctx.exception))

    def test_errcode_login_timeout(self):
        session = Mock()
        session.post.return_value = FakeResponse(200, {"errcode": -2012, "errmsg": "登录超时"})
        session.headers = {}
        client = ws.WereadClient("wrk-test", session=session, sleeper=lambda _s: None)
        with self.assertRaises(ws.WereadAuthError):
            client.get_shelf()

    def test_unwraps_wrapped_payload(self):
        session = Mock()
        session.post.return_value = FakeResponse(
            200, {"ok": True, "data": {"books": [{"bookId": "1", "title": "A"}], "albums": []}}
        )
        session.headers = {}
        client = ws.WereadClient("wrk-test", session=session, sleeper=lambda _s: None)
        shelf = client.get_shelf()
        self.assertEqual(shelf["books"][0]["bookId"], "1")
        body = session.post.call_args.kwargs["json"]
        self.assertEqual(body["api_name"], "/shelf/sync")
        self.assertEqual(body["skill_version"], "1.0.7")
        self.assertNotIn("params", body)

    def test_notebooks_flatten_and_paginate(self):
        session = Mock()
        session.headers = {}
        session.post.side_effect = [
            FakeResponse(
                200,
                {
                    "hasMore": 1,
                    "books": [{"bookId": "1", "sort": 20, "noteCount": 1}],
                    "totalBookCount": 2,
                },
            ),
            FakeResponse(
                200,
                {
                    "hasMore": 0,
                    "books": [{"bookId": "2", "sort": 10, "noteCount": 0}],
                    "totalBookCount": 2,
                },
            ),
        ]
        client = ws.WereadClient("wrk-test", session=session, sleeper=lambda _s: None)
        payload = client.get_notebooks()
        self.assertEqual([b["bookId"] for b in payload["books"]], ["1", "2"])
        second = session.post.call_args_list[1].kwargs["json"]
        self.assertEqual(second["lastSort"], 20)
        self.assertEqual(second["api_name"], "/user/notebooks")

    def test_merge_keeps_completed_and_adds_highlights(self):
        existing = [
            {
                "id": 7,
                "type": "book",
                "title": "被讨厌的勇气",
                "creator": "旧作者",
                "date": "2024-01-01",
                "rating": 5,
                "status": "completed",
                "wereadBookId": "3300024285",
                "note": "手写备注",
                "finishedDate": "2024-06-01",
            }
        ]
        snapshot_books = [
            {
                "bookId": "3300024285",
                "title": "被讨厌的勇气",
                "author": "岸见一郎",
                "category": "心理",
                "libraryStatus": "reading",
                "progress": {"progress": 80},
                "libraryHighlights": [{"text": "人的烦恼皆源于人际关系。", "time": "2024-06-01"}],
            },
            {
                "bookId": "695233",
                "title": "三体全集（全三册）",
                "author": "刘慈欣",
                "category": "科幻",
                "libraryStatus": "reading",
                "progress": {"progress": 15},
                "libraryHighlights": [],
            },
        ]
        merged = ws.merge_books(snapshot_books, existing)
        old = next(item for item in merged if item.get("wereadBookId") == "3300024285")
        self.assertEqual(old["status"], "completed")
        self.assertEqual(old["note"], "手写备注")
        self.assertEqual(old["rating"], 5)
        self.assertEqual(old["finishedDate"], "2024-06-01")
        self.assertEqual(old["wereadHighlights"][0]["text"], "人的烦恼皆源于人际关系。")
        new = next(item for item in merged if item.get("wereadBookId") == "695233")
        self.assertEqual(new["type"], "book")
        self.assertEqual(new["status"], "reading")
        self.assertEqual(new["wereadProgress"], 15)

    def test_dry_run_snapshot_shape(self):
        snapshot = ws.build_snapshot(ws.MockWereadClient())
        self.assertEqual(snapshot["schemaVersion"], 1)
        self.assertEqual(snapshot["profile"]["name"], "Doris")
        self.assertEqual(snapshot["shelf"]["counts"]["ebooks"], 2)
        self.assertEqual(snapshot["shelf"]["counts"]["albums"], 1)
        self.assertEqual(len(snapshot["shelf"]["archives"]), 1)
        book = next(b for b in snapshot["shelf"]["books"] if b["bookId"] == "3300024285")
        self.assertEqual(book["progress"]["progress"], 100)
        self.assertEqual(book["highlights"][0]["markText"], "人的烦恼皆源于人际关系。")
        self.assertEqual(book["reviews"][0]["content"], "课题分离很有用。")
        self.assertIn("weekly", snapshot["stats"]["current"])
        self.assertIn("overall", snapshot["stats"]["current"])
        self.assertEqual(len(snapshot["stats"]["monthlyHistory"]), 12)
        self.assertEqual(len(snapshot["stats"]["annuallyHistory"]), 3)
        self.assertTrue(snapshot["friendsReading"])
        self.assertTrue(snapshot["recommendations"])

        buf = io.StringIO()
        with patch("sys.stdout", buf):
            code = ws.main(["--dry-run"])
        self.assertEqual(code, 0)
        output = json.loads(buf.getvalue())
        self.assertEqual(output["summary"]["ebookCount"], 2)
        self.assertEqual(output["library"][0]["type"], "book")


if __name__ == "__main__":
    unittest.main()
