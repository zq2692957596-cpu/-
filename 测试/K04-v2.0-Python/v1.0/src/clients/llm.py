"""大模型客户端：OpenAI 兼容接口（默认通义千问 Qwen Plus），含授权闸门与预算控制。"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import requests

from ..config import Settings
from ..db import Database
from ..utils import now_iso, parse_json_loose
from .mock_data import MOCK_COMPARISON, MOCK_GAPS, MOCK_INTERPRETATION, MOCK_REVIEW


class LLMError(RuntimeError):
    """模型调用失败。"""


class ConsentRequired(LLMError):
    """未取得用户授权，禁止向外部服务发送论文内容。"""


class BudgetExceeded(LLMError):
    """预算不足，停止新的 AI 调用。"""


@dataclass
class LLMResponse:
    content: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    cost: float
    mocked: bool
    started_at: str


class LLMClient:
    def __init__(self, settings: Settings, db: Optional[Database] = None):
        self.settings = settings
        self.db = db

    def available(self) -> bool:
        return self.settings.llm_mock or bool(self.settings.llm_api_key)

    def complete(
        self,
        prompt: str,
        system: str = "你是一名严谨的科研助手。只依据给定材料回答，缺失信息标记为未提及，不得编造。",
        *,
        task: str = "general",
        json_mode: bool = True,
        consent: bool = False,
        user_anon: str = "anonymous",
    ) -> LLMResponse:
        started = now_iso()
        if self.settings.ai_consent_required and not consent:
            raise ConsentRequired("首次向外部 AI 服务发送论文内容前，必须取得用户授权。")
        if not self.available():
            raise LLMError("未配置 LLM_API_KEY，且未启用 LLM_MOCK；将使用本地规则降级模式。")

        if self.settings.llm_mock:
            content = self._mock_content(task)
            return LLMResponse(content, "mock", len(prompt) // 2, 256, 0.0, True, started)

        estimated_tokens = self.settings.llm_max_tokens
        estimated_cost = estimated_tokens * self.settings.ai_cost_per_1k_tokens / 1000
        if self.db and not self.db.reserve_with_limit(estimated_cost, self.settings.ai_budget_cny):
            raise BudgetExceeded(
                f"AI 预算不足：上限 {self.settings.ai_budget_cny} 元，本次预计 {estimated_cost:.4f} 元。"
            )

        endpoint = f"{self.settings.llm_base_url.rstrip('/')}/chat/completions"
        body: Dict[str, Any] = {
            "model": self.settings.llm_model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
            "temperature": self.settings.llm_temperature,
            "max_tokens": self.settings.llm_max_tokens,
        }
        if json_mode:
            body["response_format"] = {"type": "json_object"}

        headers = {
            "Authorization": f"Bearer {self.settings.llm_api_key}",
            "Content-Type": "application/json",
        }

        last_error: Optional[Exception] = None
        for attempt in range(3):
            try:
                response = requests.post(
                    endpoint, json=body, headers=headers, timeout=self.settings.llm_timeout
                )
                if response.status_code in {429, 500, 502, 503, 504} and attempt < 2:
                    time.sleep(2 ** attempt)
                    last_error = LLMError(f"临时错误 {response.status_code}")
                    continue
                if response.status_code >= 400:
                    raise LLMError(f"模型接口返回 {response.status_code}：{response.text[:300]}")
                payload = response.json()
                content = payload["choices"][0]["message"]["content"]
                usage = payload.get("usage", {})
                prompt_tokens = int(usage.get("prompt_tokens", 0))
                completion_tokens = int(usage.get("completion_tokens", 0))
                cost = (prompt_tokens + completion_tokens) * self.settings.ai_cost_per_1k_tokens / 1000
                if self.db:
                    self.db.settle_budget(estimated_cost, cost)
                    self.db.log_event("AI调用", user_anon, "成功", started, cost=cost)
                return LLMResponse(content, self.settings.llm_model, prompt_tokens,
                                   completion_tokens, cost, False, started)
            except requests.RequestException as exc:
                last_error = exc
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                break

        if self.db:
            self.db.settle_budget(estimated_cost, 0.0)
            self.db.log_event("AI调用", user_anon, "失败", started,
                              error=str(last_error or "未知错误"))
        raise LLMError(f"模型调用失败：{last_error}")

    def complete_json(self, prompt: str, *, task: str = "general", **kwargs: Any) -> Any:
        response = self.complete(prompt, task=task, json_mode=True, **kwargs)
        try:
            return parse_json_loose(response.content)
        except (ValueError, json.JSONDecodeError) as exc:
            raise LLMError(f"模型输出无法解析为 JSON：{exc}") from exc

    @staticmethod
    def _mock_content(task: str) -> str:
        if task == "gaps":
            return json.dumps(MOCK_GAPS, ensure_ascii=False)
        if task == "review":
            return json.dumps(MOCK_REVIEW, ensure_ascii=False)
        if task == "comparison":
            return json.dumps(MOCK_COMPARISON, ensure_ascii=False)
        return json.dumps(MOCK_INTERPRETATION, ensure_ascii=False)
