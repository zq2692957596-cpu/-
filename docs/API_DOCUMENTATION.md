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

## 统一数据模型

```ts
Document = { id, title, abstract, year, doi, authors[], journal, keywords[], source, topic_id, missing_fields[] }
Topic = { id, label, count, keywords[], representative_docs[], outlier_docs[], trend[] }
Gap = { id, question, type, topic_id, status, evidence_sentence, source_doc_id, source_title, doi, match_count, verification_note }
GraphNode = { id, label, size, frequency, topic_id, x, y }
GraphLink = { source, target, weight }
TrendSeries = { topic_id, label, values: [{ year, count }] }
```

## 错误与状态

- 导入空文件/非法格式：逐文件返回错误原因，不显示虚假成功
- 聚类前无文献：400 `请先导入文献或加载演示数据`
- 核验 ID 不存在：404
- 所有候选线索初始状态为「待核验」，仅用户主动确认后改变

## CORS

开发阶段允许所有来源；生产部署应改为指定域名。API 密钥不得放在前端。
