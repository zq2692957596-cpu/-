"""科研知识库汇总与联动入口；沿用 workspace 的 research_entries 表。"""
from __future__ import annotations

import hashlib
import json
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from . import auth, store
from .analysis import literature_report_service as analysis_reports
from .workspace import Entry, Excerpt, MaterialExtractRequest, extract_materials, normalize_entry, persist

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])

# 精读报告字段 -> 摘录标签（与前端 FIELD_LABELS 一致）
FIELD_LABELS = {
    "overview": "研究概述",
    "objective": "研究目标",
    "materials": "材料体系",
    "methods": "实验方法",
    "results": "性能结果",
    "limitations": "研究局限",
    "future_work": "未来方向",
    "conclusion": "研究结论",
}


class SaveRequest(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    body: str = Field(default="", max_length=50000)
    doc_ids: List[str] = Field(default_factory=list, max_length=100)
    item_ids: List[str] = Field(default_factory=list, max_length=100)


class ExcerptPick(BaseModel):
    title: str = Field(default="", max_length=250)
    keys: List[str] = Field(default_factory=list, max_length=200)
    target_id: str = Field(default="", max_length=100)


def _excerpt_key(doc_id: str, label: str, page: Optional[int], text: str) -> str:
    raw = f"{doc_id}|{label}|{page or 0}|{' '.join(text.split())}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def build_excerpts(doc_ids: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    """从已有 AI 精读报告中整理可选摘录：字段讲解 + 附页码的原文证据。

    每条摘录有稳定 key（按文献、标签、页码、文本生成），用于重复加入时去重。
    只读取真实存在的精读报告，不补造内容。
    """
    items: List[Dict[str, Any]] = []
    wanted = set(doc_ids) if doc_ids else None
    seen: set[str] = set()
    for doc in store.list_documents():
        if wanted is not None and doc.id not in wanted:
            continue
        report = analysis_reports.get_cached_report(doc.id)
        if not report:
            continue
        fields = report.get("fields") or {}
        for field, label in FIELD_LABELS.items():
            text = " ".join(str(fields.get(field) or "").split())
            if len(text) < 2:
                continue
            key = _excerpt_key(doc.id, f"精读·{label}", None, text)
            if key in seen:
                continue
            seen.add(key)
            items.append({
                "key": key, "doc_id": doc.id, "doc_title": doc.title,
                "label": f"精读·{label}", "field": field, "page": None, "text": text[:2000],
            })
        for evidence in report.get("evidence") or []:
            quote = " ".join(str(evidence.get("quote") or "").split())
            if not quote:
                continue
            page = int(evidence.get("page") or 0) or None
            field = str(evidence.get("field") or "")
            label = f"原文证据·{FIELD_LABELS.get(field, '精读')}"
            key = _excerpt_key(doc.id, label, page, quote)
            if key in seen:
                continue
            seen.add(key)
            items.append({
                "key": key, "doc_id": doc.id, "doc_title": doc.title,
                "label": label, "field": field, "page": page, "text": quote[:2000],
            })
    return items


def _excerpt_block(item: Dict[str, Any]) -> str:
    page = f" · 第 {item['page']} 页" if item.get("page") else ""
    return f"【{item.get('doc_title') or item.get('doc_id')} · {item.get('label') or '精读'}{page}】\n{item.get('text') or ''}"


def _add_excerpt_material(title: str, keys: List[str], target_id: str = "") -> Dict[str, Any]:
    catalog = {item["key"]: item for item in build_excerpts()}
    chosen = [catalog[key] for key in dict.fromkeys(keys) if key in catalog]
    if not chosen:
        raise HTTPException(400, "所选摘录不可用，请刷新精读摘录列表后重试")
    with store.connect() as db:
        rows = db.execute(
            "SELECT data FROM research_entries WHERE kind='material' ORDER BY updated_at DESC, id").fetchall()
    materials = [normalize_entry(json.loads(row["data"])) for row in rows]
    target = next((item for item in materials if item.get("id") == target_id), None) if target_id else None
    if target is None:
        chosen_keys = {item["key"] for item in chosen}
        # 已有素材里包含同一摘录时继续合并到那一条，避免重复素材与重复文本
        target = next((item for item in materials
                       if chosen_keys & {entry.get("key") for entry in item.get("excerpts") or []}), None)
    existing_keys = {entry.get("key") for entry in (target or {}).get("excerpts") or []}
    fresh = [item for item in chosen if item["key"] not in existing_keys]
    skipped = len(chosen) - len(fresh)
    if target and not fresh:
        return {"entry": target, "added": 0, "skipped": skipped, "duplicated": True, "created": False}
    blocks = [_excerpt_block(item) for item in fresh]
    if target:
        merged = [Excerpt(**item).model_dump() for item in (target or {}).get("excerpts") or []] + fresh
        body = "\n\n".join(part for part in [target.get("body", ""), *blocks] if part)
        doc_ids = list(dict.fromkeys([*target.get("doc_ids", []), *[item["doc_id"] for item in fresh]]))
        entry = Entry(title=target["title"], body=body, doc_ids=doc_ids,
                      item_ids=target.get("item_ids", []), stage=target.get("stage", ""), excerpts=merged)
        saved = persist("material", entry, target["id"])
    else:
        doc_ids = list(dict.fromkeys(item["doc_id"] for item in fresh))
        entry = Entry(title=title.strip() or f"精读摘录 · {len(fresh)} 条",
                      body="\n\n".join(blocks), doc_ids=doc_ids, item_ids=[], excerpts=fresh)
        saved = persist("material", entry)
    return {"entry": saved, "added": len(fresh), "skipped": skipped,
            "duplicated": False, "created": True}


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
        item = normalize_entry(json.loads(row["data"]))
        if doc_id and not any(source.get("id") == doc_id for source in item.get("sources") or []):
            continue
        entries.append(item)
    return {"entries": entries, "reports": analysis_reports.list_reports()}


@router.get("/excerpts")
def list_excerpts(doc_id: Optional[str] = Query(default=None)) -> Dict[str, Any]:
    """列出 AI 精读报告中可加入研究素材的具体摘录（字段讲解与带页码的原文证据）。"""
    return {"items": build_excerpts([doc_id] if doc_id else None)}


@router.post("/materials/excerpts")
def material_from_excerpts(request: ExcerptPick,
                           _user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    """把选中的精读摘录加入研究素材：同一摘录重复加入时按 key 去重，不重复追加文本。"""
    return _add_excerpt_material(request.title, request.keys, request.target_id)


@router.post("/sync")
def sync_reports(_user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    """把已有 AI 精读报告汇总为一条综述素材；重复同步时按摘录去重，没有报告时不造数据。"""
    ids = [doc.id for doc in store.list_documents()
           if analysis_reports.get_cached_report(doc.id)]
    if not ids:
        raise HTTPException(400, "还没有可同步的 AI 精读报告")
    keys = [item["key"] for item in build_excerpts(ids)]
    result = _add_excerpt_material("精读结果同步", keys)
    return {**result, "created": 1 if result["added"] else 0}


@router.post("/to-material")
def to_material(request: SaveRequest,
                _user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    return persist("material", Entry(**request.model_dump()))


@router.post("/to-card")
def to_card(request: SaveRequest,
            _user: Optional[Dict[str, Any]] = Depends(auth.require_login_if_enforced)) -> Dict[str, Any]:
    return persist("card", Entry(**request.model_dump()))
