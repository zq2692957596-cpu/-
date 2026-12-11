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
| GET | `/api/papers` | 文献库列表 | `?q=&category=all｜imported｜pending_parse｜parsed｜pending_ai｜analyzed｜failed&sort=year_desc｜year_asc｜created_desc｜created_asc&page=&page_size=` → `{items[], total, page, page_size, counts{}}` |
| GET | `/api/papers/{id}` | 文献详情 | `Paper` |
| PUT | `/api/papers/{id}` | 修改元数据 | `{title?, authors?, year?, doi?, journal?, keywords?, published_at?, abstract?, methods?, materials?, results?, source?}` → `{document, warnings[]}` |
| DELETE | `/api/papers/{id}` | 删除单篇（含 PDF 与关联清理） | `{deleted, files_removed, gaps_flagged}` |
| POST | `/api/papers/batch-delete` | 批量删除 | `{ids[]}` → `{deleted, files_removed, gaps_flagged}` |
| POST | `/api/papers/{id}/reparse` | 重新解析已有 PDF | `Paper` |
| POST | `/api/papers/{id}/attach-pdf` | 为已有题录补充本地 PDF 附件（不新建记录，只补空字段） | multipart `file` → `{document, warnings[]}`；已有附件 400、文献不存在 404 |
| POST | `/api/papers/{id}/analyze` | 调用 DeepSeek 分析并入库 | `Paper`（`ai_status=已完成`，`analysis_basis` 标注分析依据为摘要/全文）；未配置模型 503、无摘要或 PDF 未提取到文本 400 |
| GET | `/api/papers/{id}/pdf` | PDF 预览（`?download=1` 下载） | `application/pdf`；路径越界 400、无附件 404 |
| DELETE | `/api/papers/{id}/pdf` | 删除附件（保留元数据） | `{document}` |
| POST | `/api/papers/query-hints` | 用 DeepSeek 把自然语言需求整理成检索词 | `{query}` → `{keywords[], explanation, model}`；只生成关键词，不生成文献 |

PDF 存储在 `backend/data/pdfs/<sha1>.pdf`，数据库只保存相对路径 `pdfs/xxx.pdf` 与哈希、大小、上传时间；删除文献时同步删除文件，并把主题引用剔除、给关联线索追加“来源文献已删除”备注。

## 统一数据模型

```ts
Document = { id, title, abstract, year, doi, authors[], journal, keywords[], source, topic_id, missing_fields[] }
Topic = { id, label, count, keywords[], representative_docs[], outlier_docs[], trend[] }
Gap = { id, question, type, topic_id, status, evidence_sentence, source_doc_id, source_title, doi, match_count, verification_note }
GraphNode = { id, label, size, frequency, topic_id, x, y }
GraphLink = { source, target, weight }
TrendSeries = { topic_id, label, values: [{ year, count }] }
```

## 大模型接入

后端按 OpenAI 兼容协议调用模型（`POST /chat/completions`、`GET /models`），实现在 `backend/ai.py`。

支持两个服务商，默认 DeepSeek：

| Provider | 默认地址 | 默认模型 | 密钥变量 |
|---|---|---|---|
| `deepseek`（默认） | `https://api.deepseek.com` | `deepseek-flash` | `DEEPSEEK_API_KEY` |
| `openai` | `https://api.openai.com/v1` | 空（必须填写） | `OPENAI_API_KEY` |

选择顺序：`AI_PROVIDER` 显式指定 > 存在 `DEEPSEEK_API_KEY` > 存在 `OPENAI_API_KEY` > 默认 DeepSeek。

配置写在仓库根目录 `.env`（见 `.env.example`，该文件已被 `.gitignore` 忽略），环境变量优先于文件：

| 变量 | 默认 | 说明 |
|---|---|---|
| `AI_PROVIDER` | `deepseek` | 可选 `deepseek` / `openai` |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | 兼容服务在此替换 |
| `DEEPSEEK_API_KEY` | 空 | 密钥，只在后端使用；为空时 AI 接口返回 503 |
| `DEEPSEEK_MODEL` | `deepseek-flash` | 常规任务使用的模型 |
| `DEEPSEEK_MODEL_HIGH` | 空 | 综述初稿优先使用的模型（如 `deepseek-v4-pro`）；留空则沿用 `DEEPSEEK_MODEL` |
| `DEEPSEEK_TIMEOUT` | `60` | 单次请求超时（秒） |
| `DEEPSEEK_MAX_TOKENS` | `2000` | 单次输出上限 |
| `DEEPSEEK_TEMPERATURE` | `0.2` | 采样温度 |

改用 OpenAI 时把 `AI_PROVIDER` 设为 `openai`，并填写同名变量 `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL` / `OPENAI_MODEL_HIGH` / `OPENAI_TIMEOUT` / `OPENAI_MAX_TOKENS` / `OPENAI_TEMPERATURE`。旧变量 `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` / `LLM_TIMEOUT` / `LLM_MAX_TOKENS` / `LLM_TEMPERATURE` 仍被读取（Provider 变量优先），此前接入的兼容服务不需要改代码。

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
