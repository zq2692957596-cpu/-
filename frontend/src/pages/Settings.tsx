import { useData } from '../hooks/useData'

export default function Settings() {
  const { mode } = useData()
  const theme = localStorage.getItem('k04-theme') || 'a'
  return <div>
    <div className="eyebrow">Project / Settings</div>
    <h1>项目设置</h1>
    <div className="grid-2">
      <div className="panel">
        <h3>基础主题色</h3>
        <p className="small">A 自然学术风 / B 冷静研究风 / C 人文编辑风。切换仅改变设计 Token，不影响布局与数据。</p>
        <p className="small">当前主题：{theme}</p>
      </div>
      <div className="panel">
        <h3>数据模式</h3>
        <p className="small">当前模式：{mode}</p>
        <p className="small muted">演示模式使用集中管理的演示数据，所有页面清晰标注；真实分析模式使用实际导入文献统计。</p>
      </div>
      <div className="panel">
        <h3>后端服务</h3>
        <p className="small">API Base：{import.meta.env.VITE_API_BASE || 'http://localhost:5174'}</p>
        <p className="small muted">API 密钥不得存储在前端。</p>
      </div>
      <div className="panel">
        <h3>未完成项</h3>
        <p className="small">OpenAlex / Crossref / Semantic Scholar 检索与核验、BERTopic 主题模型、付费大模型综述生成、Obsidian 同步尚未接入。</p>
      </div>
    </div>
  </div>
}
