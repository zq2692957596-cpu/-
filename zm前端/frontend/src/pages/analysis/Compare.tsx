// 一级导航一 · 二级3：单篇解读与跨文献比较
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { PaperPicker } from '@/components/common/PaperPicker'
import { useData } from '@/hooks/useData'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { MOCK_COMPARE } from '@/services/mock'
import type { AnalysisItem } from '@/types'

export function Compare() {
  const { documents } = useData()
  const { task, setSelected, goStage } = useResearchTask()
  const { online, aiConfigured } = useBackend()
  const [items, setItems] = useState<AnalysisItem[]>([])
  const [demo, setDemo] = useState(false)
  const [msg, setMsg] = useState('')
  const [loading, setLoading] = useState(false)

  const run = async () => {
    if (task.selectedIds.length < 2) return alert('跨文献比较需至少选择 2 篇文献')
    setLoading(true); setMsg(''); setDemo(false)
    if (online && aiConfigured === true) {
      try {
        const res = await api.workspaceAnalyze('compare', task.selectedIds)
        setItems(res.items || []); setLoading(false); goStage('compare'); return
      } catch { /* 降级 */ }
    }
    setItems(MOCK_COMPARE)
    setDemo(true)
    setMsg('跨文献比较接口在队长尚未合并的后端中 / 或 AI 未配置，当前为演示数据，不代表真实分析结果。')
    setLoading(false); goStage('compare')
  }

  return (
    <div>
      <div className="page-head">
        <div><h2>单篇解读与跨文献比较</h2><p>对不同研究的材料、方法、实验条件与性能指标进行横向比较；结果可回溯原文证据。</p></div>
        <StatusTag feature="crossCompare" />
      </div>
      <StageBar current="compare" />
      <StatusNotice feature="crossCompare" />

      <PaperPicker papers={documents} ids={task.selectedIds} onChange={(ids) => { setSelected(ids); goStage('compare') }} title="选择要比较的文献（≥2 篇）" />
      <div className="row" style={{ margin: '12px 0' }}>
        <button className="btn primary" onClick={() => void run()} disabled={loading}>{loading ? '比较中…' : '开始跨文献比较'}</button>
        <span className="small muted">在「文献集与全文解析」中可查看单篇 AI 解读。</span>
      </div>
      {msg && <div className="notice">{msg}</div>}

      {items.map((it, i) => (
        <div key={i} className="paper">
          <strong>{it.title}</strong> {it.status && <span className="tag tag-pending">{it.status}</span>}
          <p className="small" style={{ margin: '8px 0' }}>{it.summary}</p>
          {(it.evidence || []).map((ev, j) => {
            const text = typeof ev === 'string' ? ev : ev.text
            const loc = typeof ev === 'object' ? `${ev.docTitle ? ev.docTitle + ' · ' : ''}${ev.page ? '第 ' + ev.page + ' 页' : ev.location || ''}` : ''
            return <div key={j} className="evidence">{text}{loc && <span className="loc">（{loc}）</span>}</div>
          })}
          {demo && <p className="small muted" style={{ marginTop: 8 }}>以上为演示数据。</p>}
        </div>
      ))}
      {!loading && items.length === 0 && <div className="empty">选择文献并开始比较后，横向结果将显示在这里。</div>}

      <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
        <Link className="btn" to="/analysis/clustering">上一步：主题聚类</Link>
        <Link className="btn primary" to="/analysis/gaps" onClick={() => goStage('gaps')}>下一步：研究空白探索</Link>
      </div>
    </div>
  )
}
