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
| GET | `/api/ai/status` | 大模型接入状态 | `{configured, model, endpoint, note}` |
| POST | `/api/ai/review` | 大模型生成综述初稿 | `{question}` → `{markdown, model, prompt_tokens, completion_tokens, citations[], generated_at}` |
| POST | `/api/ai/interpret` | 单篇摘要结构化解读 | `{doc_id}` → `{doc_id, fields{question,methods,findings,limitations,quotable}, model, prompt_tokens, completion_tokens, generated_at}` |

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

后端通过 OpenAI 兼容接口调用模型（默认通义千问），实现在 `backend/ai.py`。

配置写在仓库根目录 `.env`（见 `.env.example`），环境变量优先于文件：

| 变量 | 默认 | 说明 |
|---|---|---|
| `LLM_BASE_URL` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 兼容接口地址，不以 `/` 结尾 |
| `LLM_API_KEY` | 空 | 密钥，只在后端使用；为空时 AI 接口一律返回 503 |
| `LLM_MODEL` | `qwen-plus` | 模型名 |
| `LLM_TIMEOUT` | `120` | 单次请求超时（秒） |
| `LLM_MAX_TOKENS` | `4096` | 单次输出上限 |
| `LLM_TEMPERATURE` | `0.2` | 采样温度 |

调用规则：

- 综述初稿只使用已导入文献，按导入顺序编号为 `[1]…[n]`（上限 20 篇、摘要各截 700 字），正文论断必须带编号，`citations` 返回编号与文献的对应关系供人工回查。
- 单篇解读开启 JSON 模式，摘要没有的信息一律为「摘要未提及」，`quotable` 必须是摘要原文。
- 不生成置信度百分比，不返回「已核验」结论；核验状态只能由 `PATCH /api/gaps/{id}/verify` 人工改变。
- 密钥不出后端：`/api/ai/status` 只返回模型名与接口主机。

接口错误：

- 503 `未配置 LLM_API_KEY`：缺少密钥，或该文献没有摘要文本
- 502 `模型调用失败：…`：接口 4xx/5xx、超时或响应格式不符（3 次重试后仍失败）
- 400：尚无文献可写

## 错误与状态

- 导入空文件/非法格式：逐文件返回错误原因，不显示虚假成功
- 聚类前无文献：400 `请先导入文献或加载演示数据`
- 核验 ID 不存在：404
- 所有候选线索初始状态为「待核验」，仅用户主动确认后改变

## CORS

开发阶段允许所有来源；生产部署应改为指定域名。API 密钥不得放在前端。
