# K04 V2.0 合并代码审查报告

审查对象：

- 本人版本：`backup/v1.0.0`（工作区 `测试/K04-v2.0-Python`）
- 技术基线：`develop/v2.0`
- zm 前端：`origin/zm-frontend`（目录 `zm前端/`）
- 第三位队员：`TextileResearchAI(2).zip`（Streamlit，Python 业务代码）

审查日期：2026-12-16

---

## ① 文献编号不统一 — 成立

**本人 / zm 侧**（`backend/schemas.py`）：

```python
class Document(BaseModel):
    id: str          # 字符串 ID
    doi: str = ""
    ...
```

**第三位队员侧**（`database/db.py`）：

```sql
CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    openalex_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    ...
)
```

双方均无 `file_hash` 字段，第三位队员另以 PDF 文件哈希做身份识别（`services/pdf_service.py`、`database/pdf_db.py`）。

**影响**：文献在文献库中导入后，可能无法在文献分析页被检索到；PDF 去重与文献去重是两套规则。

**处置**：统一以下字段并在 `store._migrate()` 中增量加列（沿用本项目既有做法，不改原有列与 id）：

| 字段 | 作用 |
|---|---|
| `paper_id` | 统一文献编号 |
| `doi` | 文献识别与去重 |
| `file_hash` | PDF 文件去重与身份核验 |
| `document_id` | PDF 解析记录关联 |
| `report_id` | AI 分析报告关联 |
| `evidence_id` | 原文证据关联 |

---

## ② zm 前端接口尚未接通 — 成立

zm 前端 `zm前端/frontend/src/services/api.ts` 调用的 7 个接口在两个后端分支中**均不存在**：

| zm 调用 | 后端实际 |
|---|---|
| `POST /api/workspace/analyze/compare` | `POST /api/analysis/compare-selected` |
| `POST /api/workspace/analyze/gaps` | `POST /api/gaps/analyze` |
| `POST /api/workspace/analyze/organize` | 无 |
| `GET/POST/PUT/DELETE /api/workspace/entries/{kind}` | 无 |
| `GET /api/workspace/materials` | 无 |
| `POST /api/workspace/materials/extract` | 无 |
| `PATCH /api/workspace/materials/{id}/correct` | 无 |
| `GET /api/workspace/export/{kind}/{id}/{fmt}` | 无 |
| `POST /api/knowledge/sync`、`GET /api/knowledge/overview`、`GET /api/knowledge/results`、`PATCH /api/knowledge/results/{id}` | 无 |

zm 已在 `api.ts` 第 145–146 行自注「以下 `/api/workspace/*` 与 `/api/knowledge/*` 在队长最新远程 `develop/v2.0` 上尚不存在……调用受 `capabilities.ts` 控制，未就绪时使用清晰的演示数据」。

演示数据兜底位置：`zm前端/frontend/src/pages/analysis/Compare.tsx` 第 11 行 `import { MOCK_COMPARE } from '@/services/mock'`，第 34 行提示「当前为演示数据，不代表真实分析结果」，第 63 行标注「以上为演示数据」。

**处置**：合并时提供真实接口；演示数据兜底保留到全流程验收通过为止，但页面必须持续标注。

另需核对 `zm前端/frontend/src/components/layout/navigation.ts` 与本人侧 `frontend/src/components/layout/navigation.ts` 的导航定义，按 `docs/MERGE_PLAN.md` 第一节定稿导航统一。

---

## ③ 主题聚类可能分析全部文献 — 成立

`backend/app.py`（两个分支实现一致）：

```python
@app.post("/api/analysis/cluster")
def cluster(request: ClusterRequest) -> Dict[str, Any]:
    docs = store.list_documents()          # ← 恒取全库
    if not docs:
        raise HTTPException(status_code=400, detail="请先导入文献或加载演示数据")
    topics_raw = algorithms.cluster_abstracts([doc.model_dump() for doc in docs], request.nr_topics)
    ...
    store.save_documents(docs)              # ← 还会写回全库文献的 topic_id
```

对照同文件的按选中文献接口（`develop/v2.0` 独有）：

```python
def _selected_documents(doc_ids: List[str]) -> List[Any]:
    """按勾选 id 取真实文献，保持勾选顺序，忽略无效 id。"""
    ...
    docs = [by_id[doc_id] for doc_id in wanted if doc_id in by_id]
    if not docs:
        raise HTTPException(status_code=400, detail="勾选的文献不在当前文献库中")
    return docs
```

**影响**：用户勾选 5 篇而库中有 100 篇时，聚类仍对 100 篇执行，并把结果写回全库。

**处置**：`/api/analysis/cluster` 增加可选 `doc_ids`；传 `doc_ids` 时只分析选中文献且不写回全库；不传时保留全库分析入口并在响应中显式标注 `scope: "library"`。

---

## ④ 绝对路径问题 — 不成立

第三位队员当前代码已全部使用项目相对路径：

- `config/ai_config.py`：`BASE_DIR = Path(__file__).resolve().parent.parent`，`DB_PATH = BASE_DIR / "data" / "literature.db"`
- `database/db.py`：`DATA_DIR = BASE_DIR / "data"`
- `database/literature_comparison_db.py`、`database/pdf_advanced_db.py`：同样基于 `Path(__file__).resolve()`
- `services/literature_analysis_service.py`、`literature_merge_service.py`、`literature_pipeline_service.py`、`literature_evidence_verify_service.py`：均基于 `BASE_DIR`

全库检索 Python 源码中的 `D:\` / `C:\` / `TextileResearchAI` 硬编码字面量，无命中。

但压缩包内的 `data/*.db`（11 份 SQLite）与 `data/analysis_tasks/*.json` 中，`pdf_path`、`parsed_path`、`synthesis_path` 等字段记录了原作者机器的 `D:\TextileResearchAI\...` 绝对路径；这些是**数据**而非代码。

**结论**：代码层面保持相对路径写法，不要引入绝对路径；历史数据按用户决定不迁入，新库从空表开始，避免把绝对路径带进合并后的数据库。

---

## ⑤ 避免重复调用 AI — 成立，且已有实现

第三位队员已具备完整的费用与缓存机制，**合并时整体迁入、不要重写**：

| 能力 | 位置 |
|---|---|
| 历史报告复用（已分析则跳过） | `services/literature_task_service.py:248` `if a.get_result_path(plan['document'], plan['model']).exists():` |
| 断点续跑 | `services/literature_task_service.py:216` `run_auto_analysis(..., resume=False, ...)`；状态文件读写见 107–120 行 |
| 断点校验（防止重复付费） | `services/literature_task_service.py:123`「断点片段校验失败，停止付费调用」 |
| 预算预占 | `services/ai_budget_service.py:146` `check_and_reserve` → `reserve_budget` |
| 费用预估 | `services/ai_budget_service.py:72` `estimate_max_cost` |
| 按模型计费（含缓存命中价） | `config/ai_config.py` 的 `MODEL_PRICES`；计价逻辑 `services/ai_budget_service.py:22` `calculate_cost` |
| 调用记录 | `database/ai_usage_db.py:71` 表 `ai_usage_records`（含 `cache_hit_tokens`） |
| 预算上限校验 | `config/ai_config.py` `validate_ai_config`：`AI_BUDGET_CNY` 须大于 0 且不超过 50 元 |

**处置**：迁入本人项目的 AI 调用链，保证「已分析过的论文优先读取匹配的历史结果，重新分析由用户主动触发」。

---

## 附：第三位队员项目结构（供合并取用）

```
TextileResearchAI/
├── app.py                     # Streamlit 主入口
├── config/ai_config.py        # DeepSeek 配置、计费表、预算上限
├── database/
│   ├── db.py                  # papers 表、OpenAlex 检索
│   ├── ai_usage_db.py         # ai_usage_records 调用记录
│   ├── pdf_db.py / pdf_advanced_db.py
│   ├── literature_report_db.py    # AI 报告落库
│   └── literature_comparison_db.py
├── services/                  # 20 个服务模块
│   ├── pdf_service.py / pdf_advanced_service.py / pdf_evidence_service.py
│   ├── literature_analysis_service.py / literature_chunk_service.py
│   ├── literature_comparison_service.py / literature_performance_service.py
│   ├── literature_evidence_verify_service.py
│   ├── literature_pipeline_service.py / literature_task_service.py
│   ├── literature_report_service.py / literature_synthesis_service.py
│   ├── literature_workbench_service.py / literature_merge_service.py
│   ├── literature_preparation / validation / cross_literature_*
│   ├── deepseek_service.py / ai_budget_service.py / openalex_service.py
├── views/                     # Streamlit 页面：分析、对比、PDF 上传、高级解析、文献库、审阅面板
├── prompts/                   # 提示词模板
└── data/                      # literature.db、pdfs/、parsed/、analysis_results/ 等（本地数据，不入库）
```

可直接复用到 FastAPI 后端的服务（Streamlit 无关、纯逻辑）：`pdf_service`、`pdf_advanced_service`、`literature_analysis_service`、`literature_chunk_service`、`literature_comparison_service`、`literature_performance_service`、`literature_evidence_verify_service`、`literature_pipeline_service`、`literature_task_service`、`literature_report_service`、`literature_synthesis_service`、`deepseek_service`、`ai_budget_service`。

---

## 附二：源码位置陷阱（2026-12-16 补充，合并前必读）

`backup/v1.0.0` 与 `integration/v2.0` 的**仓库根目录** `frontend/`、`backend/` 仍然是旧版代码：根级 `frontend/src/App.tsx` 指向旧页面 `Gaps.tsx` / `Knowledge.tsx`，没有 `ExploreIcon.tsx`、`ResearchWorkspace.tsx`、`KnowledgeLibrary.tsx`，侧栏也没有定稿导航。

本人最新成果（金色灯泡首页、删快捷卡片、`navigation.ts` 新导航、文献解读/对比与研究空白页面、科研知识库页面、后端 `workspace.py` 等）**只存在于同一提交的 `测试/K04-v2.0-Python/` 子目录副本中**。

因此阶段 2 必须先把该子目录的 `frontend/src/` 与 `backend/` 提升为根级基线，再开始导航合并；否则会把旧版当成最新代码，导致已验收的首页改造全部丢失。

阶段 6/7 迁入第三位队员模块时，源码从 `TextileResearchAI(2).zip` 流式取用（只取 `.py` 与脱敏测试样本），不解压 `.venv`、不取真实 `.db`/`.pdf`/`.env`；本地副本已存于仓库外 `备份/第三位队员-TextileResearchAI/`，仅作只读参考。
