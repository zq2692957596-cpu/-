import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { useData } from '../hooks/useData'

export default function Gaps() {
  const { gaps, runGaps, loading, mode, documents } = useData()
  const [params] = useSearchParams()
  const idsParam = params.get('ids') || ''
  const selectedIds = useMemo(() => idsParam.split(',').filter(Boolean), [idsParam])
  const scoped = selectedIds.length > 0
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const autoRan = useRef('')
  const [filter, setFilter] = useState('全部')
  const [detail, setDetail] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [runError, setRunError] = useState('')
  const rows = gaps.filter(gap => (!scoped || selectedSet.has(gap.source_doc_id)) &&
    (filter === '全部' || gap.status === filter))

  useEffect(() => {
    if (!scoped || documents.length === 0) return
    if (autoRan.current === idsParam) return
    autoRan.current = idsParam
    void runGaps(selectedIds).catch(exc => setRunError(exc instanceof Error ? exc.message : '提取失败'))
  }, [scoped, idsParam, selectedIds, documents.length, runGaps])

  const extract = async () => {
    setRunError('')
    try { await runGaps(scoped ? selectedIds : undefined) }
    catch (exc) { setRunError(exc instanceof Error ? exc.message : '提取失败') }
  }

  const verify = async (id: string, status: string) => {
    await api.verifyGap(id, status, note)
    setDetail(null); setNote('')
    window.location.reload()
  }

  return <div className="workbench">
    <div>
      <div className="eyebrow">Discovery / Research Gaps</div>
      <div className="row"><h1>研究空白发现</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
      {scoped && <div className="panel" style={{ marginBottom: 12 }}>
        <p className="small" style={{ margin: 0 }}>
          <strong>本次范围：</strong>仅依据文献管理页勾选的 {selectedIds.length} 篇文献提取；下方只显示来源属于本次勾选的候选线索，
          其他文献的既有线索仍保留在库中。<Link to="/gaps">查看全库线索</Link>
        </p>
      </div>}
      <div className="row" style={{ marginBottom: 16 }}>
        <button className="primary" disabled={loading} onClick={() => void extract()}>
          {loading ? '提取中…' : scoped ? '按所选文献重新提取' : '提取候选研究线索'}
        </button>
        <select style={{ maxWidth: 160 }} value={filter} onChange={e => setFilter(e.target.value)}>
          {['全部', '待核验', '已核验', '存在疑问'].map(status => <option key={status}>{status}</option>)}
        </select>
      </div>
      {runError && <p className="small" style={{ color: 'var(--danger)' }}>{runError}</p>}
      <p className="muted small">以下均为候选研究线索，需进一步核验。系统不生成置信度百分比或空白度评分。</p>
      {documents.length === 0 && <p className="small" style={{ marginBottom: 12 }}>
        文献库还没有文献，提取研究空白需要先有文献。<Link to="/papers/manage">去文献库选择</Link>
      </p>}
      {rows.length ? rows.map(gap => <div key={gap.id} className="panel" style={{ marginBottom: 12 }}>
        <div className="row"><strong>{gap.question}</strong><span className="spacer" /><span className="badge">{gap.status}</span></div>
        <p className="small muted">{gap.type} · 匹配 {gap.match_count} 次 · <Link to={`/papers/manage?doc=${gap.source_doc_id}`}>{gap.source_title}</Link></p>
        <p className="small">证据：{gap.evidence_sentence}</p>
        <div className="row"><button onClick={() => setDetail(gap.id)}>查看证据与核验</button></div>
      </div>) : <div className="empty">{scoped ? '本次勾选的文献尚未生成候选线索，可点击上方按钮重试。' : '尚未生成候选线索。请先导入文献并执行提取。'}</div>}
    </div>
    <aside><div className="panel">
      <h3>证据与核验</h3>
      {detail ? (() => {
        const gap = gaps.find(item => item.id === detail)
        if (!gap) return null
        return <>
          <p className="small">来源：《{gap.source_title}》</p>
          {scoped && <p className="small muted">本次结论仅依据所选文献，不代表全库研究空白。</p>}
          <p className="small">DOI：{gap.doi || '未提及'}</p>
          <p className="small">原始证据句：{gap.evidence_sentence}</p>
          <p className="small">反向证据或不确定性：未在自动提取中生成，需人工判断。</p>
          <textarea placeholder="核验备注" value={note} onChange={e => setNote(e.target.value)} />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="primary" onClick={() => void verify(gap.id, '已核验')}>确认</button>
            <button onClick={() => void verify(gap.id, '存在疑问')}>标记疑问</button>
          </div>
        </>
      })() : <p className="small muted">点击候选线索查看原始证据、来源文献并更新核验状态。</p>}
    </div></aside>
  </div>
}
