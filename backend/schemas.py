"""前后端统一数据模型。"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class Document(BaseModel):
    id: str
    title: str
    abstract: str = ""
    year: Optional[int] = None
    doi: str = ""
    authors: List[str] = Field(default_factory=list)
    journal: str = ""
    keywords: List[str] = Field(default_factory=list)
    source: str = "上传"
    topic_id: Optional[str] = None
    missing_fields: List[str] = Field(default_factory=list)

    # 文献库扩展字段：默认值保证旧数据与旧接口调用不受影响
    seq: Optional[int] = None
    pdf_name: str = ""
    pdf_path: str = ""
    pdf_size: int = 0
    pdf_sha1: str = ""
    pdf_uploaded_at: str = ""
    parse_status: str = "未上传"
    parse_message: str = ""
    ai_status: str = "未分析"
    ai_result: Dict[str, Any] = Field(default_factory=dict)
    ai_analyzed_at: str = ""
    published_at: str = ""
    methods: str = ""
    materials: str = ""
    results: str = ""
    created_at: str = ""
    updated_at: str = ""
    last_read_at: str = ""
    deleted_at: str = ""
    source_url: str = ""
    analysis_basis: str = ""
    starred: bool = False

    # 三端统一身份：paper_id 对齐主 ID，file_hash 对齐 PDF 内容哈希
    paper_id: str = ""
    file_hash: str = ""
    document_id: str = ""
    report_id: str = ""
    evidence_id: str = ""

    # 合法开放源批量补全文状态：默认空，兼容旧数据
    fulltext_status: str = ""
    fulltext_reason: str = ""
    fulltext_cooldown_until: str = ""
    fulltext_source: str = ""
    fulltext_url: str = ""
    fulltext_attempts: int = 0

    def model_post_init(self, __context: Any) -> None:
        if not self.paper_id:
            self.paper_id = self.id
        if not self.file_hash and self.pdf_sha1:
            self.file_hash = self.pdf_sha1

    @property
    def label(self) -> str:
        """展示用编号：P001 形式；历史数据没有编号时返回空串。"""
        return f"P{self.seq:03d}" if self.seq else ""


class Topic(BaseModel):
    id: str
    label: str
    count: int
    keywords: List[str] = Field(default_factory=list)
    representative_docs: List[str] = Field(default_factory=list)
    outlier_docs: List[str] = Field(default_factory=list)
    trend: List[Dict[str, Any]] = Field(default_factory=list)


class GapCandidate(BaseModel):
    id: str
    question: str
    type: str
    topic_id: Optional[str] = None
    status: str = "待核验"
    evidence_sentence: str = ""
    source_doc_id: str = ""
    source_title: str = ""
    doi: str = ""
    match_count: int = 0
    verification_note: str = ""
    created_at: str = ""

    # V2.0 研究空白候选卡：不覆盖原有 question/status 字段
    name: str = ""
    summary: str = ""
    progress: str = ""
    unresolved: str = ""
    support_evidence: List[Dict[str, Any]] = Field(default_factory=list)
    counter_evidence: List[Dict[str, Any]] = Field(default_factory=list)
    potential_direction: str = ""
    evidence_level: str = "低"
    human_status: str = "待人工核验"
    search_scope: str = ""


class LibraryFolder(BaseModel):
    """文献分组与收藏夹共用结构，kind 区分来源表。"""

    id: str
    name: str
    kind: str = "group"
    created_at: str = ""
    count: int = 0
    """智能分组：带匹配规则，文献满足规则自动归入，不支持手动增删。"""
    smart: bool = False
    rule: Dict[str, Any] = Field(default_factory=dict)


class GraphNode(BaseModel):
    id: str
    label: str
    size: int
    topic_id: Optional[str] = None
    x: float
    y: float
    frequency: int


class GraphLink(BaseModel):
    source: str
    target: str
    weight: int


class AnalysisStatus(BaseModel):
    task_id: str
    status: str
    message: str = ""
