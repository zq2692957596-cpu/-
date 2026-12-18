"""研究空白发现的范围测试：默认全库、勾选子集与无效勾选。离线运行。"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend import app as app_module, papers, store
from backend.schemas import Document


class GapScopeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-gaps-scope-"))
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
        for doc in (
            Document(id="d1", title="导电纱线水洗耐久性", year=2024,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="现有织物应变传感器的水洗耐久性存在局限，尚未解决电阻漂移问题。"),
            Document(id="d2", title="柔性基底规模化制备", year=2025,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="柔性基底的规模化制备仍是挑战，未来工作需要关注标准化测试。"),
        ):
            store.save_paper(doc)

    def test_selected_scope_only_returns_selected_sources(self) -> None:
        response = self.client.post("/api/gaps/analyze", json={"doc_ids": ["d1", "d2"]})
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(0 < payload["count"] <= 5)
        self.assertTrue(payload["scope"]["limited"])
        self.assertEqual(payload["scope"]["doc_ids"], ["d1", "d2"])
        self.assertTrue({"d1", "d2"}.issuperset(
            {gap["source_doc_id"] for gap in payload["gaps"]}))

    def test_single_document_is_rejected(self) -> None:
        response = self.client.post("/api/gaps/analyze", json={"doc_ids": ["d1"]})
        self.assertEqual(response.status_code, 400)
        self.assertIn("至少", response.json()["detail"])

    def test_unknown_selected_documents_are_rejected(self) -> None:
        response = self.client.post("/api/gaps/analyze", json={"doc_ids": ["missing"]})
        self.assertEqual(response.status_code, 400)
        self.assertIn("不在当前文献库", response.json()["detail"])

    def test_gap_candidates_carry_evidence_and_human_status(self) -> None:
        response = self.client.post("/api/gaps/analyze", json={"doc_ids": ["d1", "d2"]})
        self.assertEqual(response.status_code, 200, response.text)
        candidate = response.json()["gaps"][0]
        for key in ("name", "progress", "unresolved", "support_evidence",
                    "counter_evidence", "potential_direction", "evidence_level", "human_status"):
            self.assertIn(key, candidate)
        self.assertEqual(candidate["human_status"], "待人工核验")
        verified = self.client.patch(f"/api/gaps/{candidate['id']}/verify", json={
            "status": "已核验", "note": "人工确认",
        })
        self.assertEqual(verified.status_code, 200, verified.text)
        self.assertEqual(verified.json()["human_status"], "已人工核验")

    def test_default_scope_still_scans_whole_library(self) -> None:
        response = self.client.post("/api/gaps/analyze")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertFalse(payload["scope"]["limited"])
        self.assertEqual(payload["scope"]["doc_ids"], [])
        sources = {gap["source_doc_id"] for gap in payload["gaps"]}
        self.assertIn("d1", sources)
        self.assertIn("d2", sources)

    def test_cluster_selected_scope_only_uses_selected_documents(self) -> None:
        response = self.client.post("/api/analysis/cluster", json={"doc_ids": ["d2"], "nr_topics": 2})
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertTrue(payload["scope"]["limited"])
        self.assertEqual(payload["scope"]["doc_ids"], ["d2"])
        clustered = {doc_id for topic in payload["topics"]
                     for doc_id in topic["representative_docs"]}
        self.assertEqual(clustered, {"d2"})

    def test_cluster_default_scope_still_uses_whole_library(self) -> None:
        response = self.client.post("/api/analysis/cluster", json={"nr_topics": 2})
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertFalse(payload["scope"]["limited"])
        self.assertEqual(payload["scope"]["doc_ids"], [])
        clustered = {doc_id for topic in payload["topics"]
                     for doc_id in topic["representative_docs"]}
        self.assertTrue({"d1", "d2"}.issubset(clustered))

    def test_cluster_rejects_unknown_selected_documents(self) -> None:
        response = self.client.post("/api/analysis/cluster", json={"doc_ids": ["missing"]})
        self.assertEqual(response.status_code, 400)
        self.assertIn("不在当前文献库", response.json()["detail"])


if __name__ == "__main__":
    unittest.main()
