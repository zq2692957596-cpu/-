import { useEffect, useState } from 'react'
import { useData } from '../hooks/useData'
import { api } from '../services/api'
import type { AiModel, AiStatus } from '../types'

const themeNames: Record<string, string> = { a: '雾霾蓝', b: '薰衣草紫', c: '极简灰' }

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
  const hasKey = ai !== null && !ai.missing.includes(keyEnv)

  return <div>
    <div className="eyebrow">Project / Settings</div>
    <h1>项目设置</h1>
    <div className="grid-2">
      <div className="panel">
        <h3>配色方案</h3>
        <p className="small">当前主题：{themeNames[theme] || theme}。可在左下角圆点切换，切换不影响布局、筛选与数据。</p>
      </div>
      <div className="panel">
        <h3>数据模式</h3>
        <p className="small">当前模式：{mode}</p>
        <p className="small muted">演示模式使用标注的示例数据；真实模式统计你导入的文献。</p>
      </div>
      <div className="panel">
        <h3>大模型接口</h3>
        {ai === null
          ? <p className="small muted">服务状态：未连接。</p>
          : <>
            <p className="small">{ai.configured ? `服务状态：已配置，模型 ${ai.model}` : '服务状态：未启用 AI 生成。'}</p>
            <div className="row">
              <button disabled={!hasKey || loadingModels} onClick={loadModels}>
                {loadingModels ? '读取中…' : '列出可用模型'}
              </button>
            </div>
            {modelsError && <p className="small" style={{ color: 'var(--madder)' }}>{modelsError}</p>}
            {models.length > 0 && <div style={{ maxHeight: 180, overflow: 'auto' }}>
              {models.slice(0, 40).map(model => <p key={model.id} className="small" style={{ marginBottom: 2 }}>
                <code>{model.id}</code>{model.owned_by ? `（${model.owned_by}）` : ''}
              </p>)}
            </div>}
          </>}
      </div>
      <div className="panel">
        <h3>外部服务</h3>
        <p className="small">AI 生成：DeepSeek。文献检索：OpenAlex / Crossref（联网可用时）。</p>
      </div>
    </div>
  </div>
}
