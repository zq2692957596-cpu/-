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

    def test_package_can_start_empty_and_keep_item_order(self) -> None:
        empty = self.client.post("/api/workspace/entries/package", json={"title": "空专题", "body": "先建空专题"})
        self.assertEqual(empty.status_code, 200, empty.text)
        package = empty.json()
        self.assertEqual(package["items"], [])
        self.assertEqual(package["item_ids"], [])

        material = self.client.post("/api/knowledge/to-material", json={
            "title": "素材一", "body": "素材正文", "doc_ids": ["a"],
        }).json()
        card = self.client.post("/api/workspace/entries/card", json={
            "title": "卡片一", "body": "通俗解释", "doc_ids": ["a"], "stage": "principle",
        }).json()
        self.assertEqual(card["stage"], "principle")

        url = f"/api/workspace/entries/package/{package['id']}"
        added = self.client.put(url, json={
            "title": "空专题", "body": "补充内容", "doc_ids": [],
            "item_ids": [f"material:{material['id']}", f"card:{card['id']}"],
        })
        self.assertEqual(added.status_code, 200, added.text)
        self.assertEqual([item["kind"] for item in added.json()["items"]], ["material", "card"])

        reordered = self.client.put(url, json={
            "title": "空专题", "body": "调整顺序", "doc_ids": [],
            "item_ids": [f"card:{card['id']}", f"material:{material['id']}"],
        })
        self.assertEqual([item["kind"] for item in reordered.json()["items"]], ["card", "material"])

        removed = self.client.put(url, json={
            "title": "空专题", "body": "移除素材", "doc_ids": [], "item_ids": [f"card:{card['id']}"],
        })
        self.assertEqual(removed.status_code, 200, removed.text)
        self.assertEqual(removed.json()["item_ids"], [f"card:{card['id']}"])
        self.assertEqual([item["kind"] for item in removed.json()["items"]], ["card"])

    def test_excerpt_catalog_and_material_dedupe(self) -> None:
        catalog = self.client.get("/api/knowledge/excerpts")
        self.assertEqual(catalog.status_code, 200, catalog.text)
        items = catalog.json()["items"]
        self.assertTrue(any(item["label"] == "精读·材料体系" and "银纤维" in item["text"] for item in items))
        self.assertTrue(any(item["label"].startswith("原文证据") and item["page"] == 2 for item in items))
        keys = [items[0]["key"], items[1]["key"]]

        first = self.client.post("/api/knowledge/materials/excerpts", json={"keys": keys, "title": "我的摘录素材"})
        self.assertEqual(first.status_code, 200, first.text)
        payload = first.json()
        self.assertEqual((payload["added"], payload["skipped"]), (2, 0))
        entry = payload["entry"]
        self.assertEqual(entry["title"], "我的摘录素材")
        self.assertEqual([excerpt["key"] for excerpt in entry["excerpts"]], keys)
        self.assertEqual(entry["doc_ids"], ["a"])
        self.assertEqual(entry["sources"][0]["id"], "a")
        self.assertIn(items[0]["text"], entry["body"])

        again = self.client.post("/api/knowledge/materials/excerpts", json={"keys": keys, "title": "我的摘录素材"})
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual((again.json()["added"], again.json()["skipped"]), (0, 2))
        self.assertTrue(again.json()["duplicated"])
        self.assertEqual(again.json()["entry"]["id"], entry["id"])
        self.assertEqual(again.json()["entry"]["body"], entry["body"])
        self.assertEqual(len(self.client.get("/api/workspace/entries/material").json()), 1)

        third = self.client.post("/api/knowledge/materials/excerpts", json={"keys": [keys[0], items[2]["key"]]})
        self.assertEqual((third.json()["added"], third.json()["skipped"]), (1, 1))
        self.assertEqual(third.json()["entry"]["id"], entry["id"])
        self.assertEqual(len(third.json()["entry"]["excerpts"]), 3)
        self.assertEqual(third.json()["entry"]["body"].count(items[0]["text"]), 1)
        self.assertEqual(third.json()["entry"]["body"].count(items[2]["text"]), 1)

        # 编辑素材（旧客户端不带 excerpts 字段）时保留摘录记录，重复加入仍能去重
        edited = self.client.patch(f"/api/workspace/materials/{entry['id']}", json={
            "title": "改名素材", "body": "人工整理后的内容", "doc_ids": ["a"], "item_ids": [],
        })
        self.assertEqual(edited.status_code, 200, edited.text)
        self.assertEqual(len(edited.json()["excerpts"]), 3)
        repeat = self.client.post("/api/knowledge/materials/excerpts", json={"keys": [keys[0]]})
        self.assertEqual(repeat.json()["added"], 0)

        bad = self.client.post("/api/knowledge/materials/excerpts", json={"keys": ["not-exist"]})
        self.assertEqual(bad.status_code, 400)

    def test_sync_reports_dedupes_on_repeat(self) -> None:
        first = self.client.post("/api/knowledge/sync")
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()["created"], 1)
        self.assertGreater(first.json()["added"], 0)
        second = self.client.post("/api/knowledge/sync")
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(second.json()["created"], 0)
        self.assertEqual(second.json()["added"], 0)
        self.assertEqual(second.json()["entry"]["id"], first.json()["entry"]["id"])
        self.assertEqual(len(self.client.get("/api/workspace/entries/material").json()), 1)

    def test_delete_card_keeps_source_and_cleans_packages(self) -> None:
        card = self.client.post("/api/workspace/entries/card", json={
            "title": "卡片", "body": "通俗解释", "doc_ids": ["a"], "stage": "example",
        }).json()
        material = self.client.post("/api/knowledge/to-material", json={
            "title": "素材", "body": "正文", "doc_ids": ["a"],
        }).json()
        package = self.client.post("/api/workspace/entries/package", json={
            "title": "专题", "item_ids": [f"material:{material['id']}", f"card:{card['id']}"],
        }).json()
        deleted = self.client.delete(f"/api/workspace/entries/card/{card['id']}")
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertIn(package["id"], deleted.json()["packages_updated"])
        stored = self.client.get("/api/workspace/entries/package").json()[0]
        self.assertEqual(stored["item_ids"], [f"material:{material['id']}"])
        self.assertEqual([item["kind"] for item in stored["items"]], ["material"])
        self.assertEqual(self.client.get("/api/workspace/entries/material").json()[0]["id"], material["id"])
        self.assertIsNotNone(store.get_document("a"))

    def test_write_endpoints_require_login_when_enforced(self) -> None:
        """开启强制登录后，知识库与工作台写接口必须拒绝匿名请求。"""
        self.enterContext(patch.dict(os.environ, {"K04_REQUIRE_LOGIN": "1"}))
        for method, path, payload in (
            ("post", "/api/knowledge/to-card", {"title": "x", "body": "y"}),
            ("post", "/api/knowledge/to-material", {"title": "x", "body": "y"}),
            ("post", "/api/knowledge/sync", None),
            ("post", "/api/knowledge/materials/excerpts", {"keys": ["x"]}),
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
