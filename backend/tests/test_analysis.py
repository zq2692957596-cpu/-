"""离线测试：PDF 高级解析、AI 精读缓存复用与费用查询。"""
from __future__ import annotations

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient

from backend import papers, store
from backend.analysis import config, literature_analysis_service, pdf_advanced_service
from backend.app import app
from backend.schemas import Document


class AnalysisTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = self.enterContext(TemporaryDirectory())
        path = Path(folder)
        self.enterContext(patch.object(store, "DATA_DIR", path))
        self.enterContext(patch.object(store, "DB_PATH", path / "test.db"))
        self.enterContext(patch.object(papers, "PDF_DIR", path / "pdfs"))
        self.enterContext(patch.object(config, "DATA_DIR", path))
        self.enterContext(patch.object(config, "DB_PATH", path / "analysis.db"))
        self.enterContext(patch.object(config, "PARSED_DIR", path / "parsed"))
        self.enterContext(patch.object(config, "TASK_DIR", path / "tasks"))
        self.enterContext(patch.object(pdf_advanced_service, "OUTPUT_DIR", path / "parsed"))
        store.init()
        self.client = self.enterContext(TestClient(app))

        pdf_path = papers.ensure_dir() / "sample.pdf"
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            page.insert_text((72, 72), "Test textile evidence and data.")
            pdf.save(pdf_path)
        store.save_paper(Document(
            id="a", title="测试精读文献", abstract="摘要",
            pdf_name="sample.pdf",
            pdf_path=str(pdf_path.relative_to(store.DATA_DIR)).replace("\\", "/"),
        ))

    def _mock_call(self):
        payload = {
            "overview": "全文介绍了织物传感器。",
            "objective": "评估水洗耐久性。",
            "materials": "未提及",
            "methods": "未提及",
            "results": "电阻随水洗变化。",
            "limitations": "未提及",
            "future_work": "未提及",
            "conclusion": "需要进一步验证。",
            "evidence": [{
                "field": "results",
                "quote": "Test textile evidence and data.",
                "page": 1,
            }],
        }
        return {
            "content": json.dumps(payload, ensure_ascii=False),
            "model": "deepseek-flash",
            "usage": {"prompt_tokens": 100, "completion_tokens": 80, "cost_cny": 0.0009},
            "record_id": "u_test",
        }

    def test_parse_and_interpret_reuse_cached_report(self) -> None:
        parsed = self.client.post("/api/analysis/pdf/parse", json={"doc_id": "a"})
        self.assertEqual(parsed.status_code, 200, parsed.text)
        self.assertEqual(parsed.json()["page_count"], 1)
        self.assertTrue(parsed.json()["document_id"].startswith("pdf-"))

        with patch.object(literature_analysis_service, "call_deepseek",
                          return_value=self._mock_call()) as mocked:
            first = self.client.post("/api/analysis/interpret", json={
                "doc_id": "a", "authorized": True,
            })
            self.assertEqual(first.status_code, 200, first.text)
            payload = first.json()
            self.assertFalse(payload["cached"])
            self.assertEqual(len(payload["report"]["evidence"]), 1)
            self.assertEqual(payload["report"]["evidence"][0]["page"], 1)
            self.assertEqual(mocked.call_count, 1)

            second = self.client.post("/api/analysis/interpret", json={
                "doc_id": "a", "authorized": True,
            })
            self.assertEqual(second.status_code, 200, second.text)
            self.assertTrue(second.json()["cached"])
            self.assertEqual(mocked.call_count, 1)

            refreshed = self.client.post("/api/analysis/interpret", json={
                "doc_id": "a", "authorized": True, "refresh": True,
            })
            self.assertEqual(refreshed.status_code, 200, refreshed.text)
            self.assertFalse(refreshed.json()["cached"])
            self.assertEqual(mocked.call_count, 2)

        report = self.client.get("/api/analysis/reports/a")
        self.assertEqual(report.status_code, 200, report.text)
        self.assertTrue(report.json()["report"]["report_id"])

        saved = store.get_document("a")
        self.assertEqual(saved.ai_status, "已分析")
        self.assertTrue(saved.report_id)

    def test_interpret_requires_authorization(self) -> None:
        response = self.client.post("/api/analysis/interpret", json={"doc_id": "a"})
        self.assertEqual(response.status_code, 403)

    def test_budget_endpoint(self) -> None:
        response = self.client.get("/api/analysis/budget")
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertIn("budget_cny", payload)
        self.assertIn("remaining_cny", payload)


if __name__ == "__main__":
    unittest.main()
