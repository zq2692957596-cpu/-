# K04 API 文档 v1.0

Base URL：`http://localhost:5174`。所有响应为 JSON，错误响应统一 `{"error": "..."}` 或 FastAPI 默认 `{"detail": "..."}`。

| 方法 | 路径 | 说明 | 请求/响应 |
|---|---|---|---|
| GET | `/api/health` | 健康检查 | `{status, service, mode}` |
| GET | `/api/mode` | 当前模式 | `{mode: "演示模式"｜"真实分析"}` |
| POST | `/api/documents/import` | 上传 CSV/PDF | multipart `files`；返回 `{documents, errors, count}` |
| GET | `/api/documents` | 文献列表 | `Document[]` |
| POST | `/api/demo/load` | 加载集中管理的演示数据 | `{count, mode}` |
| POST | `/api/analysis/cluster` | 运行主题聚类 | `{nr_topics}` → `{task_id, status, topics}` |
| GET | `/api/analysis/topics` | 聚类结果 | `Topic[]` |
| POST | `/api/review/package` | 生成综述素材 | `{markdown}` |
| POST | `/api/gaps/analyze` | 提取候选研究线索 | `{count, gaps}` |
| GET | `/api/gaps` | 候选清单 | `Gap[]` |
| PATCH | `/api/gaps/{id}/verify` | 更新核验状态 | `{status, note}` → `Gap` |
| GET | `/api/graph` | 关键词共现图谱 | `{nodes, links}` |
| GET | `/api/trends` | 年度趋势 | `TrendSeries[]` |
| GET | `/api/ai/status` | 大模型接入状态 | `{configured, provider, provider_key, model, model_high, endpoint, missing[], key_env, model_env, note}` |
| GET | `/api/ai/models` | 列出密钥可访问的模型 | `{models: [{id, owned_by}]}`；缺密钥 503 |
| POST | `/api/ai/review` | 大模型生成综述初稿 | `{question}` → `{markdown, model, prompt_tokens, completion_tokens, citations[], generated_at}` |
| POST | `/api/ai/interpret` | 单篇摘要结构化解读 | `{doc_id}` → `{doc_id, fields{question,methods,findings,limitations,quotable}, model, prompt_tokens, completion_tokens, generated_at}` |

## 文献库接口

| 方法 | 路径 | 说明 | 请求/响应 |
|---|---|---|---|
| POST | `/api/papers/upload` | 上传 1..n 篇 PDF（自动解析、去重、入库；命中已有题录且其无附件时自动补附件） | multipart `files`、可选 `keep_duplicate`；返回 `{results[{filename,status: created｜attached｜duplicate｜error,document?,duplicate_of?,reason?,message?}], created, attached, duplicates, errors[]}` |
| POST | `/api/papers/search` | 真实在线检索（OpenAlex 优先、Crossref 兜底；标题检索等值题录置顶） | `{query_type: title｜doi｜keywords｜author｜natural, query, page, page_size, year_from?, year_to?, allow_ai_expand?}` → `{results[], total, provider, note?}`；无结果且 `allow_ai_expand` 时用 DeepSeek 扩展词重试一次，失败或未配置则保留原始结果；超时 504、限流 429、其他 502 |
| POST | `/api/papers/import` | 导入勾选的检索结果 | `{papers[], download_pdf}` → `{results[], created, attached, duplicates, errors[]}`；有 DOI 时二次核对，PDF 不可得则标记「仅题录」；同篇已存在且无附件时补附件 |
| GET | `/api/papers` | 文献库列表 | `?q=&category=all｜imported｜pending_parse｜parsed｜pending_ai｜analyzed｜failed&sort=year_desc｜year_asc｜created_desc｜created_asc&page=&page_size=&starred=0｜1`（`starred=1` 只看已收藏）→ `{items[], total, page, page_size, counts{all, starred, …}}`；`items[].starred` 为收藏星标 |
| GET | `/api/papers/{id}` | 文献详情 | `Paper` |
| PUT | `/api/papers/{id}` | 修改元数据 | `{title?, authors?, year?, doi?, journal?, keywords?, published_at?, abstract?, methods?, materials?, results?, source?}` → `{document, warnings[]}` |
| DELETE | `/api/papers/{id}` | 移入回收站（软删除，保留附件 30 天） | `{deleted, trashed, files_removed, documents[]}` |
| POST | `/api/papers/batch-delete` | 批量移入回收站 | `{ids[]}` → `{deleted, trashed, files_removed, documents[]}` |
| POST | `/api/papers/star` | 批量收藏或取消收藏（星标，与收藏夹相互独立；跳过回收站内记录） | `{ids[], starred=true｜false}` → `{updated, starred}`；空 `ids` 400 |
| POST | `/api/papers/{id}/reparse` | 重新解析已有 PDF | `Paper` |
| POST | `/api/papers/{id}/attach-pdf` | 为已有题录补充本地 PDF 附件（不新建记录，只补空字段） | multipart `file` → `{document, warnings[]}`；已有附件 400、文献不存在 404 |
| POST | `/api/papers/{id}/analyze` | 调用 DeepSeek 分析并入库 | `Paper`（`ai_status=已完成`，`analysis_basis` 标注分析依据为摘要/全文）；未配置模型 503、无摘要或 PDF 未提取到文本 400 |
| GET | `/api/papers/{id}/pdf` | PDF 预览（`?download=1` 下载）；回收站内仍可预览 | `application/pdf`；路径越界 400、无附件 404 |
| DELETE | `/api/papers/{id}/pdf` | 删除附件（保留元数据） | `{document}` |
| POST | `/api/papers/query-hints` | 用 DeepSeek 把自然语言需求整理成检索词 | `{query}` → `{keywords[], explanation, model}`；只生成关键词，不生成文献 |

### 合法开放源批量补全文

仅处理「仅题录」、无 PDF、未在补全失败冷却期内的文献；行业访谈与新闻类默认跳过。标识符优先用 DOI，无 DOI 时按标题、第一作者与年份核对题录（标题相似度 < 0.8 不采信）。默认只访问 Unpaywall → arXiv → Europe PMC → OpenAIRE，请求间隔 ≥ 1 秒、并发 ≤ 2；下载后用 pypdf 校验并比对标题，成功写入 `textile_pdfs`，失败记录原因并设置冷却期。机构代理仅作为可选扩展，默认不启用。

| 方法 | 路径 | 说明 | 请求/响应 |
|---|---|---|---|
| GET | `/api/fulltext/backfill/candidates` | 列出可补全文献与被跳过原因 | `BackfillCandidate[]` |
| POST | `/api/fulltext/backfill/start` | 启动后台补全文任务 | `{ids?, cooldown_hours?, use_institutional_proxy?}` → `{job_id, total, candidates[], skipped[]}` |
| GET | `/api/fulltext/backfill/{job_id}/events` | SSE 实时进度 | `text/event-stream`；`start` / `progress` / `done` 事件 |
| GET | `/api/fulltext/backfill/{job_id}` | 任务快照 | `{job_id, status, total, done, succeeded, failed, skipped, report, events[]}` |
| GET | `/api/fulltext/backfill/{job_id}/report` | Markdown 报告 | `text/markdown`；含成功数、失败清单与原因 |

### 分组、收藏夹与回收站

| 方法 | 路径 | 说明 | 请求/响应 |
|---|---|---|---|
| GET | `/api/library/folders?kind=group｜collection` | 列出分组或收藏夹（附有效文献数，不含回收站） | `{kind, items[{id, name, kind, created_at, count}]}` |
| POST | `/api/library/folders` | 新建 | `{kind, name}` → `LibraryFolder`；空名 400 |
| PATCH | `/api/library/folders/{kind}/{id}` | 重命名 | `{name}` → `LibraryFolder`；不存在 404 |
| DELETE | `/api/library/folders/{kind}/{id}` | 删除分组/收藏夹（文献本身保留） | `{deleted}` |
| GET | `/api/library/folders/{kind}/{id}/papers` | 该分组/收藏夹下的文献 | `{items[], total}` |
| POST | `/api/library/folders/{kind}/{id}/papers` | 批量加入 | `{ids[]}` → `{added}` |
| POST | `/api/library/folders/{kind}/{id}/papers/remove` | 批量移出 | `{ids[]}` → `{removed}` |
| GET | `/api/library/trash` | 回收站列表（含剩余天数） | `{items[{...Paper, expires_at, days_left}], total, keep_days}` |
| POST | `/api/library/trash/restore` | 恢复文献（分组/收藏关系与附件保留） | `{ids[]}` → `{restored, documents[]}` |
| POST | `/api/library/trash/empty` | 彻底删除指定记录或清空回收站 | `{ids[]}` 或 `{all: true}` → `{purged, files_removed, gaps_flagged}`；空回收站 400 |
| POST | `/api/library/trash/purge-expired` | 清理超过 30 天的回收站记录（启动时也会自动执行） | `{purged, files_removed, gaps_flagged}` |

### 数据看板与 AI 对话

| 方法 | 路径 | 说明 | 请求/响应 |
|---|---|---|---|
| GET | `/api/analytics/summary?days=7｜30` | 近 N 天真实使用统计 | `{days, start, end, metrics{documents_new, imports, uploads, ai_chats, ai_analyses, gaps_saved, active_seconds, active_minutes}, totals{documents, documents_with_pdf, documents_analyzed, documents_starred, documents_trashed, gaps, gaps_pending, groups, collections}, trend[{day, documents, imports, chats, active_seconds}]}` |
| POST | `/api/analytics/events` | 前端埋点 | `{kind: import｜upload｜ai_chat｜ai_analysis｜gap_saved｜page_active, doc_id?, amount?}` → `{ok}`；未知类型 400，`page_active` 上限 3600 秒 |
| POST | `/api/ai/chat` | 文献库 AI 对话，只依据所选/库内文献回答 | `{message, history[{role, content}]?, doc_ids[]?}` → `{reply, model, documents[{id, label, title}]}`；空问题 400，未配置模型 503 |

PDF 存储在 `backend/data/pdfs/<sha1>.pdf`；合法开放源批量补全文的附件另存 `backend/data/textile_pdfs/<sha1>.pdf`，两者都通过相对路径与哈希、大小、上传时间关联到文献。删除 = 移入回收站：期间附件保留、分组/收藏关系保留、PDF 仍可预览；恢复即可继续使用。到期或清空回收站时才删除附件、剔除主题引用、给关联线索追加“来源文献已从回收站清除”备注，且只清理应用管理的记录与附件副本。

## 统一数据模型

```ts
Document = { id, title, abstract, year, doi, authors[], journal, keywords[], source, topic_id, missing_fields[] }
Paper = Document & { seq, label, pdf_*, parse_status, parse_message, ai_status, ai_result{}, ai_analyzed_at, published_at, methods, materials, results, created_at, updated_at, deleted_at, source_url, analysis_basis, folders?{groups[{id,name}], collections[{id,name}]} }
Topic = { id, label, count, keywords[], representative_docs[], outlier_docs[], trend[] }
Gap = { id, question, type, topic_id, status, evidence_sentence, source_doc_id, source_title, doi, match_count, verification_note, created_at }
LibraryFolder = { id, name, kind: group｜collection, created_at, count }
TrashPaper = Paper & { expires_at, days_left }
AnalyticsSummary = { days, start, end, metrics{}, totals{}, trend[{day, documents, imports, chats, active_seconds}] }
GraphNode = { id, label, size, frequency, topic_id, x, y }
GraphLink = { source, target, weight }
TrendSeries = { topic_id, label, values: [{ year, count }] }
```

## 大模型接入

后端只对接 DeepSeek，按 Chat Completions 协议调用（`POST /chat/completions`、`GET /models`），实现在 `backend/ai.py`。项目不接入 OpenAI：不引入 OpenAI SDK、不读取 `OPENAI_*`，也不会请求 `api.openai.com`。

| Provider | 地址 | 默认模型 | 密钥变量 |
|---|---|---|---|
| `deepseek`（唯一） | `https://api.deepseek.com` | `deepseek-flash` | `DEEPSEEK_API_KEY` |

`AI_PROVIDER` 仅为兼容旧配置保留，其它取值一律回落到 DeepSeek。

配置写在仓库根目录 `.env`（见 `.env.example`，该文件已被 `.gitignore` 忽略），环境变量优先于文件：

| 变量 | 默认 | 说明 |
|---|---|---|
| `AI_PROVIDER` | `deepseek` | 仅 `deepseek` 生效，其它值回落到 DeepSeek |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | 兼容服务在此替换 |
| `DEEPSEEK_API_KEY` | 空 | 密钥，只在后端使用；为空时 AI 接口返回 503「请先配置 DeepSeek」 |
| `DEEPSEEK_MODEL` | `deepseek-flash` | 常规任务使用的模型 |
| `DEEPSEEK_MODEL_HIGH` | 空 | 综述初稿优先使用的模型（如 `deepseek-v4-pro`）；留空则沿用 `DEEPSEEK_MODEL` |
| `DEEPSEEK_TIMEOUT` | `60` | 单次请求超时（秒） |
| `DEEPSEEK_MAX_TOKENS` | `2000` | 单次输出上限 |
| `DEEPSEEK_TEMPERATURE` | `0.2` | 采样温度 |

旧变量 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` / `LLM_TIMEOUT` / `LLM_MAX_TOKENS` / `LLM_TEMPERATURE` 仍被读取（`DEEPSEEK_*` 优先）。文献库的导入、检索、详情与删除不依赖模型，未配置 DeepSeek 时照常可用。

调用规则：

- 综述初稿只使用已导入文献，按导入顺序编号为 `[1]…[n]`（上限 20 篇、摘要各截 700 字），正文论断必须带编号，`citations` 返回编号与文献的对应关系供人工回查。
- 单篇解读开启 JSON 模式，摘要没有的信息一律为「摘要未提及」，`quotable` 必须是摘要原文。
- 不生成置信度百分比，不返回「已核验」结论；核验状态只能由 `PATCH /api/gaps/{id}/verify` 人工改变。
- 密钥不出后端：`/api/ai/status` 只返回服务商、模型名、接口主机与缺失项，任何日志与响应都不含密钥。
- DeepSeek 推理型模型会先输出 `reasoning_content`，该字段不返回给前端；若正文 `content` 为空（例如 `max_tokens` 被推理过程耗尽），按调用失败处理（502），不返回空初稿。

限流与重试：

- `429` 且 `error.code` 为 `insufficient_quota` / `billing_hard_limit_reached` 等余额类错误：不重试，直接返回 402。
- DeepSeek 余额不足直接返回 `402`：不重试，归为 402。
- `429` 限流：按 `Retry-After`（上限 8 秒）退避重试，最多 3 次，仍失败返回 429。
- `5xx` 与网络错误：指数退避重试 3 次；超时单独归为 504。
- `401/403`：不重试，归为鉴权失败（502），提示检查密钥与模型权限。

接口错误：

| 状态 | 场景 |
|---|---|
| 402 | 账户余额或额度不足 |
| 429 | 触发限流，需稍后重试 |
| 502 | 鉴权失败、5xx、响应格式不符或其他调用失败 |
| 503 | 缺少当前 Provider 的密钥或模型（默认 `DEEPSEEK_API_KEY` / `DEEPSEEK_MODEL`），或该文献没有摘要文本 |
| 504 | 请求超时 |
| 400 | 尚无文献可写 |

## 错误与状态

- 导入空文件/非法格式：逐文件返回错误原因，不显示虚假成功
- 聚类前无文献：400 `请先导入文献或加载演示数据`
- 核验 ID 不存在：404
- 所有候选线索初始状态为「待核验」，仅用户主动确认后改变

## CORS

开发阶段允许所有来源；生产部署应改为指定域名。API 密钥不得放在前端。
