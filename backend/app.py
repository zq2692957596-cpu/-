"""K04 Textile Research AI 后端 API。运行：uvicorn backend.app:app --port 5174"""
from __future__ import annotations

import shutil
import tempfile
import uuid
from pathlib import Path
from typing import Any, Dict, List

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from . import ai, algorithms, store
from .demo_data import DEMO_DOCUMENTS
from .schemas import Document

app = FastAPI(title="K04 Textile Research AI API", version="1.0.0")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)


@app.on_event("startup")
def startup() -> None:
    store.init()


class ClusterRequest(BaseModel):
    nr_topics: int = 8


class VerifyRequest(BaseModel):
    status: str
    note: str = ""


class ReviewRequest(BaseModel):
    question: str = "可穿戴智能纺织品的水洗耐久性"


class InterpretRequest(BaseModel):
    doc_id: str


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


@app.post("/api/documents/import")
async def import_documents(files: List[UploadFile] = File(...)) -> Dict[str, Any]:
    parsed: List[Dict[str, Any]] = []
    errors: List[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        for upload in files:
            path = Path(tmp) / upload.filename
            with open(path, "wb") as handle:
                shutil.copyfileobj(upload.file, handle)
            try:
                if path.suffix.lower() == ".csv":
                    parsed.extend(algorithms.parse_csv_bytes(path.read_bytes()))
                elif path.suffix.lower() == ".pdf":
                    parsed.append(algorithms.parse_pdf_file(path))
                else:
                    errors.append(f"{upload.filename}: 不支持的格式")
            except Exception as exc:
                errors.append(f"{upload.filename}: {exc}")
    documents = [Document(**item) for item in parsed]
    store.save_documents(documents)
    store.set_meta("mode", "真实分析")
    return {"documents": documents, "errors": errors, "count": len(documents)}


@app.get("/api/documents")
def documents() -> List[Document]:
    return store.list_documents()


@app.post("/api/demo/load")
def load_demo() -> Dict[str, Any]:
    store.clear_all()
    documents = [Document(**item) for item in DEMO_DOCUMENTS]
    store.save_documents(documents)
    store.set_meta("mode", "演示模式")
    return {"count": len(documents), "mode": "演示模式"}


@app.post("/api/analysis/cluster")
def cluster(request: ClusterRequest) -> Dict[str, Any]:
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
    return {"task_id": task_id, "status": "成功", "topics": store.list_topics()}


@app.get("/api/analysis/topics")
def topics() -> List[Any]:
    return store.list_topics()


@app.post("/api/review/package")
def review_package() -> Dict[str, str]:
    docs = [doc.model_dump() for doc in store.list_documents()]
    topics = [topic.model_dump() for topic in store.list_topics()]
    gaps = [gap.model_dump() for gap in store.list_gaps()]
    markdown = algorithms.build_package(docs, topics, gaps)
    return {"markdown": markdown}


@app.post("/api/gaps/analyze")
def analyze_gaps() -> Dict[str, Any]:
    docs = store.list_documents()
    if not docs:
        raise HTTPException(status_code=400, detail="请先导入文献")
    topics = [topic.model_dump() for topic in store.list_topics()]
    gaps = algorithms.find_gaps([doc.model_dump() for doc in docs], topics)
    from .schemas import GapCandidate
    store.save_gaps([GapCandidate(**gap) for gap in gaps])
    return {"count": len(gaps), "gaps": store.list_gaps()}


@app.get("/api/gaps")
def gaps() -> List[Any]:
    return store.list_gaps()


@app.patch("/api/gaps/{gap_id}/verify")
def verify_gap(gap_id: str, request: VerifyRequest) -> Dict[str, Any]:
    updated = store.set_gap_status(gap_id, request.status, request.note)
    if not updated:
        raise HTTPException(status_code=404, detail="候选不存在")
    return updated.model_dump()


@app.get("/api/graph")
def graph() -> Dict[str, Any]:
    docs = [doc.model_dump() for doc in store.list_documents()]
    topics = [topic.model_dump() for topic in store.list_topics()]
    nodes, links = algorithms.build_graph(docs, topics)
    return {"nodes": nodes, "links": links}


@app.get("/api/trends")
def trends() -> List[Dict[str, Any]]:
    docs = [doc.model_dump() for doc in store.list_documents()]
    topics = [topic.model_dump() for topic in store.list_topics()]
    return algorithms.trend_series(docs, topics)


@app.exception_handler(Exception)
async def unhandled_error(_request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=500, content={"error": str(exc)})
