# 测试记录

日期：2026-12-10　环境：Windows / Python 3.15 / Node 18.4 / Vite 6.4 / FastAPI 0.166

## 已通过

| 测试 | 方法 | 结果 |
|---|---|---|
| 前端类型检查与构建 | `npm run build` | 通过，输出 `dist/`（JS 205.76 kB，CSS 4.30 kB） |
| 前端服务启动 | `npm run dev` | Vite ready，`http://localhost:5173` 返回 HTTP 200 |
| 后端服务启动 | `uvicorn backend.app:app --port 5174` | `/api/health` 返回 `status: ok` |
| 后端算法验证 | Python 直接调用 | 2 个主题、15 条候选线索、40 个图谱节点、2 条趋势、素材包 2220 字符 |
| API 端到端 | Python requests | 演示数据加载 → 聚类 → 空白提取 → 图谱 → 趋势 → 综述 → 核验状态更新，全部通过 |
| 核验接口修复 | PATCH `/api/gaps/{id}/verify` | 返回 200，状态由「待核验」改为「存在疑问」 |

## 未执行 / 限制

- 未进行真实浏览器多端视觉回归（1280/1440/1920 需人工查看）
- 未进行触控板双指滚动实机测试；代码层面已阻止 wheel 缩放
- 未接入真实 OpenAlex / Crossref / BERTopic / LLM 服务，相关功能标注为未接入
- Streamlit v1.0 的 16 项单元测试此前通过，但与本前端不共享代码

## 一键复测命令

```bash
cd frontend && npm run build
cd .. && py -m uvicorn backend.app:app --port 5174
cd frontend && npm run dev
# 浏览器打开 http://localhost:5173，点击“加载演示数据”后依次运行聚类、空白提取、图谱、趋势、综述、核验
```
