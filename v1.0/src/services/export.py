"""报告导出：Markdown、Word（可选）、CSV、Obsidian 笔记。默认不覆盖已有文件。"""
from __future__ import annotations

import csv
from datetime import datetime
from pathlib import Path
from typing import List, Optional

from ..models import GapCandidate, KnowledgeCard, ReviewPackage
from .citations import render_references


class ExportError(RuntimeError):
    """导出失败。"""


def safe_write(path: Path, content: str, *, overwrite: bool = False) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    target = path
    if target.exists() and not overwrite:
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        target = path.with_name(f"{path.stem}_{stamp}{path.suffix}")
    try:
        target.write_text(content, encoding="utf-8")
    except OSError as exc:
        raise ExportError(f"写入文件失败：{exc}") from exc
    return target


def _markdown_text(review: ReviewPackage, style: str = "GB/T 7714") -> str:
    lines = [
        f"# {review.topic} — 文献综述素材包",
        "",
        f"> 生成模式：{review.mode}　生成时间：{review.generated_at}",
        "> 本文件为写作辅助素材，需人工核验后使用；未核验的空白候选不得作为结论。",
        "",
        "## 提纲",
        "",
    ]
    lines.extend(f"{item['number']}. {item['title']} — {item['description']}" for item in review.outline)
    lines.append("")
    for number, item in enumerate(review.outline, start=1):
        title = item["title"]
        if title == "参考文献":
            continue
        lines.extend([f"## {number}. {title}", "", review.sections.get(title, "（未生成）"), ""])
    lines.extend(["## 6. 参考文献", "", render_references(review.citations, style), "", "## 研究空白候选", ""])
    for gap in review.gaps:
        lines.extend([
            f"### {gap.question}",
            "",
            f"- 核验状态：{gap.human_status}",
            f"- 优先级：{gap.priority_level}（{gap.priority_score}）",
            f"- 共识强度：{gap.consensus_strength}，证据等级：{gap.evidence_level}",
            f"- 检索范围：{gap.search_scope}",
            f"- 验证建议：{gap.verification_suggestion}",
        ])
        for evidence in gap.support_evidence[:3]:
            lines.append(f"- 支持证据：{evidence.get('title', '')} {evidence.get('locator', '')} — {evidence.get('quote', '')}")
        lines.append("")
    if review.warnings:
        lines.extend(["## 提示", ""] + [f"- {warning}" for warning in review.warnings])
    return "\n".join(lines)


def export_markdown(review: ReviewPackage, output_dir: str | Path,
                    *, style: str = "GB/T 7714", overwrite: bool = False) -> Path:
    target = Path(output_dir) / "综述素材包.md"
    return safe_write(target, _markdown_text(review, style), overwrite=overwrite)


def export_docx(review: ReviewPackage, output_dir: str | Path,
                *, style: str = "GB/T 7714", overwrite: bool = False) -> Optional[Path]:
    try:
        from docx import Document
    except ImportError as exc:
        raise ExportError("未安装 python-docx，无法导出 Word；请改用 Markdown 或安装依赖。") from exc

    document = Document()
    document.add_heading(f"{review.topic} — 文献综述素材包", level=0)
    document.add_paragraph(f"生成模式：{review.mode}　生成时间：{review.generated_at}")
    document.add_heading("提纲", level=1)
    for item in review.outline:
        document.add_paragraph(f"{item['number']}. {item['title']} — {item['description']}")
    for item in review.outline:
        title = item["title"]
        document.add_heading(title, level=1)
        if title == "参考文献":
            document.add_paragraph(render_references(review.citations, style))
        else:
            document.add_paragraph(review.sections.get(title, "（未生成）"))
    document.add_heading("研究空白候选", level=1)
    for gap in review.gaps:
        document.add_heading(gap.question, level=2)
        document.add_paragraph(
            f"核验状态：{gap.human_status}；优先级：{gap.priority_level}（{gap.priority_score}）；"
            f"共识强度：{gap.consensus_strength}"
        )
        document.add_paragraph(f"验证建议：{gap.verification_suggestion}")
    target = Path(output_dir) / "综述素材包.docx"
    path = safe_write(target, "", overwrite=overwrite)
    document.save(path)
    return path


def export_gaps_csv(gaps: List[GapCandidate], output_dir: str | Path,
                    *, overwrite: bool = False) -> Path:
    target = Path(output_dir) / "研究空白候选.csv"
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and not overwrite:
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        target = target.with_name(f"{target.stem}_{stamp}{target.suffix}")
    fields = ["gap_id", "question", "type", "consensus_strength", "evidence_level",
              "priority_score", "priority_level", "human_status", "search_scope",
              "verification_suggestion"]
    with open(target, "w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        for gap in gaps:
            writer.writerow(gap.__dict__)
    return target


def export_obsidian(cards: List[KnowledgeCard], output_dir: str | Path,
                    *, overwrite: bool = False) -> List[Path]:
    paths: List[Path] = []
    for card in cards:
        content = "\n".join([
            f"# {card.title}", "",
            f"- 类型：{card.type}",
            f"- 标签：{', '.join(card.tags)}",
            f"- 来源：{card.source}",
            f"- 证据位置：{card.evidence_locator}",
            f"- 核验状态：{card.verification_status}",
            f"- 创建时间：{card.created_at}", "",
            card.content,
        ])
        paths.append(safe_write(Path(output_dir) / f"{card.card_id}.md", content, overwrite=overwrite))
    return paths
