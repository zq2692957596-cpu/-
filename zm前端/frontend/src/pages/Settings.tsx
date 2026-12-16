// 设置（独立页面，不计入一级导航）
import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { useTheme, type Choice, type Mode, type Scheme } from '@/theme/ThemeProvider'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'

const schemes: { id: Scheme; name: string; desc: string }[] = [
  { id: 'blue', name: '学术蓝', desc: '冷调、高密度' },
  { id: 'sage', name: '自然绿', desc: '暖调、宽松' },
  { id: 'graphite', name: '石墨灰', desc: '无彩、极简' },
]

export function Settings() {
  const { choice, mode, setChoice, setMode } = useTheme()
  const { aiConfigured, provider, model, online, checked } = useBackend()
  const [models, setModels] = useState<string[]>([])

  useEffect(() => {
    if (!aiConfigured) return
    api.aiModels()
      .then((r) => setModels((r.models || []).map((m) => m.id)))
      .catch(() => {})
  }, [aiConfigured])

  return (
    <div>
      <div className="page-head"><div><h2>设置</h2><p>主题外观、AI 接入状态与后端连接信息。API 密钥只在后端配置，不下发到前端。</p></div></div>

      <div className="paper">
        <strong>主题方案</strong>
        <div className="row" style={{ marginTop: 10 }}>
          {(['auto', ...schemes.map((s) => s.id)] as Choice[]).map((c) => {
            const label = c === 'auto' ? '跟随系统' : schemes.find((s) => s.id === c)?.name
            return <button key={c} className={`btn ${choice === c ? 'primary' : ''}`} onClick={() => setChoice(c)}>{choice === c && <Check size={14} />} {label}</button>
          })}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          {(['light', 'dark'] as Mode[]).map((m) => (
            <button key={m} className={`btn ${mode === m ? 'primary' : ''}`} onClick={() => setMode(m)}>{mode === m && <Check size={14} />} {m === 'light' ? '浅色' : '深色'}</button>
          ))}
        </div>
      </div>

      <div className="paper">
        <strong>后端与 AI 状态</strong>
        <div className="grid-2" style={{ marginTop: 10 }}>
          <Info label="后端连接" value={!checked ? '检测中…' : online ? '已连接' : '未连接（演示模式）'} />
          <Info label="AI 配置" value={aiConfigured === null ? '未知' : aiConfigured ? '已配置' : '未配置 (DEEPSEEK_API_KEY)'} />
          <Info label="服务商" value={provider || '—'} />
          <Info label="默认模型" value={model || '—'} />
        </div>
        {models.length > 0 && <div className="small muted" style={{ marginTop: 10 }}>可用模型：{models.join('、')}</div>}
        <div className="notice" style={{ marginTop: 12 }}>
          ⚠ 语义 Scholar / Crossref 引文核验、BERTopic、OCR、Obsidian 同步在队长后端尚未实现；本前端不伪装这些能力。
        </div>
      </div>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="field"><label>{label}</label><div className="paper" style={{ margin: 0, padding: 10 }}>{value}</div></div>
}
