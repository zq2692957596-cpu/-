# 纺织文献综述与研究空白发现智能体

本仓库存放「纺织文献综述与研究空白发现智能体」的**逐版本源代码、配置与文档**。

## 版本管理规则（重要）

1. 每个版本一个独立目录，例如 `v1.0/`、`v1.1/`、`v1.2/`。
2. 版本目录**自包含**：代码、依赖、配置示例、文档、测试都在同一目录内，可单独检出使用。
3. **历史版本只增不改**：发布 `v1.1` 时新建 `v1.1/`，不修改 `v1.0/` 中的任何文件。
4. 版本信息统一登记在 [VERSIONS.md](VERSIONS.md)，通过 Git 提交历史可追溯每个版本。
5. 首次提交为 `v1.0.0`；后续每个版本一次独立提交。

## 快速导航

| 内容 | 路径 |
|---|---|
| **三人合并方案（定稿，唯一执行依据）** | [docs/MERGE_PLAN.md](docs/MERGE_PLAN.md) |
| **合并代码审查报告（五项必解问题）** | [docs/MERGE_CODE_REVIEW.md](docs/MERGE_CODE_REVIEW.md) |
| 版本清单与变更记录 | [VERSIONS.md](VERSIONS.md) |
| 最新版本（1.0） | [v1.0/README.md](v1.0/README.md) |
| 原始需求文档 | [纺织文献综述与研究空白发现智能体_初步PRD.md](纺织文献综述与研究空白发现智能体_初步PRD.md) |
| 上传到 GitHub 的辅助脚本 | [upload_to_github.sh](upload_to_github.sh) |

## 三人合并（2026-12-16 起）

当前开发分支为 `integration/v2.0`（从 `develop/v2.0` 切出），把本人版本（视觉、首页、文献库、导航）、zm 版本（科研工作流程、科研知识库）与第三位队员版本（文献解析、智能分析、文献对比、证据核验、费用管理）合并为一套软件。

- 最终导航栏：首页 / 文献库（文献导入、文献管理）/ 文献分析（文献解读、文献对比、研究空白分析）/ 科研知识库（知识卡片、研究素材、专题汇编）/ 数据看板 / 个人账号。
- 原始版本 `backup/v1.0.0`、`develop/v2.0`、`origin/zm-frontend` 只读保留，基线标签 `baseline/*-20261216` 可随时回滚。
- 合并分 10 个阶段执行，每阶段测试、提交并保留可回滚版本，详见 [docs/MERGE_PLAN.md](docs/MERGE_PLAN.md) 第六节。
- 2026-12-17 完成合并并发布：后端测试 138 项通过，浏览器按定稿顺序逐页验收通过，轻量启动包 `K04-Light-启动包-2026-12-17-merge.zip`（含预构建 `frontend/dist`，不含 `.env`/真实数据库/论文 PDF）。
- 2026-12-18 发布最新启动包：轻量启动包 `K04-Light-启动包-2026-12-18.zip` 与完整源码包 `K04-Light-完整源码-2026-12-18.zip`（均含预构建 `frontend/dist`，不含 `.env`/真实数据库/论文 PDF）；后端测试 225 项通过，并新增合法开放源批量补全文、导入后原文预览两项能力。

## V2.0 合并版结构（2026-12-17）

| 路径 | 说明 |
|---|---|
| `frontend/src/components/layout/navigation.ts` | 定稿导航（5 个一级分组 + 数据看板 + 底部账号菜单） |
| `frontend/src/pages/ResearchWorkspace.tsx` | 文献解读（全文解析 / AI 精读 / 主题分析 / 证据核验）与文献对比（科研内容 / 性能对比 / 实验条件 / 原文证据） |
| `frontend/src/pages/Gaps.tsx` | 研究空白候选卡：区分「本次生成」与「候选库」，支持支持/反向证据与人工核验 |
| `frontend/src/pages/KnowledgeLibrary.tsx` | 知识卡片 / 研究素材 / 专题汇编三页，含知识库总览与导出 |
| `backend/auth.py` | 本地账号鉴权（SQLite users/sessions、PBKDF2 200k、30 天会话） |
| `backend/analysis/` | 由第三位队员迁入并改写的 PDF 解析、AI 精读、文献对比、证据核验与费用统计模块 |
| `backend/knowledge.py` | 科研知识库汇总与联动接口（overview / results / sync / to-material / to-card） |
| `backend/store.py` | 统一数据模型与增量迁移（`documents` 表增量加 `paper_id`、`file_hash`、`document_id`、`report_id`、`evidence_id`） |
| `k04_local_app.py` | 单端口启动：后端与前端静态资源同在 `http://127.0.0.1:5187` |

### 启动包开箱使用（无需 Node.js 与前端开发环境）

轻量启动包 `K04-Light-启动包-2026-12-18.zip` 内含预构建前端 `frontend/dist`，解压后三步即可使用：

```bash
py -m pip install -r backend/requirements.txt   # 安装后端依赖（首次必做）
copy .env.example .env                          # 可选：仅 AI 功能需要密钥
py k04_local_app.py                             # 自动打开 http://127.0.0.1:5187/#/
```

- **无需任何密钥也能用**：文献导入、PDF 解析、文献库、原文预览、开放源批量补全文。
- **需要 `.env` 的功能**：AI 精读、文献对比、研究空白分析、综述生成（DeepSeek Key 只在服务端读取，不进前端）。
- **数据只在本机**：全部落在 `backend/data/`（SQLite 数据库 + PDF 附件），删除该目录即回到初始空库。
- **换机不用重装前端**：启动包已含构建产物；只有要改前端代码时才需要完整源码包与 Node.js。
- **不想改文件时用环境变量传密钥**（后端先读环境变量、再读 `.env`，两种方式二选一即可）：

  ```bash
  # Windows CMD
  set DEEPSEEK_API_KEY=sk-你的密钥
  py k04_local_app.py
  # macOS / Linux
  DEEPSEEK_API_KEY=sk-你的密钥 py k04_local_app.py
  ```

- **不要把 `.env` 分享给第三方**：它是本机密钥文件，不在启动包内，也不得提交到仓库。

**单端口启动**（需 Python 3.10+ 与后端依赖）：

```bash
py k04_local_app.py     # 自动打开 http://127.0.0.1:5187/#/
```

设置 `K04_REQUIRE_LOGIN=1` 后，分析与知识库写接口要求先登录；账号只保存在本机 SQLite，密码以 PBKDF2 加盐存储。

## 技术栈概览

Python 3.10+ · FastAPI · React · SQLite · scikit-learn · PyMuPDF/pdfplumber · 大模型仅 DeepSeek（Chat Completions 协议，已接入并验证）· 公开检索接口 OpenAlex / Crossref（无需密钥，实验性）。

## K04 Textile Research AI 科研工作台（前端 + 后端整合）

在保留 `v1.0/` Streamlit 调试原型的基础上，新增真实前后端应用：

| 路径 | 说明 |
|---|---|
| `frontend/` | React + TypeScript + Vite 前端，12 个独立路由、统一五色主题（冰川蓝/薰衣草/灰紫三种底色）、学术编辑式布局；首页为「今天想研究什么？」提问框（在线检索、上传 PDF）加三个快捷入口；文献库含「文献导入 / 文献管理 / 数据看板」三个二级页面 |
| `backend/` | FastAPI 后端，统一数据模型与 SQLite 持久化，提供文献导入、聚类、图谱、趋势、空白候选、综述素材、人工核验接口 |
| `docs/DESIGN_SYSTEM.md` | 设计 Token、排版、图表与图谱规范 |
| `docs/DEVELOPMENT_PLAN.md` | 分阶段开发计划与当前状态 |
| `docs/API_DOCUMENTATION.md` | 后端接口契约 |
| `docs/TEST_RECORD.md` | 已执行测试记录 |
| `scripts/start_all.bat` / `scripts/start_all.sh` | 开发模式一键启动前后端（需前端源码与 Node.js，不含在轻量启动包内） |

**开发模式一键启动**（仅完整源码包：需 Node.js、Python 3.10+ 与 `frontend/` 源码；只想使用软件请走上面的单端口启动）：

```bash
# Windows
scripts\start_all.bat
# 浏览器打开 http://localhost:5173
```

手动启动：

```bash
py -m uvicorn backend.app:app --host 0.0.0.0 --port 5174
cd frontend && npm install && npm run dev
```

大模型默认使用 DeepSeek：复制 `.env.example` 为仓库根目录 `.env`，填写 `DEEPSEEK_API_KEY` 后重启后端；可用 `DEEPSEEK_MODEL`（默认 `deepseek-flash`）与 `DEEPSEEK_MODEL_HIGH`（如 `deepseek-v4-pro`，综述初稿优先使用）调整模型。密钥只在后端读取，不出现在前端。

**已实现**：CSV/PDF 真实解析、统一数据模型、TF-IDF+KMeans 摘要聚类（可复现）、关键词共现二维图谱、年度趋势、候选研究线索提取与人工核验、综述素材 Markdown 生成与下载、大模型综述初稿与单篇摘要解读（DeepSeek，需自填密钥）、文献库（PDF 拖拽/按钮批量导入、自动解析、DOI/标题/内容哈希去重、仅题录与未提取文本状态、补附件、表格/列表两种视图、分组与收藏夹、收藏星标、回收站 30 天可恢复、批量分析与删除、PDF 预览与下载、AI 分析入库）、在线检索导入合并进「文献导入」（OpenAlex/Crossref，DeepSeek 辅助扩展检索词）、文献库 AI 对话（只依据库内文献回答）、数据看板（近 7/30 天新增文献、导入、AI 分析、首次保存的研究空白、AI 对话趋势与页面活跃时长，全部来自真实事件）、演示/真实模式区分、三主题切换、空状态与错误反馈。

**未实现**：Semantic Scholar 检索、DOI 引文核验流程、BERTopic 接入、Obsidian 同步；相关页面明确标注，不使用虚构结果冒充。

## 许可证与数据

示例代码采用 MIT 许可证；不得在仓库中提交 `.env`、API 密钥、真实论文 PDF 或 SQLite 数据库文件。
