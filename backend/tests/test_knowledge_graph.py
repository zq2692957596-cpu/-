"""离线测试：文献知识图谱的词频统计、共现连线和只读约束。"""
from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient

from backend import papers, store
from backend.analysis import config, knowledge_graph_service
from backend.analysis.database import pdf_db
from backend.app import app
from backend.schemas import Document


class KnowledgeGraphTest(unittest.TestCase):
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
        store.init()
        self.client = self.enterContext(TestClient(app))

        pdf_path = papers.ensure_dir() / "sample.pdf"
        with pymupdf.open() as pdf:
            page = pdf.new_page()
            # 分行插入：单行超出版心宽度时 PyMuPDF 会丢弃超出部分
            for index, line in enumerate([
                "A wearable strain sensor based on graphene and MXene keeps",
                "a stable resistance after repeated washing. The conductive",
                "pathway in the fabric remains intact during 30 washing cycles.",
            ]):
                page.insert_text((72, 72 + index * 16), line)
            pdf.save(pdf_path)
        for doc_id, title in (("a", "石墨烯织物传感器"), ("b", "电致发光纤维综述")):
            store.save_paper(Document(
                id=doc_id, title=title, doi=f"10.1000/{doc_id}", year=2024,
                abstract="织物传感器与可穿戴器件的电阻稳定性研究",
                keywords=["传感器", "织物"],
                pdf_name="sample.pdf",
                pdf_path=str(pdf_path.relative_to(store.DATA_DIR)).replace("\\", "/"),
            ))

    def test_graph_counts_terms_and_links_documents(self) -> None:
        graph = knowledge_graph_service.build_graph(["a", "b"])
        self.assertEqual(len(graph["papers"]), 2)
        keywords = {node["label"] for node in graph["nodes"] if node["kind"] == "keyword"}
        self.assertIn("传感器", keywords)
        self.assertIn("织物", keywords)
        self.assertIn("电阻", keywords)
        paper_nodes = [node for node in graph["nodes"] if node["kind"] == "paper"]
        self.assertEqual(len(paper_nodes), 2)
        belongs = [edge for edge in graph["edges"] if edge["type"] == "belongs"]
        self.assertTrue(belongs)
        self.assertTrue(all(edge["source"].startswith("p:") for edge in belongs))

    def test_shared_keyword_marks_multiple_documents(self) -> None:
        graph = knowledge_graph_service.build_graph(["a", "b"])
        shared = [node for node in graph["nodes"] if node["kind"] == "keyword" and node["shared"]]
        self.assertTrue(shared)
        for node in shared:
            self.assertGreaterEqual(len(node["reports"]), 2)

    def test_keyword_details_carry_count_and_source(self) -> None:
        graph = knowledge_graph_service.build_graph(["a"])
        keyword = next(node for node in graph["nodes"]
                       if node["kind"] == "keyword" and node["label"] == "传感器")
        detail = keyword["details"][0]
        self.assertGreater(detail["count"], 0)
        self.assertTrue(detail["source"])
        self.assertIn("doc_id", detail)

    def test_invalid_parameters_are_rejected(self) -> None:
        with self.assertRaises(knowledge_graph_service.KnowledgeGraphError):
            knowledge_graph_service.build_graph([])
        with self.assertRaises(knowledge_graph_service.KnowledgeGraphError):
            knowledge_graph_service.build_graph(["a"], top_n=3)
        with self.assertRaises(knowledge_graph_service.KnowledgeGraphError):
            knowledge_graph_service.build_graph(["a"], min_cooccurrence=99)
        with self.assertRaises(knowledge_graph_service.KnowledgeGraphError):
            knowledge_graph_service.build_graph(["missing-doc"])

    def test_api_endpoint_returns_graph(self) -> None:
        response = self.client.post("/api/analysis/knowledge-graph", json={"doc_ids": ["a", "b"]})
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(len(payload["papers"]), 2)
        self.assertTrue(payload["nodes"])
        self.assertIn("notice", payload)

    def test_api_endpoint_reports_bad_request(self) -> None:
        response = self.client.post("/api/analysis/knowledge-graph", json={"doc_ids": []})
        self.assertEqual(response.status_code, 400)

    def test_build_graph_does_not_call_deepseek(self) -> None:
        from backend.analysis import deepseek_service

        def fail(*args, **kwargs):  # pragma: no cover - 只在调用时触发
            raise AssertionError("知识图谱不应调用大模型")

        with patch.object(deepseek_service, "call_deepseek", fail):
            knowledge_graph_service.build_graph(["a", "b"])


if __name__ == "__main__":
    unittest.main()
