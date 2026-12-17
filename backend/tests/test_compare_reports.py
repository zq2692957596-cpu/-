"""离线测试：报告对比、单位统一、证据定位与人工核验。"""
from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient

from backend import papers, store
from backend.analysis import config, literature_report_service, pdf_advanced_service
from backend.analysis.database import pdf_db
from backend.app import app
from backend.schemas import Document


class CompareReportsTest(unittest.TestCase):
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
            page.insert_text((72, 72), "Washing decreased resistance by 12 kPa.")
            pdf.save(pdf_path)
        for doc_id, title in (("a", "文献甲"), ("b", "文献乙")):
            store.save_paper(Document(
                id=doc_id, title=title, doi=f"10.1000/{doc_id}", year=2024,
                pdf_name="sample.pdf",
                pdf_path=str(pdf_path.relative_to(store.DATA_DIR)).replace("\\", "/"),
            ))

    def _report(self, quote: str) -> dict:
        return {
            "version": "fulltext-read-v1",
            "fields": {
                "overview": "织物传感器研究",
                "objective": "评估水洗耐久性",
                "materials": "银纤维",
                "methods": "循环水洗",
                "results": "水洗后电阻为 1200 kPa",
                "limitations": "样本量有限",
                "future_work": "增加样本",
                "conclusion": "需进一步验证",
            },
            "evidence": [{"field": "results", "quote": quote, "page": 1}],
            "model": "deepseek-flash",
        }

    def test_compare_reports_normalizes_units_and_builds_dimensions(self) -> None:
        for doc_id in ("a", "b"):
            literature_report_service.save_report(
                doc_id, "hash", "deepseek-flash", self._report("Washing decreased resistance by 12 kPa.")
            )
        response = self.client.post("/api/analysis/compare-reports", json={
            "doc_ids": ["a", "b"], "dimension": "research",
        })
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["paper_count"], 2)
        self.assertEqual(set(payload["comparison_matrix"]),
                         {"research", "performance", "conditions", "evidence"})
        performance = payload["comparison_matrix"]["performance"][0]["items"][0]["content"]
        self.assertIn("1.2 MPa", performance)

    def test_compare_reports_requires_two_documents(self) -> None:
        response = self.client.post("/api/analysis/compare-reports", json={"doc_ids": ["a"]})
        self.assertEqual(response.status_code, 400)

    def test_evidence_verification_and_manual_review(self) -> None:
        parsed = self.client.post("/api/analysis/pdf/parse", json={"doc_id": "a"})
        self.assertEqual(parsed.status_code, 200, parsed.text)
        file_hash = pdf_db.get_parsed("a")["file_hash"]
        saved = literature_report_service.save_report(
            "a", file_hash, "deepseek-flash",
            self._report("Washing decreased resistance by 12 kPa."),
        )
        response = self.client.post("/api/analysis/evidence/verify", json={
            "report_id": saved["report_id"],
        })
        self.assertEqual(response.status_code, 200, response.text)
        checked = response.json()["report"]["verification"]["items"][0]
        self.assertIn(checked["auto_status"], {"exact", "normalized", "similar"})
        self.assertEqual(checked["locator"], "p.1")
        self.assertTrue(checked["boxes"])

        reviewed = self.client.post("/api/analysis/evidence/manual", json={
            "report_id": saved["report_id"], "index": 0,
            "status": "confirmed", "note": "已人工核对",
        })
        self.assertEqual(reviewed.status_code, 200, reviewed.text)
        item = reviewed.json()["report"]["verification"]["items"][0]
        self.assertEqual(item["manual_status"], "confirmed")
        self.assertEqual(item["manual_note"], "已人工核对")


if __name__ == "__main__":
    unittest.main()
