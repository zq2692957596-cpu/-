import { useEffect, useState } from 'react'
import { useData } from '../hooks/useData'
import { api } from '../services/api'
import type { AiModel, AiStatus } from '../types'

const themeNames: Record<string, string> = { a: '冰川蓝', b: '薰衣草', c: '灰紫' }

export default function Settings() {
  const { mode } = useData()
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [models, setModels] = useState<AiModel[]>([])
  const [modelsError, setModelsError] = useState('')
  const [loadingModels, setLoadingModels] = useState(false)
  const theme = localStorage.getItem('k04-theme') || 'a'

  useEffect(() => {
    let alive = true
    api.aiStatus().then(status => { if (alive) setAi(status) }).catch(() => { if (alive) setAi(null) })
    return () => { alive = false }
  }, [])

  const loadModels = async () => {
    setLoadingModels(true); setModelsError('')
    try {
      const result = await api.aiModels()
      setModels(result.models)
    } catch (exc) {
      setModelsError(exc instanceof Error ? exc.message : '无法获取模型列表')
    } finally { setLoadingModels(false) }
  }

  const keyEnv = ai?.key_env || 'DEEPSEEK_API_KEY'
  const modelEnv = ai?.model_env || 'DEEPSEEK_MODEL'
  const hasKey = ai !== null && !ai.missing.includes(keyEnv)

  return <div>
    <div className="eyebrow">Project / Settings</div>
    <h1>项目设置</h1>
    <div className="grid-2">
      <div className="panel">
        <h3>配色方案</h3>
        <p className="small">冰川蓝 / 薰衣草 / 灰紫。全站共用灰调靛蓝、灰紫、玫瑰粉紫、冰川浅蓝、浅薰衣草紫五色，方案只改变页面底色与分隔线的冷暖。切换不影响布局、筛选与数据。</p>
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
          : <>
            <p className="small">{ai.configured ? `状态：已配置，模型 ${ai.model}` : `请先配置 DeepSeek：缺少 ${ai.missing.join('、')}`}</p>
            {ai.model_high && <p className="small muted">综述初稿优先使用：{ai.model_high}</p>}
            <p className="small muted">服务商：{ai.provider}；接口主机：{ai.endpoint}。</p>
            <p className="small muted">{ai.note}</p>
            <div className="row">
              <button disabled={!hasKey || loadingModels} onClick={loadModels}>
                {loadingModels ? '读取中…' : '列出可用模型'}
              </button>
              {!hasKey && <span className="small muted">需要先在 .env 填 {keyEnv}</span>}
            </div>
            {modelsError && <p className="small" style={{ color: 'var(--madder)' }}>{modelsError}</p>}
            {models.length > 0 && <>
              <p className="small muted">把你选定的 id 写入 .env 的 {modelEnv}，然后重启后端：</p>
              <div style={{ maxHeight: 180, overflow: 'auto' }}>
                {models.slice(0, 40).map(model => <p key={model.id} className="small" style={{ marginBottom: 2 }}>
                  <code>{model.id}</code>{model.owned_by ? `（${model.owned_by}）` : ''}
                </p>)}
              </div>
            </>}
          </>}
      </div>
      <div className="panel">
        <h3>后端服务</h3>
        <p className="small">API Base：{import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? 'http://localhost:5174' : '同源 /api')}</p>
        <p className="small muted">API 密钥只保存在后端 .env；前端不读取、不存储、不展示密钥。</p>
      </div>
      <div className="panel">
        <h3>外部服务</h3>
        <p className="small">已接入并验证：DeepSeek 大模型（密钥只存后端 .env，前端不可见）。</p>
        <p className="small muted">文献检索调用公开接口 OpenAlex / Crossref，无需密钥，属实验性能力，依赖外网连通性，不保证可用。</p>
        <p className="small muted">尚未实现：Semantic Scholar 检索、Crossref 引文核验流程、BERTopic 主题模型、Obsidian 同步。</p>
      </div>
    </div>
  </div>
}
