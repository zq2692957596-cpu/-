# K04 文献综述与研究空白发现智能体 — 项目说明

本文件是给 AI 助手（CodeBuddy）阅读的项目说明，帮助快速理解项目结构、命令和约定。

## 项目概况

- 名称：纺织文献综述与研究空白发现智能体（K04）
- 目标：对细分方向文献做摘要聚焦、综述初稿生成、研究空白发现；所有引用须人工核验。
- 技术栈：Python 3.10+、FastAPI、React、SQLite、scikit-learn、PyMuPDF/pdfplumber、大模型仅 DeepSeek（Chat Completions 协议，已接入并验证）；文献检索使用公开接口 OpenAlex/Crossref（无需密钥，实验性）。

## 三人合并（当前主线，2026-12-16 起）

本分支 `integration/v2.0` 是三人合并的**唯一开发分支**，从 `develop/v2.0` 切出。原始版本一律只读、不修改。

- 合并方案（定稿）：[docs/MERGE_PLAN.md](docs/MERGE_PLAN.md) —— **唯一执行依据**，导航栏、合并原则、分工、文献分析模块定稿、分阶段验收标准全在其中。
- 代码审查结论：[docs/MERGE_CODE_REVIEW.md](docs/MERGE_CODE_REVIEW.md) —— 五个必须优先解决的问题及其文件与行号。
- 原始版本：`backup/v1.0.0`（本人）、`develop/v2.0`（技术基线）、`origin/zm-frontend`（zm）、`TextileResearchAI(2).zip`（第三位队员）。
- 基线标签：`baseline/backup-v1.0.0-20261216`、`baseline/develop-v2.0-20261216`、`baseline/zm-frontend-20261216`；回滚用 `git reset --hard baseline/<tag>`。
- 备份 bundle（本地 `备份/`，已 gitignore）：`backup-v1.0.0.bundle`、`develop-v2.0.bundle`、`main.bundle`。

合并工作区用独立 worktree，避免影响主工作区与 5187 实例：

```powershell
$git = 'D:\Software\git\Git\cmd\git.exe'
$p = 'D:\5、实习\专业实习\ui'
$wt = 'C:\Users\DHUso\AppData\Local\Temp\k04-integration-worktree'
& $git -C $p worktree add $wt integration/v2.0
```

改公共导航、路由、全局样式只由总负责人改；其余成员只改各自业务模块，减少合并冲突。第三位队员的 Streamlit 页面仅作调试版本，正式软件复用其 Python 业务代码。

## 目录结构

```
ui/
├── README.md                       # 仓库总说明、版本规则
├── AGENTS.md                       # 本文件，AI 项目说明
├── VERSIONS.md                     # 版本清单与变更记录
├── .gitignore                      # 忽略缓存/依赖/敏感文件
├── 纺织文献综述与研究空白发现智能体_初步PRD.md  # 原始需求文档
└── v1.0/                           # 1.0 版本（自包含，历史版本只增不改）
    ├── README.md                   # 版本说明与快速启动
    ├── requirements.txt            # 依赖
    ├── .env.example                # 环境变量示例（不含真实密钥）
    ├── config/                     # 配置示例
    ├── src/                        # 源代码（agent/app/config/db/models/utils、clients、services）
    ├── docs/                       # 技术文档、使用手册、测试验收
    ├── tests/                      # 单元测试（离线可运行）
    ├── scripts/                    # 启动脚本
    └── data/                       # 运行时数据（不提交实际内容）
```

## 常用命令

```powershell
$git = 'D:\Software\git\Git\cmd\git.exe'
$p = 'D:\5、实习\专业实习\ui'

# 运行当前应用测试（根目录 backend/tests，用 py 启动器，不要用 python）
Push-Location $p; py -m unittest discover -s backend/tests -t . -v; Pop-Location

# 运行历史版本 v1.0 的测试
Push-Location "$p\v1.0"; py -m unittest discover -s tests -v; Pop-Location

# 查看状态
& $git -C $p status --short --branch
```

## 版本与开发约定

- 每个版本一个独立目录，历史版本只增不改；修复发布修订版本，重大更新新建版本目录并打标签。
- 版本信息登记在 `VERSIONS.md`，标签格式 `vX.Y.Z`。
- 每次功能修改后：先测试 → 再提交 → 推送 → 汇报；提交信息用 `feat/fix/docs/refactor/test/chore: 描述`。
- 敏感信息（`.env`、API Key、密码、Token、私钥、真实数据库、真实论文 PDF）不得提交，详见项目规则 `.codebuddy/rules/version-management.md` 与全局规则。
- 新文件放入对应目录，不散落在根目录；不随意删除、移动或覆盖已有文件。

## 环境备注

- Git：`D:\Software\git\Git\cmd\git.exe`；GitHub CLI：`C:\Program Files\GitHub CLI\gh.exe`；Python：`py` 启动器。
- Node.js：本机未全局安装。项目内便携版在 `tools/node/node-v26.15.0-win-x64/`（已被 `.gitignore` 忽略），运行前端命令前把该目录临时加入 PATH：`$env:Path="$nodeDir;$env:Path"`，再用 `npm.cmd`。全局安装 Node LTS 后可忽略此条。
- 前端开发：`cd frontend` → `npm install`（已装可跳过）→ `npm run dev`（`0.0.0.0:5173`）；构建 `npm run build`（`tsc -b && vite build`）。前端访问 `http://localhost:5173`，默认请求后端 `http://localhost:5174`（可用 `VITE_API_BASE` 覆盖）。

## 首页（`/`）

- 组件 `frontend/src/pages/Dashboard.tsx`：标题「今天想研究什么？」+ 多行提问框 + 三个快捷入口，只放科研任务入口。
- 检索：提交后跳到 `/papers?q=<内容>&type=<doi|natural>&run=<编号>`，由文献导入页按 `run` 编号自动检索一次并在结果区显示「本次检索」。DOI（`10.xxxx/…`）走 `doi`，研究主题与论文标题都走 `natural`。Enter 提交、Shift+Enter 换行，输入法组词时的回车不提交（`frontend/src/utils/ime.ts`）。
- 上传：调用 `POST /api/papers/upload`，结果区提供「查看文献」（跳 `/papers/manage?doc=<id>`），失败可重试，非 PDF 文件直接拒绝。
- 快捷入口：填入主题词「织物基柔性应变传感器」；比较多篇文献（跳 `/papers/manage?guide=compare`，当前版本没有多篇比较功能，页面会如实说明并引导用「分析所选」）；发现研究空白（跳 `/gaps`）。文献库为空时显示「去文献库选择」。

## 文献库模块（当前开发主线）

- 数据：`documents` 表通过 `store._migrate()` 增量加列（pdf/状态/编号/时间），**不改原有列与 id**；`seq` 仅新文献分配，展示为 `P001`。
- PDF：落在 `backend/data/pdfs/<sha1>.pdf`（已 gitignore），库中只存相对路径；删除文献只移入回收站（`deleted_at`），附件与分组/收藏关系保留 30 天，恢复后 PDF 仍可打开；到期或清空回收站时才删文件、剔除主题引用、给关联 gap 追加备注。
- 服务：`backend/papers.py`（上传/解析/去重/补附件/回收站/恢复/清理/AI 分析）、`backend/literature.py`（OpenAlex→Crossref 公开检索、标题等值置顶、OA PDF 下载前校验公网地址）、`backend/store.py`（分组/收藏夹/事件/看板统计）。
- 接口：`/api/papers/*`、`/api/library/folders*`、`/api/library/trash*`、`/api/analytics/*`、`/api/ai/chat`；旧 `/api/documents/import` 保留（PDF 已改走文献库服务）。旧 `/api/papers/{id}` 删除语义已改为软删除。
- 前端：文献库合并为三个二级页面：`/papers`（文献导入，含在线检索、PDF 上传、本次导入、AI 对话）、`/papers/manage`（文献管理，含库内搜索、表格/列表视图、分组、收藏夹、回收站、详情编辑）、`/papers/dashboard`（数据看板，近 7/30 天真实事件与 AI 对话趋势）。侧栏「文献库」可展开/收起，深链自动展开并高亮；旧的 `Papers.tsx`、`PaperSearch.tsx`、`Library.tsx`、`Search.tsx` 已删除，旧 URL 不再有路由。
- 使用事件：`import`、`upload`、`ai_chat`、`ai_analysis`、`gap_saved`、`page_active`（浏览器可见时计时，每 30 秒上报）。看板不补造数字。
- 收藏星标：`documents.starred`（增量加列，`0/1`），与收藏夹相互独立；`POST /api/papers/star {ids, starred}`，`GET /api/papers?starred=1` 只看已收藏。
- 全站配色：五色集中定义在 `frontend/src/styles/tokens.css`（灰调靛蓝 `--indigo`、灰紫 `--grape`、玫瑰粉紫 `--rose`、冰川浅蓝 `--glacier`、浅薰衣草紫 `--lavender`），所有页面与图表共用；`--accent/--ink/--madder/--sage` 是旧接口的语义别名。三种配色方案（冰川蓝/薰衣草/灰紫，`data-theme` + `k04-theme`）只改变底色与分隔线冷暖；`--danger #9C3A2F` 是色板外唯一信号色，只用于危险操作与连接失败。浅底（冰川/薰衣草）上一律用深色文字。样式集中在 `global.css`，不再区分文献库主题作用域。
- 远程仓库：`https://github.com/zq2692957596-cpu/-.git`（私有，分支 `main`）。
- 访问 GitHub 需经环境变量 `HTTP_PROXY` / `HTTPS_PROXY` 指定的代理（端口会变化，每次读取当前值）。
- 大模型配置放仓库根目录 `.env`（模板 `.env.example`），由 `backend/ai.py` 读取；只对接 DeepSeek（变量前缀 `DEEPSEEK_*`，默认模型 `deepseek-flash`，综述可用 `DEEPSEEK_MODEL_HIGH` 指定 `deepseek-v4-pro`）。不接入 OpenAI：不引入 OpenAI SDK、不读取 `OPENAI_*`、不请求 `api.openai.com`。`DEEPSEEK_API_KEY` 不得提交，也不得出现在前端；缺失时依赖模型的操作提示「请先配置 DeepSeek」，文献库基础功能不受影响。
