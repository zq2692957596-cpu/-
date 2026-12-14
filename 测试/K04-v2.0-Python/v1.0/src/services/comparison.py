"""多篇文献比较矩阵与共识/分歧/趋势总结。"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from ..clients.llm import LLMClient, LLMError
from ..models import ComparisonMatrix, Paper, ThemeCluster
from ..utils import deduplicate, summarize_evidence, truncate

DIMENSIONS = ["研究目标", "材料体系", "方法", "实验条件", "性能指标", "结论", "局限", "未来方向"]


def _field_value(interpretation: Dict[str, Any], paper: Paper, dimension: str) -> Tuple[str, str]:
    fields = interpretation.get("fields", {}) if interpretation else {}
    value = fields.get(dimension) or paper.summary.get(dimension, "")
    if isinstance(value, list):
        value = "；".join(str(item) for item in value)
    evidence = interpretation.get("evidence", []) if interpretation else []
    matched = [item for item in evidence if item.get("field") == dimension]
    locator = matched[0].get("locator", "页码未定位") if matched else "原文证据未定位"
    return str(value or "未提及"), locator


def build_comparison(
    topic: str,
    papers: List[Paper],
    interpretations: Dict[str, Dict[str, Any]],
    clusters: List[ThemeCluster],
    llm: LLMClient,
    *,
    consent: bool = False,
    user_anon: str = "anonymous",
) -> Tuple[ComparisonMatrix, List[str]]:
    notes: List[str] = []
    if len(papers) < 2 or len({paper.paper_id for paper in papers}) < 2:
        notes.append("不足两项独立研究，仅可查看单篇解读，不生成跨研究比较。")
        return ComparisonMatrix(topic=topic, dimensions=DIMENSIONS, mode="未生成"), notes

    cells: List[Dict[str, Any]] = []
    for paper in papers:
        interpretation = interpretations.get(paper.paper_id, {})
        for dimension in DIMENSIONS:
            value, locator = _field_value(interpretation, paper, dimension)
            cells.append({
                "paper_id": paper.paper_id,
                "title": paper.title,
                "dimension": dimension,
                "value": truncate(value, 600),
                "evidence_locator": locator,
                "version": interpretation.get("version", paper.version),
            })

    limitations = deduplicate([
        str(cell["value"]) for cell in cells
        if cell["dimension"] == "局限" and cell["value"] != "未提及"
    ])
    futures = deduplicate([
        str(cell["value"]) for cell in cells
        if cell["dimension"] == "未来方向" and cell["value"] != "未提及"
    ])

    consensus: List[str] = []
    disagreements: List[str] = []
    trends: List[str] = []
    mode = "规则降级"

    summary = "\n".join(
        f"- {paper.title}: 局限={_field_value(interpretations.get(paper.paper_id, {}), paper, '局限')[0]}; "
        f"未来={_field_value(interpretations.get(paper.paper_id, {}), paper, '未来方向')[0]}"
        for paper in papers
    )
    prompt = (
        f"主题：{topic}\n以下为 {len(papers)} 篇文献的结构化要点，仅依据这些内容回答。\n{summary}\n"
        "请输出 JSON：{\"consensus\":[],\"disagreements\":[],\"trends\":[]}，"
        "每项为简短中文句子，不得引入材料之外的事实。"
    )
    try:
        result = llm.complete_json(prompt, task="comparison", consent=consent, user_anon=user_anon)
        if isinstance(result, dict):
            consensus = [str(item) for item in result.get("consensus", [])[:8]]
            disagreements = [str(item) for item in result.get("disagreements", [])[:8]]
            trends = [str(item) for item in result.get("trends", [])[:8]]
            mode = "模拟 AI 输出" if llm.settings.llm_mock else "AI 辅助"
    except LLMError as exc:
        notes.append(f"AI 总结不可用（{exc}），已使用规则降级结果。")
        consensus = [item for item in limitations if limitations.count(item) >= 2][:5]
        trends = futures[:5]
        disagreements = ["不同研究实验条件与性能指标单位不一致，未做直接排名。"]

    matrix = ComparisonMatrix(
        topic=topic,
        dimensions=DIMENSIONS,
        studies=[paper.paper_id for paper in papers],
        cells=cells,
        consensus=consensus,
        disagreements=disagreements,
        trends=trends,
        limitations=limitations,
        mode=mode,
    )
    return matrix, notes
