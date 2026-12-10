"""真实 OpenAI 接口测试。

仅在配置了 OPENAI_API_KEY 与 OPENAI_MODEL 时执行；否则整组跳过，
保证离线环境与 CI 不因缺少密钥失败。测试不打印、不记录密钥。
"""
from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from backend import ai


def _configured() -> bool:
    """只有当前 Provider 确实是 OpenAI 时才跑这组，避免拿 DeepSeek 密钥去测 OpenAI。"""
    try:
        config = ai.load_config()
    except ai.AIConfigError:
        return False
    return config.provider_key == "openai" and config.configured


@unittest.skipUnless(_configured(), "未配置 OPENAI_API_KEY / OPENAI_MODEL，跳过真实调用")
class LiveOpenAITest(unittest.TestCase):
    def test_status_is_configured_and_hides_key(self) -> None:
        state = ai.status()
        self.assertTrue(state["configured"])
        self.assertNotIn("OPENAI_API_KEY=", str(state))
        if os.environ.get("OPENAI_API_KEY"):
            self.assertNotIn(os.environ["OPENAI_API_KEY"], str(state))

    def test_models_are_listed(self) -> None:
        models = ai.list_models()
        self.assertIsInstance(models, list)
        self.assertTrue(models, "接口未返回任何模型")
        self.assertNotIn(ai.load_config().api_key, str(models))

    def test_minimal_chat_roundtrip(self) -> None:
        with patch.dict(os.environ, {"OPENAI_MAX_TOKENS": "16", "OPENAI_TEMPERATURE": "0"}, clear=False):
            ai.reload_config()
            try:
                result = ai.chat("只回复单词 pong", "你是测试助手，只回复一个单词。")
            finally:
                ai.reload_config()
        self.assertTrue(result.content.strip())
        self.assertEqual(result.model, ai.load_config().model)
        self.assertGreaterEqual(result.prompt_tokens + result.completion_tokens, 0)


if __name__ == "__main__":
    unittest.main()
