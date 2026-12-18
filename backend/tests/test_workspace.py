"""Offline regression tests for the K04 2.0 research workflow."""
import json
import unittest
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import pymupdf
from docx import Document as WordDocument
from fastapi.testclient import TestClient

from backend import ai, papers, store
from backend.app import app
from backend.schemas import Document


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        path = Path(folder)
        self.enterContext(patch.object(store, "DATA_DIR", path))
        self.enterContext(patch.object(store, "DB_PATH", path / "test.db"))
        self.enterContext(patch.object(papers, "PDF_DIR", path / "pdfs"))
        self.client = self.enterContext(TestClient(app))
        self.base = "/api/workspace"
        store.save_paper(Document(id="a", title="Test textile paper", abstract="Measured resistance increased.", doi="10.1000/test"))
        store.save_paper(Document(id="b", title="Second textile paper", abstract="Samples were washed ten times."))

    def create(self, kind, **attributes):
        response = self.client.post(f"{self.base}/entries/{kind}", json={"title": kind, **attributes})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_knowledge_workflow(self):
        material = self.create("material", body="PDF 第 1 页：实验依据", doc_ids=["a"])
        card = self.create("card", body="记录文献局限", doc_ids=["b"])
        package = self.create("package", item_ids=[f'material:{material["id"]}', f'card:{card["id"]}'])
        self.assertEqual(len(package["items"]), 2)

        edit = self.client.put(f'{self.base}/entries/material/{material["id"]}',
                               json={"title": "修订素材", "body": "新内容", "doc_ids": ["a"]})
        self.assertEqual(edit.status_code, 200, edit.text)
        self.assertEqual(self.client.get(f"{self.base}/entries/material").json()[0]["title"], "修订素材")

        deleted = self.client.delete(f'{self.base}/entries/card/{card["id"]}')
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.get(f"{self.base}/entries/card").json(), [])
        stored = self.client.get(f"{self.base}/entries/package").json()[0]
        # 删除卡片后：专题里同步移除该卡片引用，素材条目与来源文献保留
        self.assertEqual(stored["item_ids"], [f'material:{material["id"]}'])
        self.assertEqual([item["kind"] for item in stored["items"]], ["material"])
        self.assertEqual(stored["items"][0]["body"], "PDF 第 1 页：实验依据")
        self.assertIsNotNone(store.get_document("b"))

        for kind, entry_id in (("material", material["id"]), ("package", package["id"])):
            md = self.client.get(f"{self.base}/export/{kind}/{entry_id}/md")
            self.assertEqual(md.status_code, 200)
            self.assertIn("10.1000/test", md.text)
            word = self.client.get(f"{self.base}/export/{kind}/{entry_id}/docx")
            self.assertEqual(word.status_code, 200)
            parsed = WordDocument(BytesIO(word.content))
            self.assertTrue(any("10.1000/test" in paragraph.text for paragraph in parsed.paragraphs))

    def test_analysis_filters_unverified_quotes(self):
        quote = {"doc_id": "a", "locator": "摘要", "quote": "Measured resistance increased."}
        output = {"items": [{"title": "证据对比", "summary": "结果待人工核验",
                             "evidence": [quote, {**quote, "quote": "Made-up statement."}]}]}
        for action in ("compare", "gaps", "organize"):
            mock = SimpleNamespace(content=json.dumps(output))
            with patch.object(ai, "chat", return_value=mock) as chat:
                response = self.client.post(f"{self.base}/analyze/{action}", json={"ids": ["a", "b"]})
                self.assertEqual(response.status_code, 200, response.text)
                item, = response.json()["items"]
                self.assertEqual(item["status"], "待核验")
                self.assertEqual(len(item["evidence"]), 1)
                chat.assert_called_once()

        with patch.object(ai, "chat", side_effect=ai.AIConfigError("请先配置 DeepSeek")):
            response = self.client.post(f"{self.base}/analyze/compare", json={"ids": ["a", "b"]})
            self.assertEqual(response.status_code, 503)

    def test_parse_pdf_and_find_source(self):
        path = papers.ensure_dir() / "sample.pdf"
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            page.insert_text((72, 72), "Test textile evidence and data.")
            pdf.new_page()
            pdf.save(path)
        store.update_paper("a", {"pdf_path": "pdfs/sample.pdf", "pdf_name": "sample.pdf"})
        self.assertEqual(self.client.get(f"{self.base}/pdf/a").json()["readable"], 1)
        page = self.client.get(f"{self.base}/pdf/a/1")
        self.assertEqual(page.status_code, 200, page.text)
        self.assertIn("textile evidence", page.json()["markdown"])
        self.assertTrue(self.client.get(f"{self.base}/pdf/a/2").json()["warning"])
        found = self.client.get(f"{self.base}/pdf/a/search", params={"q": "textile evidence"})
        self.assertEqual(found.json()[0]["page"], 1)


if __name__ == "__main__":
    unittest.main()
