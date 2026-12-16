# K04 独立前端（zm前端）

按最新产品架构重建的 K04 前端，位于队长仓库根目录 `zm前端/`，与之隔离，可独立运行、独立测试、独立合并。

## 快速开始

需要 Node 18+（本机可用 WorkBuddy 内置 Node 22.23.4）与 npm。

```bash
cd zm前端/frontend
npm install
cp .env.example .env        # 可选：配置后端地址
npm run dev                 # http://localhost:5180
```

后端：队长 FastAPI 服务，默认 `http://localhost:5174`（`VITE_API_BASE` 可覆盖）。未启动后端时前端仍可启动，并以「演示数据 / 待后端对接」标记降级展示，不会冒充真实分析结果。

构建：`npm run build`（`tsc -b && vite build`）。

## 目录

```
zm前端/
├── frontend/               独立前端项目（React 18 + Vite 6 + TS）
│   ├── src/                页面 / 组件 / API 层 / 适配层 / 状态 / 主题 / 样式
│   ├── public/
│   ├── package.json
│   └── .env.example
└── docs/
    ├── 架构审查记录.md     开发前对队长仓库的代码级审查
    ├── 前端架构说明.md     分层、IA、八步流程、响应式方案
    ├── 页面与功能说明.md   每个页面的功能与状态
    ├── 接口对接说明.md     供队长合并后切换真实接口
    └── 本次修改记录.md     变更与未实现项
```

## 信息架构

首页与设置独立；一级导航只有三个：**文献分析**（文献集与全文解析 / 主题聚类 / 跨文献比较 / 研究空白探索）、**综述工作台**（综述素材整理 / 素材包管理 / 素材核验与导出）、**资料中心**（历史文献库 / 知识卡片）。「素材包管理」与「阶段性素材包」已合并为一个入口。

## 接口兼容

- 统一请求层：`frontend/src/services/api.ts`，集中 baseURL / 认证占位 / 错误处理 / 全部 endpoint。
- 能力登记表：`frontend/src/services/capabilities.ts`，标记 real / pending / demo；后端探测可提升 AI 类状态。
- Mock 分离：`frontend/src/services/mock.ts`，所有演示数据在界面上明示，不冒充真实分析。
- 队长合并 `/api/workspace/*`、`/api/knowledge/*` 后，按 `docs/接口对接说明.md` 将对应能力改为 real 即可，页面无需重写。

## 边界与原则

- 端口 5180、主题键 `zm-scheme`/`zm-mode`、任务键 `zm-research-task` 均与队长前端隔离。
- 不修改队长任何原有文件；不提交密钥、数据库、用户数据或 PDF 原件。
- 研究空白一律作为「候选·待核验」展示；AI 推测不表述为已证实结论；重要结果可回溯原文页码与证据。

详细见 `docs/`。
