"""勾选文献比较的离线测试：真实分组、引用映射与 DeepSeek 状态。"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import ai, app as app_module, compare, papers, store
from backend.schemas import Document


def _doc(doc_id: str, title: str, keywords=None) -> Document:
    return Document(id=doc_id, title=title, abstract=f"{title} 的摘要，描述柔性传感器。",
                    year=2025, keywords=keywords or ["纺织", "传感器"], methods="解析方法", results="解析结果",
                    parse_status="成功", pdf_path="pdfs/demo.pdf")


class CompareTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-compare-"))
        cls.original = {"DATA_DIR": store.DATA_DIR, "DB_PATH": store.DB_PATH, "PDF_DIR": papers.PDF_DIR}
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
            connection.execute("DELETE FROM documents")
        for doc in (_doc("d1", "柔性应变传感器"), _doc("d2", "水洗耐久织物传感器"),
                    _doc("d3", "智能纺织涂层")):
            store.save_paper(doc)
        papers.ensure_dir()
        self.client = TestClient(app_module.app)


class CompareFunctionTest(CompareTestBase):
    def test_local_groups_are_real_and_references_valid(self) -> None:
        docs = [doc.model_dump() for doc in store.list_documents()]
        with patch.object(compare.ai, "status", return_value={"configured": False}), \
             patch.object(compare.ai, "chat") as mocked:
            payload = compare.compare(docs, 3)
        mocked.assert_not_called()
        self.assertEqual(payload["ai_status"], "unconfigured")
        self.assertEqual(len(payload["references"]), 3)
        ids = {doc_id for group in payload["groups"] for doc_id in group["doc_ids"]}
        self.assertEqual(ids, {"d1", "d2", "d3"})
        self.assertTrue(all(set(group["citations"]) <= {1, 2, 3} for group in payload["groups"]))

    def test_deepseek_result_maps_citations_and_ignores_invalid(self) -> None:
        docs = [doc.model_dump() for doc in store.list_documents()[:2]]
        response = ai.ChatResult(content='{"summary":"比较摘要","dimensions":[{"name":"材料","finding":"两者不同 [1][2][9]","citations":[1,2,9]}],"limitations":"摘要有限"}',
                                 model="deepseek-flash", prompt_tokens=1, completion_tokens=1)
        with patch.object(compare.ai, "status", return_value={"configured": True}), \
             patch.object(compare.ai, "chat", return_value=response):
            payload = compare.compare(docs, 2)
        self.assertEqual(payload["ai_status"], "ok")
        self.assertEqual(payload["summary"], "比较摘要")
        self.assertEqual(payload["dimensions"][0]["citations"], [1, 2])
        self.assertEqual(payload["model"], "deepseek-flash")

    def test_ai_failure_keeps_groups(self) -> None:
        docs = [doc.model_dump() for doc in store.list_documents()[:2]]
        with patch.object(compare.ai, "status", return_value={"configured": True}), \
             patch.object(compare.ai, "chat", side_effect=ai.AITimeoutError("超时")):
            payload = compare.compare(docs, 2)
        self.assertEqual(payload["ai_status"], "error")
        self.assertIn("超时", payload["ai_message"])
        self.assertTrue(payload["groups"])

    def test_single_document_skips_ai(self) -> None:
        docs = [store.list_documents()[0].model_dump()]
        payload = compare.compare(docs, 2)
        self.assertEqual(payload["ai_status"], "skipped")
        self.assertTrue(payload["groups"])


class CompareApiTest(CompareTestBase):
    def test_empty_selection_rejected(self) -> None:
        response = self.client.post("/api/analysis/compare-selected", json={"doc_ids": []})
        self.assertEqual(response.status_code, 400)

    def test_unknown_ids_rejected(self) -> None:
        response = self.client.post("/api/analysis/compare-selected", json={"doc_ids": ["nope"]})
        self.assertEqual(response.status_code, 400)

    def test_endpoint_returns_groups(self) -> None:
        with patch.object(compare.ai, "status", return_value={"configured": False}):
            response = self.client.post("/api/analysis/compare-selected", json={"doc_ids": ["d1", "d2"]})
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["ai_status"], "unconfigured")
        self.assertEqual(len(payload["references"]), 2)


if __name__ == "__main__":
    unittest.main()
