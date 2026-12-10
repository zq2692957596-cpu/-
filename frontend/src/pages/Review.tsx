import { useState } from 'react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'

export default function Review() {
  const { topics, mode } = useData()
  const [markdown, setMarkdown] = useState('')
  const [busy, setBusy] = useState(false)
  const [outline, setOutline] = useState(0)
  const download = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob); link.download = 'K04_综述素材包.md'; link.click()
  }
  return <div className="workbench">
    <div>
      <div className="eyebrow">Writing / Review Package</div>
      <div className="row"><h1>文献综述生成</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
      <div className="row" style={{ marginBottom: 14 }}>
        <button className="primary" disabled={busy} onClick={async () => {
          setBusy(true); try { const result = await api.review(); setMarkdown(result.markdown) } finally { setBusy(false) }
        }}>{busy ? '生成中…' : '生成综述素材包'}</button>
        <button disabled={!markdown} onClick={() => void navigator.clipboard.writeText(markdown)}>复制</button>
        <button disabled={!markdown} onClick={download}>下载 Markdown</button>
      </div>
      <p className="muted small">素材包由真实导入数据生成，包含主题词、代表文献、摘要合集与待人工核验提示；未接入付费大模型。</p>
      <textarea style={{ minHeight: 520, fontFamily: 'monospace' }} value={markdown} onChange={e => setMarkdown(e.target.value)} placeholder="尚未生成。请先导入文献并运行主题聚类。" />
    </div>
    <aside>
      <div className="panel">
        <h3>章节目录</h3>
        {topics.length ? topics.map((topic, index) => <button key={topic.id} style={{ display: 'block', width: '100%', marginBottom: 6, textAlign: 'left' }}
          onClick={() => setOutline(index)}>{index + 1}. {topic.label}</button>) : <p className="small muted">暂无主题。</p>}
        <button style={{ display: 'block', width: '100%', marginTop: 8 }} onClick={() => setOutline(topics.length)}>{topics.length + 1}. 候选研究线索</button>
        <button style={{ display: 'block', width: '100%', marginTop: 6 }} onClick={() => setOutline(topics.length + 1)}>{topics.length + 2}. 参考文献</button>
      </div>
      <div className="panel" style={{ marginTop: 16 }}>
        <h3>引用与证据来源</h3>
        <p className="small muted">右侧引用与正文中的主题、证据保持同一数据源。当前定位到大纲第 {outline + 1} 节。</p>
      </div>
    </aside>
  </div>
}
