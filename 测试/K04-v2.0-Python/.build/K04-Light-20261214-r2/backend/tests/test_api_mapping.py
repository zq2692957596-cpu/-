"""接口层错误映射单测：确认不同模型异常对应不同 HTTP 状态。"""
from __future__ import annotations

import unittest

from backend import ai
from backend.app import _ai_http_error


class ErrorMappingTest(unittest.TestCase):
    def test_mapping_table(self) -> None:
        cases = [
            (ai.AIConfigError("缺少密钥"), 503),
            (ai.AIAuthError("密钥无效"), 502),
            (ai.AIQuotaError("余额不足"), 402),
            (ai.AIRateLimitError("限流"), 429),
            (ai.AITimeoutError("超时"), 504),
            (ai.AICallError("其他失败"), 502),
        ]
        for exc, expected in cases:
            with self.subTest(exc=type(exc).__name__):
                self.assertEqual(_ai_http_error(exc).status_code, expected)

    def test_detail_keeps_reason_without_key(self) -> None:
        error = _ai_http_error(ai.AIAuthError("HTTP 401：Incorrect API key"))
        self.assertIn("鉴权失败", error.detail)
        self.assertNotIn("Bearer", error.detail)


if __name__ == "__main__":
    unittest.main()
