"""K04 Textile Research AI 后端 API。运行：uvicorn backend.app:app --port 5174"""
from __future__ import annotations

import functools
import locale
import math
import os
import tempfile
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from . import ai, algorithms, auth, compare, eligibility, feed, fulltext_backfill, knowledge, literature, papers, store
from .analysis import literature_comparison_service as analysis_comparison
from .analysis import literature_report_service as analysis_reports
from .analysis.router import router as analysis_router
from .auth import require_user
from .demo_data import DEMO_DOCUMENTS
from .schemas import Document
from .workspace import router as workspace_router

app = FastAPI(title="K04 Textile Research AI API", version="1.0.0")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)


app.include_router(workspace_router)
app.include_router(analysis_router)
app.include_router(knowledge.router)


@app.on_event("startup")
def startup() -> None:
    store.init()
    auth.init()
    from .analysis.database import init_all as init_analysis
    init_analysis()
    # 启动时顺带清理超过 30 天的回收站记录，只动应用自己管理的记录与附件副本
    papers.purge_expired()


# ---- 账号鉴权 ----
class AuthRegister(BaseModel):
    username: str
    password: str
    display_name: str = ""


class AuthLogin(BaseModel):
    username: str
    password: str


class AuthProfile(BaseModel):
    display_name: str


@app.post("/api/auth/register")
def auth_register(request: AuthRegister) -> Dict[str, Any]:
    return auth.register(request.username, request.password, request.display_name)


@app.post("/api/auth/login")
def auth_login(request: AuthLogin) -> Dict[str, Any]:
    return auth.login(request.username, request.password)


@app.post("/api/auth/logout")
def auth_logout(user: Dict[str, Any] = Depends(require_user),
                authorization: Optional[str] = Header(default=None)) -> Dict[str, bool]:
    auth.logout((authorization or "")[7:].strip())
    return {"ok": True}


@app.get("/api/auth/me")
def auth_me(user: Dict[str, Any] = Depends(require_user)) -> Dict[str, Any]:
    return user


@app.patch("/api/auth/profile")
def auth_profile(request: AuthProfile,
                 user: Dict[str, Any] = Depends(require_user),
                 authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    return auth.update_profile((authorization or "")[7:].strip(), request.display_name)


@app.get("/api/auth/config")
def auth_config() -> Dict[str, Any]:
    """前端据此决定是否显示登录入口；默认宽松，K04_REQUIRE_LOGIN=1 时写操作需登录。"""
    return {"require_login": os.getenv("K04_REQUIRE_LOGIN", "0") == "1"}


def require_login_if_enforced(authorization: Optional[str] = Header(default=None)) -> Optional[Dict[str, Any]]:
    """K04_REQUIRE_LOGIN=1 时要求 Bearer token；默认放行以兼容离线测试与旧部署。"""
    return auth.require_login_if_enforced(authorization)


class SelectedDocsRequest(BaseModel):
    doc_ids: List[str] = Field(default_factory=list)


class ClusterRequest(BaseModel):
    nr_topics: int = 8
    doc_ids: List[str] = Field(default_factory=list)


class VerifyRequest(BaseModel):
    status: str
    note: str = ""


class ReviewRequest(BaseModel):
    question: str = "可穿戴智能纺织品的水洗耐久性"


class InterpretRequest(BaseModel):
    doc_id: str


class BackfillStartRequest(BaseModel):
    ids: List[str] = Field(default_factory=list)
    cooldown_hours: Optional[float] = None
    use_institutional_proxy: bool = False


class PaperSearchRequest(BaseModel):
    query_type: str = "title"
    query: str = ""
    page: int = 1
    page_size: int = 10
    year_from: Optional[int] = None
    year_to: Optional[int] = None
    allow_ai_expand: bool = True


class PaperImportItem(BaseModel):
    doi: str = ""
    title: str = ""
    authors: List[str] = Field(default_factory=list)
    year: Optional[int] = None
    journal: str = ""
    abstract: str = ""
    keywords: List[str] = Field(default_factory=list)
    pdf_url: str = ""
    landing_url: str = ""
    published_at: str = ""
    external_id: str = ""
    provider: str = ""
    open_access: bool = False


class PaperImportRequest(BaseModel):
    papers: List[PaperImportItem] = Field(default_factory=list)
    download_pdf: bool = True


class PaperUpdateRequest(BaseModel):
    title: Optional[str] = None
    abstract: Optional[str] = None
    year: Optional[int] = None
    doi: Optional[str] = None
    authors: Optional[List[str]] = None
    journal: Optional[str] = None
    keywords: Optional[List[str]] = None
    published_at: Optional[str] = None
    methods: Optional[str] = None
    materials: Optional[str] = None
    results: Optional[str] = None
    source: Optional[str] = None


class BatchDeleteRequest(BaseModel):
    ids: List[str] = Field(default_factory=list)


class FolderRequest(BaseModel):
    kind: str = "group"
    name: str = ""
    """智能分组匹配规则：关键词、年份、期刊、作者、是否已分析；为空表示手动分组。"""
    rule: Dict[str, Any] = Field(default_factory=dict)


class FolderPaperRequest(BaseModel):
    ids: List[str] = Field(default_factory=list)


class ProjectRequest(BaseModel):
    """新建项目：名称、记忆模式、简介与图标/颜色。"""
    name: str = ""
    memory_mode: str = "default"
    description: str = ""
    icon: str = "folder"
    color: str = ""


class ProjectUpdateRequest(BaseModel):
    """项目设置：名称、简介、置顶状态与图标/颜色，未提供的字段保持原值。"""
    name: Optional[str] = None
    description: Optional[str] = None
    pinned: Optional[bool] = None
    icon: Optional[str] = None
    color: Optional[str] = None


class TrashRequest(BaseModel):
    ids: List[str] = Field(default_factory=list)
    all: bool = False


class StarRequest(BaseModel):
    ids: List[str] = Field(default_factory=list)
    starred: bool = True


class EventRequest(BaseModel):
    kind: str
    doc_id: str = ""
    amount: float = 1.0


class FeedRefreshRequest(BaseModel):
    topic: str = "all"


class ChatRequest(BaseModel):
    message: str = ""
    history: List[Dict[str, str]] = Field(default_factory=list)
    doc_ids: List[str] = Field(default_factory=list)
    # auto：通用问答，只有用户明确提到文献时才带文献库上下文；
    # library：文献类面板，始终以文献库条目为依据回答
    scope: str = "auto"


# 用户明确要求文献依据时的关键词：命中即按文献问答处理
LIBRARY_KEYWORDS = (
    "文献", "论文", "引用", "综述", "参考文献", "文献库", "库内", "我的文献",
    "citation", "reference", "literature", "paper",
)


def _wants_library_context(message: str, history: List[Dict[str, str]]) -> bool:
    """判断用户是否明确要文献依据：当前问题或最近一条用户消息命中关键词即认为是。"""
    texts = [message]
    for item in reversed(history):
        if isinstance(item, dict) and item.get("role") == "user" and item.get("content"):
            texts.append(str(item["content"]))
            break
    blob = " ".join(texts).lower()
    return any(keyword in blob for keyword in LIBRARY_KEYWORDS)


def _paper_payload(document: Document) -> Dict[str, Any]:
    payload = document.model_dump()
    payload["label"] = document.label
    # 来源准入资格：前端选文献、分析按钮与结果回显共用同一份判定
    return eligibility.annotate(payload, document)


def _folder_kind(kind: str) -> str:
    if kind not in ("group", "collection"):
        raise HTTPException(status_code=400, detail=f"未知分组类型：{kind}")
    return kind


def _with_folders(document: Document, memberships: Dict[str, Any]) -> Dict[str, Any]:
    payload = _paper_payload(document)
    payload["folders"] = memberships.get(
        document.id, {"groups": [], "collections": []}
    )
    return payload


def _ai_http_error(exc: Exception) -> HTTPException:
    """模型错误映射：配置 503、鉴权 502、额度 402、限流 429、超时 504、其他 502。"""
    if isinstance(exc, ai.AIConfigError):
        return HTTPException(status_code=503, detail=str(exc))
    if isinstance(exc, ai.AIAuthError):
        return HTTPException(status_code=502, detail=f"模型鉴权失败：{exc}")
    if isinstance(exc, ai.AIQuotaError):
        return HTTPException(status_code=402, detail=f"模型额度不足：{exc}")
    if isinstance(exc, ai.AIRateLimitError):
        return HTTPException(status_code=429, detail=f"模型限流：{exc}，请稍后重试")
    if isinstance(exc, ai.AITimeoutError):
        return HTTPException(status_code=504, detail=f"模型超时：{exc}")
    return HTTPException(status_code=502, detail=f"模型调用失败：{exc}")


@app.exception_handler(ai.AIConfigError)
@app.exception_handler(ai.AICallError)
async def workspace_ai_error(request, exc):
    error = _ai_http_error(exc)
    return JSONResponse(status_code=error.status_code, content={"detail": error.detail})


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "service": "K04 Textile Research AI", "mode": store.get_meta("mode", "真实分析")}


@app.get("/api/mode")
def mode() -> Dict[str, str]:
    return {"mode": store.get_meta("mode", "真实分析")}


@app.get("/api/ai/status")
def ai_status() -> Dict[str, Any]:
    """是否已配置大模型接口。只暴露服务商、模型名与主机，不返回密钥。"""
    return ai.status()


@app.get("/api/ai/models")
def ai_models() -> Dict[str, Any]:
    """列出当前密钥可访问的模型，避免在代码里假设模型名。"""
    try:
        return {"models": ai.list_models()}
    except (ai.AIConfigError, ai.AICallError) as exc:
        raise _ai_http_error(exc) from exc


@app.post("/api/ai/review")
def ai_review(request: ReviewRequest) -> Dict[str, Any]:
    docs_list = [doc.model_dump() for doc in store.list_documents()]
    if not docs_list:
        raise HTTPException(status_code=400, detail="请先导入文献或加载演示数据")
    topics_list = [topic.model_dump() for topic in store.list_topics()]
    gaps_list = [gap.model_dump() for gap in store.list_gaps()]
    question = request.question.strip() or "可穿戴智能纺织品的水洗耐久性"
    try:
        return ai.build_review(question, docs_list, topics_list, gaps_list)
    except (ai.AIConfigError, ai.AICallError) as exc:
        raise _ai_http_error(exc) from exc


@app.post("/api/ai/interpret")
def ai_interpret(request: InterpretRequest) -> Dict[str, Any]:
    document = next((doc for doc in store.list_documents() if doc.id == request.doc_id), None)
    if document is None:
        raise HTTPException(status_code=404, detail="文献不存在")
    try:
        return ai.interpret(document.model_dump())
    except (ai.AIConfigError, ai.AICallError) as exc:
        raise _ai_http_error(exc) from exc


@app.post("/api/ai/chat")
def ai_chat(request: ChatRequest) -> Dict[str, Any]:
    """AI 对话：文献类问题只依据库内文献回答，通用问题走通用问答、不带文献库上下文。"""
    message = request.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="请输入问题")
    documents = store.list_documents()
    history = [
        item for item in request.history[-6:]
        if isinstance(item, dict) and item.get("content")
    ]
    # 文献类面板（scope=library）始终以文献为依据；通用面板只在用户明确提到文献时才带文献库
    library_mode = request.scope == "library" or _wants_library_context(message, history)
    if library_mode:
        if request.doc_ids:
            picked = [doc for doc in documents if doc.id in set(request.doc_ids)]
        else:
            picked = documents[:8]
        context_lines = []
        for index, doc in enumerate(picked, start=1):
            abstract = (doc.abstract or "").strip().replace("\n", " ")
            context_lines.append(
                f"[{index}] {doc.title}（{doc.year or '年份未知'}，{doc.journal or '期刊未知'}）"
                f" DOI: {doc.doi or '无'}；摘要：{abstract[:500] or '未收录'}"
            )
        context = "\n".join(context_lines) if context_lines else "（文献库暂无可引用文献）"
        system = (
            "你是纺织科研文献综述助手。只能依据用户文献库中给出的条目回答，"
            "不得编造文献、作者、DOI、数据或结论；信息不足时直接说明缺少哪些依据。"
            "回答用简体中文，先给结论再分点说明，涉及文献时用 [序号] 标注来源。"
            f"\n\n可用文献：\n{context}"
        )
    else:
        picked = []
        system = (
            "你是 Light，一个严谨的中文科研助手，可以回答通用问题，例如概念解释、文本润色、"
            "头脑风暴与计划安排。回答用简体中文，先给结论再分点说明，语言简洁。"
            "不得编造文献、作者、DOI、数据或结论；"
            "若问题需要文献依据而当前没有可引用的文献，请直接说明需要用户提供文献或指定研究方向。"
        )
    prompt = message
    if history:
        lines = [f"{'用户' if item.get('role') == 'user' else '助手'}：{item['content']}"
                 for item in history]
        prompt = "对话历史：\n" + "\n".join(lines) + f"\n\n当前问题：{message}"
    try:
        result = ai.chat(prompt, system)
    except (ai.AIConfigError, ai.AICallError) as exc:
        raise _ai_http_error(exc) from exc
    store.record_event("ai_chat")
    return {"reply": result.content, "model": result.model,
            "documents": [{"id": doc.id, "label": doc.label, "title": doc.title} for doc in picked]}


@app.post("/api/documents/import")
async def import_documents(files: List[UploadFile] = File(...)) -> Dict[str, Any]:
    """旧入口保留：CSV 直接入库；PDF 改走文献库服务（落盘 + 解析 + 去重）。"""
    parsed: List[Document] = []
    errors: List[str] = []
    duplicates: List[Dict[str, Any]] = []
    with tempfile.TemporaryDirectory() as tmp:
        for upload in files:
            name = upload.filename or "document.pdf"
            data = await upload.read()
            suffix = Path(name).suffix.lower()
            if suffix == ".csv":
                path = Path(tmp) / papers.safe_filename(name)
                path.write_bytes(data)
                try:
                    parsed.extend(Document(**item) for item in algorithms.parse_csv_bytes(path.read_bytes()))
                except Exception as exc:
                    errors.append(f"{name}: {exc}")
            elif suffix == ".pdf":
                try:
                    outcome = papers.upload_pdf(name, data, upload.content_type or "")
                except papers.PaperError as exc:
                    errors.append(f"{name}: {exc}")
                    continue
                if outcome["status"] == "created":
                    parsed.append(Document(**outcome["document"]))
                else:
                    duplicates.append({"filename": name, **outcome.get("duplicate_of", {})})
            else:
                errors.append(f"{name}: 不支持的格式")
    if parsed:
        store.save_documents(parsed)
        store.set_meta("mode", "真实分析")
    return {"documents": parsed, "errors": errors, "count": len(parsed), "duplicates": duplicates}


def _literature_http_error(exc: Exception) -> HTTPException:
    """学术检索错误映射：超时 504、限流 429、其他 502。"""
    if isinstance(exc, literature.LiteratureTimeout):
        return HTTPException(status_code=504, detail=f"学术检索超时：{exc}")
    if isinstance(exc, literature.LiteratureRateLimited):
        return HTTPException(status_code=429, detail=f"学术检索限流：{exc}")
    return HTTPException(status_code=502, detail=f"学术检索失败：{exc}")


PAPER_CATEGORIES = {
    "all", "imported", "pending_parse", "parsed", "pending_ai", "analyzed", "failed",
}


def _category_of(document: Document) -> Dict[str, bool]:
    parsed = document.parse_status in ("成功", "部分成功")
    return {
        "imported": bool(document.pdf_path) or "导入" in (document.source or ""),
        "pending_parse": document.parse_status in ("待解析", "未上传", "", "仅题录"),
        "parsed": parsed,
        "failed": document.parse_status in ("失败", "未提取到文本"),
        "pending_ai": document.ai_status != "已完成",
        "analyzed": document.ai_status == "已完成",
    }


def _init_title_collator():
    """中文标题按拼音、英文按字母排序；locale 不可用时回退到简单小写比较。"""
    for name in ("zh_CN.UTF-8", "zh_CN.GBK", "Chinese_China.936", "zh_CN"):
        try:
            locale.setlocale(locale.LC_COLLATE, name)
            return functools.cmp_to_key(
                lambda a, b: locale.strcoll(a.casefold(), b.casefold()))
        except locale.Error:
            continue
    return functools.cmp_to_key(lambda a, b: (a.casefold() > b.casefold()) - (a.casefold() < b.casefold()))


_TITLE_KEY = _init_title_collator()


def _filter_papers(documents: List[Document], q: str, category: str) -> List[Document]:
    keyword = (q or "").strip().lower()

    def matches(document: Document) -> bool:
        if keyword:
            haystack = " ".join([
                document.title, document.doi, " ".join(document.authors),
                " ".join(document.keywords), document.journal,
            ]).lower()
            if keyword not in haystack:
                return False
        if category in ("all", ""):
            return True
        return bool(_category_of(document).get(category))

    return [document for document in documents if matches(document)]


def _ai_expanded_terms(text: str) -> str:
    """让 DeepSeek 把用户输入整理成英文检索词；任何失败都返回空串（回退原始输入）。"""
    try:
        if not ai.status().get("configured"):
            return ""
        outcome = ai.suggest_keywords(text)
        keywords = [str(item).strip() for item in outcome.get("keywords") or [] if str(item).strip()]
        return " ".join(keywords[:6])
    except Exception:
        return ""


@app.post("/api/papers/search")
def paper_search(request: PaperSearchRequest) -> Dict[str, Any]:
    """在线检索真实文献（OpenAlex 优先，Crossref 兜底），不编造结果。"""
    try:
        payload = literature.search(
            request.query_type, request.query, request.page, request.page_size,
            request.year_from, request.year_to,
        )
    except literature.LiteratureError as exc:
        raise _literature_http_error(exc) from exc
    if request.allow_ai_expand and not payload.get("results") and request.query_type != "doi":
        expanded = _ai_expanded_terms(request.query)
        if expanded:
            try:
                retry = literature.search(
                    request.query_type, expanded, request.page, request.page_size,
                    request.year_from, request.year_to,
                )
            except literature.LiteratureError:
                retry = None
            if retry and retry.get("results"):
                retry["note"] = f"原始输入无结果，已用 DeepSeek 整理的关键词重试：{expanded}"
                return retry
            payload["note"] = f"原始输入与 DeepSeek 扩展词（{expanded}）均无结果"
        else:
            payload["note"] = "原始输入无结果；DeepSeek 未配置或不可用，未扩展检索词"
    return payload


@app.post("/api/papers/upload")
async def upload_papers(files: List[UploadFile] = File(...),
                        keep_duplicate: bool = Form(False)) -> Dict[str, Any]:
    """本地 PDF 上传：逐文件解析、去重、入库；同一请求可含多篇。"""
    results: List[Dict[str, Any]] = []
    for upload in files:
        filename = upload.filename or "document.pdf"
        data = await upload.read()
        try:
            outcome = papers.upload_pdf(filename, data, upload.content_type or "", keep_duplicate)
        except papers.PaperError as exc:
            outcome = {"status": "error", "message": str(exc)}
        if isinstance(outcome.get("document"), dict):
            seq = outcome["document"].get("seq")
            outcome["document"]["label"] = f"P{seq:03d}" if seq else ""
            if outcome["status"] in ("created", "attached"):
                store.record_event("upload", outcome["document"].get("id", ""))
        results.append({"filename": filename, **outcome})

    created = sum(1 for item in results if item["status"] == "created")
    duplicates = sum(1 for item in results if item["status"] == "duplicate")
    attached = sum(1 for item in results if item["status"] == "attached")
    failures = [f"{item['filename']}：{item.get('message', '处理失败')}"
                for item in results if item["status"] == "error"]
    if created or attached:
        store.set_meta("mode", "真实分析")
    return {"results": results, "created": created, "duplicates": duplicates,
            "attached": attached, "errors": failures}


@app.post("/api/papers/import")
def import_papers(request: PaperImportRequest) -> Dict[str, Any]:
    """把勾选的检索结果导入文献库；有 DOI 时先二次核对，再尝试下载 OA PDF。"""
    if not request.papers:
        raise HTTPException(status_code=400, detail="请先勾选要导入的文献")
    results: List[Dict[str, Any]] = []
    for item in request.papers:
        try:
            outcome = papers.import_search_result(item.model_dump(), request.download_pdf)
        except (literature.LiteratureError, papers.PaperError) as exc:
            outcome = {"status": "error", "message": str(exc), "title": item.title}
        if isinstance(outcome.get("document"), dict):
            seq = outcome["document"].get("seq")
            outcome["document"]["label"] = f"P{seq:03d}" if seq else ""
            if outcome["status"] in ("created", "attached"):
                store.record_event("import", outcome["document"].get("id", ""))
        results.append(outcome)

    created = sum(1 for item in results if item["status"] == "created")
    attached = sum(1 for item in results if item["status"] == "attached")
    if created or attached:
        store.set_meta("mode", "真实分析")
    return {
        "results": results,
        "created": created,
        "attached": attached,
        "duplicates": sum(1 for item in results if item["status"] == "duplicate"),
        "errors": [item.get("message", "导入失败") for item in results if item["status"] == "error"],
    }


def _sort_documents(documents: List[Document], sort: str) -> List[Document]:
    """Spec C 排序：缺失值恒末尾，同值用稳定排序保留原导入顺序。"""
    items = list(documents)

    def _split(field: str):
        present = [item for item in items if (getattr(item, field, "") or "").strip()]
        missing = [item for item in items if not (getattr(item, field, "") or "").strip()]
        return present, missing

    def _time_sort(field: str, descending: bool) -> List[Document]:
        present, missing = _split(field)
        present.sort(key=lambda item: (getattr(item, field, "") or "").strip(), reverse=descending)
        missing.sort(key=lambda item: item.seq or 0)
        return present + missing

    if sort == "created_desc":
        return _time_sort("created_at", True)
    if sort == "created_asc":
        return _time_sort("created_at", False)
    if sort == "published_desc":
        return _time_sort("published_at", True)
    if sort == "published_asc":
        return _time_sort("published_at", False)
    if sort == "read_desc":
        return _time_sort("last_read_at", True)
    if sort == "read_asc":
        return _time_sort("last_read_at", False)
    if sort == "year_desc":
        present = [item for item in items if item.year is not None]
        missing = [item for item in items if item.year is None]
        return sorted(present, key=lambda item: item.year or 0, reverse=True) + sorted(
            missing, key=lambda item: item.seq or 0)
    if sort == "year_asc":
        present = [item for item in items if item.year is not None]
        missing = [item for item in items if item.year is None]
        return sorted(present, key=lambda item: item.year or 0) + sorted(
            missing, key=lambda item: item.seq or 0)
    if sort in ("title_asc", "title_desc"):
        present = [item for item in items if (item.title or "").strip()]
        missing = [item for item in items if not (item.title or "").strip()]
        present.sort(key=lambda item: _TITLE_KEY((item.title or "").strip()), reverse=sort == "title_desc")
        missing.sort(key=lambda item: item.seq or 0)
        return present + missing
    # 默认（含未知值）按导入时间倒序
    return _time_sort("created_at", True)


@app.get("/api/papers")
def list_papers(q: str = "", category: str = "all", sort: str = "created_desc",
                page: int = 1, page_size: int = 20, starred: int = 0) -> Dict[str, Any]:
    """文献库列表：支持搜索、分类筛选、只看收藏、排序与分页。"""
    if category not in PAPER_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"未知分类：{category}")
    documents = store.list_documents()
    counts = {"all": len(documents), "starred": sum(1 for document in documents if document.starred)}
    for name in PAPER_CATEGORIES - {"all"}:
        counts[name] = sum(1 for document in documents if _category_of(document).get(name))

    filtered = _filter_papers(documents, q, category)
    if starred:
        filtered = [document for document in filtered if document.starred]
    filtered = _sort_documents(filtered, sort)

    page = max(1, page)
    page_size = max(1, min(page_size, 100))
    start = (page - 1) * page_size
    memberships = store.membership_map()
    items = []
    for document in filtered[start:start + page_size]:
        items.append(_with_folders(document, memberships))
    return {"items": items, "total": len(filtered), "page": page,
            "page_size": page_size, "counts": counts}


@app.post("/api/papers/star")
def star_papers(request: StarRequest) -> Dict[str, Any]:
    """批量设置或取消收藏星标。"""
    if not request.ids:
        raise HTTPException(status_code=400, detail="请先选择文献")
    updated = store.set_starred(request.ids, request.starred)
    return {"updated": updated, "starred": request.starred}


@app.get("/api/papers/{paper_id}")
def get_paper(paper_id: str) -> Dict[str, Any]:
    document = store.get_document(paper_id)
    if not document:
        raise HTTPException(status_code=404, detail="文献不存在")
    # 打开论文正文即视为阅读，更新最近阅读时间（不改变导入/解析/编辑时间）
    store.touch_last_read(paper_id)
    document = store.get_document(paper_id)
    return _with_folders(document, store.membership_map())


@app.get("/api/papers/{paper_id}/pdf")
def get_paper_pdf(paper_id: str, download: int = 0) -> FileResponse:
    # 回收站中的文献仍保留附件，允许预览，恢复后可继续使用
    document = store.get_document(paper_id, include_deleted=True)
    if not document:
        raise HTTPException(status_code=404, detail="文献不存在")
    try:
        path = papers.pdf_abs_path(document)
    except papers.PaperError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if path is None:
        raise HTTPException(status_code=404, detail="该文献没有 PDF 附件")
    return FileResponse(
        path, media_type="application/pdf",
        filename=document.pdf_name or path.name,
        content_disposition_type="attachment" if download else "inline",
    )


@app.delete("/api/papers/{paper_id}/pdf")
def delete_paper_pdf(paper_id: str) -> Dict[str, Any]:
    try:
        document = papers.remove_pdf(paper_id)
    except papers.PaperError as exc:
        status = 404 if "不存在" in str(exc) else 400
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    return {"document": document.model_dump()}


@app.post("/api/papers/{paper_id}/attach-pdf")
async def attach_paper_pdf(paper_id: str, file: UploadFile = File(...)) -> Dict[str, Any]:
    """为已有题录补充本地 PDF 附件（只补空字段，不新建记录）。"""
    data = await file.read()
    try:
        outcome = papers.attach_pdf(paper_id, file.filename or "document.pdf", data,
                                    file.content_type or "")
    except papers.PaperError as exc:
        status = 404 if "不存在" in str(exc) else 400
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    document = outcome["document"]
    seq = document.get("seq")
    document["label"] = f"P{seq:03d}" if seq else ""
    return {"document": document, "warnings": outcome.get("warnings", [])}


@app.post("/api/papers/{paper_id}/reparse")
def reparse_paper(paper_id: str) -> Dict[str, Any]:
    try:
        document = papers.reparse(paper_id)
    except papers.PaperError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    payload = document.model_dump()
    payload["label"] = document.label
    return payload


@app.post("/api/papers/{paper_id}/analyze")
def analyze_paper(paper_id: str) -> Dict[str, Any]:
    try:
        # 先判断模型是否可用：未配置 DeepSeek 时直接提示配置，不把它误报成文献问题
        if not ai.load_config().api_key.strip():
            raise ai.AIConfigError("请先配置 DeepSeek：缺少 DEEPSEEK_API_KEY，无法执行 AI 分析")
        document = papers.analyze(paper_id)
    except papers.PaperError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (ai.AIConfigError, ai.AICallError) as exc:
        raise _ai_http_error(exc) from exc
    payload = document.model_dump()
    payload["label"] = document.label
    store.record_event("ai_analysis", paper_id)
    return payload


@app.put("/api/papers/{paper_id}")
def update_paper(paper_id: str, request: PaperUpdateRequest) -> Dict[str, Any]:
    changes = {key: value for key, value in request.model_dump().items() if value is not None}
    try:
        outcome = papers.update_metadata(paper_id, changes)
    except papers.PaperError as exc:
        status = 404 if "不存在" in str(exc) else 400
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    document = outcome.get("document") or {}
    if isinstance(document, dict):
        document["label"] = f"P{document['seq']:03d}" if document.get("seq") else ""
    return {"document": document, "warnings": outcome.get("warnings", [])}


@app.delete("/api/papers/{paper_id}")
def delete_paper(paper_id: str) -> Dict[str, Any]:
    """删除即移入回收站：保留附件 30 天，可随时恢复。"""
    result = papers.trash([paper_id])
    if not result["deleted"]:
        raise HTTPException(status_code=404, detail="文献不存在")
    return result


@app.post("/api/papers/batch-delete")
def batch_delete_papers(request: BatchDeleteRequest) -> Dict[str, Any]:
    if not request.ids:
        raise HTTPException(status_code=400, detail="请先选择要删除的文献")
    return papers.trash(request.ids)


# ---------------------------------------------------------------------------
# 项目：把聊天、文件与自定义指令集中保存的工作区
# ---------------------------------------------------------------------------


@app.get("/api/projects")
def list_projects() -> Dict[str, Any]:
    return {"items": store.list_projects()}


@app.post("/api/projects")
def create_project(request: ProjectRequest) -> Dict[str, Any]:
    try:
        return store.create_project(
            request.name, request.memory_mode, request.description,
            icon=request.icon, color=request.color)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/projects/{project_id}")
def update_project(project_id: str, request: ProjectUpdateRequest) -> Dict[str, Any]:
    """项目设置：改名、改简介、置顶或取消置顶、改图标/颜色。"""
    try:
        project = store.update_project(
            project_id, name=request.name, description=request.description,
            pinned=request.pinned, icon=request.icon, color=request.color)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not project:
        raise HTTPException(status_code=404, detail="项目不存在")
    return project


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> Dict[str, Any]:
    if not store.delete_project(project_id):
        raise HTTPException(status_code=404, detail="项目不存在")
    return {"deleted": 1}


# ---------------------------------------------------------------------------
# 文献库：分组 / 收藏夹 / 回收站
# ---------------------------------------------------------------------------


@app.get("/api/library/folders")
def list_library_folders(kind: str = "group") -> Dict[str, Any]:
    _folder_kind(kind)
    return {"kind": kind, "items": [folder.model_dump() for folder in store.list_folders(kind)]}


def _reapply_smart_groups() -> None:
    """智能分组规则变更后，按规则重算全库归属。"""
    for document in store.list_documents():
        store.apply_smart_groups(document)


@app.post("/api/library/folders")
def create_library_folder(request: FolderRequest) -> Dict[str, Any]:
    _folder_kind(request.kind)
    try:
        folder = store.create_folder(request.kind, request.name, request.rule)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if folder.smart:
        _reapply_smart_groups()
    return folder.model_dump()


@app.patch("/api/library/folders/{kind}/{folder_id}")
def rename_library_folder(kind: str, folder_id: str, request: FolderRequest) -> Dict[str, Any]:
    _folder_kind(kind)
    try:
        folder = store.rename_folder(kind, folder_id, request.name, request.rule or None)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not folder:
        raise HTTPException(status_code=404, detail="分组不存在")
    if kind == "group" and folder.smart:
        _reapply_smart_groups()
    return folder.model_dump()


@app.delete("/api/library/folders/{kind}/{folder_id}")
def delete_library_folder(kind: str, folder_id: str) -> Dict[str, Any]:
    _folder_kind(kind)
    if not store.delete_folder(kind, folder_id):
        raise HTTPException(status_code=404, detail="分组不存在")
    return {"deleted": 1}


@app.get("/api/library/folders/{kind}/{folder_id}/papers")
def list_folder_papers(kind: str, folder_id: str, sort: str = "created_desc") -> Dict[str, Any]:
    _folder_kind(kind)
    ids = set(store.list_folder_doc_ids(kind, folder_id))
    memberships = store.membership_map()
    # 收藏/分组沿用同一套排序规则（缺失值末尾、稳定排序）
    matched = _sort_documents([doc for doc in store.list_documents() if doc.id in ids], sort)
    items = [_with_folders(doc, memberships) for doc in matched]
    return {"items": items, "total": len(items)}


@app.post("/api/library/folders/{kind}/{folder_id}/papers")
def add_folder_papers(kind: str, folder_id: str, request: FolderPaperRequest) -> Dict[str, Any]:
    _folder_kind(kind)
    if not request.ids:
        raise HTTPException(status_code=400, detail="请先选择文献")
    try:
        added = store.add_folder_docs(kind, folder_id, request.ids)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"added": added}


@app.post("/api/library/folders/{kind}/{folder_id}/papers/remove")
def remove_folder_papers(kind: str, folder_id: str, request: FolderPaperRequest) -> Dict[str, Any]:
    _folder_kind(kind)
    if not request.ids:
        raise HTTPException(status_code=400, detail="请先选择文献")
    try:
        removed = store.remove_folder_docs(kind, folder_id, request.ids)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"removed": removed}


@app.get("/api/library/trash")
def list_trash() -> Dict[str, Any]:
    """回收站：返回剩余天数，到期只清理应用管理的记录与附件副本。"""
    now = datetime.now().astimezone()
    items = []
    for document in store.list_deleted():
        try:
            deleted = datetime.fromisoformat(document.deleted_at)
        except ValueError:
            deleted = now
        expires = deleted + timedelta(days=store.TRASH_DAYS)
        days_left = max(0, math.ceil((expires - now).total_seconds() / 86400))
        payload = _paper_payload(document)
        payload.update({"expires_at": expires.isoformat(timespec="seconds"),
                        "days_left": days_left})
        items.append(payload)
    return {"items": items, "total": len(items), "keep_days": store.TRASH_DAYS}


@app.post("/api/library/trash/restore")
def restore_trash(request: TrashRequest) -> Dict[str, Any]:
    if not request.ids:
        raise HTTPException(status_code=400, detail="请先选择要恢复的文献")
    return papers.restore(request.ids)


@app.post("/api/library/trash/empty")
def empty_trash(request: TrashRequest) -> Dict[str, Any]:
    ids = [document.id for document in store.list_deleted()] if request.all else request.ids
    if not ids:
        raise HTTPException(status_code=400, detail="回收站已经是空的")
    return papers.purge(ids)


@app.post("/api/library/trash/purge-expired")
def purge_expired_trash() -> Dict[str, Any]:
    return papers.purge_expired()


# ---------------------------------------------------------------------------
# 数据看板：真实使用事件，不编造指标
# ---------------------------------------------------------------------------


@app.get("/api/analytics/summary")
def analytics(days: int = 7) -> Dict[str, Any]:
    return store.analytics_summary(days)


@app.post("/api/analytics/events")
def record_event(request: EventRequest) -> Dict[str, Any]:
    if request.kind not in store.EVENT_KINDS:
        raise HTTPException(status_code=400, detail=f"未知事件类型：{request.kind}")
    amount = request.amount
    if request.kind == "page_active":
        amount = max(0.0, min(float(amount or 0), 3600.0))
    else:
        amount = 1.0
    store.record_event(request.kind, request.doc_id, amount)
    return {"ok": True}


@app.post("/api/papers/query-hints")
def paper_query_hints(request: PaperSearchRequest) -> Dict[str, Any]:
    """用 DeepSeek 把自然语言需求整理成检索词；不生成任何文献信息。"""
    try:
        return ai.suggest_keywords(request.query)
    except (ai.AIConfigError, ai.AICallError) as exc:
        raise _ai_http_error(exc) from exc


@app.get("/api/feed")
def feed_items(topic: str = "all") -> Dict[str, Any]:
    """首页纺织研究动态：OpenAlex 近 90 天题录，走后端缓存；过期时后台检查更新。"""
    try:
        return feed.get_feed(topic)
    except literature.LiteratureError as exc:
        raise _literature_http_error(exc) from exc


@app.post("/api/feed/refresh")
def feed_refresh(request: FeedRefreshRequest) -> Dict[str, Any]:
    """手动刷新研究动态：并发请求合并为一次抓取；没有新论文时 updated=False。"""
    try:
        return feed.refresh_for_request(request.topic)
    except literature.LiteratureError as exc:
        raise _literature_http_error(exc) from exc


@app.get("/api/feed/graphical-abstract")
def feed_graphical_abstract(doi: str = "") -> Response:
    """同源交付已核验的图文摘要图片，避免来源站禁止外链或浏览器拦截。"""
    try:
        data, content_type = feed.fetch_graphical_image(doi)
    except feed.FeedError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(content=data, media_type=content_type,
                    headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/feed/takeaway")
def feed_takeaway(topic: str = "all", key: str = "") -> Dict[str, Any]:
    """单篇中文研究要点：DeepSeek 依据原始摘要生成并缓存，失败不抛 5xx。"""
    if not key.strip():
        raise HTTPException(status_code=400, detail="缺少条目标识")
    return feed.get_takeaway(topic, key.strip())


@app.get("/api/documents")
def documents() -> List[Dict[str, Any]]:
    return [_paper_payload(document) for document in store.list_documents()]


@app.post("/api/demo/load")
def load_demo() -> Dict[str, Any]:
    store.clear_all()
    documents = [Document(**item) for item in DEMO_DOCUMENTS]
    store.save_documents(documents)
    store.set_meta("mode", "演示模式")
    return {"count": len(documents), "mode": "演示模式"}


def _selected_documents(doc_ids: List[str]) -> List[Any]:
    """按勾选 id 取真实文献，保持勾选顺序，忽略无效 id。"""
    wanted = list(dict.fromkeys(doc_ids or []))
    if not wanted:
        raise HTTPException(status_code=400, detail="请先勾选文献")
    by_id = {doc.id: doc for doc in store.list_documents()}
    docs = [by_id[doc_id] for doc_id in wanted if doc_id in by_id]
    if not docs:
        raise HTTPException(status_code=400, detail="勾选的文献不在当前文献库中")
    return docs


def _admit_selected(doc_ids: List[str], *, minimum: int, kind: str) -> Dict[str, Any]:
    """按来源准入规则筛选勾选文献：题名可识别且可追溯的分析内容；不足时提示还差几篇。"""
    docs = _selected_documents(doc_ids)
    outcome = eligibility.admit(docs, minimum=minimum)
    if outcome["shortage"]:
        raise HTTPException(status_code=400, detail=eligibility.shortage_message(
            kind, minimum, len(docs), len(outcome["admitted"]), outcome["excluded"]))
    return {**outcome, "requested_ids": [doc.id for doc in docs]}


@app.post("/api/analysis/compare-selected")
def compare_selected(request: SelectedDocsRequest, nr_topics: int = 4,
                     _user: Optional[Dict[str, Any]] = Depends(require_login_if_enforced)) -> Dict[str, Any]:
    """按勾选文献分组并生成比较；AI 失败仍返回真实分组与状态。"""
    admitted = _admit_selected(request.doc_ids, minimum=2, kind="compare")
    docs = admitted["admitted"]
    payload = compare.compare([doc.model_dump() for doc in docs], nr_topics)
    payload["scope"] = eligibility.scope_payload(
        docs, admitted["excluded"], admitted["requested_ids"])
    try:
        payload["comparison"] = analysis_comparison.build_comparison(
            [doc.id for doc in docs], "research"
        )
    except (ValueError, KeyError):
        # 旧对比接口保持可用：报告缓存不完整时只返回原有分组结果。
        pass
    return payload


@app.post("/api/analysis/cluster")
def cluster(request: ClusterRequest,
            _user: Optional[Dict[str, Any]] = Depends(require_login_if_enforced)) -> Dict[str, Any]:
    """传 doc_ids 时只聚类勾选文献；不传时保持全库入口。"""
    excluded: List[Dict[str, Any]] = []
    if request.doc_ids:
        admitted = _admit_selected(request.doc_ids, minimum=1, kind="graph")
        docs = admitted["admitted"]
        excluded = admitted["excluded"]
    else:
        docs = store.list_documents()
    if not docs:
        raise HTTPException(status_code=400, detail="请先导入文献或加载演示数据")
    task_id = uuid.uuid4().hex
    topics_raw = algorithms.cluster_abstracts([doc.model_dump() for doc in docs], request.nr_topics)
    topic_of: Dict[str, str] = {}
    for topic in topics_raw:
        for doc_id in topic["representative_docs"]:
            topic_of[doc_id] = topic["id"]
    for doc in docs:
        doc.topic_id = topic_of.get(doc.id)
    store.save_documents(docs)
    from .schemas import Topic
    store.save_topics([Topic(**topic) for topic in topics_raw])
    scope_ids = [doc.id for doc in docs] if request.doc_ids else []
    return {
        "task_id": task_id,
        "status": "成功",
        "topics": store.list_topics(),
        "scope": {"doc_ids": scope_ids, "limited": bool(scope_ids), "excluded": excluded},
    }


@app.get("/api/analysis/topics")
def topics() -> List[Any]:
    return store.list_topics()


@app.post("/api/review/package")
def review_package(_user: Optional[Dict[str, Any]] = Depends(require_login_if_enforced)) -> Dict[str, str]:
    # 综述导出只带入合格文献；待补全的旧记录不进入导出结果
    eligible_docs, _excluded = eligibility.eligible_documents(store.list_documents())
    docs = [doc.model_dump() for doc in eligible_docs]
    topics = [topic.model_dump() for topic in store.list_topics()]
    gaps = [gap.model_dump() for gap in store.list_gaps()]
    markdown = algorithms.build_package(docs, topics, gaps)
    return {"markdown": markdown}


@app.post("/api/gaps/analyze")
def analyze_gaps(request: Optional[SelectedDocsRequest] = None,
                 _user: Optional[Dict[str, Any]] = Depends(require_login_if_enforced)) -> Dict[str, Any]:
    """融合聚类与 AI 精读结果；传 doc_ids 只扫描勾选文献，至少 2 篇可分析文献。"""
    all_docs = store.list_documents()
    if not all_docs:
        raise HTTPException(status_code=400, detail="请先导入文献")
    selected_ids: List[str] = []
    requested_ids: List[str] = []
    if request and request.doc_ids:
        admitted = _admit_selected(request.doc_ids, minimum=2, kind="gaps")
        docs = admitted["admitted"]
        excluded = admitted["excluded"]
        requested_ids = admitted["requested_ids"]
        selected_ids = [doc.id for doc in docs]
    else:
        admitted = eligibility.admit(all_docs, minimum=2)
        docs = admitted["admitted"]
        excluded = admitted["excluded"]
        requested_ids = [doc.id for doc in all_docs]
        if admitted["shortage"]:
            raise HTTPException(status_code=400, detail=eligibility.shortage_message(
                "gaps", 2, len(all_docs), len(docs), excluded))

    payloads = [doc.model_dump() for doc in docs]
    topics = algorithms.cluster_abstracts(payloads, 4)
    reports = {doc.id: analysis_reports.get_cached_report(doc.id) for doc in docs}
    gaps = algorithms.find_gaps(payloads, topics, reports)
    existing = {gap.id for gap in store.list_gaps()}
    from .schemas import GapCandidate
    store.save_gaps([GapCandidate(**gap) for gap in gaps])
    fresh = len({gap["id"] for gap in gaps} - existing)
    if fresh:
        store.record_event("gap_saved", amount=float(fresh))
    candidate_ids = {gap["id"] for gap in gaps}
    saved = {gap.id: gap.model_dump() for gap in store.list_gaps() if gap.id in candidate_ids}
    ordered = [saved[gap_id] for gap_id in candidate_ids if gap_id in saved]
    scope = eligibility.scope_payload(docs, excluded, requested_ids, limited=bool(selected_ids))
    if not selected_ids:
        # 全库范围沿用原约定：doc_ids 为空表示未限定勾选；合格文献见 used_doc_ids
        scope["doc_ids"] = []
        scope["used_doc_ids"] = [doc.id for doc in docs]
    return {
        "count": len(ordered),
        "new_count": fresh,
        "gaps": ordered,
        "clusters": topics,
        "scope": scope,
    }


@app.get("/api/gaps")
def gaps() -> List[Any]:
    return store.list_gaps()


@app.patch("/api/gaps/{gap_id}/verify")
def verify_gap(gap_id: str, request: VerifyRequest,
               _user: Optional[Dict[str, Any]] = Depends(require_login_if_enforced)) -> Dict[str, Any]:
    updated = store.set_gap_status(gap_id, request.status, request.note)
    if not updated:
        raise HTTPException(status_code=404, detail="候选不存在")
    return updated.model_dump()


@app.get("/api/graph")
def graph() -> Dict[str, Any]:
    eligible_docs, _excluded = eligibility.eligible_documents(store.list_documents())
    docs = [doc.model_dump() for doc in eligible_docs]
    topics = [topic.model_dump() for topic in store.list_topics()]
    nodes, links = algorithms.build_graph(docs, topics)
    return {"nodes": nodes, "links": links}


@app.get("/api/trends")
def trends() -> List[Dict[str, Any]]:
    docs = [doc.model_dump() for doc in store.list_documents()]
    topics = [topic.model_dump() for topic in store.list_topics()]
    return algorithms.trend_series(docs, topics)


# ---- 合法开放源批量补全文 ----
@app.get("/api/fulltext/backfill/candidates")
def fulltext_backfill_candidates() -> List[Dict[str, Any]]:
    """列出可补全文的仅题录文献，以及被跳过的文献和原因。"""
    return fulltext_backfill.candidate_payload()


@app.post("/api/fulltext/backfill/start")
def fulltext_backfill_start(request: BackfillStartRequest,
                            _user: Optional[Dict[str, Any]] = Depends(require_login_if_enforced)) -> Dict[str, Any]:
    """启动后台补全文任务，返回任务号；实时状态通过 SSE 接口订阅。"""
    try:
        return fulltext_backfill.start_job(
            request.ids, request.cooldown_hours, request.use_institutional_proxy)
    except fulltext_backfill.BackfillError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/fulltext/backfill/{job_id}/events")
def fulltext_backfill_events(job_id: str) -> StreamingResponse:
    """SSE：逐篇推送补全文进度，完成后发送 done 事件并关闭。"""
    try:
        fulltext_backfill.get_job(job_id)
    except fulltext_backfill.BackfillError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return StreamingResponse(
        fulltext_backfill.event_stream(job_id), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/fulltext/backfill/{job_id}")
def fulltext_backfill_status(job_id: str) -> Dict[str, Any]:
    try:
        return fulltext_backfill.get_job(job_id).snapshot()
    except fulltext_backfill.BackfillError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/fulltext/backfill/{job_id}/report")
def fulltext_backfill_report(job_id: str) -> Response:
    try:
        job = fulltext_backfill.get_job(job_id)
    except fulltext_backfill.BackfillError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    report = job.report or fulltext_backfill.build_markdown_report(job)
    return Response(content=report, media_type="text/markdown; charset=utf-8")


@app.exception_handler(Exception)
async def unhandled_error(_request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=500, content={"error": str(exc)})
