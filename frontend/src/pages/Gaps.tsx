import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { useData } from '../hooks/useData'

const LEVEL_STEPS: Record<string, number> = { 低: 1, 中: 2, 高: 3 }

export default function Gaps() {
  const { gaps, runGaps, refresh, loading, mode, documents } = useData()
  const [params] = useSearchParams()
  const scopedIds = [...new Set(params.getAll('doc'))].slice(0, 10)
  const [filter, setFilter] = useState('全部')
  const [detail, setDetail] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [issue, setIssue] = useState('')
  const rows = gaps.filter(gap => filter === '全部' || gap.status === filter)

  async function extract() {
    setIssue('')
    try {
      await runGaps(scopedIds)
    } catch (error) {
      setIssue((error as Error).message)
    }
  }

  async function verify(id: string, status: string) {
    setIssue('')
    try {
      await api.verifyGap(id, status, note)
      await refresh()
      setDetail(null)
      setNote('')
    } catch (error) {
      setIssue((error as Error).message)
    }
  }

  function evidenceLinks(items: { doc_id: string; title: string; quote: string; locator: string; page: number }[]) {
    if (!items.length) return <p className="small muted">暂无可回查证据，需人工判断。</p>
    return items.map((item, index) => <blockquote key={index}>
      <p className="small">{item.quote}</p>
      <Link className="small" to={`/analysis/pdf?doc=${encodeURIComponent(item.doc_id)}&page=${item.page || 1}`}>
        {item.title} · {item.locator}
      </Link>
    </blockquote>)
  }

  return <div className="workbench">
    <div>
      <div className="eyebrow">Discovery / Research Gaps</div>
      <div className="row"><h1>研究空白发现</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
      <div className="row" style={{ marginBottom: 16 }}>
        <button className="primary" disabled={loading || documents.length < 2}
          onClick={() => void extract()}>
          {loading ? '分析中…' : scopedIds.length ? `按所选 ${scopedIds.length} 篇提取` : '提取候选研究线索'}
        </button>
        <select style={{ maxWidth: 160 }} value={filter} onChange={event => setFilter(event.target.value)}>
          {['全部', '待核验', '已核验', '存在疑问'].map(status => <option key={status}>{status}</option>)}
        </select>
      </div>
      {(issue || documents.length < 2) && <p role="alert" className="small">
        {issue || '研究空白分析至少需要 2 篇文献。'}
      </p>}
      <p className="muted small">候选卡只展示可回查证据与人工核验状态，不生成置信度百分比或空白度评分。</p>
      {documents.length === 0 && <p className="small" style={{ marginBottom: 12 }}>
        文献库还没有文献，提取研究空白需要先有文献。<Link to="/papers/manage">去文献库选择</Link>
      </p>}
      {rows.length ? rows.map(gap => <div key={gap.id} className="panel" style={{ marginBottom: 12 }}>
        <div className="row"><strong>{gap.name || gap.question}</strong><span className="spacer" /><span className="badge">{gap.status}</span></div>
        <p className="small muted">{gap.type} · {gap.search_scope || `${gap.match_count} 篇相关`} · {gap.source_title}</p>
        <div className="row small">
          <span>证据充分度：</span>
          {[1, 2, 3].map(step => <span key={step} aria-hidden="true"
            style={{ opacity: step <= (LEVEL_STEPS[gap.evidence_level || '低'] || 1) ? 1 : 0.2 }}>■</span>)}
          <span>{gap.evidence_level || '低'}</span>
          <span className="spacer" />
          <span>{gap.human_status || '待人工核验'}</span>
        </div>
        <p className="small">未解决问题：{gap.unresolved || gap.evidence_sentence}</p>
        <p className="small">潜在方向：{gap.potential_direction || '需人工判断'}</p>
        <div className="row"><button onClick={() => setDetail(gap.id)}>查看支持与反向证据</button></div>
      </div>) : <div className="empty">尚未生成候选线索。请先导入至少 2 篇文献并执行提取。</div>}
    </div>
    <aside><div className="panel">
      <h3>证据与核验</h3>
      {detail ? (() => {
        const gap = gaps.find(item => item.id === detail)
        if (!gap) return null
        return <>
          <p className="small">来源：《{gap.source_title}》</p>
          <p className="small">DOI：{gap.doi || '未提及'}</p>
          <p className="small">现有进展：{gap.progress || '未提及'}</p>
          <h4 className="small">支持证据</h4>
          {evidenceLinks(gap.support_evidence || [])}
          <h4 className="small">反向证据 / 不确定性</h4>
          {evidenceLinks(gap.counter_evidence || [])}
          <textarea placeholder="核验备注" value={note} onChange={event => setNote(event.target.value)} />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="primary" onClick={() => void verify(gap.id, '已核验')}>确认</button>
            <button onClick={() => void verify(gap.id, '存在疑问')}>标记疑问</button>
          </div>
        </>
      })() : <p className="small muted">点击候选线索查看支持证据、反向证据并更新核验状态。</p>}
    </div></aside>
  </div>
}
