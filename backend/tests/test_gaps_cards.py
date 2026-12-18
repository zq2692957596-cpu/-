"""研究空白紧凑卡片（Spec A-6）：标题提炼、套话过滤、证据去重与 0 条结果。离线运行。"""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend import algorithms, app as app_module, papers, store
from backend.schemas import Document


def _docs(*items: Document) -> list:
    return [doc.model_dump() for doc in items]


class GapCardsAlgorithmTest(unittest.TestCase):
    def test_title_is_short_question_and_summary_is_one_line(self) -> None:
        docs = _docs(
            Document(id="d1", title="导电纱线水洗耐久性", year=2024,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="现有织物应变传感器的水洗耐久性存在局限，尚未解决电阻漂移问题。"),
            Document(id="d2", title="柔性基底规模化制备", year=2025,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="柔性基底的规模化制备仍是挑战，未来工作需要关注标准化测试。"),
        )
        gaps = algorithms.find_gaps(docs, algorithms.cluster_abstracts(docs, 2), {})
        self.assertEqual(len(gaps), 2)
        titles = {gap["name"] for gap in gaps}
        self.assertIn("如何改善现有织物应变传感器的水洗耐久性？", titles)
        self.assertIn("如何突破柔性基底的规模化制备？", titles)
        for gap in gaps:
            self.assertTrue(gap["name"].endswith("？"))
            self.assertLessEqual(len(gap["name"]), 32)
            self.assertNotIn(gap["evidence_sentence"], gap["name"])
            self.assertTrue(gap["summary"])
            self.assertLessEqual(len(gap["summary"]), 64)

    def test_boilerplate_and_missing_future_plan_are_not_gaps(self) -> None:
        docs = _docs(
            Document(id="d1", title="套话一", abstract="本研究为后续研发提供了理论参考。"),
            Document(id="d2", title="套话二", abstract="作者未提及未来计划。具体的后续实验研究计划未提及。"),
        )
        gaps = algorithms.find_gaps(docs, algorithms.cluster_abstracts(docs, 2), {})
        self.assertEqual(gaps, [])

    def test_future_work_without_concrete_need_is_skipped(self) -> None:
        docs = _docs(
            Document(id="d1", title="综述一", abstract="未来值得持续关注。后续研究有望推动领域发展。"),
            Document(id="d2", title="综述二", abstract="本文认为该方向具有重要意义。"),
        )
        self.assertEqual(algorithms.find_gaps(docs, algorithms.cluster_abstracts(docs, 2), {}), [])

    def test_evidence_quotes_are_deduped_and_keep_title_and_locator(self) -> None:
        docs = _docs(
            Document(id="d1", title="题目一", abstract="现有织物的水洗耐久性存在局限，尚未解决电阻漂移问题。"),
            Document(id="d2", title="题目二", abstract="柔性基底仍难以规模化制备，工艺稳定性面临挑战。"),
        )
        reports = {
            "d1": {
                "evidence": [
                    {"field": "limitations", "quote": "水洗后电阻漂移尚未解决", "page": 3},
                    {"field": "limitations", "quote": "水洗后 电阻漂移尚未解决", "page": 3},
                    {"field": "results", "quote": "电阻漂移超过 20%", "page": 4},
                ],
            },
            "d2": {"evidence": [{"field": "results", "quote": "规模化制备良率达到 85%", "page": 6}]},
        }
        gaps = algorithms.find_gaps(docs, algorithms.cluster_abstracts(docs, 2), reports)
        self.assertTrue(gaps)
        source = next(gap for gap in gaps if gap["source_doc_id"] == "d1")
        quotes = [item["quote"].replace(" ", "") for item in source["support_evidence"]]
        self.assertEqual(len(quotes), len(set(quotes)))
        self.assertFalse(any("电阻漂移超过" in quote for quote in quotes))
        paged = [item for item in source["support_evidence"] if item["page"] == 3]
        self.assertEqual(len(paged), 1)
        self.assertIn("第3页", paged[0]["locator"])
        self.assertEqual(paged[0]["title"], "题目一")
        self.assertTrue(all(item["title"] and item["locator"] for item in source["support_evidence"]))
        self.assertEqual(source["support_evidence"][0]["locator"], "摘要")
        self.assertTrue(source["counter_evidence"])
        self.assertEqual(source["counter_evidence"][0]["title"], "题目二")
        self.assertIn("第6页", source["counter_evidence"][0]["locator"])

    def test_evidence_level_counts_distinct_documents(self) -> None:
        docs = _docs(
            Document(id="d1", title="题目一", abstract="现有织物的水洗耐久性存在局限。"),
            Document(id="d2", title="题目二", abstract="该材料的耐洗性仍是挑战。"),
        )
        reports = {
            "d1": {"evidence": [
                {"field": "limitations", "quote": f"局限摘录{i}号内容", "page": i}
                for i in range(1, 4)
            ]},
        }
        gaps = algorithms.find_gaps(docs, algorithms.cluster_abstracts(docs, 2), reports)
        source = next(gap for gap in gaps if gap["source_doc_id"] == "d1")
        self.assertEqual(source["evidence_level"], "低")


class GapCardsApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-gaps-cards-"))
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

    def test_zero_candidates_allowed_when_evidence_insufficient(self) -> None:
        for doc in (
            Document(id="n1", title="套话一", year=2024,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="本研究为后续研发提供了理论参考。作者未提及未来计划。"),
            Document(id="n2", title="套话二", year=2025,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="该结果具有重要参考价值，未提及具体未来研究计划。"),
        ):
            store.save_paper(doc)
        response = self.client.post("/api/gaps/analyze", json={"doc_ids": ["n1", "n2"]})
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["count"], 0)
        self.assertEqual(payload["gaps"], [])

    def test_candidates_persist_question_title_and_summary(self) -> None:
        for doc in (
            Document(id="d1", title="导电纱线水洗耐久性", year=2024,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="现有织物应变传感器的水洗耐久性存在局限，尚未解决电阻漂移问题。"),
            Document(id="d2", title="柔性基底规模化制备", year=2025,
                     parse_status="成功", pdf_path="pdfs/demo.pdf",
                     abstract="柔性基底的规模化制备仍是挑战，未来工作需要关注标准化测试。"),
        ):
            store.save_paper(doc)
        response = self.client.post("/api/gaps/analyze", json={"doc_ids": ["d1", "d2"]})
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["count"], 2)
        for gap in payload["gaps"]:
            self.assertTrue(gap["name"].endswith("？"))
            self.assertTrue(gap["summary"])
            self.assertTrue(gap["support_evidence"])
        saved = self.client.get("/api/gaps").json()
        stored = {gap["id"]: gap for gap in saved}
        for gap in payload["gaps"]:
            self.assertEqual(stored[gap["id"]]["summary"], gap["summary"])
            self.assertEqual(stored[gap["id"]]["name"], gap["name"])


if __name__ == "__main__":
    unittest.main()
