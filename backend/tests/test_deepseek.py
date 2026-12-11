"""DeepSeek 接入的离线单测：Provider 优先级、状态展示、Mock 端到端。

全部离线运行：请求层用本地 HTTP 服务模拟 DeepSeek 的 Chat Completions 接口，
不访问真实 https://api.deepseek.com，也不读取本机真实 .env（AI_ENV_FILE=""）。
"""
from __future__ import annotations

import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Dict, List
from unittest.mock import patch

from backend import ai


def _env(**overrides: str) -> Dict[str, str]:
    base = {
        "AI_ENV_FILE": "", "AI_PROVIDER": "",
        "DEEPSEEK_API_KEY": "", "DEEPSEEK_MODEL": "", "DEEPSEEK_BASE_URL": "",
        "DEEPSEEK_MODEL_HIGH": "", "DEEPSEEK_TIMEOUT": "",
        "DEEPSEEK_MAX_TOKENS": "", "DEEPSEEK_TEMPERATURE": "",
        "OPENAI_API_KEY": "", "OPENAI_MODEL": "", "OPENAI_BASE_URL": "",
        "LLM_API_KEY": "", "LLM_MODEL": "", "LLM_BASE_URL": "",
    }
    base.update(overrides)
    return base


class ProviderConfigTest(unittest.TestCase):
    def tearDown(self) -> None:
        ai.reload_config()

    def test_deepseek_is_default_provider(self) -> None:
        with patch.dict(os.environ, _env(), clear=False):
            ai.reload_config()
            config = ai.load_config()
        self.assertEqual(config.provider_key, "deepseek")
        self.assertEqual(config.provider, "deepseek")
        self.assertEqual(config.provider_label, "DeepSeek")
        self.assertEqual(config.base_url, "https://api.deepseek.com")
        self.assertEqual(config.model, "deepseek-flash")
        self.assertEqual(config.key_env, "DEEPSEEK_API_KEY")

    def test_deepseek_key_selects_deepseek(self) -> None:
        with patch.dict(os.environ, _env(DEEPSEEK_API_KEY="test-key"), clear=False):
            ai.reload_config()
            config = ai.load_config()
        self.assertEqual(config.provider_key, "deepseek")
        self.assertTrue(config.configured)

    def test_other_provider_value_falls_back_to_deepseek(self) -> None:
        with patch.dict(os.environ, _env(AI_PROVIDER="openai", DEEPSEEK_API_KEY="dk"), clear=False):
            ai.reload_config()
            config = ai.load_config()
        self.assertEqual(config.provider_key, "deepseek")
        self.assertEqual(config.key_env, "DEEPSEEK_API_KEY")
        self.assertTrue(config.configured)

    def test_openai_key_is_not_used(self) -> None:
        with patch.dict(os.environ, _env(OPENAI_API_KEY="ok", OPENAI_MODEL="gpt-test"), clear=False):
            ai.reload_config()
            config = ai.load_config()
            state = ai.status()
        self.assertEqual(config.provider_key, "deepseek")
        self.assertEqual(config.base_url, "https://api.deepseek.com")
        self.assertFalse(state["configured"])
        self.assertIn("DEEPSEEK_API_KEY", state["missing"])

    def test_high_model_is_optional(self) -> None:
        with patch.dict(os.environ, _env(DEEPSEEK_API_KEY="k"), clear=False):
            ai.reload_config()
            self.assertEqual(ai.load_config().model_high, "")
        with patch.dict(os.environ, _env(DEEPSEEK_API_KEY="k", DEEPSEEK_MODEL_HIGH="deepseek-v4-pro"), clear=False):
            ai.reload_config()
            self.assertEqual(ai.load_config().model_high, "deepseek-v4-pro")

    def test_unconfigured_status_points_at_deepseek_key(self) -> None:
        with patch.dict(os.environ, _env(), clear=False):
            ai.reload_config()
            state = ai.status()
        self.assertFalse(state["configured"])
        self.assertEqual(state["provider_key"], "deepseek")
        self.assertEqual(state["provider"], "DeepSeek")
        self.assertEqual(state["model"], "deepseek-flash")
        self.assertEqual(state["missing"], ["DEEPSEEK_API_KEY"])
        self.assertEqual(state["key_env"], "DEEPSEEK_API_KEY")
        self.assertIn("DEEPSEEK_API_KEY", state["note"])

    def test_status_hides_key_and_reports_models(self) -> None:
        with patch.dict(os.environ, _env(DEEPSEEK_API_KEY="sk-should-not-leak",
                                         DEEPSEEK_MODEL_HIGH="deepseek-v4-pro"), clear=False):
            ai.reload_config()
            payload = json.dumps(ai.status(), ensure_ascii=False)
        self.assertIn('"configured": true', payload)
        self.assertIn("deepseek-v4-pro", payload)
        self.assertNotIn("sk-should-not-leak", payload)

    def test_chat_without_key_raises_config_error(self) -> None:
        with patch.dict(os.environ, _env(), clear=False):
            ai.reload_config()
            with self.assertRaises(ai.AIConfigError) as ctx:
                ai.chat("hi", "sys")
        self.assertIn("DEEPSEEK_API_KEY", str(ctx.exception))


class DeepSeekErrorTest(unittest.TestCase):
    def setUp(self) -> None:
        patcher = patch.dict(os.environ, _env(
            DEEPSEEK_API_KEY="test-key",
            DEEPSEEK_BASE_URL="https://api.deepseek.com",
        ), clear=False)
        patcher.start()
        self.addCleanup(patcher.stop)
        ai.reload_config()
        self.addCleanup(ai.reload_config)

    def test_balance_error_402_is_quota_not_generic_failure(self) -> None:
        class FakeResponse:
            status_code = 402
            headers: Dict[str, str] = {}
            text = '{"error":{"message":"Insufficient Balance","type":"unknown_error"}}'

            def json(self) -> Dict[str, Any]:
                return {"error": {"message": "Insufficient Balance", "type": "unknown_error"}}

        calls: List[int] = []

        def fake_post(*_args: Any, **_kwargs: Any) -> Any:
            calls.append(1)
            return FakeResponse()

        with patch.object(ai.requests, "post", fake_post):
            with self.assertRaises(ai.AIQuotaError):
                ai.chat("hi", "sys")
        self.assertEqual(len(calls), 1)

    def test_empty_content_is_an_error_not_a_success(self) -> None:
        """推理型模型的正文被 max_tokens 截空时，必须报错而不是返回空初稿。"""

        class FakeResponse:
            status_code = 200
            headers: Dict[str, str] = {}
            text = ""

            def json(self) -> Dict[str, Any]:
                return {"model": "deepseek-flash",
                        "choices": [{"message": {"content": "",
                                                 "reasoning_content": "先想一想"}}],
                        "usage": {"prompt_tokens": 30, "completion_tokens": 15}}

        with patch.object(ai.requests, "post", lambda *_a, **_k: FakeResponse()):
            with self.assertRaises(ai.AICallError) as ctx:
                ai.chat("hi", "sys")
        self.assertIn("空正文", str(ctx.exception))


class MockDeepSeekTest(unittest.TestCase):
    """用本地 HTTP 服务模拟 DeepSeek，验证三个接口的端到端行为。"""

    requests_seen: List[Dict[str, Any]] = []

    @classmethod
    def setUpClass(cls) -> None:
        seen = cls.requests_seen

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("content-length", 0))
                body = json.loads(self.rfile.read(length))
                seen.append(body)
                if (body.get("response_format") or {}).get("type") == "json_object":
                    content = json.dumps({"question": "水洗耐久性", "methods": "摘要未提及",
                                          "findings": "电阻上升", "limitations": "样本量小",
                                          "quotable": "水洗 20 次后电阻上升 12%"}, ensure_ascii=False)
                else:
                    content = "# 研究背景与问题\n\n水洗耐久性是关键限制 [1]。"
                data = json.dumps({"model": body.get("model") or "mock-model",
                                   "choices": [{"message": {"content": content}}],
                                   "usage": {"prompt_tokens": 12, "completion_tokens": 8}},
                                  ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:  # noqa: N802
                data = json.dumps({"data": [{"id": "deepseek-flash", "owned_by": "deepseek"},
                                            {"id": "deepseek-v4-pro", "owned_by": "deepseek"}]},
                                  ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_args: Any) -> None:
                pass

        cls.server = HTTPServer(("127.0.0.1", 0), Handler)
        cls.port = cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self) -> None:
        self.requests_seen.clear()
        patcher = patch.dict(os.environ, _env(
            DEEPSEEK_API_KEY="test-key",
            DEEPSEEK_BASE_URL=f"http://127.0.0.1:{self.port}",
            DEEPSEEK_MAX_TOKENS="128",
        ), clear=False)
        patcher.start()
        self.addCleanup(patcher.stop)
        ai.reload_config()
        self.addCleanup(ai.reload_config)

    def test_status_configured_without_leaking_key(self) -> None:
        state = ai.status()
        self.assertTrue(state["configured"])
        self.assertEqual(state["endpoint"], f"127.0.0.1:{self.port}")
        self.assertNotIn("test-key", json.dumps(state, ensure_ascii=False))

    def test_models_are_listed(self) -> None:
        models = ai.list_models()
        self.assertEqual([m["id"] for m in models], ["deepseek-flash", "deepseek-v4-pro"])

    def test_chat_uses_default_model(self) -> None:
        result = ai.chat("说一句话", "你是测试助手")
        self.assertIn("[1]", result.content)
        self.assertEqual(result.model, "deepseek-flash")
        self.assertEqual(self.requests_seen[0]["model"], "deepseek-flash")

    def test_review_prefers_high_model_when_configured(self) -> None:
        with patch.dict(os.environ, {"DEEPSEEK_MODEL_HIGH": "deepseek-v4-pro"}, clear=False):
            ai.reload_config()
            docs = [{"id": "d1", "title": "T1", "abstract": "水洗 20 次后电阻上升 12%",
                     "year": 2024, "journal": "J", "doi": "10.1/x"}]
            result = ai.build_review("可穿戴智能纺织品", docs, [], [])
        self.assertEqual(self.requests_seen[0]["model"], "deepseek-v4-pro")
        self.assertEqual(result["model"], "deepseek-v4-pro")
        self.assertIn("[1]", result["markdown"])
        self.assertEqual(result["citations"][0]["index"], 1)

    def test_review_falls_back_to_default_model_without_high_model(self) -> None:
        docs = [{"id": "d1", "title": "T1", "abstract": "摘要", "year": 2024,
                 "journal": "J", "doi": ""}]
        ai.build_review("研究问题", docs, [], [])
        self.assertEqual(self.requests_seen[0]["model"], "deepseek-flash")

    def test_interpret_returns_structured_fields(self) -> None:
        result = ai.interpret({"id": "d1", "title": "T1", "abstract": "水洗 20 次后电阻上升 12%"})
        self.assertEqual(result["fields"]["findings"], "电阻上升")
        self.assertEqual(result["fields"]["methods"], "摘要未提及")
        self.assertEqual(self.requests_seen[0]["model"], "deepseek-flash")
        self.assertIn("json_object", json.dumps(self.requests_seen[0]))


if __name__ == "__main__":
    unittest.main()
