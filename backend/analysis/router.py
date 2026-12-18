"""文献精读 API：PDF 解析、AI 精读、报告缓存、任务状态、费用查询与知识图谱。"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from .. import auth, papers, store
from . import (config, knowledge_graph_service, literature_analysis_service,
               literature_comparison_service, literature_evidence_verify_service,
               literature_report_service, literature_task_service)
from . import pdf_advanced_service
from .ai_budget_service import get_budget_status
from .database import init_all
from .database import pdf_db

router = APIRouter(prefix="/api/analysis", tags=["analysis"])


class ParseRequest(BaseModel):
    doc_id: str


class InterpretRequest(BaseModel):
    doc_id: str
    authorized: bool = False
    refresh: bool = False
    focus: str = ""
    model: str = ""
    task_budget_cny: float = Field(default=1.0, gt=0, le=50)


class CompareReportsRequest(BaseModel):
    doc_ids: List[str]
    dimension: str = "research"


class VerifyRequest(BaseModel):
    report_id: str


class ManualReviewRequest(BaseModel):
    report_id: str
    index: int
    status: str
    note: str = ""


class KnowledgeGraphRequest(BaseModel):
    doc_ids: List[str]
    top_n: int = Field(default=15, ge=5, le=20)
    min_cooccurrence: int = Field(default=2, ge=1, le=10)
    source_mode: str = "auto"


def _utc_now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def _require_user(request: Request) -> Optional[Dict[str, Any]]:
    if os.getenv("K04_REQUIRE_LOGIN") != "1":
        return None
    authorization = request.headers.get("authorization", "")
    token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else None
    user = auth.current_user(token)
    if not user:
        raise HTTPException(401, "请先登录后再执行此操作")
    return user


def _document(doc_id: str):
    document = store.get_document(doc_id)
    if not document:
        raise HTTPException(404, "文献不存在或已移入回收站")
    return document


def _ensure_evidence(report: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """报告生成/读取后自动定位原文证据；非阻塞、可复用，定位失败不影响报告。"""
    if not report:
        return report
    if (report.get("verification") or {}).get("items"):
        return report
    doc_id = str(report.get("doc_id") or report.get("document_id") or "")
    located = literature_evidence_verify_service.autolocate_report(report)
    if located.get("verification", {}).get("items") and doc_id:
        return literature_report_service.save_report(
            doc_id, str(located.get("file_hash") or ""), str(located.get("model") or ""), located
        )
    return located


def _parse_document(doc_id: str) -> Dict[str, Any]:
    document = _document(doc_id)
    path = papers.pdf_abs_path(document)
    if not path or not path.is_file():
        raise HTTPException(400, "请先在文献库上传 PDF 附件")
    config.ensure_dirs()
    try:
        result = pdf_advanced_service.parse_pdf(path)
        result_path = pdf_advanced_service.save_parse_result(result)
    except (OSError, ValueError) as exc:
        raise HTTPException(400, str(exc)) from exc
    file_id = str(result["file_id"])
    document_id = f"pdf-{file_id[:12]}"
    store.update_paper(doc_id, {
        "document_id": document_id,
        "parse_status": "成功" if result.get("status") == "success" else "需复核",
        "parse_message": str(result.get("advanced_error") or ""),
    })
    pdf_db.save_parsed(doc_id, document_id, file_id,
                       int(result.get("page_count") or 0), str(result_path))
    return {"result": result, "result_path": str(result_path), "file_id": file_id,
            "file_hash": file_id, "document_id": document_id}


@router.post("/pdf/parse")
def parse_pdf(request: ParseRequest,
              _user: Optional[Dict[str, Any]] = Depends(_require_user)) -> Dict[str, Any]:
    init_all()
    parsed = _parse_document(request.doc_id)
    result = parsed["result"]
    return {
        "doc_id": request.doc_id,
        "document_id": parsed["document_id"],
        "file_id": parsed["file_id"],
        "page_count": result.get("page_count", 0),
        "status": result.get("status", ""),
        "result_path": parsed["result_path"],
    }


@router.post("/interpret")
def interpret(request: InterpretRequest,
              _user: Optional[Dict[str, Any]] = Depends(_require_user)) -> Dict[str, Any]:
    init_all()
    document = _document(request.doc_id)
    parsed_record = pdf_db.get_parsed(request.doc_id)
    if not parsed_record or request.refresh:
        parsed_record = _parse_document(request.doc_id)
    file_id = str(parsed_record["file_hash"])
    cached = literature_report_service.get_cached_report(request.doc_id, file_id)
    if cached and not request.refresh:
        cached = _ensure_evidence(cached)
        return {"cached": True, "report": cached, "task_id": cached.get("task_id", "")}

    result_path = Path(parsed_record["result_path"])
    try:
        parsed = json.loads(result_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(400, "解析结果不可用，请重新解析 PDF") from exc

    model = request.model or config.model_name()
    try:
        report = literature_analysis_service.analyze_literature(
            parsed,
            authorized=request.authorized,
            model=model,
            focus=request.focus,
            task_budget_cny=request.task_budget_cny,
        )
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(402, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc

    task_id = literature_task_service.job_id(request.doc_id, file_id, report.get("model", ""))
    report["task_id"] = task_id
    report["doc_id"] = request.doc_id
    # 报告生成后自动定位原文证据；定位失败由 autolocate_report 内部降级，不阻塞报告
    literature_evidence_verify_service.autolocate_report(report)
    stored = literature_report_service.save_report(request.doc_id, file_id,
                                                   report.get("model", ""), report)
    literature_task_service.save_task(task_id, {
        "task_id": task_id,
        "doc_id": request.doc_id,
        "document_id": parsed_record["document_id"],
        "status": "completed",
        "report_id": stored["report_id"],
        "evidence_count": len(stored.get("evidence") or []),
        "updated_at": _utc_now(),
    })
    store.update_paper(request.doc_id, {
        "ai_status": "已分析",
        "ai_result": json.dumps(stored, ensure_ascii=False),
        "ai_analyzed_at": _utc_now(),
        "report_id": stored["report_id"],
    })
    store.record_event("ai_analysis", request.doc_id)
    return {"cached": False, "report": stored, "task_id": task_id}


@router.get("/reports/{doc_id}")
def get_report(doc_id: str) -> Dict[str, Any]:
    init_all()
    report = literature_report_service.get_cached_report(doc_id)
    if not report:
        raise HTTPException(404, "该文献还没有 AI 精读报告")
    report = _ensure_evidence(report)
    return {"report": report}


@router.get("/tasks/{task_id}")
def get_task(task_id: str) -> Dict[str, Any]:
    state = literature_task_service.read_task(task_id)
    if not state:
        raise HTTPException(404, "任务不存在")
    return state


@router.get("/budget")
def budget() -> Dict[str, Any]:
    init_all()
    return get_budget_status()


@router.post("/compare-reports")
def compare_reports(request: CompareReportsRequest,
                    _user: Optional[Dict[str, Any]] = Depends(_require_user)) -> Dict[str, Any]:
    init_all()
    try:
        return literature_comparison_service.build_comparison(request.doc_ids, request.dimension)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/evidence/verify")
def verify_evidence(request: VerifyRequest,
                    _user: Optional[Dict[str, Any]] = Depends(_require_user)) -> Dict[str, Any]:
    init_all()
    try:
        return {"report": literature_evidence_verify_service.verify_report(request.report_id)}
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/evidence/{report_id}/summary")
def evidence_summary(report_id: str) -> Dict[str, Any]:
    init_all()
    summary = literature_evidence_verify_service.get_verification_summary(report_id)
    if not summary:
        raise HTTPException(404, "报告不存在")
    return summary


@router.post("/evidence/manual")
def manual_review(request: ManualReviewRequest,
                  _user: Optional[Dict[str, Any]] = Depends(_require_user)) -> Dict[str, Any]:
    init_all()
    try:
        return {"report": literature_evidence_verify_service.save_manual_review(
            request.report_id, request.index, request.status, request.note
        )}
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/knowledge-graph")
def knowledge_graph(request: KnowledgeGraphRequest,
                    _user: Optional[Dict[str, Any]] = Depends(_require_user)) -> Dict[str, Any]:
    """多文献关键词图谱：只读本地文本，不调用大模型。"""
    init_all()
    try:
        return knowledge_graph_service.build_graph(
            request.doc_ids, top_n=request.top_n,
            min_cooccurrence=request.min_cooccurrence, source_mode=request.source_mode,
        )
    except knowledge_graph_service.KnowledgeGraphError as exc:
        raise HTTPException(400, str(exc)) from exc
