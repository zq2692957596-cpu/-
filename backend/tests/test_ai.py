"""大模型接入的离线单测：请求层用假响应或本地 mock 服务，不访问真实模型服务。"""
from __future__ import annotations

import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Dict, List, Optional
from unittest.mock import patch

from backend import ai


def _clean_env() -> Dict[str, str]:
    # AI_ENV_FILE="" 让 ai.py 不读取本机真实 .env；否则“未配置”用例会被真实密钥干扰
    return {
        "AI_ENV_FILE": "", "AI_PROVIDER": "",
        "DEEPSEEK_API_KEY": "", "DEEPSEEK_MODEL": "", "DEEPSEEK_BASE_URL": "",
        "LLM_API_KEY": "", "LLM_MODEL": "", "LLM_BASE_URL": "",
    }


class FakeResponse:
    def __init__(self, status_code: int, payload: Optional[Dict[str, Any]] = None,
                 headers: Optional[Dict[str, str]] = None, text: str = "") -> None:
        self.status_code = status_code
        self._payload = payload
        self.headers = headers or {}
        self.text = text or (json.dumps(payload, ensure_ascii=False) if payload is not None else "")

    def json(self) -> Dict[str, Any]:
        if self._payload is None:
            raise ValueError("not a json response")
        return self._payload


def _chat_payload(content: str = "ok") -> Dict[str, Any]:
    return {
        "model": "mock-model",
        "choices": [{"message": {"content": content}}],
        "usage": {"prompt_tokens": 10, "completion_tokens": 5},
    }


class ConfigTest(unittest.TestCase):
    def tearDown(self) -> None:
        ai.reload_config()

    def test_status_never_returns_key(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "DEEPSEEK_API_KEY": "sk-should-not-leak", "DEEPSEEK_MODEL": "m"}, clear=False):
            ai.reload_config()
            payload = json.dumps(ai.status(), ensure_ascii=False)
        self.assertIn('"configured": true', payload)
        self.assertNotIn("sk-should-not-leak", payload)

    def test_missing_key_is_reported(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "AI_PROVIDER": "deepseek"}, clear=False):
            ai.reload_config()
            state = ai.status()
        self.assertFalse(state["configured"])
        self.assertIn("DEEPSEEK_API_KEY", state["missing"])

    def test_default_model_is_used_when_only_key_is_set(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "DEEPSEEK_API_KEY": "k"}, clear=False):
            ai.reload_config()
            state = ai.status()
        self.assertTrue(state["configured"])
        self.assertEqual(state["model"], "deepseek-flash")

    def test_official_base_url_is_default(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "DEEPSEEK_API_KEY": "k", "DEEPSEEK_MODEL": "m"}, clear=False):
            ai.reload_config()
            config = ai.load_config()
        self.assertEqual(config.base_url, "https://api.deepseek.com")
        self.assertEqual(config.provider, "deepseek")

    def test_openai_key_is_ignored(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "OPENAI_API_KEY": "should-not-be-used",
                                     "OPENAI_MODEL": "gpt-x"}, clear=False):
            ai.reload_config()
            config = ai.load_config()
            state = ai.status()
        self.assertEqual(config.provider_key, "deepseek")
        self.assertEqual(config.key_env, "DEEPSEEK_API_KEY")
        self.assertFalse(state["configured"])

    def test_legacy_llm_variables_still_work(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "LLM_API_KEY": "k", "LLM_MODEL": "m",
                                     "LLM_BASE_URL": "https://example.test/v1"}, clear=False):
            ai.reload_config()
            config = ai.load_config()
        self.assertTrue(config.configured)
        self.assertEqual(config.model, "m")

    def test_chat_without_key_raises_config_error(self) -> None:
        with patch.dict(os.environ, _clean_env(), clear=False):
            ai.reload_config()
            with self.assertRaises(ai.AIConfigError):
                ai.chat("hi", "sys")


class ErrorHandlingTest(unittest.TestCase):
    def setUp(self) -> None:
        self.env = {**_clean_env(), "DEEPSEEK_API_KEY": "test-key", "DEEPSEEK_MODEL": "test-model"}
        patcher = patch.dict(os.environ, self.env, clear=False)
        patcher.start()
        self.addCleanup(patcher.stop)
        ai.reload_config()
        self.addCleanup(ai.reload_config)

    def test_auth_error_is_not_retried(self) -> None:
        calls: List[int] = []

        def fake_post(*_args: Any, **_kwargs: Any) -> FakeResponse:
            calls.append(1)
            return FakeResponse(401, {"error": {"code": "invalid_api_key", "message": "Incorrect API key"}})

        with patch.object(ai.requests, "post", fake_post):
            with self.assertRaises(ai.AIAuthError):
                ai.chat("hi", "sys")
        self.assertEqual(len(calls), 1)

    def test_insufficient_quota_is_not_retried(self) -> None:
        calls: List[int] = []

        def fake_post(*_args: Any, **_kwargs: Any) -> FakeResponse:
            calls.append(1)
            return FakeResponse(429, {"error": {"code": "insufficient_quota", "message": "You exceeded your current quota"}})

        with patch.object(ai.requests, "post", fake_post):
            with self.assertRaises(ai.AIQuotaError):
                ai.chat("hi", "sys")
        self.assertEqual(len(calls), 1)

    def test_rate_limit_is_retried_then_raised(self) -> None:
        calls: List[int] = []

        def fake_post(*_args: Any, **_kwargs: Any) -> FakeResponse:
            calls.append(1)
            return FakeResponse(429, {"error": {"code": "rate_limit_exceeded", "message": "Rate limit reached"}},
                                headers={"Retry-After": "0"})

        with patch.object(ai.requests, "post", fake_post), patch.object(ai.time, "sleep", lambda _s: None):
            with self.assertRaises(ai.AIRateLimitError):
                ai.chat("hi", "sys")
        self.assertEqual(len(calls), 3)

    def test_server_error_is_retried_then_succeeds(self) -> None:
        responses = [FakeResponse(500, {"error": {"message": "server error"}}), FakeResponse(200, _chat_payload("pong"))]

        def fake_post(*_args: Any, **_kwargs: Any) -> FakeResponse:
            return responses.pop(0)

        with patch.object(ai.requests, "post", fake_post), patch.object(ai.time, "sleep", lambda _s: None):
            result = ai.chat("hi", "sys")
        self.assertEqual(result.content, "pong")

    def test_timeout_raises_timeout_error(self) -> None:
        def fake_post(*_args: Any, **_kwargs: Any) -> FakeResponse:
            raise ai.requests.Timeout("timed out")

        with patch.object(ai.requests, "post", fake_post), patch.object(ai.time, "sleep", lambda _s: None):
            with self.assertRaises(ai.AITimeoutError):
                ai.chat("hi", "sys")

    def test_model_list_requires_key(self) -> None:
        with patch.dict(os.environ, {**_clean_env(), "DEEPSEEK_MODEL": "m"}, clear=False):
            ai.reload_config()
            with self.assertRaises(ai.AIConfigError):
                ai.list_models()


class ReferenceTest(unittest.TestCase):
    def test_references_are_numbered_and_capped(self) -> None:
        docs = [
            {"id": f"d{index}", "title": f"T{index}", "year": 2000 + index,
             "journal": "J", "doi": "", "abstract": "字" * 900}
            for index in range(25)
        ]
        refs = ai.build_references(docs)
        self.assertEqual(len(refs), 20)
        self.assertEqual(refs[0]["index"], 1)
        self.assertEqual(refs[-1]["index"], 20)
        self.assertEqual(len(refs[0]["abstract"]), 700)

    def test_prompt_keeps_citation_markers_and_candidate_wording(self) -> None:
        prompt = ai.build_review_prompt(
            "研究问题",
            [{"label": "主题 A", "count": 3, "keywords": ["传感", "电阻"]}],
            [{"question": "水洗后是否失效？", "source_title": "T1"}],
            [{"index": 1, "title": "T1", "year": 2024, "journal": "J", "doi": "10.1/x", "abstract": "摘要"}],
        )
        self.assertIn("[1]", prompt)
        self.assertIn("候选，证据仍需进一步验证", prompt)
        self.assertNotIn("待人工核验", prompt)
        self.assertIn("不得出现材料之外的编号", prompt)


class ParseTest(unittest.TestCase):
    def test_fenced_json_is_parsed(self) -> None:
        data = ai._parse_json('```json\n{"methods": "摘要未提及"}\n```')
        self.assertEqual(data["methods"], "摘要未提及")

    def test_plain_text_is_rejected(self) -> None:
        with self.assertRaises(ai.AICallError):
            ai._parse_json("这不是 JSON")


class InterpretTest(unittest.TestCase):
    def test_missing_abstract_is_rejected_before_calling_model(self) -> None:
        with self.assertRaises(ai.AIConfigError):
            ai.interpret({"id": "d1", "title": "无摘要", "abstract": "   "})


class MockEndpointTest(unittest.TestCase):
    """用本地 HTTP 服务模拟 DeepSeek 的 Chat Completions 接口。"""

    @classmethod
    def setUpClass(cls) -> None:
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                length = int(self.headers.get("content-length", 0))
                body = json.loads(self.rfile.read(length))
                if (body.get("response_format") or {}).get("type") == "json_object":
                    content = json.dumps({"question": "水洗耐久性", "methods": "摘要未提及",
                                          "findings": "电阻上升", "limitations": "样本量小",
                                          "quotable": "水洗 20 次后电阻上升 12%"}, ensure_ascii=False)
                else:
                    content = "# 研究背景与问题\n\n水洗耐久性是关键限制 [1]。"
                data = json.dumps({"model": "mock-model",
                                   "choices": [{"message": {"content": content}}],
                                   "usage": {"prompt_tokens": 12, "completion_tokens": 8}},
                                  ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self) -> None:  # noqa: N802
                data = json.dumps({"data": [{"id": "mock-model", "owned_by": "mock"}]}).encode("utf-8")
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
        patcher = patch.dict(os.environ, {
            **_clean_env(),
            "DEEPSEEK_API_KEY": "test-key",
            "DEEPSEEK_MODEL": "mock-model",
            "DEEPSEEK_BASE_URL": f"http://127.0.0.1:{self.port}/v1",
            "DEEPSEEK_MAX_TOKENS": "128",
        }, clear=False)
        patcher.start()
        self.addCleanup(patcher.stop)
        ai.reload_config()
        self.addCleanup(ai.reload_config)

    def test_review_against_mock_endpoint(self) -> None:
        docs = [{"id": "d1", "title": "T1", "abstract": "水洗 20 次后电阻上升 12%", "year": 2024,
                 "journal": "J", "doi": "10.1/x"}]
        result = ai.build_review("可穿戴智能纺织品", docs, [], [])
        self.assertEqual(result["model"], "mock-model")
        self.assertIn("[1]", result["markdown"])
        self.assertEqual(result["citations"][0]["index"], 1)
        self.assertEqual(result["prompt_tokens"] + result["completion_tokens"], 20)

    def test_interpret_against_mock_endpoint(self) -> None:
        result = ai.interpret({"id": "d1", "title": "T1", "abstract": "水洗 20 次后电阻上升 12%"})
        self.assertEqual(result["fields"]["findings"], "电阻上升")
        self.assertEqual(result["fields"]["methods"], "摘要未提及")

    def test_model_list_against_mock_endpoint(self) -> None:
        models = ai.list_models()
        self.assertEqual(models[0]["id"], "mock-model")


if __name__ == "__main__":
    unittest.main()
