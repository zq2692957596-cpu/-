import { useEffect, useState } from 'react'
import { useData } from '../hooks/useData'
import { api } from '../services/api'
import type { AiStatus } from '../types'

const themeNames: Record<string, string> = { a: '靛蓝染', b: '茜草染', c: '苏木染' }

export default function Settings() {
  const { mode } = useData()
  const [ai, setAi] = useState<AiStatus | null>(null)
  const theme = localStorage.getItem('k04-theme') || 'a'

  useEffect(() => {
    let alive = true
    api.aiStatus().then(status => { if (alive) setAi(status) }).catch(() => { if (alive) setAi(null) })
    return () => { alive = false }
  }, [])

  return <div>
    <div className="eyebrow">Project / Settings</div>
    <h1>项目设置</h1>
    <div className="grid-2">
      <div className="panel">
        <h3>染色方案</h3>
        <p className="small">靛蓝染 / 茜草染 / 苏木染。切换只改变设计 Token，不影响布局、筛选与数据。</p>
        <p className="small">当前方案：{themeNames[theme] || theme}</p>
      </div>
      <div className="panel">
        <h3>数据模式</h3>
        <p className="small">当前模式：{mode}</p>
        <p className="small muted">演示模式使用集中管理的演示数据，所有页面清晰标注；真实分析模式使用实际导入文献统计。</p>
      </div>
      <div className="panel">
        <h3>大模型接口</h3>
        {ai === null
          ? <p className="small muted">无法读取接口状态：后端未响应。</p>
          : ai.configured
            ? <>
              <p className="small">状态：已配置，模型 {ai.model}</p>
              <p className="small muted">接口主机：{ai.endpoint}。密钥保存在后端 .env，前端只拿模型名与主机。</p>
            </>
            : <>
              <p className="small">状态：未配置，AI 生成不可用</p>
              <p className="small muted">在仓库根目录 .env 填写 LLM_API_KEY 后重启后端即可，格式见 .env.example。</p>
            </>}
      </div>
      <div className="panel">
        <h3>后端服务</h3>
        <p className="small">API Base：{import.meta.env.VITE_API_BASE || 'http://localhost:5174'}</p>
        <p className="small muted">API 密钥不得存储在前端，也不得写入仓库。</p>
      </div>
      <div className="panel">
        <h3>未完成项</h3>
        <p className="small">OpenAlex / Crossref / Semantic Scholar 检索与核验、BERTopic 主题模型、Obsidian 同步尚未接入。</p>
      </div>
    </div>
  </div>
}
