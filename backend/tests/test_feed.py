"""纺织研究动态离线测试：抓取去重、缓存刷新合并、要点生成与接口映射。

全部使用临时数据库，不访问真实 OpenAlex / DeepSeek。
"""
from __future__ import annotations

import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import app as app_module, feed, papers, store


def _result(external_id: str, doi: str, title: str, published_at: str,
            abstract: str = "关于柔性传感纺织的摘要", journal: str = "Textiles") -> dict:
    return {
        "external_id": external_id, "title": title, "authors": ["A", "B"],
        "year": int(published_at[:4]) if published_at else None,
        "published_at": published_at, "journal": journal, "doi": doi,
        "abstract": abstract, "keywords": [], "pdf_url": "",
        "landing_url": f"https://doi.org/{doi}" if doi else "",
        "open_access": False, "provider": "OpenAlex",
    }


class FeedTestBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = Path(tempfile.mkdtemp(prefix="k04-feed-"))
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
            connection.execute("DELETE FROM meta")
        feed._refresh_state.clear()
        papers.ensure_dir()
        self.client = TestClient(app_module.app)

    def tearDown(self) -> None:
        # 等待可能被触发的后台刷新线程结束，避免它逃出补丁与临时库作用域
        current = threading.current_thread()
        for state in list(feed._refresh_state.values()):
            if state["thread"] is not current and state["thread"].is_alive():
                state["thread"].join(timeout=15)
        feed._refresh_state.clear()


class FetchTopicTest(FeedTestBase):
    def test_dedup_sort_and_limit(self) -> None:
        rows = [
            _result("w1", "10.1/aaa", "旧论文", "2026-08-01"),
            _result("w2", "10.1/bbb", "新论文", "2026-09-01"),
            _result("w3", "10.1/bbb", "重复 DOI 的论文", "2026-07-01"),
            _result("w4", "", "无 DOI 论文", "2026-09-02"),
        ]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            items = feed._fetch_topic_items("smart")
        self.assertEqual([item["title"] for item in items], ["无 DOI 论文", "新论文", "旧论文"])

    def test_flexo_keeps_textile_related_only(self) -> None:
        rows = [
            _result("w1", "10.1/aaa", "Flexible electronics on fabric", "2026-09-01"),
            _result("w2", "10.1/bbb", "Flexible electronics on silicon", "2026-09-02",
                    abstract="electronics on rigid substrate"),
            _result("w3", "10.1/ccc", "Wearable strain yarn", "2026-09-03", abstract=""),
        ]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            items = feed._fetch_topic_items("flexo")
        self.assertEqual([item["title"] for item in items],
                         ["Wearable strain yarn", "Flexible electronics on fabric"])

    def test_unknown_topic_falls_back_to_all(self) -> None:
        with patch.object(feed, "_fetch_openalex_list", return_value=[]) as mocked:
            items = feed._fetch_topic_items("no-such-topic")
        self.assertEqual(items, [])
        # 全部主题由多个查询合并而来
        self.assertGreaterEqual(mocked.call_count, 2)


class GetFeedTest(FeedTestBase):
    def test_first_load_fetches_and_second_uses_cache(self) -> None:
        rows = [_result("w1", "10.1/aaa", "第一篇", "2026-09-01")]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows) as mocked:
            first = feed.get_feed("smart")
            second = feed.get_feed("smart")
        self.assertEqual(mocked.call_count, 1)
        self.assertEqual(len(first["items"]), 1)
        self.assertFalse(first["refreshing"])
        self.assertEqual(first["updated_at"], second["updated_at"])
        self.assertEqual(first["total"], second["total"])

    def test_items_carry_library_status_and_placeholder_fields(self) -> None:
        rows = [_result("w1", "10.1/aaa", "已入库论文", "2026-09-01")]
        store.save_paper(store.Document(id="d1", title="已入库论文", doi="10.1/aaa"))
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            payload = feed.get_feed("smart")
        item = payload["items"][0]
        self.assertTrue(item["in_library"])
        self.assertEqual(item["doc_id"], "d1")
        self.assertEqual(item["key"], "doi:10.1/aaa")
        self.assertEqual(item["image_url"], "")

    def test_stale_cache_triggers_background_refresh(self) -> None:
        rows = [_result("w1", "10.1/aaa", "缓存里的论文", "2026-09-01")]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            feed.get_feed("smart")
        store.set_meta(feed._updated_key("smart"), "2020-01-01T00:00:00")
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            payload = feed.get_feed("smart")
            self.assertTrue(payload["refreshing"])
            self.assertEqual(payload["updated_at"], "2020-01-01T00:00:00")  # 先返回缓存
            # 在补丁与临时库仍生效时等待后台线程结束，避免泄漏到真实数据库
            thread = feed._refresh_state.get("smart", {}).get("thread")
            if thread:
                thread.join(timeout=15)


class RefreshMergeTest(FeedTestBase):
    def test_refresh_reports_added_and_already_latest(self) -> None:
        rows = [_result("w1", "10.1/aaa", "论文一", "2026-09-01")]
        with patch.object(feed, "_fetch_topic_items", return_value=rows):
            first = feed.refresh_for_request("smart")
        self.assertTrue(first["updated"])
        self.assertEqual(first["added"], 1)
        with patch.object(feed, "_fetch_topic_items", return_value=rows):
            second = feed.refresh_for_request("smart")
        self.assertFalse(second["updated"])
        self.assertEqual(second["added"], 0)

    def test_concurrent_refresh_shares_one_fetch(self) -> None:
        calls = []

        def slow_fetch(topic: str) -> list:
            calls.append(topic)
            time.sleep(0.8)  # 让并发请求在此期间到达并等待共享结果
            return [_result("w1", "10.1/aaa", "论文一", "2026-09-01")]

        with patch.object(feed, "_fetch_topic_items", side_effect=slow_fetch):
            worker = threading.Thread(target=lambda: feed.refresh_for_request("smart"))
            worker.start()
            time.sleep(0.2)  # 等 worker 先进入运行状态
            joined = feed.refresh_for_request("smart")
            worker.join(timeout=10)
        self.assertEqual(len(calls), 1)
        self.assertEqual(joined["added"], 1)


class GraphicalAbstractTest(FeedTestBase):
    def test_verified_doi_enters_feed_cache_and_api(self) -> None:
        rows = [_result("w1", "10.3390/textiles6040137",
                        "Functionalization of aramid fibers and fabrics", "2026-11-01")]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            payload = feed.get_feed("smart")
        item = payload["items"][0]
        self.assertIn("/api/feed/graphical-abstract?doi=10.3390%2Ftextiles6040137", item["image_url"])
        self.assertEqual(item["image_source"], "MDPI · Graphical Abstract")
        self.assertEqual(item["image_source_url"], "https://www.mdpi.com/2673-7248/6/4/137")
        self.assertEqual(item["image_license"], "CC BY 4.0")
        cached = feed._meta_json(feed._cache_key("smart"), [])
        self.assertTrue(cached[0]["image_url"])
        self.assertTrue(cached[0]["image_source_url"])

    def test_unverified_doi_stays_placeholder(self) -> None:
        rows = [_result("w1", "10.1007/s12221-026-01639-7", "Sport fabrics", "2026-12-10")]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            payload = feed.get_feed("smart")
        item = payload["items"][0]
        self.assertEqual(item["image_url"], "")
        self.assertEqual(item["image_source"], "")

    def test_image_endpoint_serves_allowlisted_bytes(self) -> None:
        image = (b"\xff\xd8\xff\xe0" + b"graphic-abstract-bytes")
        with patch.object(feed, "fetch_graphical_image", return_value=(image, "image/jpeg")):
            response = self.client.get("/api/feed/graphical-abstract",
                                       params={"doi": "10.3390/textiles6040137"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "image/jpeg")
        self.assertEqual(response.content, image)

    def test_image_endpoint_rejects_unknown_doi(self) -> None:
        response = self.client.get("/api/feed/graphical-abstract", params={"doi": "10.1/unknown"})
        self.assertEqual(response.status_code, 404)
        self.assertIn("没有已核验", response.json()["detail"])


class TakeawayTest(FeedTestBase):
    def _seed(self, abstract: str = "") -> None:
        rows = [_result("w1", "10.1/aaa", "智能纺织传感器论文", "2026-09-01", abstract=abstract)]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            feed.get_feed("smart")

    def test_no_abstract_returns_placeholder(self) -> None:
        self._seed(abstract="")
        outcome = feed.get_takeaway("smart", "doi:10.1/aaa")
        self.assertEqual(outcome["takeaway"], "暂无摘要")
        self.assertEqual(outcome["state"], "no_abstract")

    def test_cached_takeaway_short_circuits(self) -> None:
        self._seed("有摘要")
        import json as json_module
        store.set_meta(feed.TAKEAWAYS_KEY, json_module.dumps({"doi:10.1/aaa": "缓存里的要点"}))
        with patch.object(feed.ai, "chat") as mocked_chat:
            outcome = feed.get_takeaway("smart", "doi:10.1/aaa")
        self.assertEqual(outcome["takeaway"], "缓存里的要点")
        self.assertEqual(outcome["state"], "cached")
        mocked_chat.assert_not_called()

    def test_generation_failure_does_not_raise(self) -> None:
        self._seed("有摘要")
        with patch.object(feed.ai, "status", return_value={"configured": True}), \
             patch.object(feed.ai, "chat", side_effect=feed.ai.AICallError("接口失败")):
            outcome = feed.get_takeaway("smart", "doi:10.1/aaa")
        self.assertEqual(outcome["takeaway"], "")
        self.assertEqual(outcome["state"], "ai_error")

    def test_generated_takeaway_is_cached(self) -> None:
        self._seed("有摘要")
        with patch.object(feed.ai, "status", return_value={"configured": True}), \
             patch.object(feed.ai, "chat",
                          return_value=feed.ai.ChatResult(content='"一句要点"', model="m",
                                                          prompt_tokens=1, completion_tokens=1)) as mocked:
            outcome = feed.get_takeaway("smart", "doi:10.1/aaa")
            again = feed.get_takeaway("smart", "doi:10.1/aaa")
        self.assertEqual(outcome["takeaway"], "一句要点")
        self.assertEqual(outcome["state"], "generated")
        self.assertEqual(again["state"], "cached")
        mocked.assert_called_once()

    def test_unknown_key(self) -> None:
        self._seed("有摘要")
        outcome = feed.get_takeaway("smart", "doi:10.9/none")
        self.assertEqual(outcome["state"], "not_found")


class FeedApiTest(FeedTestBase):
    def test_get_feed_endpoint_shape(self) -> None:
        rows = [_result("w1", "10.1/aaa", "论文一", "2026-09-01")]
        with patch.object(feed, "_fetch_openalex_list", return_value=rows):
            response = self.client.get("/api/feed", params={"topic": "smart"})
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["topic"], "smart")
        self.assertEqual(payload["total"], 1)
        self.assertIn("updated_at", payload)

    def test_takeaway_requires_key(self) -> None:
        self.assertEqual(self.client.get("/api/feed/takeaway").status_code, 400)

    def test_refresh_endpoint_reports_result(self) -> None:
        rows = [_result("w1", "10.1/aaa", "论文一", "2026-09-01")]
        with patch.object(feed, "_fetch_topic_items", return_value=rows):
            response = self.client.post("/api/feed/refresh", json={"topic": "smart"})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["updated"])


if __name__ == "__main__":
    unittest.main()
