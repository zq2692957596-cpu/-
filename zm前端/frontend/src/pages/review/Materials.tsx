// 一级导航二 · 二级1：综述素材整理
// 综述素材 = 结构化研究材料（章节提纲/主题归纳/跨文献比较/关键证据/研究不足/引用来源），非完整综述文章。
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { PaperPicker } from '@/components/common/PaperPicker'
import { useData } from '@/hooks/useData'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { MOCK_MATERIALS } from '@/services/mock'
import type { Material } from '@/types'

export function Materials() {
  const { documents } = useData()
  const { task, setSelected, goStage } = useResearchTask()
  const { online } = useBackend()
  const [materials, setMaterials] = useState<Material[]>([])
  const [demo, setDemo] = useState(false)
  const [msg, setMsg] = useState('')
  const [loading, setLoading] = useState(false)

  const organize = async () => {
    if (!task.selectedIds.length) return alert('请先在文献分析工作区选择纳入的文献')
    setLoading(true); setMsg('')
    if (online) {
      try {
        await api.extractMaterials(task.selectedIds)
        const list = await api.materials()
        setMaterials(list || []); setDemo(false); setLoading(false); goStage('organize'); return
      } catch { /* 降级 */ }
    }
    setMaterials(MOCK_MATERIALS)
    setDemo(true)
    setMsg('素材抽取接口在队长尚未合并的后端中，当前为演示素材，不代表真实分析结果。')
    setLoading(false); goStage('organize')
  }

  return (
    <div>
      <div className="page-head">
        <div><h2>综述素材整理</h2><p>按主题、文献范围与章节，把分析结果整理为可追溯的综述素材（章节提纲、主题归纳、跨文献比较、关键证据、研究不足、引用来源）。第一版不自动生成完整综述初稿。</p></div>
        <StatusTag feature="materials" />
      </div>
      <StageBar current="organize" />
      <StatusNotice feature="materials" />

      <PaperPicker papers={documents} ids={task.selectedIds} onChange={(ids) => { setSelected(ids); goStage('organize') }} title="纳入素材整理的文献与范围" />
      <div className="row" style={{ margin: '12px 0' }}>
        <button className="btn primary" onClick={() => void organize()} disabled={loading}>{loading ? '整理中…' : '整理为综述素材'}</button>
        <span className="small muted">主题：{task.topic || '未设定'} · 纳入 {task.selectedIds.length} 篇</span>
      </div>
      {msg && <div className="notice">{msg}</div>}

      {materials.map((m) => (
        <div key={m.id} className="paper">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>{m.title}</strong>
            <span className={`tag ${m.verified ? 'tag-real' : 'tag-pending'}`}>{m.verified ? '已核验' : '待核验'}</span>
          </div>
          <p className="small" style={{ margin: '8px 0' }}>{m.body}</p>
          <div className="small muted">来源类型：{m.source_type || '—'} · 文献：{(m.doc_ids || (m.source_doc_id ? [m.source_doc_id] : [])).join('、') || '—'}</div>
          {(m.evidence || []).map((e, i) => (
            <div key={i} className="evidence">{(typeof e === 'string' ? e : e.text)}{(typeof e === 'object' && e.page) ? <span className="loc">（第 {e.page} 页）</span> : null}</div>
          ))}
          {(m.limitations || []).length > 0 && <div className="small muted" style={{ marginTop: 8 }}>局限：{m.limitations?.join('；')}</div>}
          {demo && <div className="small muted" style={{ marginTop: 8 }}>演示素材，不代表真实分析结果。</div>}
        </div>
      ))}
      {!loading && materials.length === 0 && <div className="empty">选择文献并整理后，结构化素材将显示在这里。</div>}

      <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
        <Link className="btn" to="/analysis/gaps">上一步：研究空白探索</Link>
        <Link className="btn primary" to="/review/packages" onClick={() => goStage('export')}>下一步：素材包管理</Link>
      </div>
    </div>
  )
}
