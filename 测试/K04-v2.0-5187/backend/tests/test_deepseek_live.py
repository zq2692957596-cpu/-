"""真实 DeepSeek 接口测试。

仅在 AI_PROVIDER 解析为 deepseek 且 DEEPSEEK_API_KEY / DEEPSEEK_MODEL 齐备时执行；
否则整组跳过，保证离线环境与 CI 不因缺少密钥失败。
测试不打印、不记录密钥，只做最小调用以节省额度。
"""
from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from backend import ai


def _deepseek_ready() -> bool:
    try:
        config = ai.load_config()
    except ai.AIConfigError:
        return False
    return config.provider_key == "deepseek" and config.configured


@unittest.skipUnless(_deepseek_ready(), "未配置 DEEPSEEK_API_KEY / DEEPSEEK_MODEL，跳过真实调用")
class LiveDeepSeekTest(unittest.TestCase):
    def test_status_is_configured_and_hides_key(self) -> None:
        state = ai.status()
        self.assertTrue(state["configured"])
        self.assertEqual(state["provider_key"], "deepseek")
        self.assertNotIn(state["key_env"] + "=", str(state))
        key = ai.load_config().api_key
        if key:
            self.assertNotIn(key, str(state))

    def test_models_are_listed(self) -> None:
        models = ai.list_models()
        self.assertIsInstance(models, list)
        self.assertTrue(models, "接口未返回任何模型")
        self.assertNotIn(ai.load_config().api_key, str(models))

    def test_minimal_chat_roundtrip(self) -> None:
        # 推理型模型会先输出 reasoning_content，16 tokens 会让正文为空，这里给足预算
        with patch.dict(os.environ, {"DEEPSEEK_MAX_TOKENS": "256", "DEEPSEEK_TEMPERATURE": "0"}, clear=False):
            ai.reload_config()
            try:
                result = ai.chat("只回复单词 pong", "你是测试助手，只回复一个单词。")
            finally:
                ai.reload_config()
        self.assertTrue(result.content.strip())
        self.assertGreaterEqual(result.prompt_tokens + result.completion_tokens, 0)


if __name__ == "__main__":
    unittest.main()
