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
