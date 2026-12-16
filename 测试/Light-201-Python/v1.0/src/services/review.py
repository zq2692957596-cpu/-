"""综述素材生成：结构化提纲、主题归纳、比较结果、研究不足与引用。"""
from __future__ import annotations

from typing import Any, Dict, List, Tuple

from ..clients.llm import LLMClient, LLMError
from ..config import Settings
from ..models import (Citation, ComparisonMatrix, GapCandidate, Paper,
                      ReviewPackage, ThemeCluster)
from ..utils import truncate

SECTIONS = ["研究现状", "主要方法", "关键结论", "趋势", "研究不足"]
OUTLINE = [
    {"number": "1", "title": "研究现状", "description": "按主题簇归纳研究脉络"},
    {"number": "2", "title": "主要方法", "description": "材料体系、制备工艺与测试方法"},
    {"number": "3", "title": "关键结论", "description": "各研究主要发现与证据"},
    {"number": "4", "title": "趋势", "description": "时间演进与新兴方向"},
    {"number": "5", "title": "研究不足与展望", "description": "证据支持的空白候选"},
    {"number": "6", "title": "参考文献", "description": "可追溯引用清单"},
]


def _cell_values(comparison: ComparisonMatrix, dimension: str) -> List[str]:
    values = []
    for cell in comparison.cells:
        if cell.get("dimension") == dimension and cell.get("value") not in ("", "未提及"):
            values.append(f"{cell.get('title', '')}: {cell['value']}")
    return values[:12]


def _template_sections(topic: str, papers: List[Paper], clusters: List[ThemeCluster],
                       comparison: ComparisonMatrix, gaps: List[GapCandidate]) -> Dict[str, str]:
    cluster_text = "；".join(f"{cluster.label}（{len(cluster.paper_ids)} 篇）" for cluster in clusters)
    return {
        "研究现状": (
            f"本素材包围绕「{topic}」纳入 {len(papers)} 篇文献，形成 {len(clusters)} 个主题簇：{cluster_text}。"
            "该段由模板根据聚类结果生成，未经过 AI 语义归纳。"
        ),
        "主要方法": "；".join(_cell_values(comparison, "方法")) or "当前文献未提取到方法信息。",
        "关键结论": "；".join(_cell_values(comparison, "结论")) or "当前文献未提取到结论信息。",
        "趋势": "；".join(comparison.trends) or "暂无足够证据归纳趋势。",
        "研究不足": "；".join(gap.question for gap in gaps) or "暂无可定位的研究不足证据。",
    }


def generate_review(
    topic: str,
    papers: List[Paper],
    clusters: List[ThemeCluster],
    comparison: ComparisonMatrix,
    gaps: List[GapCandidate],
    citations: List[Citation],
    settings: Settings,
    llm: LLMClient,
    *,
    consent: bool = False,
    user_anon: str = "anonymous",
) -> Tuple[ReviewPackage, List[str]]:
    notes: List[str] = []
    missing_abstract = [paper.title for paper in papers if not paper.abstract]
    if missing_abstract:
        notes.append(f"{len(missing_abstract)} 篇文献无摘要，相关段落证据有限。")

    package = ReviewPackage(
        topic=topic,
        outline=OUTLINE,
        citations=citations,
        gaps=gaps,
        mode="模板生成",
        warnings=notes,
    )

    citation_lines = "\n".join(
        f"{citation.key} {citation.title} ({citation.year}) {citation.journal}" for citation in citations
    )
    section_prompt = "\n".join(
        f"- {section}: " + "；".join(truncate(item, 300) for item in _cell_values(comparison, section))
        for section in ("方法", "结论")
    )
    prompt = (
        f"主题：{topic}\n文献标题：\n" +
        "\n".join(f"- {paper.title}" for paper in papers) +
        f"\n主题簇：{[cluster.label for cluster in clusters]}\n"
        f"共识：{comparison.consensus}\n分歧：{comparison.disagreements}\n"
        f"结构要点：\n{section_prompt}\n"
        f"空白候选：{[gap.question for gap in gaps]}\n"
        f"参考文献编号：\n{citation_lines}\n"
        "请输出 JSON，键为 研究现状、主要方法、关键结论、趋势、研究不足。"
        "每段中文 150-300 字，仅依据上述材料，用 [n] 标注引用，不得编造文献或数值。"
    )
    try:
        raw = llm.complete_json(prompt, task="review", consent=consent, user_anon=user_anon)
        if isinstance(raw, dict):
            generated = {key: str(raw.get(key, "")).strip() for key in SECTIONS}
            if any(generated.values()):
                package.sections = generated
                package.mode = "模拟 AI 输出" if llm.settings.llm_mock else "AI 辅助"
                return package, notes
        raise LLMError("模型输出缺少有效章节")
    except LLMError as exc:
        notes.append(f"AI 综述不可用（{exc}），已使用模板生成素材，需人工撰写与核验。")

    package.sections = _template_sections(topic, papers, clusters, comparison, gaps)
    package.warnings = notes
    return package, notes
