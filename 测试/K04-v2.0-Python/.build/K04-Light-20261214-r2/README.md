# 纺织文献综述与研究空白发现智能体

本仓库存放「纺织文献综述与研究空白发现智能体」的**逐版本源代码、配置与文档**。

## 2.0 开发版

侧栏按首页、文献库、文献分析、科研知识库排列。每页底部的「下一步」与侧栏使用相同的顺序。
全文解析支持原文搜索、Markdown、版面文本块和 PDF 对照。科研知识库四个页面使用现有 SQLite 数据库，
综述素材和阶段性素材包都能导出为 Word 或 Markdown。

首次运行请安装新增依赖。以下是 Windows PowerShell 命令。

```powershell
# 在项目根目录打开第一个终端
py -m pip install -r backend/requirements.txt
py -m uvicorn backend.app:app --port 5174
```

```powershell
# 在项目根目录打开第二个终端
cd frontend
npm ci
npm run dev -- --port 5177
```

打开 http://localhost:5177/#/ 。实时 AI 功能需要已有的 `DEEPSEEK_API_KEY` 配置，
由后端从项目根目录的 `.env` 读取。已有文献库的数据目录为 `backend/data`，
开发版使用原 SQLite 文件并增量创建科研知识库表。试用已有文献时可以先复制数据目录至开发版，
保留当前安装和附件目录作为独立备份。

## 版本管理规则（重要）

1. 每个版本一个独立目录，例如 `v1.0/`、`v1.1/`、`v1.2/`。
2. 版本目录**自包含**：代码、依赖、配置示例、文档、测试都在同一目录内，可单独检出使用。
3. **历史版本只增不改**：发布 `v1.1` 时新建 `v1.1/`，不修改 `v1.0/` 中的任何文件。
4. 版本信息统一登记在 [VERSIONS.md](VERSIONS.md)，通过 Git 提交历史可追溯每个版本。
5. 首次提交为 `v1.0.0`；后续每个版本一次独立提交。

## 快速导航

| 内容 | 路径 |
|---|---|
| 版本清单与变更记录 | [VERSIONS.md](VERSIONS.md) |
| 最新版本（1.0） | [v1.0/README.md](v1.0/README.md) |
| 原始需求文档 | [纺织文献综述与研究空白发现智能体_初步PRD.md](纺织文献综述与研究空白发现智能体_初步PRD.md) |
| 上传到 GitHub 的辅助脚本 | [upload_to_github.sh](upload_to_github.sh) |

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
| `scripts/start_all.bat` / `scripts/start_all.sh` | 一键启动前后端 |

**一键启动**（需 Node.js 与 Python 3.10+）：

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
