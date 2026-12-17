"""文献库管理离线测试：分组/收藏夹、回收站、使用事件与数据看板、研究空白时间戳。

全部使用临时数据库与临时 PDF 目录，不访问真实 DeepSeek / OpenAlex。
"""
from __future__ import annotations

import shutil
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import ai, app as app_module, papers, store
from backend.schemas import Document, GapCandidate


def _make_document(doc_id: str, title: str, doi: str = "", pdf_path: str = "") -> Document:
    return Document(id=doc_id, title=title, doi=doi, year=2024, abstract="摘要测试内容",
                    pdf_path=pdf_path)


class LibraryTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-library-"))
        cls.original = {
            "DATA_DIR": store.DATA_DIR,
            "DB_PATH": store.DB_PATH,
            "PDF_DIR": papers.PDF_DIR,
        }
        store.DATA_DIR = cls.tmp
        store.DB_PATH = cls.tmp / "test.db"
        papers.PDF_DIR = cls.tmp / "pdfs"
        store.init()

    @classmethod
    def tearDownClass(cls) -> None:
        store.DATA_DIR = cls.original["DATA_DIR"]
        store.DB_PATH = cls.original["DB_PATH"]
        papers.PDF_DIR = cls.original["PDF_DIR"]
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self) -> None:
        with store.connect() as connection:
            for table in ("documents", "topics", "gaps", "groups", "group_members",
                          "collections", "collection_members", "events"):
                connection.execute(f"DELETE FROM {table}")
        papers.ensure_dir()
        self.client = TestClient(app_module.app)


class GapTimestampTest(LibraryTestBase):
    def test_save_gaps_fills_created_at_and_keeps_it(self) -> None:
        store.save_gaps([GapCandidate(id="g1", question="水洗后电阻漂移是否可预测",
                                      type="limitation", source_doc_id="d1")])
        saved = store.list_gaps()[0]
        self.assertTrue(saved.created_at)
        stamp = saved.created_at

        updated = store.set_gap_status("g1", "已核验", "人工确认")
        self.assertEqual(updated.status, "已核验")
        self.assertEqual(updated.created_at, stamp)
        self.assertEqual(updated.verification_note, "人工确认")

    def test_repeat_save_keeps_original_timestamp(self) -> None:
        store.save_gaps([GapCandidate(id="g1", question="问题", type="limitation")])
        first = store.list_gaps()[0].created_at
        store.save_gaps([GapCandidate(id="g1", question="问题", type="limitation")])
        self.assertEqual(store.list_gaps()[0].created_at, first)


class IdentityFieldTest(LibraryTestBase):
    def test_paper_id_and_file_hash_are_exposed_and_searchable(self) -> None:
        document = _make_document("d1", "统一身份文献")
        document.pdf_sha1 = "abc123def456"
        store.save_paper(document)

        loaded = store.get_document("d1")
        self.assertIsNotNone(loaded)
        assert loaded is not None
        self.assertEqual(loaded.paper_id, "d1")
        self.assertEqual(loaded.file_hash, "abc123def456")
        self.assertEqual(loaded.document_id, "pdf-abc123def456")
        self.assertEqual(store.find_by_paper_id("d1").id, "d1")
        self.assertEqual(store.find_by_file_hash("ABC123DEF456").id, "d1")
        self.assertEqual(store.find_by_document_id(loaded.document_id).id, "d1")

    def test_save_documents_also_fills_paper_id(self) -> None:
        store.save_documents([_make_document("d3", "旧接口导入")])
        loaded = store.get_document("d3")
        self.assertIsNotNone(loaded)
        assert loaded is not None
        self.assertEqual(loaded.paper_id, "d3")

    def test_migration_adds_identity_columns_without_changing_id(self) -> None:
        legacy = self.tmp / "legacy.db"
        with closing(sqlite3.connect(legacy)) as database:
            database.execute(
                """CREATE TABLE documents (
                       id TEXT PRIMARY KEY, title TEXT NOT NULL, abstract TEXT, year INTEGER,
                       doi TEXT, authors TEXT, journal TEXT, keywords TEXT, source TEXT,
                       topic_id TEXT, missing_fields TEXT)"""
            )
            database.execute("INSERT INTO documents (id, title) VALUES (?, ?)",
                             ("old-1", "历史文献"))
            database.commit()
        with patch.object(store, "DB_PATH", legacy):
            store.init()
            with store.connect() as connection:
                columns = {row["name"] for row in connection.execute("PRAGMA table_info(documents)")}
                row = connection.execute("SELECT id, paper_id FROM documents").fetchone()
        self.assertTrue({"paper_id", "file_hash", "document_id", "report_id", "evidence_id"}.issubset(columns))
        self.assertEqual(row["id"], "old-1")
        self.assertEqual(row["paper_id"], "old-1")


class FolderTest(LibraryTestBase):
    def test_group_crud_and_membership(self) -> None:
        store.save_paper(_make_document("d1", "文献一"))
        store.save_paper(_make_document("d2", "文献二"))

        created = self.client.post("/api/library/folders", json={"kind": "group", "name": "水洗耐久性"})
        self.assertEqual(created.status_code, 200)
        group_id = created.json()["id"]

        renamed = self.client.patch(f"/api/library/folders/group/{group_id}", json={"name": "耐久性"})
        self.assertEqual(renamed.json()["name"], "耐久性")

        added = self.client.post(f"/api/library/folders/group/{group_id}/papers",
                                 json={"ids": ["d1", "d2"]})
        self.assertEqual(added.json()["added"], 2)

        folders = self.client.get("/api/library/folders", params={"kind": "group"}).json()
        self.assertEqual(folders["items"][0]["count"], 2)

        listed = self.client.get(f"/api/library/folders/group/{group_id}/papers").json()
        self.assertEqual(listed["total"], 2)
        self.assertEqual(listed["items"][0]["folders"]["groups"][0]["name"], "耐久性")

        # 文献列表带上归属信息，前端不用再逐条查询
        papers_list = self.client.get("/api/papers").json()
        self.assertEqual(len(papers_list["items"][0]["folders"]["groups"]), 1)

        removed = self.client.post(f"/api/library/folders/group/{group_id}/papers/remove",
                                   json={"ids": ["d1"]})
        self.assertEqual(removed.json()["removed"], 1)
        self.assertEqual(self.client.get("/api/library/folders", params={"kind": "group"})
                         .json()["items"][0]["count"], 1)

        deleted = self.client.delete(f"/api/library/folders/group/{group_id}")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(store.list_folder_doc_ids("group", group_id), [])

    def test_collection_is_independent_from_group(self) -> None:
        store.save_paper(_make_document("d1", "文献一"))
        group = self.client.post("/api/library/folders", json={"kind": "group", "name": "分组"}).json()
        collection = self.client.post("/api/library/folders",
                                      json={"kind": "collection", "name": "收藏"}).json()
        self.client.post(f"/api/library/folders/collection/{collection['id']}/papers",
                         json={"ids": ["d1"]})
        self.assertEqual(store.list_folder_doc_ids("group", group["id"]), [])
        self.assertEqual(store.list_folder_doc_ids("collection", collection["id"]), ["d1"])

    def test_unknown_kind_rejected(self) -> None:
        self.assertEqual(self.client.get("/api/library/folders", params={"kind": "star"}).status_code, 400)
        self.assertEqual(self.client.post("/api/library/folders",
                                          json={"kind": "star", "name": "x"}).status_code, 400)

    def test_trashed_document_not_counted_but_restored_again(self) -> None:
        store.save_paper(_make_document("d1", "文献一"))
        group = self.client.post("/api/library/folders", json={"kind": "group", "name": "分组"}).json()
        self.client.post(f"/api/library/folders/group/{group['id']}/papers", json={"ids": ["d1"]})
        self.client.delete("/api/papers/d1")
        self.assertEqual(self.client.get("/api/library/folders", params={"kind": "group"})
                         .json()["items"][0]["count"], 0)

        self.client.post("/api/library/trash/restore", json={"ids": ["d1"]})
        self.assertEqual(self.client.get("/api/library/folders", params={"kind": "group"})
                         .json()["items"][0]["count"], 1)


class TrashTest(LibraryTestBase):
    def test_trash_list_reports_remaining_days(self) -> None:
        store.save_paper(_make_document("d1", "文献一"))
        self.client.delete("/api/papers/d1")
        payload = self.client.get("/api/library/trash").json()
        self.assertEqual(payload["total"], 1)
        self.assertEqual(payload["keep_days"], 30)
        self.assertEqual(payload["items"][0]["days_left"], 30)
        self.assertTrue(payload["items"][0]["expires_at"])

    def test_purge_expired_only_removes_old_entries(self) -> None:
        store.save_paper(_make_document("old", "过期"))
        store.save_paper(_make_document("new", "新鲜"))
        self.client.delete("/api/papers/old")
        self.client.delete("/api/papers/new")
        old_stamp = (datetime.now().astimezone() - timedelta(days=40)).isoformat(timespec="seconds")
        store.update_paper("old", {"deleted_at": old_stamp})

        payload = self.client.post("/api/library/trash/purge-expired").json()
        self.assertEqual(payload["purged"], 1)
        self.assertIsNone(store.find_deleted("old"))
        self.assertIsNotNone(store.find_deleted("new"))

    def test_empty_trash_requires_targets(self) -> None:
        self.assertEqual(self.client.post("/api/library/trash/empty", json={}).status_code, 400)


class AnalyticsTest(LibraryTestBase):
    def test_summary_counts_real_events_and_fills_days(self) -> None:
        store.save_paper(_make_document("d1", "文献一"))
        self.client.post("/api/analytics/events", json={"kind": "import", "doc_id": "d1"})
        self.client.post("/api/analytics/events", json={"kind": "ai_chat", "amount": 5})
        self.client.post("/api/analytics/events", json={"kind": "page_active", "amount": 120})

        summary = self.client.get("/api/analytics/summary", params={"days": 7}).json()
        self.assertEqual(summary["days"], 7)
        self.assertEqual(len(summary["trend"]), 7)
        self.assertEqual(summary["metrics"]["documents_new"], 1)
        self.assertEqual(summary["metrics"]["imports"], 1)
        self.assertEqual(summary["metrics"]["ai_chats"], 1)
        self.assertEqual(summary["metrics"]["active_seconds"], 120)
        self.assertEqual(summary["metrics"]["active_minutes"], 2.0)
        self.assertEqual(summary["totals"]["documents"], 1)
        self.assertEqual(summary["trend"][-1]["chats"], 1)

    def test_unknown_event_kind_rejected(self) -> None:
        response = self.client.post("/api/analytics/events", json={"kind": "hack"})
        self.assertEqual(response.status_code, 400)

    def test_page_active_amount_is_clamped(self) -> None:
        self.client.post("/api/analytics/events", json={"kind": "page_active", "amount": 999999})
        self.assertEqual(store.sum_events("page_active"), 3600.0)


class ChatTest(LibraryTestBase):
    def test_empty_message_rejected(self) -> None:
        self.assertEqual(self.client.post("/api/ai/chat", json={"message": "  "}).status_code, 400)

    def test_chat_uses_library_context_and_records_event(self) -> None:
        store.save_paper(_make_document("d1", "导电纱线水洗耐久性研究", doi="10.1/abc"))

        class FakeResult:
            content = "依据 [1]，水洗 20 次后电阻上升。"
            model = "deepseek-flash"

        captured = {}

        def fake_chat(prompt: str, system: str, **_kwargs):
            captured["prompt"] = prompt
            captured["system"] = system
            return FakeResult()

        with patch.object(ai, "chat", side_effect=fake_chat):
            response = self.client.post("/api/ai/chat", json={"message": "水洗会影响导电性吗"})
        self.assertEqual(response.status_code, 200)
        self.assertIn("水洗 20 次", response.json()["reply"])
        self.assertIn("导电纱线水洗耐久性研究", captured["system"])
        self.assertEqual(captured["prompt"], "水洗会影响导电性吗")
        self.assertEqual(store.count_events("ai_chat"), 1)

    def test_chat_reports_missing_config(self) -> None:
        def raise_config(*_args, **_kwargs):
            raise ai.AIConfigError("请先配置 DeepSeek：缺少 DEEPSEEK_API_KEY")

        with patch.object(ai, "chat", side_effect=raise_config):
            response = self.client.post("/api/ai/chat", json={"message": "测试"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("请先配置 DeepSeek", response.json()["detail"])


class StarTest(LibraryTestBase):
    def setUp(self) -> None:
        super().setUp()
        store.save_paper(_make_document("d1", "文献一"))
        store.save_paper(_make_document("d2", "文献二"))

    def test_star_round_trip_and_filter(self) -> None:
        self.assertFalse(store.get_document("d1").starred)
        response = self.client.post("/api/papers/star", json={"ids": ["d1"], "starred": True})
        self.assertEqual(response.json()["updated"], 1)
        self.assertTrue(store.get_document("d1").starred)
        self.assertFalse(store.get_document("d2").starred)

        starred_only = self.client.get("/api/papers", params={"starred": 1}).json()
        self.assertEqual([item["id"] for item in starred_only["items"]], ["d1"])
        self.assertEqual(starred_only["counts"]["starred"], 1)
        self.assertEqual(starred_only["counts"]["all"], 2)

        self.client.post("/api/papers/star", json={"ids": ["d1"], "starred": False})
        self.assertFalse(store.get_document("d1").starred)
        self.assertEqual(self.client.get("/api/papers", params={"starred": 1}).json()["total"], 0)

    def test_star_requires_ids_and_counts_in_analytics(self) -> None:
        self.assertEqual(self.client.post("/api/papers/star", json={"ids": []}).status_code, 400)
        self.client.post("/api/papers/star", json={"ids": ["d1", "d2"], "starred": True})
        summary = self.client.get("/api/analytics/summary").json()
        self.assertEqual(summary["totals"]["documents_starred"], 2)

    def test_analyzed_total_uses_backend_status_value(self) -> None:
        store.update_paper("d1", {"ai_status": "已完成"})
        summary = self.client.get("/api/analytics/summary").json()
        self.assertEqual(summary["totals"]["documents_analyzed"], 1)


if __name__ == "__main__":
    unittest.main()
