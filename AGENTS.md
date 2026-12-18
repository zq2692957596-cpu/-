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
├── k04_local_app.py                # 单端口启动（后端 + 前端 dist 同在 5187）
├── 纺织文献综述与研究空白发现智能体_初步PRD.md  # 原始需求文档
├── backend/                        # V2.0 合并版后端（当前主线）
│   ├── app.py                      # FastAPI 入口与 HTTP 接口
│   ├── auth.py                     # 本地账号鉴权（users/sessions、PBKDF2）
│   ├── store.py                    # SQLite 存储与增量迁移
│   ├── schemas.py                  # 数据模型
│   ├── algorithms.py               # 聚类与研究空白候选生成
│   ├── compare.py                  # 文献对比算法
│   ├── papers.py / literature.py   # 文献库与公开检索
│   ├── knowledge.py                # 科研知识库汇总与联动接口
│   ├── workspace.py                # 工作台接口（素材抽取、条目 CRUD、导出）
│   ├── analysis/                   # 第三位队员迁入并改写的分析模块
│   │   ├── router.py               # /api/analysis/*（解析、精读、对比、证据核验、预算）
│   │   ├── deepseek_service.py     # 复用 backend.ai 的 DeepSeek 客户端
│   │   ├── literature_comparison_service.py / literature_evidence_verify_service.py
│   │   └── database/               # analysis.db 读写（运行时数据）
│   ├── tests/                      # 离线单元测试（147 项）
│   ├── requirements.txt
│   └── data/                       # 运行时数据（k04.db、analysis.db、pdfs/，已 gitignore）
├── frontend/                       # V2.0 合并版前端
│   ├── src/pages/                  # Dashboard、LiteratureImport/Manage、ResearchWorkspace、Gaps、KnowledgeLibrary 等
│   ├── src/components/layout/      # navigation.ts（定稿导航）、Sidebar.tsx、TopBar.tsx
│   └── dist/                       # 构建产物（gitignore，打包时单独附带）
├── docs/                           # 合并方案、代码审查、设计系统、接口文档、测试记录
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
$wt = 'C:\Users\DHUso\AppData\Local\Temp\k04-integration-worktree'   # 合并 worktree

# 运行当前应用测试（根目录 backend/tests，用 py 启动器，不要用 python）
Push-Location $p; py -m unittest discover -s backend/tests -t . -v; Pop-Location

# 运行历史版本 v1.0 的测试
Push-Location "$p\v1.0"; py -m unittest discover -s tests -v; Pop-Location

# 单端口启动（后端 + 前端静态资源）
Push-Location $wt; py k04_local_app.py; Pop-Location     # http://127.0.0.1:5187/#/

# 查看状态
& $git -C $p status --short --branch
```

> 依赖提醒：`py` 启动器默认缺少 `pymupdf`，跑全量测试需要用带依赖的解释器（如 `测试/K04-v2.0-Python/.venv/Scripts/python.exe`），否则会因缺包产生大量导入错误。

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

- 组件 `frontend/src/pages/Dashboard.tsx`：对话式研究台（「问问 Light」主标题 + 对话/工作双标签 + 快捷提问 + 纺织研究动态流），右侧为「研究空间」导航区。
- 首页对话纵向顺序固定为：主标题「问问 Light」→ 对话/工作切换 → 副标题与一句描述 → 边界提示 → 快捷提问（单列带箭头）→ 聊天输入框 → 纺织研究动态。输入框在流内排布、不使用固定底栏，避免遮挡下方动态模块。
- 聊天区底色只用 `color-mix` 从现有 token 混合（会话区 `var(--bg-sub)` + `var(--grape)`，AI 回复框 `var(--rose)` + `var(--paper)`），不新增色值；所有页面共用 `frontend/src/styles/tokens.css`。
- 有历史消息时欢迎引导页隐藏、渲染常规消息流，消息区内部滚动（`max-height: min(56vh, 520px)`），输入框位置不动；来源标签只跟在后端实际引用的文献下方。
- 检索与上传能力收在文献库「文献导入」页（`/papers`）：在线检索（主题/DOI）、PDF 批量上传、AI 扩词与检索词提示。
- 首页问答调用 `/api/ai/chat`，只依据库内文献回答，不编造引用。

## 文献知识图谱（`backend/analysis/knowledge_graph_service.py`）

- 只读能力：统计文献库中 PDF 解析逐页原文、AI 精读条目与题录摘要里的高频术语，不写数据库、不调用大模型、不发网络请求。
- 术语归一：内置纺织中英同义词典（`GLOSSARY`），同义词折叠为同一术语；不足时用英文普通词兜底，只做单复数归一，不翻译、不推断。
- 共现：在同一句或同一段（≤600 字符）内、且同属该篇高频词的两个术语配对；阈值 1–10，每个词最多保留 4 条较强共现边。
- 接口：`POST /api/analysis/knowledge-graph`，入参 `doc_ids`（1–10 篇）、`top_n`（5–20）、`min_cooccurrence`（1–10）、`source_mode`（`auto`/`pdf`/`extracted`）。
- 前端组件 `frontend/src/components/analysis/LiteratureGraph.tsx`：Canvas 力导向图 + 右侧详情栏，支持文献筛选、选点、拖动、平移、缩放、重置、共现连线开关、查看各篇词频与页码、导出 HTML/CSV/JSON。配色与字体全部读全站 CSS 变量，随配色方案切换。
- 接入位置：文献解读 `/analysis/pdf` 与文献对比 `/analysis/compare` 的「知识图谱」标签页。
- 界面文案固定提示：词频只反映文本出现情况，连线仅表示归属或共现，不代表因果或已验证科研结论。

## 导航（定稿，`frontend/src/components/layout/navigation.ts`）

- 一级直连页面：文献导入 `/papers`、我的文献 `/papers/manage`；可展开组：文献分析（文献解读 `/analysis/pdf`、文献对比 `/analysis/compare`、研究空白分析 `/gaps`）、科研知识库（知识卡片 `/knowledge/cards`、研究素材 `/knowledge/materials`、专题汇编 `/knowledge/packages`）。
- 侧栏自上而下四块：品牌行 → 一级导航 → **项目模块** → 底部**个人账号入口**。改导航只改 `navigation.ts` 与 `App.tsx` 路由，其余模块不得自行加侧栏项。
- 数据看板 `/papers/dashboard` 不再占用侧栏一级位置，只出现在账号下拉菜单与个人资料页。

## 侧栏项目模块（`frontend/src/components/layout/ProjectSection.tsx`）

- 位置：一级导航正下方。收起态只有一行：文字「项目」+ 下拉箭头 + 右侧「+」新建按钮，简约无外框，悬浮只给浅底色反馈（不描边）。
- 点「+」弹出【创建项目】弹窗：标题「创建项目」→ 项目名称输入框（左侧文件夹图标）→ 说明块（灯泡图标 +「项目功能可将聊天、文件和自定义指令集中保存……」）→ 记忆模式下拉 → 【创建项目】按钮，右上角叉号关闭。
- 记忆模式两种：`default` 默认记忆（此项目可访问其他聊天中的记忆，其他聊天也可访问此项目的记忆）、`project_only` 仅限项目的记忆（此项目只能访问自己的记忆，其记忆不会向外部聊天公开。此类项目无法使用云端工作）。
- 点「项目」下拉箭头展开项目列表，点条目切换当前项目（选中项记在 `localStorage: k04-active-project`）。
- 后端：SQLite `projects` 表（`backend/store.py` 随 `SCHEMA` 建表），接口 `/api/projects`（GET 列表、POST 创建、DELETE 删除），记忆模式只接受 `default` / `project_only`，其余值返回 400。

## 个人账号入口（`frontend/src/components/layout/Sidebar.tsx`）

- 侧栏底部平铺一行，**无外框、无描边、无背景色**：主色圆形头像（32px，白色姓名缩写）+ 姓名 + 下行小字会员标识「Plus」+ 最右侧下拉箭头；悬浮时整行给一层极浅的圆角浅米灰底色。
- 点击展开下拉面板（12px 圆角、浅米底、柔和阴影）：顶部同样是头像 + 姓名 + 会员标识，下方按图标 + 文字排菜单项：数据看板、个人信息、偏好设置、帮助反馈、退出登录。
- 头像与姓名来自当前账号（`frontend/src/utils/currentUser.ts`，读 `/api/auth/me` 并做模块级缓存）；登录名以字母开头时取前两个字母大写作缩写，否则取显示名前两个字；未登录显示「本地用户」。登录、改昵称、退出登录后侧栏头像立即同步。
- 头像底色取色板内暖色 `--rose-deep`，不使用色板外的 `--danger`（信号色只留给危险操作）。
- 点击面板外或按 Esc 收起面板。

## 账号鉴权（`backend/auth.py`）

- SQLite `users`/`sessions` 表，PBKDF2 200k 加盐哈希，30 天会话；接口 `/api/auth/register|login|logout|me|profile|config`。
- 前端 `frontend/src/services/api.ts` 自动带 `Authorization: Bearer <token>`；登录页 `/login`、资料页 `/profile`。
- `K04_REQUIRE_LOGIN=1` 时分析（`backend/analysis/router.py`）与知识库/工作台（`backend/knowledge.py`、`backend/workspace.py`）的写接口要求登录；默认放行以兼容离线测试。

## 文献分析模块（`backend/analysis/`）

- 由第三位队员的 Streamlit 项目改写而来：去掉 `st.*` 调用与绝对路径，改为 FastAPI 路由 + 复用 `backend/ai.py` 的 DeepSeek 客户端，不重复实现模型调用。
- 接口：`/api/analysis/pdf/parse`（PDF 解析）、`/api/analysis/interpret`（AI 精读，报告按「文献 + 文件哈希」缓存于 `backend/data/analysis.db`）、`/api/analysis/reports/{doc_id}`、`/api/analysis/compare-reports`（维度 research/performance/conditions）、`/api/analysis/evidence/verify` 与 `/manual`（证据核验与人工复核）、`/api/analysis/budget`（费用统计）。
- 文献解读页四个标签：全文解析 / AI 精读 / 主题分析 / 证据核验；顶部动作：重新分析、保存知识卡片、存为综述素材、导出报告。
- 文献对比页四个标签：科研内容 / 性能对比 / 实验条件 / 原文证据；对比结果可存为综述素材，并可「传给研究空白分析」。

## 研究空白分析（`/gaps`，`frontend/src/pages/Gaps.tsx`）

- 后端 `algorithms.find_gaps` 融合摘要、聚类主题与 AI 精读结果，输出至多 5 条候选；`/api/gaps/analyze` 支持 `doc_ids` 按选中文献提取，不传则扫描全库。
- 候选卡字段：名称、现有进展、未解决问题、支持/反向证据、潜在方向、证据充分度、人工核验状态；不生成置信度百分比或空白度评分。
- 页面区分「本次生成的候选线索」与「候选库」；`PATCH /api/gaps/{id}/verify` 负责人工核验状态。

## 科研知识库（`frontend/src/pages/KnowledgeLibrary.tsx`、`backend/knowledge.py`）

- 三页共用 `research_entries` 表（`kind` 区分 material/card/package），不另建库。
- 接口：`/api/knowledge/overview`（总览计数）、`/api/knowledge/results`（按文献筛选）、`/api/knowledge/sync`（把已有 AI 精读报告汇总为素材，没有报告时明确报错不造数据）、`/api/knowledge/to-material`、`/api/knowledge/to-card`；条目 CRUD 与导出走 `/api/workspace/entries/*`、`/api/workspace/export/{kind}/{id}/{md|docx}`。
- 联动：文献解读「保存知识卡片 / 存为综述素材」、文献对比「存为综述素材」、研究空白「转为知识卡片」；素材可汇入专题汇编再导出 Word/Markdown。

## 文献库模块（当前开发主线）

- 数据：`documents` 表通过 `store._migrate()` 增量加列（pdf/状态/编号/时间 + `paper_id`/`file_hash`/`document_id`/`report_id`/`evidence_id`），**不改原有列与 id**；`seq` 仅新文献分配，展示为 `P001`。迁移列按插入顺序追加在 `EXTRA_COLUMNS` 末尾，不可随意插入中间。
- PDF：落在 `backend/data/pdfs/<sha1>.pdf`（已 gitignore），库中只存相对路径；删除文献只移入回收站（`deleted_at`），附件与分组/收藏关系保留 30 天，恢复后 PDF 仍可打开；到期或清空回收站时才删文件、剔除主题引用、给关联 gap 追加备注。
- 服务：`backend/papers.py`（上传/解析/去重/补附件/回收站/恢复/清理/AI 分析）、`backend/literature.py`（OpenAlex→Crossref 公开检索、标题等值置顶、OA PDF 下载前校验公网地址）、`backend/store.py`（分组/收藏夹/事件/看板统计）。
- 接口：`/api/papers/*`、`/api/library/folders*`、`/api/library/trash*`、`/api/analytics/*`、`/api/ai/chat`；旧 `/api/documents/import` 保留（PDF 已改走文献库服务）。旧 `/api/papers/{id}` 删除语义已改为软删除。
- 前端：文献库合并为三个二级页面：`/papers`（文献导入）、`/papers/manage`（文献管理）、`/papers/dashboard`（数据看板，近 7/30 天真实事件与 AI 对话趋势，仅从账号菜单与个人资料页进入）。侧栏一级入口只有「文献导入」「我的文献」；旧的 `Papers.tsx`、`PaperSearch.tsx`、`Library.tsx`、`Search.tsx` 已删除，旧 URL 不再有路由。
- 我的文献页（`/papers/manage`，`frontend/src/pages/LiteratureManage.tsx`）：整页按四个模块标签切换——我的文献 / 我的分组 / 我的收藏 / 回收站，标签后带实时计数（回收站计数不依赖是否访问过回收站模块，页面加载即读一次）。每个模块各自维护分页、搜索、视图与勾选状态（`ModuleState`），切换模块互不干扰；每页 10 篇（`PAGE_SIZE = 10`），分页用 `frontend/src/components/Pagination.tsx`（圆角页码、页码过多折叠为省略号、支持输入页码跳转）。
- 列表 / 卡片两种视图：列表用 `frontend/src/components/PaperEntry.tsx`（勾选框 + 编号 + 标题两行 + 副信息 + 状态标签 + 行尾图标动作，失败项 `tone='error'` 标红）；卡片视图每行 3 列圆角卡（`.paper-grid .paper-card`，不与科研知识库页复用的 `.paper-cards` 冲突）。
- 批量操作全部图标化（`.batch-groups`）：清除选择、题录视图切换、排序、智能分组、收藏、取消收藏、删除（红色）。分组侧栏样式 `.group-layout/.group-side/.group-content`；手动分组可手动增删文献，智能分组由规则自动归入、后端禁止手动增删（`POST /api/library/folders/{id}/papers` 返回 400「智能分组由规则自动归入，不支持手动添加文献」）。
- 智能分组：规则由 `frontend/src/components/SmartGroupForm.tsx` 编辑（关键词、起始年等），存于 `folders.rule` 并带 `smart:true`；`GET /api/library/folders?kind=group` 返回 `smart` 与规则；列表内智能分组带「智能分组 · 按规则自动归入」标签。
- 空状态用 `frontend/src/components/EmptyLibrary.tsx`（内联线性 SVG 插画：文件夹 / 论文卡片 / 白大褂助手）。
- 文献导入页（`/papers`）版式：检索区收进一张大圆角浅米色卡片（`.lib-search-card`，圆角 `--radius-modal` 16px、极浅边框、柔和阴影、底色 `color-mix(--bg-sub, --paper)`）。第一行是检索字段下拉、关键词输入框、起始年 / 结束年、智能扩词；第二行是工具栏——**最左为「+」上传按钮**（唤起系统文件选择器多选 PDF，隐藏 input `accept=".pdf" multiple`），其后依次为问 AI、语音、图片，右侧为【检索文献】。输入框同时保留拖拽上传提示；旧的独立「本地文件」模块已删除。
- 导入页结果统一在卡片下方一张「全部文献 共 XX 篇」列表中展示（客户端合并：检索命中 → 失败上传 → 库内文献，每页 10 篇，同样用 `Pagination`）。检索命中行标「仅题录 / 未入库」，行尾给「查看详情 / 加入文献库」；库内行按本次上传 / 导入结果标「新增 / 重复 / 补附件」；上传失败行单独成行、浅红底、动作为「重新上传 / 移除该条」。空态文案「未检索到匹配文献，请更换关键词或检索条件重试」；导入成功提示条为「导入成功，共 N 篇文献」并给「立即分析 / 稍后再说 / 不再提示」。
- 导入成功提示条与「直接分析本次的 N 篇」入口按上传结果单独计算（`uploadIds` / `uploadPdfReady`），在线导入结果用 `onlineIds` / `onlinePdfReady`；单篇走解读按钮、多篇给对比与研究空白，纯图标按钮沿用 `AnalysisActionButton`。
- 使用事件：`import`、`upload`、`ai_chat`、`ai_analysis`、`gap_saved`、`page_active`（浏览器可见时计时，每 30 秒上报）。看板不补造数字。
- 三个分析入口（文献解读 / 对比所选 / 研究空白分析）：文案、图标、目标页集中在 `frontend/src/utils/analysisActions.ts`，按钮组件 `frontend/src/components/AnalysisActionButton.tsx` 只渲染图标（悬停显示「名称 · 将执行的动作」）。入口点击时带 `?doc=<id>&run=<编号>` 跳转，目标页（`/analysis/pdf`、`/analysis/compare`、`/gaps`）按 `run` 编号自动执行一次对应操作，编号去重避免开发模式双次执行；`run` 每次点击都不同，重复点击可重新触发。
- 文献解读页（`/analysis/pdf`）：只加载入口携带的那一篇文献（`GET /api/papers/{id}`），下拉只列该文献并自动选中，末项为「+ 前往文献库导入新文献」（跳 `/papers`）；未携带文献时下拉置灰并提示「暂无选中文献，请先在文献管理页选择文献」。本页不上传文件；授权勾选（`localStorage: k04-interpret-authorized`）未确认时只提示，勾选后自动补跑精读。
- 收藏星标：`documents.starred`（增量加列，`0/1`），与收藏夹相互独立；`POST /api/papers/star {ids, starred}`，`GET /api/papers?starred=1` 只看已收藏。
- 全站配色：五色集中定义在 `frontend/src/styles/tokens.css`（灰调靛蓝 `--indigo`、灰紫 `--grape`、玫瑰粉紫 `--rose`、冰川浅蓝 `--glacier`、浅薰衣草紫 `--lavender`），所有页面与图表共用；`--accent/--ink/--madder/--sage` 是旧接口的语义别名。三种配色方案（冰川蓝/薰衣草/灰紫，`data-theme` + `k04-theme`）只改变底色与分隔线冷暖；`--danger #9C3A2F` 是色板外唯一信号色，只用于危险操作与连接失败。浅底（冰川/薰衣草）上一律用深色文字。样式集中在 `global.css`，不再区分文献库主题作用域。
- 远程仓库：`https://github.com/zq2692957596-cpu/-.git`（私有，分支 `main`）。
- 访问 GitHub 需经环境变量 `HTTP_PROXY` / `HTTPS_PROXY` 指定的代理（端口会变化，每次读取当前值）。
- 大模型配置放仓库根目录 `.env`（模板 `.env.example`），由 `backend/ai.py` 读取；只对接 DeepSeek（变量前缀 `DEEPSEEK_*`，默认模型 `deepseek-flash`，综述可用 `DEEPSEEK_MODEL_HIGH` 指定 `deepseek-v4-pro`）。不接入 OpenAI：不引入 OpenAI SDK、不读取 `OPENAI_*`、不请求 `api.openai.com`。`DEEPSEEK_API_KEY` 不得提交，也不得出现在前端；缺失时依赖模型的操作提示「请先配置 DeepSeek」，文献库基础功能不受影响。分析费用上限用 `AI_BUDGET_CNY`（默认 50 元）控制，单次任务预算由 `task_budget_cny` 参数限定。
