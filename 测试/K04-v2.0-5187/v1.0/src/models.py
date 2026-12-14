"""数据结构定义。所有模型可序列化为 JSON，字段缺失时显式留空，不编造内容。"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from .utils import now_iso


@dataclass
class SearchQuery:
    topic: str = ""
    must: List[str] = field(default_factory=list)
    should: List[str] = field(default_factory=list)
    must_not: List[str] = field(default_factory=list)
    year_from: Optional[int] = None
    year_to: Optional[int] = None
    types: List[str] = field(default_factory=list)
    open_access_only: bool = False
    sort: str = "relevance"
    page_size: int = 50
    boolean_note: str = ""


@dataclass
class Paper:
    paper_id: str
    title: str
    authors: List[str] = field(default_factory=list)
    year: Optional[int] = None
    journal: str = ""
    doi: str = ""
    openalex_id: str = ""
    keywords: List[str] = field(default_factory=list)
    abstract: str = ""
    abstract_translation: str = ""
    summary: Dict[str, Any] = field(default_factory=dict)
    evidence: List[Dict[str, Any]] = field(default_factory=list)
    tags: List[str] = field(default_factory=list)
    status: str = "已入库"
    file_hash: str = ""
    pdf_path: str = ""
    source_url: str = ""
    theme: str = ""
    relevance_label: str = ""
    relevance_score: float = 0.0
    version: str = "v1"
    created_at: str = field(default_factory=now_iso)
    updated_at: str = field(default_factory=now_iso)


@dataclass
class Interpretation:
    paper_id: str
    fields: Dict[str, Any] = field(default_factory=dict)
    evidence: List[Dict[str, Any]] = field(default_factory=list)
    mode: str = "规则降级"
    version: str = "v1"
    user_revision: Dict[str, Any] = field(default_factory=dict)
    created_at: str = field(default_factory=now_iso)


@dataclass
class ThemeCluster:
    cluster_id: str
    label: str
    paper_ids: List[str] = field(default_factory=list)
    representative_papers: List[str] = field(default_factory=list)
    outlier_paper_ids: List[str] = field(default_factory=list)
    rationale: str = ""
    keyword_evidence: List[str] = field(default_factory=list)


@dataclass
class ComparisonMatrix:
    topic: str
    dimensions: List[str] = field(default_factory=list)
    studies: List[str] = field(default_factory=list)
    cells: List[Dict[str, Any]] = field(default_factory=list)
    consensus: List[str] = field(default_factory=list)
    disagreements: List[str] = field(default_factory=list)
    trends: List[str] = field(default_factory=list)
    limitations: List[str] = field(default_factory=list)
    mode: str = ""


@dataclass
class GapCandidate:
    gap_id: str
    question: str
    type: str = "系统推断"
    support_evidence: List[Dict[str, Any]] = field(default_factory=list)
    counter_evidence: List[Dict[str, Any]] = field(default_factory=list)
    search_scope: str = ""
    evidence_level: str = "低"
    consensus_strength: str = "低(1-2篇)"
    potential_value: str = ""
    verification_suggestion: str = ""
    priority_score: float = 0.0
    priority_level: str = "低"
    human_status: str = "待人工核验"
    history: List[Dict[str, Any]] = field(default_factory=list)


@dataclass
class Citation:
    key: str
    authors: List[str] = field(default_factory=list)
    year: str = ""
    title: str = ""
    journal: str = ""
    doi: str = ""
    url: str = ""
    accessed: str = ""
    volume: str = ""
    issue: str = ""
    pages: str = ""
    missing_fields: List[str] = field(default_factory=list)


@dataclass
class ReviewPackage:
    topic: str
    outline: List[Dict[str, Any]] = field(default_factory=list)
    sections: Dict[str, str] = field(default_factory=dict)
    gaps: List[GapCandidate] = field(default_factory=list)
    citations: List[Citation] = field(default_factory=list)
    mode: str = "模板生成"
    warnings: List[str] = field(default_factory=list)
    generated_at: str = field(default_factory=now_iso)


@dataclass
class KnowledgeCard:
    card_id: str
    title: str
    type: str
    content: str
    tags: List[str] = field(default_factory=list)
    source: str = ""
    evidence_locator: str = ""
    verification_status: str = "待人工核验"
    created_at: str = field(default_factory=now_iso)


@dataclass
class TaskRecord:
    task_id: str
    module: str
    status: str = "处理中"
    user_id: str = ""
    detail: str = ""
    started_at: str = field(default_factory=now_iso)
    finished_at: str = ""
    error: str = ""
