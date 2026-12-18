"""首页「纺织研究动态」：OpenAlex 近 90 天论文，带缓存、后台刷新与 AI 要点。

原则：
- 题录数据只来自检索接口的真实返回，缺字段就留空，不补造；
- 图文摘要（Graphical Abstract）只认明确标注且可核验来源的图片；
  OpenAlex / Crossref 题录成功不等于拿到摘要图，正文配图也不能冒充图文摘要。
  已核验条目在 GRAPHICAL_ABSTRACTS 白名单中登记，图片经同源接口交付，避免外链拦截；
- 中文要点由 DeepSeek 根据原始摘要生成并缓存，生成失败不阻塞查看原文与入库；
- 缓存与刷新都在后端完成：GET 走缓存（超过 24 小时触发一次后台刷新），
  手动刷新合并同时发生的请求；图片元数据在刷新时一并写入缓存。
"""
from __future__ import annotations

import json
import re
import threading
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote
from urllib.request import Request, urlopen

from . import ai, literature, store

FEED_MAX_AGE_HOURS = 24
FEED_PER_PAGE = 100
FEED_ITEM_LIMIT = 120
TAKEAWAY_MAX_CHARS = 1600

# 主题筛选：全部主题是下面三个主题查询的并集
TOPICS: Dict[str, Dict[str, Any]] = {
    "all": {
        "label": "全部主题",
        "queries": ["smart textile sensor actuator", "flexible electronics wearable",
                    "functional fibers fabrics"],
        "post": re.compile(r"fiber|fibre|yarn|fabric|textile|knitted|woven|wearable|e-textile|纺织|纤维|纱线|织物|可穿戴", re.I),
    },
    "smart": {
        "label": "智能纺织",
        "queries": ["smart textile"],
        "post": re.compile(r"fiber|fibre|yarn|fabric|textile|knitted|woven|wearable|e-textile|纺织|纤维|纱线|织物|可穿戴", re.I),
    },
    "flexo": {
        "label": "柔性电子",
        "queries": ["flexible electronics"],
        # 柔性电子结果需与纤维、纱线或织物相关
        "post": re.compile(r"fiber|fibre|yarn|fabric|textile|knitted|woven|wearable|e-textile|纺织|纤维|纱线|织物|可穿戴", re.I),
    },
    "functional": {
        "label": "功能纤维与织物",
        "queries": ["functional fibers fabrics"],
        "post": re.compile(r"fiber|fibre|yarn|fabric|textile|knitted|woven|纺织|纤维|纱线|织物|可穿戴", re.I),
    },
}

CACHE_KEY_PREFIX = "feed_cache_v1_"
UPDATED_KEY_PREFIX = "feed_updated_v1_"
TAKEAWAYS_KEY = "feed_takeaways_v1"

# 已人工核验的图文摘要：MDPI Textiles 6(4):137，页面明确标注 Graphical Abstract，
# 文章 CC BY 4.0，原图为 mdpi-res.com 上的 -ag-550.jpg。只登记核验过的 DOI，
# 不把题录接口里的 pdf_url / 正文图当作摘要图。
GRAPHICAL_ABSTRACTS: Dict[str, Dict[str, str]] = {
    "10.3390/textiles6040137": {
        "origin_url": "https://mdpi-res.com/textiles/textiles-06-00137/article_deploy/html/images/textiles-06-00137-ag-550.jpg",
        "image_source": "MDPI · Graphical Abstract",
        "image_source_url": "https://www.mdpi.com/2673-7248/6/4/137",
        "image_license": "CC BY 4.0",
    }
}
IMAGE_MAX_BYTES = 5 * 1024 * 1024
IMAGE_CACHE_MAX = 32

# 刷新合并：同一主题同时只有一个真实请求，其余调用等待共享结果
_refresh_state: Dict[str, Dict[str, Any]] = {}
_state_guard = threading.Lock()
_image_cache: Dict[str, Tuple[bytes, str]] = {}
_image_guard = threading.Lock()


class FeedError(RuntimeError):
    """研究动态获取失败。"""


def topic_label(topic: str) -> str:
    return str(TOPICS.get(topic, TOPICS["all"])["label"])


def _now_iso() -> str:
    return store.now_iso()


def _meta_json(key: str, default: Any) -> Any:
    raw = store.get_meta(key, "")
    if not raw:
        return default
    try:
        return json.loads(raw)
    except ValueError:
        return default


def _item_key(doi: str, external_id: str) -> str:
    return f"doi:{doi}" if doi else f"id:{external_id}"


def _cache_key(topic: str) -> str:
    return f"{CACHE_KEY_PREFIX}{topic}"


def _updated_key(topic: str) -> str:
    return f"{UPDATED_KEY_PREFIX}{topic}"


def graphical_abstract_meta(doi: str) -> Optional[Dict[str, str]]:
    """只返回已核验图文摘要；返回值为新字典，避免调用方改到白名单。"""
    normalized = literature.normalize_doi(str(doi or ""))
    source = GRAPHICAL_ABSTRACTS.get(normalized)
    if not source:
        return None
    return {
        "image_url": f"/api/feed/graphical-abstract?doi={quote(normalized, safe='')}",
        **source,
    }


def _with_graphical_abstract(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """把已核验图片元数据写入抓取结果，随研究动态缓存一起保存。"""
    for item in items:
        meta = graphical_abstract_meta(str(item.get("doi") or ""))
        item.update(meta or {
            "image_url": "", "image_source": "", "image_source_url": "", "image_license": ""
        })
    return items


def fetch_graphical_image(doi: str) -> Tuple[bytes, str]:
    """按 DOI 白名单取回图片字节；同源接口交付，禁止任意 URL 代理。"""
    normalized = literature.normalize_doi(str(doi or ""))
    meta = GRAPHICAL_ABSTRACTS.get(normalized)
    if not meta:
        raise FeedError("该论文没有已核验的图文摘要")
    with _image_guard:
        cached = _image_cache.get(normalized)
    if cached:
        return cached
    request = Request(meta["origin_url"], headers={"User-Agent": "K04-Research-Workbench/2.0"})
    try:
        with urlopen(request, timeout=25) as response:
            content_type = str(response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if content_type not in {"image/jpeg", "image/png", "image/webp"}:
                raise FeedError(f"来源返回的不是图片：{content_type or '未知类型'}")
            data = response.read(IMAGE_MAX_BYTES + 1)
    except FeedError:
        raise
    except Exception as exc:
        raise FeedError(f"图文摘要图片获取失败：{exc}") from exc
    if len(data) > IMAGE_MAX_BYTES:
        raise FeedError("图文摘要图片超过允许大小")
    with _image_guard:
        if len(_image_cache) >= IMAGE_CACHE_MAX:
            _image_cache.clear()
        _image_cache[normalized] = (data, content_type)
    return data, content_type


def _fetch_openalex_list(query: str, since: str) -> List[Dict[str, Any]]:
    params = {
        "per-page": FEED_PER_PAGE,
        "page": 1,
        "search": query,
        "filter": f"from_publication_date:{since}",
        "sort": "publication_date:desc",
    }
    payload = literature._get(f"{literature.OPENALEX_BASE_URL}/works", params)
    results: List[Dict[str, Any]] = []
    for item in payload.get("results") or []:
        if not item.get("title"):
            continue
        results.append(literature._openalex_to_result(item))
    return results


def _fetch_crossref_list(query: str, since: str, until: str) -> List[Dict[str, Any]]:
    """OpenAlex 限流或不可用时的兜底：Crossref 近 90 天，按相关性取回后按日期排序。

    不用 sort=published：那会忽略相关性，混入大量无关题录；
    用默认相关性排序 + 发表日期窗口（含上界，排除远期预出版），
    日期倒序在本地完成。
    """
    params = {
        "rows": FEED_PER_PAGE,
        "query.title": query,
        "filter": f"from-pub-date:{since},until-pub-date:{until},type:journal-article",
    }
    payload = literature._get(f"{literature.CROSSREF_BASE_URL}/works", params)
    results: List[Dict[str, Any]] = []
    for item in (payload.get("message") or {}).get("items") or []:
        if not item.get("title"):
            continue
        results.append(literature._crossref_to_result(item))
    return results


def _fetch_topic_items(topic: str) -> List[Dict[str, Any]]:
    """查询近 90 天论文：OpenAlex 优先、Crossref 兜底；去重、按发表日期倒序、按主题后筛。"""
    config = TOPICS.get(topic) or TOPICS["all"]
    until = date.today().isoformat()
    since = (date.today() - timedelta(days=90)).isoformat()
    seen: set = set()
    merged: List[Dict[str, Any]] = []
    for query in config["queries"]:
        try:
            batch = _fetch_openalex_list(query, since)
            provider = "OpenAlex"
        except literature.LiteratureError:
            # OpenAlex 限流或不可用：改用 Crossref 兜底，题录字段以来源为准
            batch = _fetch_crossref_list(query, since, until)
            provider = "Crossref"
        for result in batch:
            key = _item_key(result.get("doi", ""), result.get("external_id", ""))
            if key in seen:
                continue
            seen.add(key)
            if config.get("post"):
                haystack = f"{result.get('title', '')} {result.get('abstract', '')}"
                if not config["post"].search(haystack):
                    continue
            merged.append({**result, "provider": provider})
    merged.sort(key=lambda item: str(item.get("published_at") or ""), reverse=True)
    return _with_graphical_abstract(merged[:FEED_ITEM_LIMIT])


def _with_library_status(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """在缓存题录上叠加入库状态与图文摘要占位字段（每次读取时计算）。"""
    enriched: List[Dict[str, Any]] = []
    for item in items:
        doi = literature.normalize_doi(str(item.get("doi") or ""))
        document = store.find_by_doi(doi) if doi else None
        # 老缓存可能没有图片字段：读取时按白名单补齐；新缓存则保留刷新时写入的值
        meta = graphical_abstract_meta(doi) or {}
        enriched.append({
            "key": _item_key(doi, str(item.get("external_id") or "")),
            "doi": doi,
            "external_id": str(item.get("external_id") or ""),
            "title": str(item.get("title") or ""),
            "journal": str(item.get("journal") or ""),
            "published_at": str(item.get("published_at") or ""),
            "year": item.get("year"),
            "landing_url": str(item.get("landing_url") or ""),
            "abstract": str(item.get("abstract") or ""),
            "authors": item.get("authors") or [],
            "keywords": item.get("keywords") or [],
            "pdf_url": str(item.get("pdf_url") or ""),
            "open_access": bool(item.get("open_access")),
            "provider": str(item.get("provider") or "OpenAlex"),
            "image_url": str(item.get("image_url") or meta.get("image_url") or ""),
            "image_source": str(item.get("image_source") or meta.get("image_source") or ""),
            "image_source_url": str(item.get("image_source_url") or meta.get("image_source_url") or ""),
            "image_license": str(item.get("image_license") or meta.get("image_license") or ""),
            "in_library": bool(document),
            "doc_id": document.id if document else "",
            # 收藏状态与收藏夹、我的文献共享同一标记：首页星标据此显示实心或空心
            "starred": bool(document.starred) if document else False,
        })
    return enriched


def get_feed(topic: str) -> Dict[str, Any]:
    """读取研究动态：无缓存时同步抓取；缓存超过 24 小时触发一次后台刷新。"""
    topic = topic if topic in TOPICS else "all"
    cached = _meta_json(_cache_key(topic), [])
    updated_at = store.get_meta(_updated_key(topic), "")
    refreshing = False
    if not cached:
        items = _fetch_topic_items(topic)
        cached = items
        updated_at = _now_iso()
        store.set_meta(_cache_key(topic), json.dumps(items, ensure_ascii=False))
        store.set_meta(_updated_key(topic), updated_at)
    else:
        if _is_stale(updated_at):
            # 缓存过期：立即返回缓存内容，后台检查更新（同一时刻只会有一个）
            refreshing = _start_background_refresh(topic)

    return {
        "topic": topic,
        "label": topic_label(topic),
        "updated_at": updated_at,
        "total": len(cached),
        "items": _with_library_status(cached),
        "refreshing": refreshing,
    }


def _is_stale(updated_at: str) -> bool:
    if not updated_at:
        return True
    try:
        moment = datetime.fromisoformat(updated_at)
    except ValueError:
        return True
    # store.now_iso() 带时区偏移，统一换算到同一参考系再比较
    now = datetime.now(moment.tzinfo) if moment.tzinfo else datetime.now()
    return moment <= now - timedelta(hours=FEED_MAX_AGE_HOURS)


def _start_background_refresh(topic: str) -> bool:
    """启动后台刷新线程；返回是否有新刷新真正启动。"""
    with _state_guard:
        state = _refresh_state.get(topic)
        if state and state["thread"].is_alive():
            return False
        thread = threading.Thread(target=refresh_for_request, args=(topic,),
                                  name=f"feed-refresh-{topic}", daemon=True)
        _refresh_state[topic] = {"thread": thread, "done": threading.Event(), "running": False, "result": None}
        thread.start()
        return True


def refresh_topic(topic: str) -> Dict[str, Any]:
    """真实执行一次抓取并写入缓存（调用方负责合并并发）。"""
    fetched = _with_graphical_abstract(_fetch_topic_items(topic))
    old_items = _meta_json(_cache_key(topic), [])
    old_keys = {_item_key(str(item.get("doi") or ""), str(item.get("external_id") or ""))
                for item in old_items}
    added = sum(1 for item in fetched
                if _item_key(str(item.get("doi") or ""), str(item.get("external_id") or "")) not in old_keys)
    updated_at = _now_iso()
    store.set_meta(_cache_key(topic), json.dumps(fetched, ensure_ascii=False))
    store.set_meta(_updated_key(topic), updated_at)
    return {"updated": added > 0, "added": added, "updated_at": updated_at, "total": len(fetched)}


def refresh_for_request(topic: str) -> Dict[str, Any]:
    """手动与后台刷新的统一入口：同一主题的并发请求共享同一次抓取结果。"""
    topic = topic if topic in TOPICS else "all"
    with _state_guard:
        state = _refresh_state.get(topic)
        joining = bool(state and state.get("running"))
    if joining:
        # 另一次刷新正在执行：在锁外等待它结束并共享结果（锁内等待会与收尾互锁）
        state["done"].wait(timeout=90)
        with _state_guard:
            shared = _refresh_state.get(topic, {}).get("result")
        if shared is not None:
            return shared
        return {"updated": False, "added": 0,
                "updated_at": store.get_meta(_updated_key(topic), "")}

    with _state_guard:
        _refresh_state[topic] = {"thread": threading.current_thread(),
                                 "done": threading.Event(), "running": True, "result": None}
    try:
        result = refresh_topic(topic)
        with _state_guard:
            _refresh_state[topic]["result"] = result
        return result
    finally:
        with _state_guard:
            current = _refresh_state.get(topic)
            if current and current["thread"] is threading.current_thread():
                current["running"] = False
                current["done"].set()


def _takeaway_cache() -> Dict[str, str]:
    return _meta_json(TAKEAWAYS_KEY, {})


def get_takeaway(topic: str, key: str) -> Dict[str, Any]:
    """按条目生成一句中文研究要点：优先缓存；无摘要或生成失败不抛错。"""
    topic = topic if topic in TOPICS else "all"
    items = _meta_json(_cache_key(topic), [])
    item = next((candidate for candidate in items
                 if _item_key(str(candidate.get("doi") or ""), str(candidate.get("external_id") or "")) == key), None)
    if item is None:
        return {"takeaway": "", "state": "not_found", "message": "研究动态缓存中没有该论文，请刷新后重试"}

    cache = _takeaway_cache()
    if key in cache:
        return {"takeaway": cache[key], "state": "cached"}

    abstract = str(item.get("abstract") or "").strip()
    if not abstract:
        return {"takeaway": "暂无摘要", "state": "no_abstract"}

    if not ai.status().get("configured"):
        return {"takeaway": "", "state": "ai_unconfigured",
                "message": "请先配置 DeepSeek：缺少 DEEPSEEK_API_KEY"}

    prompt = (f"论文标题：{str(item.get('title') or '')[:200]}\n"
              f"论文摘要：{abstract[:TAKEAWAY_MAX_CHARS]}\n"
              "请根据摘要用一句中文概括这篇论文的研究要点，不超过 60 字，"
              "直接输出这一句，不要引号、序号或解释。")
    try:
        outcome = ai.chat(prompt, "你是纺织科学研究助手，只输出一句中文研究要点。")
        takeaway = re.sub(r"\s+", " ", str(outcome.content or "")).strip().strip('"“”「」')
        if not takeaway:
            raise ai.AICallError("模型返回为空")
    except (ai.AIConfigError, ai.AICallError) as exc:
        return {"takeaway": "", "state": "ai_error", "message": str(exc)}
    except Exception as exc:  # 任何生成失败都不阻塞卡片的其他操作
        return {"takeaway": "", "state": "ai_error", "message": f"要点生成失败：{exc}"}

    cache[key] = takeaway
    store.set_meta(TAKEAWAYS_KEY, json.dumps(cache, ensure_ascii=False))
    return {"takeaway": takeaway, "state": "generated"}
