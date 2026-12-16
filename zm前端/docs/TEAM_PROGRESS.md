# 团队进度与版本差异追踪（TEAM_PROGRESS）

> 本文档是 `zm-frontend` 分支的长期同步记录。每次任务开始前 `git fetch` 后更新一次，任务结束推送前复核一次。
> 结论只基于实际执行的 Git / 远程检查，不把计划写成已完成。
>
> - 仓库：`https://github.com/zq2692957596-cpu/-.git`
> - 本地仓库路径：`d:/work/K04-v2.0同步1/K04-v2.0-Python`
> - 本次快照：`2026-12-16`（执行 `git fetch origin --prune` 之后）
> - 检查命令：`git fetch origin --prune`、`git for-each-ref`、`git ls-remote --heads/--tags/--symref`、`git log`、`git diff --name-status`、`git merge-base`、`git rev-list --left-right --count`、`git branch -r --contains`、`git check-ignore`

---

## 0. 一句话结论

- 我的 `zm-frontend` 与远程 `origin/zm-frontend` **完全一致**（同一提交 `cff3ddf`，工作区干净），并且正好基于远程最新 `develop/v2.0` @ `1e7ebd3`（领先 2 个提交、落后 0 个提交）。
- 本地 `develop/v2.0` @ `b206fbb` 与远程 `develop/v2.0` @ `1e7ebd3` **没有共同祖先**（根提交分别为 `3cc941c` 与 `5237c86`），属于历史分叉；本地 develop 的 24 个提交在所有远程分支中都查不到，即**尚未推送、尚未合并**。按安全要求只记录，不合并、不推送、不覆盖。
- 远程共有 4 个分支，没有发现其他队友新建的分支；未发现 PR 引用。
- 队长最近的活动在 `backup/v1.0.0`（`89b3520`，2026-12-16 10:23），但 `develop/v2.0` 自 2026-12-14 11:50 起没有新提交。

---

## 1. 版本关系与差异报告

### 1.1 分支快照

| 分支 | 提交 | 提交时间 | 说明 |
|---|---|---|---|
| `zm-frontend`（本地，当前） | `cff3ddf` | 2026-12-16 10:25:38 | 我的独立分支，工作区干净 |
| `origin/zm-frontend` | `cff3ddf` | 2026-12-16 10:25:38 | 与本地一致，已推送 |
| `develop/v2.0`（本地） | `b206fbb` | 2026-12-14 16:04:24 | 本地主线，含未推送后端 |
| `origin/develop/v2.0` | `1e7ebd3` | 2026-12-14 11:50:17 | 队长远程主线 |
| `origin/main` | `50767c9` | 2026-12-11 16:01:51 | 默认分支，内容较旧 |
| `origin/backup/v1.0.0` | `89b3520` | 2026-12-16 10:23:17 | 队长最近活跃分支 |
| `backup/v1.0.0`（本地） | `3cc941c` | 2026-12-14 10:43:37 | 本地历史基线，落后于远程同名分支 |

远程标签仅 `v1.0.0`（`5237c86`）与 `v1.0.0-snapshot`（`c8e6a19`）。

### 1.2 本地 develop 与远程 develop 的差异（核心风险）

| 检查项 | 结果 |
|---|---|
| 本地 `develop/v2.0` 提交 | `b206fbb` |
| 远程 `develop/v2.0` 提交 | `1e7ebd3` |
| 共同祖先（merge-base） | **不存在** |
| 根提交 | 本地 `3cc941c` / 远程 `5237c86`，互不相同 |
| 提交数量差 | 本地独有 24 个 / 远程独有 35 个 |
| `git branch -r --contains b206fbb` | 空 → 本地提交未出现在任何远程分支 |
| 树差异统计 | 60 个文件不同，+1227 / −5434 行（树对比，非共同祖先差异） |

**本地 develop 有、远程 develop 没有的后端文件**：`backend/workspace.py`、`backend/hub.py`、`backend/knowledge.py`、`backend/evidence.py`，以及 `backend/tests/test_workspace.py`、`test_hub.py`、`test_knowledge.py`、`docs/KNOWLEDGE_HUB.md`、`docs/DB_BACKUP_RESTORE.md`、`scripts/backup_db.py`、`k04_local_app.py`。

**远程 develop 有、本地 develop 没有的文件**：`backend/compare.py`、`backend/tests/test_compare.py`、`backend/tests/test_gaps_scope.py`、`frontend/src/pages/Knowledge.tsx` 等。

**远程 develop 相对本地 develop 的主要修改**：`backend/ai.py`、`algorithms.py`、`app.py`、`feed.py`、`store.py`、`requirements.txt`、`docs/API_DOCUMENTATION.md`、`docs/DESIGN_SYSTEM.md`、`frontend/src/App.tsx`、`frontend/src/services/api.ts`、`frontend/src/styles/tokens.css` 等。

> 说明：因为两棵提交树没有共同祖先，上述「新增/修改/删除」是**树与树的直接对比**，不等价于正常 merge 的变更集。不能直接 fast-forward，也不应强行合并；需要队长决定以哪条历史为准。

### 1.3 我的独立分支与远程的关系

- `git merge-base zm-frontend origin/develop/v2.0` = `1e7ebd3`，即我的分支直接建立在远程最新 develop 之上。
- `git rev-list --left-right --count zm-frontend...origin/develop/v2.0` = `2 0`：我领先 2 个提交（前端本体 + 文档），远程 develop 没有我缺失的提交。
- 与 `origin/main` 的关系：领先 10 个提交、落后 0 个。
- 差异文件全部位于 `zm前端/` 下（README、docs、frontend 源码），未触碰队长原有 `frontend/`、`backend/`、`docs/` 等文件。

### 1.4 其他分支关系

- `origin/backup/v1.0.0` 与 `origin/develop/v2.0` 的共同祖先是 `c8e6a19`（2026-12-11 16:16）；之后 backup 独有 21 个提交、develop 独有 7 个提交，**两条分支已分叉**。
- `origin/backup/v1.0.0` 虽名为 v1.0，但 2026-12-16 仍在收到新提交；其用途（历史版本维护还是队长当前工作分支）**需要向队长确认**，不要据此判断 v1.0 已冻结。
- 未对 main / develop / zm-frontend 做任何合并操作。

---

## 2. 队长进度

### 2.1 远程 develop/v2.0（主线）

- 最新提交：`1e7ebd3`（2026-12-14 11:50:17），`fix: 兼容新版 sklearn 的 MDS 参数并自动补偿推理模型空正文`。**状态：已提交、已推送、未合并到 main**。
- 近期已完成并推送的功能（均为已提交+已推送，未合并到 main）：
  - `7b8511e` 首页研究动态接入已核验图文摘要与来源链接（2026-12-14 09:37）
  - `6f5e487` 强化侧栏与内容区明暗对比（2026-12-11 17:06）
  - `0a53cae` 科研知识库接入四类素材入口（2026-12-11 16:47）
  - `ca78855` 研究空白发现支持所选文献范围（2026-12-11 16:38）
  - `abe39e9` 勾选文献主题聚类与 DeepSeek 比较（2026-12-11 16:34）
  - `7b0ad62` 侧栏导航与首页检索入口调整（2026-12-11 16:22）
- 涉及模块：`backend/ai.py`、`algorithms.py`、`app.py`、`compare.py`、`feed.py`、`store.py`、`frontend/src/pages/{Dashboard,Knowledge,Clustering,Gaps}.tsx`、`frontend/src/services/api.ts`、`frontend/src/styles/{global,tokens}.css`。

### 2.2 远程 backup/v1.0.0（队长最近活动）

- 最新提交：`89b3520`（2026-12-16 10:23:17），`feat(首页): 用参考图轮廓重绘金色灯泡，模式切换移至标题下方居中`。**状态：已提交、已推送、未合并到 develop/main**。
- 本次只改 3 个文件：`VERSIONS.md`、`frontend/src/components/home/ExploreIcon.tsx`、`frontend/src/styles/global.css`。
- 该分支相对 develop 的后端差异：`ai.py`、`algorithms.py`、`app.py`、`feed.py` 有修改，`backend/compare.py` 与 `test_compare.py`、`test_gaps_scope.py` 在该分支不存在。
- 这批首页 UI 改动位于队长原有 `frontend/`，**与我的 `zm前端/` 完全隔离**。

### 2.3 合并状态

- 已合并到 `main` 的内容：远程 main 停在 `50767c9`（2026-12-11 16:01），develop 自那之后的新功能**都尚未合并进 main**。
- 已合并进我的 `zm-frontend` 的内容：`origin/develop/v2.0` 的全部提交（`1e7ebd3` 及其祖先），作为我的分支基点。
- 队长**当前正在开发的内容**：从提交时间看，2026-12-16 的活动集中在 `backup/v1.0.0` 的首页视觉；`develop/v2.0` 自 12-14 起无新提交。此处只能按提交推断，不能当作确定的工作计划。

---

## 3. 其他队友进度

- 通过 `git ls-remote --heads origin` 检查，远程分支只有：`backup/v1.0.0`、`develop/v2.0`、`main`、`zm-frontend`。**未发现其他队友新建的分支**。
- 本地 `develop/v2.0` 的 24 个独有提交（阶段二/阶段三主题、动效、证据核验、成果汇总等）不属于任何远程分支，可能是之前本地工作或其他来源；**归属与去向需向队长确认**。
- Pull Request：`git ls-remote origin 'refs/pull/*/head'` 返回空；当前环境未安装 GitHub CLI（`gh` 不在 PATH，`C:\Program Files\GitHub CLI\gh.exe` 不存在），且没有 `GITHUB_TOKEN`。因此**无法核实 PR 的打开/合并状态**；只能确认没有发现 PR 引用，不能断言"没有任何 PR"。
- 各模块实际完成情况：除上述分支提交外，没有其他可访问的队友成果证据；不填写推测内容。

---

## 4. 后端变化（按关注项）

| 关注项 | 远程 develop 现状（已提交/已推送） | 仅本地 develop 存在（未推送/未合并） |
|---|---|---|
| API 接口 | `/api/health`、`/api/mode`、`/api/ai/{status,models,review,interpret,chat}`、`/api/papers/*`、`/api/library/*`、`/api/analytics/*`、`/api/feed/*`、`/api/analysis/{cluster,topics,compare-selected}`、`/api/gaps/*`、`/api/graph`、`/api/trends`、`/api/review/package`、`/api/documents/import`、`/api/demo/load` | `/api/workspace/pdf/*`、`/api/workspace/analyze/*`、`/api/workspace/entries/*`、`/api/workspace/materials/*`、`/api/workspace/export/*`、`/api/knowledge/*` |
| 数据库结构 | `backend/store.py` 的分组/收藏/回收站/事件/看板统计；papers 的 `starred`、`seq`、`deleted_at` 等增量列 | 本地 develop 的 `scripts/backup_db.py`、`docs/DB_BACKUP_RESTORE.md`；未发现远程对应的迁移说明 |
| 文献解析 | `/api/papers/search`（OpenAlex→Crossref）、上传、去重、重解析、PDF 预览 | 全文逐页提取与原文搜索（`workspace.py`） |
| AI 分析 | DeepSeek：`/api/ai/chat|interpret|review`，`/api/analysis/compare-selected`；需后端 `.env` 配置密钥，未配置返回 503 | DeepSeek 跨文献比较、AI 研究空白候选（`workspace.py`） |
| 聚类算法 | TF-IDF + KMeans，`/api/analysis/cluster`、`/api/analysis/topics`、`/api/graph`、`/api/trends`；`1e7ebd3` 修复新版 sklearn MDS 参数 | 本地 develop 的 `algorithms.py` 改动未合并 |
| 研究空白 | 规则式 `/api/gaps/analyze`、`/api/gaps`、`PATCH /api/gaps/{id}/verify`；支持"所选文献范围" | AI 空白候选与证据支持/反向证据 |
| 科研知识库 | 远程有 `frontend/src/pages/Knowledge.tsx` 与四类素材入口；**后端 `knowledge.py` 不在远程** | `backend/knowledge.py`、`docs/KNOWLEDGE_HUB.md` |
| 成果汇总 | 远程只有 `/api/review/package`（生成 Markdown）；无成果登记/版本/转化接口 | `backend/hub.py` 及 `/api/knowledge/*` |
| 数据导出 | `/api/papers/{id}/pdf?download=1`；`/api/review/package` | `/api/workspace/export/*` |

> 注意：`backend/compare.py` 在 `origin/develop` 存在，但在 `origin/backup/v1.0.0` 不存在；两条分支的 API 能力并不一致。

---

## 5. 对我的前端影响

### 5.1 已经可以接入真实接口（状态：real）

- 文献检索 `POST /api/papers/search`、PDF 上传 `POST /api/papers/upload`、文献库 `GET /api/papers` 与 `/api/library/*`。
- 主题聚类 `/api/analysis/cluster`、`/api/analysis/topics`；关系图 `/api/graph`、趋势 `/api/trends`（`useData.tsx` 已调用）。
- 规则式研究空白 `/api/gaps/analyze`、`/api/gaps`、`PATCH /api/gaps/{id}/verify`。
- 统计与动态 `/api/analytics/summary`、`/api/analytics/events`、`/api/feed`。
- AI `/api/ai/chat|interpret|review|status|models`：接口已存在，但**是否真实可用取决于后端是否配置 `DEEPSEEK_API_KEY`**；未配置返回 503，前端按 demo 处理。

### 5.2 仍需等待后端（状态：pending，展示的是带标记的演示数据）

- 全文逐页解析与原文搜索：`/api/workspace/pdf/*`（对应页面 `analysis/Corpus.tsx`）。
- 跨文献 AI 比较、AI 空白候选：`/api/workspace/analyze/*`（对应 `analysis/Compare.tsx`、`analysis/Gaps.tsx`）。
- 素材整理、素材包、知识卡片、导出：`/api/workspace/*`。
- 成果汇总：`/api/knowledge/*`。
- 这些接口只存在于本地未推送的 develop 提交；队长把它们推送/合并到远程 develop 后，按 `接口对接说明.md` 把 `capabilities.ts` 对应 key 从 `pending` 改为 `real` 即可，页面无需改动。

### 5.3 需要适配或可新增的机会

- `origin/develop` 已提供 `POST /api/analysis/compare-selected`（规则式）与 `POST /api/review/package`，但 `capabilities.ts` 没有登记这两项，`api.ts` 也未见页面调用 `reviewPackage`。这是**已存在的真实接口 + 尚未被我的产品化页面使用**的机会。
- `/api/feed/graphical-abstract`、`/api/feed/takeaway` 已在远程 develop（对应 `7b8511e` 图文摘要），`api.ts` 目前只封装了 `feed()`，尚未单独接入。
- 队长 2026-12-16 在 `backup/v1.0.0` 的首页视觉改动属于原有 `frontend/`，我的独立前端不需要被动适配；但如果将来合并，需要评估设计令牌差异。
- 接口兼容问题：**目前没有发现**。我的分支基点就是远程最新 `develop/v2.0`，`api.ts` 的字段约定与 `接口对接说明.md` 一致；唯一的"不兼容"是远程缺少 `/api/workspace/*`、`/api/knowledge/*`，已用能力状态显式标注。
- 数据结构风险：远程 develop 与本地 develop 的 `store.py`/`app.py` 分叉；若队长以后选用本地 develop 的后端为准，可能需要重新核对响应包裹格式（topics/gaps 裸数组、papers 为 `{items,total,counts}` 等）。

---

## 6. 协作机制状态

### 6.1 每次开发前的检查（已执行，后续沿用）

固定顺序：`git fetch origin --prune` → 检查 main / develop / backup / zm-frontend → 查看最新提交与时间 → 对比与 `zm前端/` 有关的差异 → 核对后端接口与数据结构 → 更新本文档 → 输出简洁报告（含"下一步最适合做什么"）。

### 6.2 每次开发后的提交推送（机制可用，本轮按范围未做业务提交）

- 当前分支 `zm-frontend` 正确跟踪 `origin/zm-frontend`，上一轮已成功推送；`.gitignore` 已覆盖 `node_modules/`、`dist/`、`.env`、`*.db`、`*.pdf` 等，`git check-ignore` 实测生效，`git ls-files zm前端` 未发现敏感/缓存文件被跟踪。
- 流程：改文件 → 只检查 `zm前端/` 范围 → 测试 → 构建 → 更新 CHANGELOG（当前尚无 CHANGELOG.md，首次开发任务时建立）与相关文档 → commit → 再 fetch → 确认无冲突 → 仅 push `zm-frontend` → 验证远程提交。
- 失败即停：构建/测试失败不推送；发生冲突暂停并报告；涉及 `zm前端/` 以外的公共文件先说明并等待确认。

### 6.3 远程变化提醒能力（实测）

- **支持**：定时任务（自动化）。官方文档：<a href="https://www.codebuddy.ai/docs/zh/ide/User-guide/Automation">定时任务</a>；可设置频率与有效期、指定工作空间，每次执行生成会话并留有运行记录。当前工具接口也支持 recurring 规则。实测**当前已有自动化任务数为 0**，本次**没有创建任何后台任务**。
- **重要限制**：定时任务需要工作台（Agents 窗口）保持打开；关闭时不会派发，恢复打开后只按到期时间补跑一次，不会补齐每个错过的周期。因此它不是真正的 7×24 后台服务。
- **未发现支持**：GitHub 事件监听 / Webhook 在官方文档与当前工具集中均未见支持；环境未安装 `gh` CLI，也没有 `GITHUB_TOKEN`。因此**不能声称已建立事件驱动的远程提醒**。
- 可行的方案：若你确认，可创建一个每 30 分钟执行一次的定时任务，用 `git fetch` + 本文档检查远程 develop/backup 的新提交；发现影响前端的变化时生成提醒（需保持工作台打开）。在你确认之前，采用"每次任务开始、结束、推送前主动检查"的方式。

---

## 7. 尚未同步的代码与风险

| 内容 | 状态 | 风险 |
|---|---|---|
| 本地 develop 的 24 个提交（`workspace/hub/knowledge/evidence.py` 等） | 已提交（本地）、未推送、未合并；无远程分支包含 | 历史分叉且无共同祖先，不能自动合并；若队长以远程 develop 为准，这些代码可能被遗弃 |
| `origin/backup/v1.0.0` 的 21 个独有提交 | 已提交、已推送、未合并到 develop/main | 与 develop 分叉；其目标分支不明，需队长确认 |
| `origin/develop` 相对 main 的新功能 | 已提交、已推送、未合并到 main | main 落后，部署若基于 main 会缺少新功能 |
| 我的 `zm前端` 2 个提交 | 已提交、已推送、未合并到 develop/main | 独立隔离，符合约定；合并由队长决定 |
| PR | 未查到引用，无法核实 | 不排除权限/引用未公布，不能据此断言没有 PR |

---

## 8. 下一步建议（结合整个项目进度）

1. **优先向队长确认分叉处置**：本地 develop 的 `workspace.py`/`hub.py`/`knowledge.py`/`evidence.py` 是"等待合并进远程 develop"，还是"已被远程 develop 重写替代"。这决定了我的 8 个 pending 能力能否从演示切到真实，是当前最大阻塞点。
2. 同时确认 `backup/v1.0.0` 是不是队长当前主工作分支；若是，远程 develop 的监控重点要调整到 backup。
3. 在不等待回复的前提下，最有价值的前端工作是把**远程已经真实存在但我的页面尚未使用**的接口产品化：`/api/analysis/compare-selected`（规则式跨文献比较）与 `/api/review/package`、`/api/feed/graphical-abstract`；这些不依赖未推送后端，可立即接入真实数据。
4. 确认后再建立 30 分钟自动化监控任务。
