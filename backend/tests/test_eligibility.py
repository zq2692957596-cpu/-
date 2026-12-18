"""来源准入与分析资格（Spec A-4）：异常题名、待补全原因、混合样本与篇数不足。离线运行。"""
from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import eligibility, papers, store
from backend.analysis import config, literature_report_service, pdf_advanced_service
from backend.app import app
from backend.schemas import Document


def _report(fields=None, evidence=None) -> dict:
    return {
        "version": "fulltext-read-v1",
        "fields": fields if fields is not None else {
            "overview": "织物传感器研究", "objective": "评估水洗耐久性",
            "methods": "循环水洗", "results": "电阻 1200 kPa", "conclusion": "需进一步验证",
        },
        "evidence": evidence if evidence is not None else [
            {"field": "results", "quote": "Washing decreased resistance by 12 kPa.", "page": 1},
        ],
        "model": "deepseek-flash",
    }


class AssessRuleTest(unittest.TestCase):
    def test_abnormal_titles_are_marked_title_unverified(self) -> None:
        for title in ("学校代码： 10255", "学校代码:  10128", "Special Feature",
                      "防水透湿与弹性兼顾的纳米纤维织物：", "", "   ", "12345"):
            info = eligibility.assess(
                Document(id="x", title=title, parse_status="成功", pdf_path="pdfs/a.pdf"),
                report=_report(),
            )
            self.assertFalse(info["eligible"], title)
            self.assertEqual(info["status"], "title_unverified", title)
            self.assertEqual(info["label"], "题名待核验", title)
            self.assertIn("title_unverified", info["issues"])
            self.assertTrue(any("修正题名" in action for action in info["next_actions"]), title)

    def test_report_with_fields_and_page_evidence_is_eligible(self) -> None:
        info = eligibility.assess(Document(id="a", title="导电纱线水洗耐久性"), report=_report())
        self.assertTrue(info["eligible"])
        self.assertEqual(info["status"], "eligible")
        self.assertEqual(info["source"], "report")

    def test_report_without_traceable_evidence_is_incomplete(self) -> None:
        for evidence in ([], [{"field": "results", "quote": "有摘录但无页码", "page": 0}],
                         [{"field": "results", "quote": "", "page": 2}]):
            info = eligibility.assess(
                Document(id="a", title="导电纱线水洗耐久性"), report=_report(evidence=evidence))
            self.assertFalse(info["eligible"])
            self.assertEqual(info["status"], "incomplete")
            self.assertIn("report_untraceable", info["issues"])
            self.assertTrue(any("原文证据" in reason for reason in info["reasons"]))

    def test_empty_report_is_incomplete_with_reason_and_action(self) -> None:
        info = eligibility.assess(
            Document(id="a", title="导电纱线水洗耐久性"), report=_report(fields={}, evidence=[]))
        self.assertFalse(info["eligible"])
        self.assertIn("report_empty", info["issues"])
        self.assertTrue(any("重新运行 AI 精读" in action for action in info["next_actions"]))

    def test_bibliographic_parse_failed_and_parsed_only(self) -> None:
        biblio = eligibility.assess(
            Document(id="a", title="导电纱线水洗耐久性", parse_status="仅题录"), report=None)
        self.assertEqual(biblio["status"], "incomplete")
        self.assertIn("bibliographic_only", biblio["issues"])
        self.assertIn("仅题录", " ".join(biblio["reasons"]))
        self.assertTrue(biblio["next_actions"])

        failed = eligibility.assess(
            Document(id="a", title="导电纱线水洗耐久性", parse_status="失败", pdf_path="pdfs/a.pdf"),
            report=None)
        self.assertIn("parse_failed", failed["issues"])
        self.assertIn("解析失败", " ".join(failed["reasons"]))

        parsed = eligibility.assess(
            Document(id="a", title="导电纱线水洗耐久性", parse_status="成功", pdf_path="pdfs/a.pdf"),
            report=None)
        self.assertTrue(parsed["eligible"])
        self.assertEqual(parsed["source"], "parsed")

    def test_admit_dedupes_by_id_and_doi_and_counts_shortage(self) -> None:
        docs = [
            Document(id="a", title="导电纱线水洗耐久性", doi="10.1/ABC",
                     parse_status="成功", pdf_path="pdfs/a.pdf"),
            Document(id="a", title="重复 ID", doi="10.1/xyz",
                     parse_status="成功", pdf_path="pdfs/a.pdf"),
            Document(id="b", title="同 DOI 的另一条记录", doi="10.1/abc",
                     parse_status="成功", pdf_path="pdfs/b.pdf"),
            Document(id="c", title="只有题录的文献", doi="10.1/tt", parse_status="仅题录"),
        ]
        outcome = eligibility.admit(docs, minimum=2)
        self.assertEqual(outcome["eligible_ids"], ["a"])
        self.assertEqual(outcome["shortage"], 1)
        labels = {item["doc_id"]: item["label"] for item in outcome["excluded"]}
        self.assertEqual(labels, {"b": "重复文献", "c": "待补全"})
        self.assertIn("duplicate_doi", outcome["excluded"][0]["issues"])


class EligibilityApiTest(unittest.TestCase):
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
        # 两篇可分析（精读报告带有原文证据）+ 一篇仅题录
        store.save_documents([
            Document(id="a", title="导电纱线水洗耐久性", year=2024, doi="10.1000/a",
                     abstract="现有织物应变传感器的水洗耐久性存在局限，尚未解决电阻漂移问题。",
                     parse_status="成功", pdf_path="pdfs/a.pdf"),
            Document(id="b", title="柔性基底规模化制备", year=2025, doi="10.1000/b",
                     abstract="柔性基底的规模化制备仍是挑战，未来工作需要关注标准化测试。",
                     parse_status="成功", pdf_path="pdfs/b.pdf"),
            Document(id="c", title="只有题录的智能纺织品综述", year=2026, doi="10.1000/c",
                     abstract="智能纺织品在未来服装设计中的应用仍存在局限。",
                     parse_status="仅题录"),
        ])
        for doc_id in ("a", "b"):
            literature_report_service.save_report(doc_id, "hash", "deepseek-flash", _report({
                "overview": f"{doc_id} 研究概述", "results": "电阻 1200 kPa",
                "limitations": "水洗耐久性仍存在局限",
            }))

    def test_documents_payload_carries_shared_eligibility(self) -> None:
        docs = {item["id"]: item for item in self.client.get("/api/documents").json()}
        self.assertEqual(docs["a"]["eligibility"]["label"], "可分析")
        self.assertTrue(docs["a"]["eligibility"]["eligible"])
        self.assertEqual(docs["c"]["eligibility"]["label"], "待补全")
        self.assertIn("bibliographic_only", docs["c"]["eligibility"]["issues"])

    def test_mixed_sample_only_two_enter_matrix_graph_and_gaps(self) -> None:
        compare = self.client.post("/api/analysis/compare-reports", json={
            "doc_ids": ["a", "b", "c"], "dimension": "research",
        })
        self.assertEqual(compare.status_code, 200, compare.text)
        payload = compare.json()
        self.assertEqual(payload["paper_count"], 2)
        self.assertEqual({paper["doc_id"] for paper in payload["papers"]}, {"a", "b"})
        for rows in payload["comparison_matrix"].values():
            self.assertEqual({row["doc_id"] for row in rows}, {"a", "b"})
        self.assertEqual(payload["scope"]["doc_ids"], ["a", "b"])
        self.assertEqual([item["doc_id"] for item in payload["scope"]["excluded"]], ["c"])
        self.assertEqual(payload["scope"]["excluded"][0]["title"], "只有题录的智能纺织品综述")

        graph = self.client.post("/api/analysis/knowledge-graph", json={"doc_ids": ["a", "b", "c"]})
        self.assertEqual(graph.status_code, 200, graph.text)
        graph_payload = graph.json()
        self.assertEqual({paper["doc_id"] for paper in graph_payload["papers"]}, {"a", "b"})
        self.assertFalse(any(str(node["id"]) == "p:c" for node in graph_payload["nodes"]))
        self.assertEqual(graph_payload["scope"]["doc_ids"], ["a", "b"])
        self.assertEqual([item["doc_id"] for item in graph_payload["scope"]["excluded"]], ["c"])

        gaps = self.client.post("/api/gaps/analyze", json={"doc_ids": ["a", "b", "c"]})
        self.assertEqual(gaps.status_code, 200, gaps.text)
        gap_payload = gaps.json()
        self.assertEqual(gap_payload["scope"]["doc_ids"], ["a", "b"])
        self.assertEqual([item["doc_id"] for item in gap_payload["scope"]["excluded"]], ["c"])
        self.assertTrue(gap_payload["count"] > 0)
        used = {gap["source_doc_id"] for gap in gap_payload["gaps"]}
        for gap in gap_payload["gaps"]:
            used.update(item["doc_id"] for item in gap["support_evidence"] + gap["counter_evidence"])
        self.assertTrue(used <= {"a", "b"})

    def test_one_eligible_document_blocks_compare_and_gaps_with_shortage(self) -> None:
        compare = self.client.post("/api/analysis/compare-reports", json={"doc_ids": ["a", "c"]})
        self.assertEqual(compare.status_code, 400)
        self.assertIn("还差 1 篇", compare.json()["detail"])

        gaps = self.client.post("/api/gaps/analyze", json={"doc_ids": ["a", "c"]})
        self.assertEqual(gaps.status_code, 400)
        self.assertIn("还差 1 篇", gaps.json()["detail"])
        self.assertIn("至少", gaps.json()["detail"])

        graph = self.client.post("/api/analysis/knowledge-graph", json={"doc_ids": ["c"]})
        self.assertEqual(graph.status_code, 400)
        detail = graph.json()["detail"]
        self.assertIn("至少需要 1 篇可分析文献", detail)
        self.assertIn("仅题录", detail)
        self.assertNotIn("p:c", detail)
        one = self.client.post("/api/analysis/knowledge-graph", json={"doc_ids": ["a"]})
        self.assertEqual(one.status_code, 200, one.text)
        self.assertEqual(len(one.json()["papers"]), 1)

    def test_fixing_bad_title_with_put_makes_document_eligible(self) -> None:
        store.save_paper(Document(
            id="bad", title="学校代码： 10255", year=2024,
            abstract="水洗耐久性仍存在局限。", parse_status="成功", pdf_path="pdfs/bad.pdf",
        ))
        literature_report_service.save_report("bad", "hash", "deepseek-flash", _report())
        before = {item["id"]: item for item in self.client.get("/api/documents").json()}["bad"]
        self.assertEqual(before["eligibility"]["label"], "题名待核验")
        self.assertIn("title_unverified", before["eligibility"]["issues"])

        updated = self.client.put("/api/papers/bad", json={"title": "极细纳米纤维材料的可控构筑及防水透湿应用性能研究"})
        self.assertEqual(updated.status_code, 200, updated.text)
        after = {item["id"]: item for item in self.client.get("/api/documents").json()}["bad"]
        self.assertEqual(after["eligibility"]["label"], "可分析")
        self.assertTrue(after["eligibility"]["eligible"])

    def test_library_wide_gap_analysis_skips_ineligible_documents(self) -> None:
        response = self.client.post("/api/gaps/analyze")
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertFalse(payload["scope"]["limited"])
        self.assertEqual(payload["scope"]["doc_ids"], [])
        self.assertEqual(set(payload["scope"]["used_doc_ids"]), {"a", "b"})
        self.assertEqual([item["doc_id"] for item in payload["scope"]["excluded"]], ["c"])

    def test_duplicate_doi_is_deduped_before_comparison(self) -> None:
        store.save_paper(Document(
            id="a2", title="同 DOI 的重复记录", year=2024, doi="10.1000/A",
            abstract="重复记录", parse_status="成功", pdf_path="pdfs/a.pdf",
        ))
        literature_report_service.save_report("a2", "hash", "deepseek-flash", _report())
        response = self.client.post("/api/analysis/compare-reports", json={
            "doc_ids": ["a", "a2", "b"], "dimension": "research",
        })
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual([paper["doc_id"] for paper in payload["papers"]], ["a", "b"])
        self.assertEqual(payload["scope"]["excluded"][0]["doc_id"], "a2")
        self.assertEqual(payload["scope"]["excluded"][0]["label"], "重复文献")
        self.assertIn("duplicate_doi", payload["scope"]["excluded"][0]["issues"])


if __name__ == "__main__":
    unittest.main()
