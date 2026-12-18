"""大模型接入：只对接 DeepSeek（Chat Completions 协议）。

本项目不接入 OpenAI：不依赖 OpenAI SDK，不读取 OPENAI_* 变量，也不会请求 api.openai.com。
密钥只从后端环境变量或 .env 读取，不经过前端、不写日志；任何失败都抛出分类明确的
异常，由接口层转换成可读错误，绝不返回伪造结果。

Provider 固定为 DeepSeek：AI_PROVIDER 仅为兼容旧配置保留，其它取值一律回落到 DeepSeek。
地址、模型、密钥变量都可用 DEEPSEEK_* 覆盖，旧 LLM_* 仅作兜底。
"""
from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

DEFAULT_TIMEOUT = 60
DEFAULT_MAX_TOKENS = 2000
DEFAULT_TEMPERATURE = 0.2
DEFAULT_PROVIDER = "deepseek"

# 各 Provider 的默认值与变量名；请求均走 {base_url}/chat/completions
PROVIDERS: Dict[str, Dict[str, str]] = {
    "deepseek": {
        "label": "DeepSeek",
        "base_url": "https://api.deepseek.com",
        "model": "deepseek-flash",
        "model_high": "",
        "key_env": "DEEPSEEK_API_KEY",
        "base_env": "DEEPSEEK_BASE_URL",
        "model_env": "DEEPSEEK_MODEL",
        "model_high_env": "DEEPSEEK_MODEL_HIGH",
        "timeout_env": "DEEPSEEK_TIMEOUT",
        "max_tokens_env": "DEEPSEEK_MAX_TOKENS",
        "temperature_env": "DEEPSEEK_TEMPERATURE",
    },
}

# 429 中区分“限流”与“额度/余额不足”，后者重试没有意义
QUOTA_CODES = {"insufficient_quota", "billing_hard_limit_reached", "quota_exceeded", "billing_not_active"}

REVIEW_SYSTEM = (
    "你是纺织与材料方向的科研写作助手。只使用用户给出的材料写作，"
    "材料未覆盖的内容必须写成“材料不足，待补充文献”。"
    "禁止编造文献、作者、年份、期刊、DOI、实验数据或结论。"
    "每个论断后面用 [n] 标注来源文献编号，编号只能取自给定材料。"
    "不得输出置信度百分比，也不得声称结论已被证实；候选方向须注明适用范围与不确定性。"
    "只输出 Markdown 正文，不要输出 JSON 或解释性开场白。"
)

INTERPRET_SYSTEM = (
    "你是严谨的文献解读助手。只依据给定摘要作答，摘要没有提到的信息一律写“摘要未提及”。"
    "禁止推测、补全或改写数据。输出 JSON 对象，字段为 question、methods、findings、"
    "limitations、quotable；quotable 必须是摘要中逐字出现的句子，没有则填空字符串。"
)

KEYWORD_SYSTEM = (
    "你是学术检索助手。把用户的自然语言需求整理成 3-6 个检索关键词，"
    "可包含中英文同义扩展与常见缩写。只输出 JSON 对象，字段为 keywords（字符串数组）"
    "与 explanation（一句中文说明）。禁止输出论文标题、作者、DOI、期刊或任何文献条目。"
)


class AIConfigError(RuntimeError):
    """未配置模型接口或配置值非法。"""


class AICallError(RuntimeError):
    """模型接口调用失败（基类）。"""


class AIAuthError(AICallError):
    """密钥无效或无权访问该模型。"""


class AIQuotaError(AICallError):
    """账户余额或额度不足。"""


class AIRateLimitError(AICallError):
    """触发限流，可稍后重试。"""


class AITimeoutError(AICallError):
    """请求超时。"""


@dataclass
class AIConfig:
    base_url: str
    model: str
    api_key: str
    timeout: int
    max_tokens: int
    temperature: float
    provider_key: str = DEFAULT_PROVIDER
    provider_label: str = "DeepSeek"
    model_high: str = ""
    key_env: str = "DEEPSEEK_API_KEY"
    model_env: str = "DEEPSEEK_MODEL"

    @property
    def missing(self) -> List[str]:
        missing = []
        if not self.api_key.strip():
            missing.append(self.key_env)
        if not self.model.strip():
            missing.append(self.model_env)
        return missing

    @property
    def configured(self) -> bool:
        return not self.missing

    @property
    def endpoint_host(self) -> str:
        match = re.match(r"^https?://([^/]+)", self.base_url)
        return match.group(1) if match else self.base_url

    @property
    def provider(self) -> str:
        return self.provider_key


@dataclass
class ChatResult:
    content: str
    model: str
    prompt_tokens: int
    completion_tokens: int


_ENV_CACHE: Optional[Dict[str, str]] = None


def _read_dotenv(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            values[key] = value
    return values


def _env_files() -> List[Path]:
    """默认读仓库根目录与当前目录的 .env；设置 AI_ENV_FILE 可指定或禁用（便于测试隔离）。"""
    override = os.environ.get("AI_ENV_FILE")
    if override is not None:
        return [Path(override)] if override.strip() else []
    return [Path.cwd() / ".env", Path(__file__).resolve().parent.parent / ".env"]


def _env(name: str, fallback: str = "") -> str:
    """环境变量优先，其次读取 .env。"""
    global _ENV_CACHE
    if name in os.environ and os.environ[name] != "":
        return os.environ[name]
    if _ENV_CACHE is None:
        merged: Dict[str, str] = {}
        for candidate in _env_files():
            if candidate.is_file():
                merged.update(_read_dotenv(candidate))
        _ENV_CACHE = merged
    return _ENV_CACHE.get(name, fallback)


def _first_env(names: Tuple[str, ...], fallback: str = "") -> str:
    for name in names:
        value = _env(name, "").strip()
        if value:
            return value
    return fallback


def _as_int(names: Tuple[str, ...], fallback: int) -> int:
    raw = _first_env(names, "")
    if not raw:
        return fallback
    try:
        return int(raw)
    except ValueError as exc:
        raise AIConfigError(f"{names[0]} 必须是整数，当前值无法解析") from exc


def _as_float(names: Tuple[str, ...], fallback: float) -> float:
    raw = _first_env(names, "")
    if not raw:
        return fallback
    try:
        return float(raw)
    except ValueError as exc:
        raise AIConfigError(f"{names[0]} 必须是数字，当前值无法解析") from exc


def _provider_key() -> str:
    """固定使用 DeepSeek；AI_PROVIDER 里的其它取值不再生效，避免误接到其他服务。"""
    return DEFAULT_PROVIDER


def reload_config() -> None:
    """清除 .env 缓存，配置修改后无需重启进程即可生效。"""
    global _ENV_CACHE
    _ENV_CACHE = None


def load_config() -> AIConfig:
    key = _provider_key()
    spec = PROVIDERS[key]
    high_env = spec.get("model_high_env", "")
    return AIConfig(
        base_url=_first_env((spec["base_env"], "LLM_BASE_URL"), spec["base_url"]).rstrip("/"),
        model=_first_env((spec["model_env"], "LLM_MODEL"), spec["model"]),
        api_key=_first_env((spec["key_env"], "LLM_API_KEY"), ""),
        timeout=_as_int((spec["timeout_env"], "LLM_TIMEOUT"), DEFAULT_TIMEOUT),
        max_tokens=_as_int((spec["max_tokens_env"], "LLM_MAX_TOKENS"), DEFAULT_MAX_TOKENS),
        temperature=_as_float((spec["temperature_env"], "LLM_TEMPERATURE"), DEFAULT_TEMPERATURE),
        provider_key=key,
        provider_label=spec["label"],
        model_high=_first_env((high_env,), "") if high_env else "",
        key_env=spec["key_env"],
        model_env=spec["model_env"],
    )


def status() -> Dict[str, Any]:
    config = load_config()
    if not config.api_key.strip():
        note = "请先配置 DeepSeek：未填写 DEEPSEEK_API_KEY，AI 生成不可用；文献库基础功能不受影响"
    elif not config.model.strip():
        note = f"已配置密钥但未设置 {config.model_env}；调用 /api/ai/models 查看可用模型后写入 .env"
    else:
        note = "密钥仅保存在后端 .env，不会返回给前端"
    return {
        "configured": config.configured,
        "provider": config.provider_label,
        "provider_key": config.provider_key,
        "model": config.model,
        "model_high": config.model_high,
        "endpoint": config.endpoint_host,
        "missing": config.missing,
        "key_env": config.key_env,
        "model_env": config.model_env,
        "note": note,
    }


def _error_detail(response: requests.Response) -> Tuple[str, str]:
    """从 Chat Completions 错误响应中取 code 与 message，只保留可读信息。"""
    try:
        payload = response.json()
    except ValueError:
        return "", (response.text or "")[:200]
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict):
            code = str(error.get("code") or error.get("type") or "")
            return code, str(error.get("message") or "")
    return "", (response.text or "")[:200]


def _retry_delay(response: Optional[requests.Response], attempt: int) -> float:
    if response is not None:
        raw = response.headers.get("Retry-After", "")
        try:
            seconds = float(raw)
        except (TypeError, ValueError):
            seconds = 0.0
        if seconds > 0:
            return min(seconds, 8.0)
    return float(2 ** attempt)


def _auth_headers(config: AIConfig) -> Dict[str, str]:
    return {
        "Authorization": f"Bearer {config.api_key}",
        "Content-Type": "application/json",
    }


def _response_content(payload: Dict[str, Any]) -> Any:
    """取回复正文；读不到时返回 None，与真正的空字符串区分。"""
    try:
        return payload["choices"][0]["message"].get("content")
    except (KeyError, IndexError, TypeError):
        return None


def _post(config: AIConfig, messages: List[Dict[str, str]], json_mode: bool,
          model: Optional[str] = None) -> ChatResult:
    body: Dict[str, Any] = {
        "model": (model or config.model),
        "messages": messages,
        "temperature": config.temperature,
        "max_tokens": config.max_tokens,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    url = f"{config.base_url}/chat/completions"
    # 网络/限流重试上限保持为 3（既有语义）；空正文补偿单独计数，不占用网络重试额度。
    attempts = 3
    # 推理模型（如 deepseek-flash）先输出思维链，复杂输入时思维链可上万 token，
    # 预算过小时正文被截空。空正文时直接跳到足以容纳思维链+正文的预算再重试。
    budget = config.max_tokens
    empty_retries = 0
    max_empty_retries = 2
    attempt = 0

    while attempt < attempts:
        # 大预算请求耗时更长，相应延长超时，避免补偿请求被误判为超时
        timeout = max(config.timeout, 150) if empty_retries else config.timeout
        try:
            response = requests.post(url, json=body, headers=_auth_headers(config), timeout=timeout)
        except requests.Timeout:
            if attempt < attempts - 1:
                time.sleep(_retry_delay(None, attempt))
                attempt += 1
                continue
            raise AITimeoutError(f"请求超时（{timeout} 秒）：{config.endpoint_host}") from None
        except requests.RequestException as exc:
            if attempt < attempts - 1:
                time.sleep(_retry_delay(None, attempt))
                attempt += 1
                continue
            raise AICallError(f"网络请求失败：{exc}") from exc

        if response.status_code < 400:
            content = None
            try:
                content = _response_content(response.json())
            except ValueError:
                pass
            if (content is not None and not str(content).strip()) and empty_retries < max_empty_retries:
                empty_retries += 1
                budget = 12000 if budget < 12000 else budget + 4000
                body["max_tokens"] = budget
                continue
            return _parse_chat(config, response)

        code, message = _error_detail(response)
        detail = message[:160] or code or "接口未返回错误说明"
        status_code = response.status_code

        if status_code in (401, 403):
            raise AIAuthError(f"密钥无效或无访问权限（HTTP {status_code}）：{detail}")

        # DeepSeek 用 402 表示余额不足，429 仍按限流处理
        if status_code == 402:
            raise AIQuotaError(f"账户余额或额度不足（HTTP 402）：{detail}")

        if status_code == 429:
            lowered = message.lower()
            if code in QUOTA_CODES or "quota" in lowered or "balance" in lowered:
                raise AIQuotaError(f"账户余额或额度不足（HTTP 429）：{detail}")
            if attempt < attempts - 1:
                time.sleep(_retry_delay(response, attempt))
                attempt += 1
                continue
            raise AIRateLimitError(f"请求被限流，请稍后重试（HTTP 429）：{detail}")

        if status_code >= 500:
            if attempt < attempts - 1:
                time.sleep(_retry_delay(response, attempt))
                attempt += 1
                continue
            raise AICallError(f"接口暂时不可用（HTTP {status_code}）：{detail}")

        raise AICallError(f"接口返回 {status_code}：{detail}")

    raise AICallError("模型调用失败：重试次数已用尽")


def _parse_chat(config: AIConfig, response: requests.Response) -> ChatResult:
    try:
        payload = response.json()
        content = payload["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise AICallError(f"接口响应格式不符：{exc}") from exc
    if content is None:
        raise AICallError("接口返回空内容")
    if not isinstance(content, str) or not content.strip():
        # 推理型模型会先输出 reasoning_content；max_tokens 过小时正文可能为空
        raise AICallError("接口返回空正文：可能是 max_tokens 过小、预算被推理过程耗尽，请调大 DEEPSEEK_MAX_TOKENS 后重试")
    usage = payload.get("usage") or {}
    return ChatResult(
        content=str(content),
        model=str(payload.get("model") or config.model),
        prompt_tokens=int(usage.get("prompt_tokens", 0) or 0),
        completion_tokens=int(usage.get("completion_tokens", 0) or 0),
    )


def chat(prompt: str, system: str, *, json_mode: bool = False,
         model: Optional[str] = None) -> ChatResult:
    config = load_config()
    if not config.configured:
        missing = "、".join(config.missing)
        raise AIConfigError(f"请先配置 DeepSeek：缺少 {missing}。请在仓库根目录 .env 填写 DEEPSEEK_API_KEY 后重启后端")
    return _post(config, [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
                 json_mode, model)


def list_models() -> List[Dict[str, str]]:
    """列出当前密钥可访问的模型，避免在代码里假设模型名。"""
    config = load_config()
    if not config.api_key.strip():
        raise AIConfigError("请先配置 DeepSeek：未配置 DEEPSEEK_API_KEY，无法列出模型")
    try:
        response = requests.get(
            f"{config.base_url}/models", headers=_auth_headers(config), timeout=config.timeout
        )
    except requests.Timeout:
        raise AITimeoutError(f"请求超时（{config.timeout} 秒）：{config.endpoint_host}") from None
    except requests.RequestException as exc:
        raise AICallError(f"网络请求失败：{exc}") from exc

    if response.status_code in (401, 403):
        code, message = _error_detail(response)
        raise AIAuthError(f"密钥无效或无访问权限（HTTP {response.status_code}）：{message[:160] or code}")
    if response.status_code == 429:
        code, message = _error_detail(response)
        raise AIRateLimitError(f"请求被限流，请稍后重试（HTTP 429）：{message[:160] or code}")
    if response.status_code == 402:
        code, message = _error_detail(response)
        raise AIQuotaError(f"账户余额或额度不足（HTTP 402）：{message[:160] or code}")
    if response.status_code >= 400:
        code, message = _error_detail(response)
        raise AICallError(f"接口返回 {response.status_code}：{message[:160] or code}")

    try:
        payload = response.json()
        data = payload.get("data") if isinstance(payload, dict) else None
    except ValueError as exc:
        raise AICallError(f"接口响应格式不符：{exc}") from exc
    if not isinstance(data, list):
        raise AICallError("接口响应格式不符：缺少 data 列表")

    models = [
        {"id": str(item.get("id", "")), "owned_by": str(item.get("owned_by", ""))}
        for item in data
        if isinstance(item, dict) and item.get("id")
    ]
    return sorted(models, key=lambda item: item["id"])


def _parse_json(content: str) -> Dict[str, Any]:
    text = content.strip()
    fenced = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if fenced:
        text = fenced.group(1)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            raise AICallError("模型输出不是合法 JSON")
        try:
            data = json.loads(text[start:end + 1])
        except json.JSONDecodeError as exc:
            raise AICallError(f"模型输出不是合法 JSON：{exc}") from exc
    if not isinstance(data, dict):
        raise AICallError("模型输出不是 JSON 对象")
    return data


def build_references(docs: List[Dict[str, Any]], limit: int = 20) -> List[Dict[str, Any]]:
    """按导入顺序编号，编号即正文中的 [n] 标记。"""
    references = []
    for index, doc in enumerate(docs[:limit], start=1):
        references.append({
            "index": index,
            "doc_id": doc.get("id", ""),
            "title": doc.get("title", ""),
            "year": doc.get("year"),
            "journal": doc.get("journal", ""),
            "doi": doc.get("doi", ""),
            "abstract": (doc.get("abstract") or "")[:700],
        })
    return references


def build_review_prompt(question: str, topics: List[Dict[str, Any]], gaps: List[Dict[str, Any]],
                        references: List[Dict[str, Any]]) -> str:
    lines: List[str] = [f"研究问题：{question}", ""]
    if topics:
        lines.append("已识别的主题：")
        for topic in topics[:8]:
            keywords = "、".join(topic.get("keywords", [])[:6])
            lines.append(f"- {topic.get('label', '')}（{topic.get('count', 0)} 篇；关键词：{keywords}）")
        lines.append("")
    if gaps:
        lines.append("候选研究方向（仅为待验证线索，不能作为已证实的结论引用）：")
        for gap in gaps[:10]:
            lines.append(f"- {gap.get('question', '')}（来源：{gap.get('source_title', '未标注')}）")
        lines.append("")
    lines.append("参考文献材料（编号即引用标记，只可使用这些编号）：")
    for ref in references:
        meta = "，".join(part for part in [
            f"[{ref['index']}] {ref['title']}",
            str(ref["year"]) if ref["year"] else "",
            ref["journal"],
            f"DOI {ref['doi']}" if ref["doi"] else "",
        ] if part)
        lines.append(meta)
        if ref["abstract"]:
            lines.append(f"摘要：{ref['abstract']}")
    lines += [
        "",
        "写作要求：",
        "1. 按“研究背景与问题、主题分述、研究空白、结论与下一步、参考文献”五节组织；",
        "2. 每个科学论断后用 [n] 标注来源，不得出现材料之外的编号；",
        "3. 研究空白一节只能复述上面的候选方向，并注明“候选，证据仍需进一步验证”；",
        "4. 材料不足的地方直接写明材料不足，不要补写；",
        "5. 参考文献一节按编号列出标题、年份、DOI。",
    ]
    return "\n".join(lines)


def build_review(question: str, docs: List[Dict[str, Any]], topics: List[Dict[str, Any]],
                 gaps: List[Dict[str, Any]]) -> Dict[str, Any]:
    references = build_references(docs)
    if not references:
        raise AIConfigError("没有可用的文献材料，请先导入文献")
    prompt = build_review_prompt(question, topics, gaps, references)
    # 综述是长任务：配置了高阶模型（如 deepseek-v4-pro）就用它，否则用默认模型
    config = load_config()
    result = chat(prompt, REVIEW_SYSTEM, json_mode=False, model=config.model_high or None)
    return {
        "markdown": result.content.strip(),
        "model": result.model,
        "prompt_tokens": result.prompt_tokens,
        "completion_tokens": result.completion_tokens,
        "citations": [{key: ref[key] for key in ("index", "doc_id", "title", "year", "doi")} for ref in references],
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def interpret(doc: Dict[str, Any]) -> Dict[str, Any]:
    abstract = (doc.get("abstract") or "").strip()
    if not abstract:
        raise AIConfigError("该文献没有摘要文本，无法解读")
    prompt = "\n".join([
        f"标题：{doc.get('title', '')}",
        f"年份：{doc.get('year') or '未提供'}",
        f"期刊：{doc.get('journal') or '未提供'}",
        f"关键词：{'、'.join(doc.get('keywords', [])) or '未提供'}",
        f"摘要：{abstract}",
    ])
    result = chat(prompt, INTERPRET_SYSTEM, json_mode=True)
    data = _parse_json(result.content)
    fields = ("question", "methods", "findings", "limitations", "quotable")
    return {
        "doc_id": doc.get("id", ""),
        "fields": {key: str(data.get(key) or "摘要未提及") for key in fields},
        "model": result.model,
        "prompt_tokens": result.prompt_tokens,
        "completion_tokens": result.completion_tokens,
        "generated_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
    }


def suggest_keywords(text: str, limit: int = 6) -> Dict[str, Any]:
    """把自然语言检索需求整理成关键词；只返回关键词，不生成任何文献信息。"""
    text = (text or "").strip()
    if not text:
        raise AIConfigError("请先输入检索需求")
    result = chat(f"用户检索需求：{text}", KEYWORD_SYSTEM, json_mode=True)
    data = _parse_json(result.content)
    raw = data.get("keywords") or []
    if isinstance(raw, str):
        raw = re.split(r"[,，;；\s]+", raw)
    if not isinstance(raw, list):
        raw = []
    keywords = [str(item).strip() for item in raw if str(item).strip()][:limit]
    return {
        "keywords": keywords,
        "explanation": str(data.get("explanation") or ""),
        "model": result.model,
    }
