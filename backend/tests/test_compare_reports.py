"""离线测试：报告对比、单位统一、原文证据自动定位与人工字段兼容。"""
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

    def test_compare_reports_excludes_bibliographic_only_and_marks_unreported(self) -> None:
        """混合样本：两篇可分析 + 一篇仅题录，仅两篇进入矩阵；报告未写的维度标未报告。"""
        literature_report_service.save_report(
            "a", "hash", "deepseek-flash", {
                "version": "fulltext-read-v1",
                "fields": {"overview": "织物传感器研究", "results": "电阻 1200 kPa"},
                "evidence": [{"field": "results", "quote": "Washing decreased resistance.", "page": 1}],
                "model": "deepseek-flash",
            })
        literature_report_service.save_report(
            "b", "hash", "deepseek-flash", {
                "version": "fulltext-read-v1",
                "fields": {"overview": "另一篇织物传感器研究"},
                "evidence": [{"field": "overview", "quote": "Washing decreased resistance by 12 kPa.", "page": 1}],
                "model": "deepseek-flash",
            })
        store.save_paper(Document(
            id="internal-only-id", title="只有题录的文献", year=2024,
        ))
        response = self.client.post("/api/analysis/compare-reports", json={
            "doc_ids": ["a", "b", "internal-only-id"], "dimension": "research",
        })
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["paper_count"], 2)
        papers = {paper["doc_id"]: paper for paper in payload["papers"]}
        self.assertEqual(set(papers), {"a", "b"})
        self.assertEqual(papers["a"]["source"], "report")
        self.assertTrue(papers["a"]["traceable"])

        research = {row["doc_id"]: row for row in payload["comparison_matrix"]["research"]}
        self.assertEqual(set(research), {"a", "b"})
        reported = {item["field"]: item for item in research["a"]["items"]}
        self.assertEqual(reported["overview"]["status"], "reported")
        self.assertEqual(reported["overview"]["content"], "织物传感器研究")
        # 报告里没有这个维度 -> 未报告
        self.assertEqual(reported["conclusion"]["status"], "not_reported")
        self.assertEqual(reported["conclusion"]["content"], "")

        # 仅题录文献不进入矩阵，单列为待补全，附原因与下一步操作
        scope = payload["scope"]
        self.assertEqual(scope["doc_ids"], ["a", "b"])
        self.assertEqual(scope["requested"], ["a", "b", "internal-only-id"])
        self.assertEqual([item["doc_id"] for item in scope["excluded"]], ["internal-only-id"])
        excluded = scope["excluded"][0]
        self.assertEqual(excluded["label"], "待补全")
        self.assertIn("仅题录", " ".join(excluded["reasons"]))
        self.assertTrue(excluded["next_actions"])

        warnings = " ".join(payload["quality_warnings"])
        self.assertNotIn("internal-only-id", warnings)
        self.assertNotIn("只比较题录信息", warnings)

    def test_compare_reports_blocks_when_eligible_documents_are_short(self) -> None:
        """一篇合格 + 一篇仅题录：阻止生成，并提示还差 1 篇。"""
        literature_report_service.save_report(
            "a", "hash", "deepseek-flash",
            self._report("Washing decreased resistance by 12 kPa."),
        )
        store.save_paper(Document(id="only-bib", title="只有题录的文献", year=2024))
        response = self.client.post("/api/analysis/compare-reports", json={
            "doc_ids": ["a", "only-bib"], "dimension": "research",
        })
        self.assertEqual(response.status_code, 400)
        self.assertIn("还差 1 篇", response.json()["detail"])

    def test_performance_normalization_whitelist_and_units(self) -> None:
        from backend.analysis import performance_service as p
        # 结构化：白名单指标 + 白名单单位 ->  Decimal 精确换算
        self.assertEqual(p.normalize_value({"property": "电导率", "value": "15", "unit": "S/cm"})["standard_value"], "1500")
        self.assertEqual(p.normalize_value({"property": "拉伸强度", "value": "1.2", "unit": "GPa"})["standard_value"], "1200")
        self.assertEqual(p.normalize_value({"property": "输出电压", "value": 0.8, "unit": "V"})["standard_value"], "800")
        # 量纲不匹配 -> 拒绝换算，保留原样
        self.assertEqual(p.normalize_value({"property": "电导率", "value": "15", "unit": "MPa"})["status"], "unit_mismatch")
        # 范围/定性值 -> 不补零、不换算
        self.assertEqual(p.normalize_value({"property": "拉伸强度", "value": "10-20", "unit": "MPa"})["status"], "non_scalar_value")
        # 文本级：旧接口兼容 + 新单位覆盖
        self.assertIn("1500 S/m", p.normalize_text("电导率 15 S/cm"))
        self.assertIn("1.2 MPa", p.normalize_text("电阻 1200 kPa"))
        # 复合单位保守保留，避免把 µW/(m·K²) 误当功率换算
        self.assertNotIn("原 25 µW）", p.normalize_text("功率因子 25 µW/(m·K²)"))

    def test_performance_assess_pair_never_ranks(self) -> None:
        from backend.analysis import performance_service as p
        a = p.normalize_value({"property": "电导率", "value": "15", "unit": "S/cm"})
        b = p.normalize_value({"property": "电导率", "value": "10", "unit": "S/cm"})
        a["report_id"], b["report_id"] = "r1", "r2"
        # 无结构化实验条件时必须提示需人工核验，且不得给出排名
        self.assertEqual(p.assess_pair(a, b), "missing_context")
        c = p.normalize_value({"property": "拉伸强度", "value": "15", "unit": "MPa"})
        self.assertEqual(p.assess_pair(a, c), "not_comparable")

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


class AutoLocationTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = self.enterContext(TemporaryDirectory())
        path = Path(folder)
        self.enterContext(patch.object(store, "DATA_DIR", path))
        self.enterContext(patch.object(store, "DB_PATH", path / "test.db"))
        self.enterContext(patch.object(config, "DATA_DIR", path))
        self.enterContext(patch.object(config, "DB_PATH", path / "analysis.db"))
        store.init()

    def test_autolocate_degrades_without_pdf_and_never_raises(self) -> None:
        from backend.analysis import literature_evidence_verify_service as svc
        report = {
            "doc_id": "missing", "model": "m",
            "evidence": [{"field": "results", "quote": "anything", "page": 1}],
        }
        out = svc.autolocate_report(report)
        item = out["verification"]["items"][0]
        self.assertEqual(item["auto_status"], "unavailable")
        self.assertEqual(item["display_status"], "原文不可用")
        self.assertFalse(out["verification"]["source_available"])
        self.assertTrue(out["verification"]["automatic"])

    def test_autolocate_reuses_existing_result(self) -> None:
        from backend.analysis import literature_evidence_verify_service as svc
        existing = {
            "algorithm": svc.ALGORITHM, "checked_at": "t", "items": [{"quote": "x"}],
        }
        report = {"doc_id": "missing", "verification": existing}
        out = svc.autolocate_report(report)
        self.assertIs(out["verification"], existing)


if __name__ == "__main__":
    unittest.main()
