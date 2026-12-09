"""智能体编排层：串联检索、解析、聚类、对比、空白发现、综述与导出。"""
from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .clients.llm import LLMClient, LLMError
from .clients.openalex import OpenAlexClient, RetrievalError
from .clients.pdf import PDFParseError, ParsedPDF, parse_pdf
from .config import Settings
from .db import Database
from .models import (ComparisonMatrix, GapCandidate, Paper, ReviewPackage,
                     SearchQuery, TaskRecord, ThemeCluster)
from .services.citations import build_citations
from .services.comparison import build_comparison
from .services.export import ExportError, export_docx, export_gaps_csv, export_markdown
from .services.gaps import GapAnalysisResult, identify_gaps
from .services.clustering import cluster_papers
from .services.retrieval import deduplicate_papers, rank_papers, screen_topic
from .services.review import generate_review
from .utils import clamp, now_iso, safe_filename, sha256_file, to_dict


@dataclass
class PipelineProgress:
    step: str
    done: int
    total: int
    message: str
    status: str = "处理中"


class TextileLiteratureAgent:
    def __init__(self, settings: Settings, db: Optional[Database] = None):
        self.settings = settings
        self.db = db or Database(settings.db_path)
        self.openalex = OpenAlexClient(settings)
        self.llm = LLMClient(settings, self.db)

    # ---------- 任务与日志 ----------
    def _start_task(self, module: str, user_id: str = "") -> str:
        task_id = uuid.uuid4().hex
        if self.db:
            self.db.create_task(TaskRecord(task_id=task_id, module=module, user_id=user_id))
        return task_id

    def _finish_task(self, task_id: str, status: str, error: str = "") -> None:
        if self.db:
            self.db.finish_task(task_id, status, error)

    # ---------- 文献检索与导入 ----------
    def search_literature(self, query: SearchQuery, user_id: str = "") -> Tuple[List[Paper], List[str]]:
        task_id = self._start_task("F02-文献检索", user_id)
        notes: List[str] = []
        try:
            papers = self.openalex.search(query)
            if self.settings.openalex_mock:
                notes.append("当前为模拟数据（OPENALEX_MOCK=1），结果不可用于科研结论。")
            if query.boolean_note:
                notes.append(query.boolean_note)
            papers = rank_papers(papers, query.topic, self.settings)
            papers, duplicate_notes = deduplicate_papers(papers)
            notes.extend(f"{item['title']}：{item['reason']}" for item in duplicate_notes)
            for paper in papers:
                label, score, basis = screen_topic(paper, query.topic, self.settings)
                paper.relevance_label = label
                paper.relevance_score = score
                paper.theme = query.topic
                paper.status = "已入库" if label == "相关" else "待确认"
                paper.tags = list(dict.fromkeys(paper.tags + [f"主题筛查:{label}"]))
                if label != "相关":
                    notes.append(f"待确认《{paper.title}》：{basis}")
                if self.db:
                    self.db.upsert_paper(paper)
            if self.db:
                self.db.save_search(to_dict(query))
            self._finish_task(task_id, "成功")
            return papers, notes
        except RetrievalError as exc:
            self._finish_task(task_id, "失败", str(exc))
            raise

    def import_pdfs(self, paths: List[str | Path], topic: str, user_id: str = "") -> Tuple[List[Paper], List[str]]:
        task_id = self._start_task("F03-PDF导入", user_id)
        notes: List[str] = []
        papers: List[Paper] = []
        limit = self.settings.pdf_batch_limit
        if len(paths) > limit:
            raise PDFParseError(f"单次最多上传 {limit} 篇，当前 {len(paths)} 篇。")
        for path in paths:
            try:
                parsed: ParsedPDF = parse_pdf(path, self.settings)
                first_line = next(
                    (line.strip() for page in parsed.pages
                     for line in str(page.get("text", "")).splitlines() if len(line.strip()) > 8),
                    "题名未提取，请手动补录",
                )[:300]
                paper_id = "pdf-" + parsed.file_hash[:12]
                abstract = " ".join(
                    str(page.get("text", ""))[:3000] for page in parsed.pages[:2]
                ).strip()
                paper = Paper(
                    paper_id=paper_id,
                    title=first_line,
                    abstract=abstract,
                    file_hash=parsed.file_hash,
                    pdf_path=str(path),
                    keywords=[topic] if topic else [],
                    theme=topic,
                    status="部分成功" if parsed.status == "部分成功" else "已入库",
                    tags=["本地PDF", f"解析:{parsed.status}"],
                    version="v1",
                )
                label, score, basis = screen_topic(paper, topic, self.settings)
                paper.relevance_label = label
                paper.relevance_score = score
                if label != "相关":
                    paper.status = "待确认"
                    notes.append(f"待确认《{paper.title}》：{basis}")
                notes.extend(f"{paper.title}：{warning}" for warning in parsed.warnings)
                if self.db:
                    self.db.upsert_paper(paper)
                papers.append(paper)
            except PDFParseError as exc:
                notes.append(f"{Path(path).name}：{exc}")
        self._finish_task(task_id, "成功" if papers else "失败", "" if papers else "全部文件解析失败")
        return papers, notes

    # ---------- 单篇解读 ----------
    def _rule_interpretation(self, paper: Paper) -> Dict[str, Any]:
        text = paper.abstract or " ".join(str(paper.summary.get(key, "")) for key in ("摘要", "结论"))
        sentences = [part.strip() for part in re.split(r"[。；;！？\n]", text) if part.strip()]
        limits = [part for part in sentences if any(key in part for key in ("局限", "不足", "缺乏", "未验证", "未解决"))]
        futures = [part for part in sentences if any(key in part for key in ("未来", "后续", "建议", "需要"))]
        fields = {
            "研究目标": paper.title,
            "材料": "未提及",
            "方法": "未提及",
            "实验条件": "未提及",
            "性能": [],
            "结论": sentences[-1] if sentences else "未提及",
            "局限": limits[:3] or ["未提及"],
            "未来方向": futures[:3] or ["未提及"],
        }
        evidence = ([{"field": "局限", "quote": item, "locator": "摘要"} for item in limits[:3]]
                    + [{"field": "未来方向", "quote": item, "locator": "摘要"} for item in futures[:3]])
        return {
            "paper_id": paper.paper_id,
            "fields": fields,
            "evidence": evidence,
            "mode": "规则降级",
            "version": paper.version,
        }

    def interpret_paper(self, paper_id: str, focus: str = "", *, consent: bool = False,
                        user_id: str = "") -> Dict[str, Any]:
        task_id = self._start_task("F04-单篇解读", user_id)
        paper = self.db.get_paper(paper_id)
        if not paper:
            self._finish_task(task_id, "失败", "文献不存在")
            raise ValueError("文献不存在，无法解读。")
        cached = self.db.get_interpretation(paper_id)
        if cached:
            self._finish_task(task_id, "成功")
            return cached

        parsed: Optional[ParsedPDF] = None
        if paper.pdf_path and Path(paper.pdf_path).exists():
            try:
                parsed = parse_pdf(paper.pdf_path, self.settings)
            except PDFParseError:
                parsed = None
        text = parsed.full_text if parsed and parsed.status != "失败" else (
            paper.abstract or " ".join(str(value) for value in paper.summary.values())
        )
        result = self._rule_interpretation(paper)
        if text and self.llm.available():
            prompt = (
                f"题名：{paper.title}\n正文或摘要（截断）：\n{text[:12000]}\n"
                f"用户关注问题：{focus or '无'}\n"
                "请输出 JSON：研究目标、材料、方法、实验条件、性能、结论、局限、未来方向；"
                "另含 evidence 数组，每项 field/quote/locator。"
                "只使用原文已有信息，缺失填 未提及/不适用/无法判断，不得编造数值。"
            )
            try:
                raw = self.llm.complete_json(prompt, task="interpretation",
                                             consent=consent, user_anon=user_id or "anonymous")
                if isinstance(raw, dict):
                    fields = {key: raw.get(key, "未提及") for key in
                              ("研究目标", "材料", "方法", "实验条件", "性能", "结论", "局限", "未来方向")}
                    evidence = []
                    for item in raw.get("evidence", []) if isinstance(raw.get("evidence", []), list) else []:
                        if isinstance(item, dict):
                            quote = str(item.get("quote", ""))
                            evidence.append({
                                "field": str(item.get("field", "")),
                                "quote": quote,
                                "locator": (parsed.locator_for(quote) if parsed and parsed.locator_for(quote) != "页码未定位"
                                            else str(item.get("locator", "页码未定位"))),
                            })
                    result = {
                        "paper_id": paper_id,
                        "fields": fields,
                        "evidence": evidence,
                        "mode": "模拟 AI 输出" if self.settings.llm_mock else "AI 辅助",
                        "version": paper.version,
                    }
            except LLMError as exc:
                result["warnings"] = [f"AI 解读不可用（{exc}），已使用规则降级结果。"]
        if self.db:
            self.db.save_interpretation(result)
        self._finish_task(task_id, "成功")
        return result

    def _interpretation_map(self, papers: List[Paper], consent: bool, user_id: str) -> Dict[str, Dict[str, Any]]:
        result: Dict[str, Dict[str, Any]] = {}
        for paper in papers:
            cached = self.db.get_interpretation(paper.paper_id)
            result[paper.paper_id] = cached or self.interpret_paper(
                paper.paper_id, consent=consent, user_id=user_id
            )
        return result

    # ---------- 聚类、对比、空白、综述 ----------
    def cluster_topic(self, topic: str, user_id: str = "") -> List[ThemeCluster]:
        task_id = self._start_task("F05-主题聚类", user_id)
        papers = [paper for paper in self.db.list_papers(theme=topic) if paper.status != "待确认"]
        clusters = cluster_papers(papers, self.settings)
        self.db.save_artifact("clusters", topic, to_dict(clusters))
        self._finish_task(task_id, "成功")
        return clusters

    def compare_papers(self, topic: str, paper_ids: List[str], *, consent: bool = False,
                       user_id: str = "") -> Tuple[ComparisonMatrix, List[str]]:
        task_id = self._start_task("F05-多篇对比", user_id)
        papers = [paper for paper in (self.db.get_paper(pid) for pid in paper_ids) if paper]
        clusters_artifact = self.db.list_artifacts("clusters", topic, limit=1)
        clusters = [ThemeCluster(**item) for item in (clusters_artifact[0]["payload"] or [])] if clusters_artifact else []
        interpretations = self._interpretation_map(papers, consent, user_id)
        matrix, notes = build_comparison(topic, papers, interpretations, clusters,
                                         self.llm, consent=consent, user_anon=user_id)
        self.db.save_artifact("comparison", topic, to_dict(matrix))
        self._finish_task(task_id, "成功" if matrix.cells else "未生成")
        return matrix, notes

    def find_gaps(self, topic: str, paper_ids: List[str], *, consent: bool = False,
                  user_id: str = "") -> GapAnalysisResult:
        task_id = self._start_task("F06-研究空白", user_id)
        papers = [paper for paper in (self.db.get_paper(pid) for pid in paper_ids) if paper]
        interpretations = self._interpretation_map(papers, consent, user_id)
        comparison_artifact = self.db.list_artifacts("comparison", topic, limit=1)
        if comparison_artifact and comparison_artifact[0]["payload"]:
            comparison = ComparisonMatrix(**comparison_artifact[0]["payload"])
        else:
            comparison = ComparisonMatrix(topic=topic)
        result = identify_gaps(topic, papers, interpretations, comparison,
                               self.settings, self.llm, consent=consent, user_anon=user_id)
        self.db.save_gaps(topic, result.candidates)
        self.db.save_artifact("gap_analysis", topic, to_dict(result))
        self._finish_task(task_id, "成功")
        return result

    def build_review(self, topic: str, paper_ids: List[str], *, style: str = "GB/T 7714",
                     consent: bool = False, user_id: str = "") -> Tuple[ReviewPackage, List[str]]:
        task_id = self._start_task("F09-综述素材", user_id)
        papers = [paper for paper in (self.db.get_paper(pid) for pid in paper_ids) if paper]
        clusters_artifact = self.db.list_artifacts("clusters", topic, limit=1)
        clusters = [ThemeCluster(**item) for item in (clusters_artifact[0]["payload"] or [])] if clusters_artifact else []
        comparison_artifact = self.db.list_artifacts("comparison", topic, limit=1)
        comparison = ComparisonMatrix(**comparison_artifact[0]["payload"]) if (
            comparison_artifact and comparison_artifact[0]["payload"]) else ComparisonMatrix(topic=topic)
        gaps = self.db.list_gaps(topic)
        citations = build_citations(papers, style)
        package, notes = generate_review(topic, papers, clusters, comparison, gaps,
                                         citations, self.settings, self.llm,
                                         consent=consent, user_anon=user_id)
        self.db.save_artifact("review", topic, to_dict(package))
        exported: List[str] = []
        output_dir = self.settings.data_dir / "exports"
        try:
            exported.append(str(export_markdown(package, output_dir, style=style)))
        except ExportError as exc:
            notes.append(str(exc))
        try:
            docx_path = export_docx(package, output_dir, style=style)
            if docx_path:
                exported.append(str(docx_path))
        except ExportError as exc:
            notes.append(str(exc))
        try:
            exported.append(str(export_gaps_csv(gaps, output_dir)))
        except ExportError as exc:
            notes.append(str(exc))
        notes.extend(f"已导出：{path}" for path in exported)
        self._finish_task(task_id, "成功")
        return package, notes
