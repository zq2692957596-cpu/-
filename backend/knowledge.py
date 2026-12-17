"""科研知识库汇总与联动入口；沿用 workspace 的 research_entries 表。"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from . import auth, store
from .analysis import literature_report_service as analysis_reports
from .workspace import Entry, MaterialExtractRequest, extract_materials, persist

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


class SaveRequest(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    body: str = Field(default="", max_length=50000)
    doc_ids: List[str] = Field(default_factory=list, max_length=100)
    item_ids: List[str] = Field(default_factory=list, max_length=100)


@router.get("/overview")
def overview() -> Dict[str, Any]:
    counts: Dict[str, int] = {}
    with store.connect() as connection:
        for row in connection.execute("SELECT kind, COUNT(*) AS n FROM research_entries GROUP BY kind"):
            counts[row["kind"]] = int(row["n"])
    return {
        "entries": counts,
        "materials": counts.get("material", 0),
        "cards": counts.get("card", 0),
        "packages": counts.get("package", 0),
        "documents": len(store.list_documents()),
        "gaps": len(store.list_gaps()),
        "reports": len(analysis_reports.list_reports()),
    }


@router.get("/results")
def results(doc_id: Optional[str] = Query(default=None)) -> Dict[str, Any]:
    entries: List[Dict[str, Any]] = []
    with store.connect() as connection:
        rows = connection.execute(
            "SELECT data FROM research_entries ORDER BY updated_at DESC, id"
        ).fetchall()
    for row in rows:
        import json
        item = json.loads(row["data"])
        if doc_id and not any(source.get("id") == doc_id for source in item.get("sources") or []):
            continue
        entries.append(item)
    return {"entries": entries, "reports": analysis_reports.list_reports()}


@router.post("/sync")
def sync_reports(_user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    """把已有 AI 精读报告汇总为一条综述素材；没有报告时不造数据。"""
    ids = [doc.id for doc in store.list_documents()
           if analysis_reports.get_cached_report(doc.id)]
    if not ids:
        raise HTTPException(400, "还没有可同步的 AI 精读报告")
    entry = extract_materials(MaterialExtractRequest(ids=ids, title="精读结果同步"))
    return {"created": 1, "entry": entry}


@router.post("/to-material")
def to_material(request: SaveRequest,
                _user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    return persist("material", Entry(**request.model_dump()))


@router.post("/to-card")
def to_card(request: SaveRequest,
            _user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    return persist("card", Entry(**request.model_dump()))
