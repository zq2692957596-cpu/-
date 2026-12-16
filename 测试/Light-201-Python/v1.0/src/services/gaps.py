"""研究空白识别与优先级评估。所有候选保留证据链与人工核验状态。"""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from typing import Any, Dict, List, Tuple

from ..clients.llm import LLMClient, LLMError
from ..config import Settings
from ..models import ComparisonMatrix, GapCandidate, Paper
from ..utils import clamp, deduplicate, truncate
from ..clients.mock_data import MOCK_GAPS


@dataclass
class GapAnalysisResult:
    candidates: List[GapCandidate] = field(default_factory=list)
    notes: List[str] = field(default_factory=list)
    mode: str = "规则降级"


def _evidence_pool(papers: List[Paper], interpretations: Dict[str, Dict[str, Any]]) -> List[Dict[str, Any]]:
    pool: List[Dict[str, Any]] = []
    for paper in papers:
        interpretation = interpretations.get(paper.paper_id, {})
        fields = interpretation.get("fields", {}) or {}
        evidence = interpretation.get("evidence", []) or []
        for field_name in ("局限", "未来方向"):
            value = fields.get(field_name, "")
            chunks = value if isinstance(value, list) else [value]
            for chunk in chunks:
                if not chunk or chunk == "未提及":
                    continue
                locator = next(
                    (item.get("locator", "页码未定位") for item in evidence
                     if item.get("field") == field_name),
                    "页码未定位",
                )
                pool.append({
                    "paper_id": paper.paper_id,
                    "title": paper.title,
                    "field": field_name,
                    "quote": truncate(str(chunk), 300),
                    "locator": locator,
                    "source": "作者明确指出" if field_name == "未来方向" else "系统推断",
                    "version": interpretation.get("version", paper.version),
                })
    return pool


def _distinct_support_indices(pool: List[Dict[str, Any]], count: int = 3) -> List[int]:
    """优先选择来自不同文献的证据，避免同一篇文献被重复计为共识。"""
    seen_papers: set[str] = set()
    indices: List[int] = []
    for index, item in enumerate(pool):
        paper_id = str(item.get("paper_id", ""))
        if paper_id in seen_papers:
            continue
        seen_papers.add(paper_id)
        indices.append(index)
        if len(indices) >= count:
            break
    return indices


def _priority(support_count: int, consensus: str, potential: str, novelty: float,
              counter_count: int, weights: Dict[str, float]) -> Tuple[float, str]:
    consensus_map = {"高": 1.0, "中": 0.6, "低": 0.3}
    potential_map = {"高": 1.0, "中": 0.6, "低": 0.3}
    parts = {
        "evidence_count": min(support_count, 5) / 5,
        "consensus": consensus_map.get(consensus[0] if consensus else "低", 0.3),
        "potential_value": potential_map.get(potential[0] if potential else "低", 0.3),
        "novelty": clamp(float(novelty)),
    }
    score = clamp(sum(float(weights.get(key, 0.0)) * value for key, value in parts.items())
                  - min(0.2, 0.1 * counter_count))
    level = "高" if score >= 0.75 else ("中" if score >= 0.5 else "低")
    return round(score, 3), level


def _consensus(count: int, settings: Settings) -> str:
    thresholds = settings.extra.get("gap_analysis", {}).get("consensus_thresholds", {})
    high = int(thresholds.get("high", 5))
    medium = int(thresholds.get("medium", 3))
    if count >= high:
        return f"高({count}篇)"
    if count >= medium:
        return f"中({count}篇)"
    return f"低({count}篇)"


def identify_gaps(
    topic: str,
    papers: List[Paper],
    interpretations: Dict[str, Dict[str, Any]],
    comparison: ComparisonMatrix,
    settings: Settings,
    llm: LLMClient,
    *,
    consent: bool = False,
    user_anon: str = "anonymous",
) -> GapAnalysisResult:
    result = GapAnalysisResult()
    independent = {paper.paper_id for paper in papers}
    if len(independent) < 2:
        result.notes.append("只有一项或零项独立研究，仅提供研究线索，不生成空白候选。")
        return result

    pool = _evidence_pool(papers, interpretations)
    scope = (
        f"{topic}；纳入 {len(papers)} 篇，"
        f"年份 {min((p.year for p in papers if p.year), default='未标注')}-"
        f"{max((p.year for p in papers if p.year), default='未标注')}；"
        "来源 OpenAlex / 本地 PDF"
    )
    raw_items: List[Dict[str, Any]] = []
    mode = "规则降级"
    rule_fallback = False

    if llm.settings.llm_mock:
        raw_items = [dict(item) for item in MOCK_GAPS]
        mode = "模拟 AI 输出"
    else:
        evidence_text = "\n".join(
            f"[{index}] {item['paper_id']} | {item['field']} | {item['quote']} | {item['locator']}"
            for index, item in enumerate(pool)
        )
        prompt = (
            f"主题：{topic}\n证据（仅可引用下列编号）：\n{evidence_text}\n"
            f"比较分歧：{'；'.join(comparison.disagreements) if comparison.disagreements else '无'}\n"
            "请生成 0-5 项研究空白候选，输出 JSON 数组，每项字段："
            "question, type(作者明确指出/系统推断), support_ids(证据编号数组), "
            "counter_ids(反向证据编号数组), potential_value(高/中/低), "
            "verification_suggestion, novelty(0-1)。不得引入证据之外的事实。"
        )
        try:
            parsed = llm.complete_json(prompt, task="gaps", consent=consent, user_anon=user_anon)
            if isinstance(parsed, dict):
                parsed = parsed.get("gaps", parsed.get("candidates", []))
            if isinstance(parsed, list):
                raw_items = [item for item in parsed if isinstance(item, dict)]
                mode = "AI 辅助"
        except LLMError as exc:
            result.notes.append(f"AI 空白识别不可用（{exc}），已使用规则降级结果。")

    if not raw_items:
        rule_fallback = True
        if not pool:
            result.notes.append(
                f"当前纳入 {len(papers)} 篇文献中未找到可定位的局限或未来方向证据，"
                "仅提供研究线索：建议补充近三年文献与全文 PDF 后重新分析。"
            )
            return result
        seen_questions: set[str] = set()
        for item in pool[:8]:
            question = f"如何进一步验证：{truncate(str(item['quote']), 60)}？"
            if question in seen_questions:
                continue
            seen_questions.add(question)
            raw_items.append({
                "question": question,
                "type": "系统推断",
                "support_ids": [str(pool.index(item))],
                "potential_value": "中",
                "verification_suggestion": "补充对照实验或扩大样本后复核",
                "novelty": 0.5,
            })

    weights = settings.extra.get("gap_analysis", {}).get("priority_weights", {})
    max_candidates = int(settings.extra.get("gap_analysis", {}).get("max_candidates", 5))

    for raw in raw_items[:max_candidates]:
        question = str(raw.get("question") or "").strip()
        if not question:
            continue
        support_ids = raw.get("support_ids", [])
        if not isinstance(support_ids, list):
            support_ids = []
        if llm.settings.llm_mock and not support_ids:
            support_ids = [str(index) for index in _distinct_support_indices(pool, 3)]
        support = []
        for item_id in support_ids:
            try:
                index = int(item_id)
            except (TypeError, ValueError):
                continue
            if 0 <= index < len(pool):
                support.append(pool[index])

        counter_ids = raw.get("counter_ids", []) if isinstance(raw.get("counter_ids", []), list) else []
        counter = []
        for item_id in counter_ids:
            try:
                index = int(item_id)
            except (TypeError, ValueError):
                continue
            if 0 <= index < len(pool):
                counter.append(pool[index])

        support_papers = deduplicate([item["paper_id"] for item in support])
        if (rule_fallback or llm.settings.llm_mock) and len(support_papers) < 2 and len(pool) >= 2:
            indices = _distinct_support_indices(pool, 3)
            support = [pool[index] for index in indices]
            support_papers = deduplicate([item["paper_id"] for item in support])
        if not support_papers and pool:
            support = pool[:1]
            support_papers = [pool[0]["paper_id"]]
        consensus = _consensus(len(support_papers), settings)
        evidence_level = "高" if consensus.startswith("高") else ("中" if consensus.startswith("中") else "低")
        potential = str(raw.get("potential_value") or "中")
        score, level = _priority(
            len(support_papers), consensus, potential,
            float(raw.get("novelty", 0.5) or 0.5), len(counter), weights,
        )
        gap_type = "作者明确指出" if support and support[0].get("source") == "作者明确指出" else "系统推断"
        result.candidates.append(GapCandidate(
            gap_id="gap-" + hashlib.sha1(question.encode()).hexdigest()[:10],
            question=question,
            type=gap_type,
            support_evidence=support,
            counter_evidence=counter,
            search_scope=scope,
            evidence_level=evidence_level,
            consensus_strength=consensus,
            potential_value=potential,
            verification_suggestion=str(raw.get("verification_suggestion") or "需人工设计验证方案"),
            priority_score=score,
            priority_level=level,
            human_status="待人工核验",
        ))

    result.candidates.sort(key=lambda gap: gap.priority_score, reverse=True)
    result.mode = mode
    return result
