"""离线测试：综述素材抽取、知识库汇总与分析结果转存。"""
from __future__ import annotations

import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import auth, papers, store
from backend.analysis import config, literature_report_service
from backend.app import app
from backend.schemas import Document


class KnowledgeTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = self.enterContext(TemporaryDirectory())
        path = Path(folder)
        self.enterContext(patch.object(store, "DATA_DIR", path))
        self.enterContext(patch.object(store, "DB_PATH", path / "test.db"))
        self.enterContext(patch.object(papers, "PDF_DIR", path / "pdfs"))
        self.enterContext(patch.object(config, "DATA_DIR", path))
        self.enterContext(patch.object(config, "DB_PATH", path / "analysis.db"))
        store.init()
        self.client = self.enterContext(TestClient(app))
        store.save_paper(Document(
            id="a", title="织物传感器材料", abstract="研究织物应变传感器的水洗耐久性。",
            doi="10.1000/a", year=2024,
        ))
        literature_report_service.save_report("a", "hash", "deepseek-flash", {
            "fields": {
                "materials": "银纤维", "methods": "循环水洗", "results": "电阻上升 12%",
                "limitations": "样本量有限",
            },
            "evidence": [{"field": "results", "quote": "电阻上升 12%", "page": 2}],
            "model": "deepseek-flash",
        })

    def test_extract_correct_delete_material(self) -> None:
        created = self.client.post("/api/workspace/materials/extract", json={"ids": ["a"]})
        self.assertEqual(created.status_code, 200, created.text)
        entry = created.json()
        self.assertIn("银纤维", entry["body"])
        self.assertIn("第 2 页", entry["body"])

        corrected = self.client.patch(f"/api/workspace/materials/{entry['id']}", json={
            "title": "修订素材", "body": "人工修订后的内容", "doc_ids": ["a"], "item_ids": [],
        })
        self.assertEqual(corrected.status_code, 200, corrected.text)
        self.assertEqual(corrected.json()["title"], "修订素材")

        deleted = self.client.delete(f"/api/workspace/materials/{entry['id']}")
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertTrue(deleted.json()["deleted"])

    def test_knowledge_overview_sync_and_to_card(self) -> None:
        synced = self.client.post("/api/knowledge/sync")
        self.assertEqual(synced.status_code, 200, synced.text)
        self.assertEqual(synced.json()["created"], 1)

        card = self.client.post("/api/knowledge/to-card", json={
            "title": "研究空白卡片", "body": "尚未解决电阻漂移", "doc_ids": ["a"],
        })
        self.assertEqual(card.status_code, 200, card.text)

        overview = self.client.get("/api/knowledge/overview")
        self.assertEqual(overview.status_code, 200, overview.text)
        payload = overview.json()
        self.assertGreaterEqual(payload["materials"], 1)
        self.assertGreaterEqual(payload["cards"], 1)
        self.assertEqual(payload["reports"], 1)

        results = self.client.get("/api/knowledge/results", params={"doc_id": "a"})
        self.assertEqual(results.status_code, 200, results.text)
        self.assertTrue(results.json()["entries"])

    def test_write_endpoints_require_login_when_enforced(self) -> None:
        """开启强制登录后，知识库与工作台写接口必须拒绝匿名请求。"""
        self.enterContext(patch.dict(os.environ, {"K04_REQUIRE_LOGIN": "1"}))
        for method, path, payload in (
            ("post", "/api/knowledge/to-card", {"title": "x", "body": "y"}),
            ("post", "/api/knowledge/to-material", {"title": "x", "body": "y"}),
            ("post", "/api/knowledge/sync", None),
            ("post", "/api/workspace/entries/card", {"title": "x", "body": "y"}),
            ("post", "/api/workspace/materials/extract", {"ids": ["a"]}),
        ):
            response = self.client.request(method.upper(), path, json=payload)
            self.assertEqual(response.status_code, 401, f"{path} 未拦截匿名写请求")

        registered = self.client.post("/api/auth/register", json={
            "username": "k04tester", "password": "k04pass-123", "display_name": "测试",
        })
        self.assertEqual(registered.status_code, 200, registered.text)
        login = self.client.post("/api/auth/login", json={
            "username": "k04tester", "password": "k04pass-123",
        })
        self.assertEqual(login.status_code, 200, login.text)
        headers = {"Authorization": f"Bearer {login.json()['token']}"}

        allowed = self.client.post("/api/knowledge/to-card",
                                   json={"title": "登录卡片", "body": "正文"},
                                   headers=headers)
        self.assertEqual(allowed.status_code, 200, allowed.text)
        self.assertEqual(allowed.json()["kind"], "card")


if __name__ == "__main__":
    unittest.main()
