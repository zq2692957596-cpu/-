import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { useData } from '../hooks/useData'

interface CompareResult {
  groups: { id: string; label: string; keywords: string[]; doc_ids: string[]; citations: number[] }[]
  references: { index: number; doc_id: string; title: string; year: number | null; journal: string; doi: string; abstract: string }[]
  ai_status: 'ok' | 'skipped' | 'unconfigured' | 'error'
  ai_message: string
  summary: string
  dimensions: { name: string; finding: string; citations: number[] }[]
  limitations: string
  model?: string
}

/** 文献库勾选可通过 ?ids= 带到这里；在页面内勾选不会改写库内数据。 */
export default function Clustering() {
  const { documents, mode } = useData()
  const [params, setParams] = useSearchParams()
  const idsParam = params.get('ids') || ''
  const initialIds = useMemo(() => idsParam.split(',').filter(Boolean), [idsParam])
  const appliedIds = useRef('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [nrTopics, setNrTopics] = useState(4)
  const [result, setResult] = useState<CompareResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openGroup, setOpenGroup] = useState<string | null>(null)

  useEffect(() => {
    if (documents.length === 0) return
    const valid = new Set(documents.map(doc => doc.id))
    if (appliedIds.current !== idsParam) {
      appliedIds.current = idsParam
      setSelected(new Set(initialIds.filter(id => valid.has(id))))
      return
    }
    setSelected(current => {
      const next = new Set([...current].filter(id => valid.has(id)))
      return next.size === current.size ? current : next
    })
  }, [documents, idsParam, initialIds])

  const toggle = (id: string) => setSelected(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  const run = async () => {
    const ids = [...selected]
    if (ids.length < 2) { setError('请至少勾选 2 篇文献'); return }
    setBusy(true); setError('')
    try {
      const payload = await api.compareSelected(ids, nrTopics)
      setResult(payload)
      setOpenGroup(payload.groups?.[0]?.id || null)
      setParams({ ids: ids.join(',') }, { replace: true })
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '比较失败')
    } finally { setBusy(false) }
  }

  const titleOf = (id: string) => documents.find(doc => doc.id === id)?.title || id
  const citationLinks = (citations: number[]) => (citations || []).map(index => {
    const ref = result?.references.find(item => item.index === index)
    if (!ref) return <span key={index}>[{index}]</span>
    return <Link key={index} to={`/papers/manage?doc=${ref.doc_id}`} title={ref.title}>[{index}]</Link>
  })

  return <div>
    <div className="eyebrow">Research / Topic Comparison</div>
    <div className="row"><h1>主题聚类与文献比较</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
    <p className="muted small">从文献库勾选论文，先按本地可复现算法分组，再由 DeepSeek 依据所选论文的摘要与已解析正文生成比较结论。每条结论可回查来源。</p>

    <div className="workbench">
      <div>
        <div className="panel">
          <h3>选择文献（{selected.size} / {documents.length}）</h3>
          {documents.length === 0
            ? <p className="small">文献库还没有文献。<Link to="/papers/manage">去文献库选择</Link></p>
            : <>
              <div className="row" style={{ marginBottom: 8 }}>
                <button onClick={() => setSelected(new Set(documents.map(doc => doc.id)))}>全选</button>
                <button onClick={() => setSelected(new Set())}>清空</button>
                <Link className="small" to="/papers/manage">回到文献管理勾选</Link>
              </div>
              <div className="folder-checks">
                {documents.map(doc => <label key={doc.id}>
                  <input type="checkbox" checked={selected.has(doc.id)} onChange={() => toggle(doc.id)} />
                  <span className="small" title={doc.title}>{doc.title}</span>
                  <span className="small muted">{doc.year || '年份未知'}</span>
                </label>)}
              </div>
            </>}
          <div className="row" style={{ marginTop: 12 }}>
            <span className="small">目标主题数</span>
            <input type="number" min={2} max={12} value={nrTopics} onChange={event => setNrTopics(Number(event.target.value))} style={{ width: 72 }} />
            <button className="primary" disabled={busy || selected.size < 2} onClick={() => void run()}>
              {busy ? '分析中…' : '分组并比较所选'}
            </button>
          </div>
          {error && <p className="small" style={{ color: 'var(--danger)' }}>{error}</p>}
        </div>

        {result && <div style={{ marginTop: 16 }}>
          <div className="panel">
            <h3>比较结论</h3>
            {result.ai_status !== 'ok' && <p className="small" style={{ color: 'var(--danger)' }}>
              {result.ai_status === 'unconfigured' ? '请先配置 DeepSeek（DEEPSEEK_API_KEY）；本地分组仍可查看。' : result.ai_message}
            </p>}
            {result.summary && <p className="small">{result.summary}</p>}
            {result.dimensions.map((dimension, index) => <div key={`${dimension.name}-${index}`} className="doc-line">
              <span className="doc-year">{String(index + 1).padStart(2, '0')}</span>
              <div><strong className="small">{dimension.name}</strong>：{dimension.finding} {citationLinks(dimension.citations)}</div>
            </div>)}
            {result.limitations && <p className="small muted" style={{ marginTop: 10 }}>{result.limitations}</p>}
            {result.ai_status === 'ok' && <p className="chart-note">生成模型：{result.model || 'DeepSeek'}；结论仅依据所选文献，需人工核验。</p>}
          </div>
        </div>}
      </div>

      <aside>
        <div className="panel">
          <h3>主题分组</h3>
          {!result && <p className="small muted">勾选文献后运行分组与比较。</p>}
          {result?.groups.map(group => <div key={group.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 8, marginBottom: 8 }}>
            <button style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }}
              onClick={() => setOpenGroup(openGroup === group.id ? null : group.id)}>
              <strong className="small">{group.label}</strong><span className="small muted">（{group.doc_ids.length} 篇）</span>
            </button>
            {openGroup === group.id && <div style={{ marginTop: 6 }}>
              {group.keywords.map(keyword => <span className="kw" key={keyword}>{keyword}</span>)}
              {group.doc_ids.map(id => <p key={id} className="small">
                <Link to={`/papers/manage?doc=${id}`}>{titleOf(id)}</Link>
              </p>)}
            </div>}
          </div>)}
          {result && <div style={{ marginTop: 10 }}>
            <h4>引用映射</h4>
            {result.references.map(ref => <p key={ref.index} className="small">
              <Link to={`/papers/manage?doc=${ref.doc_id}`}>[{ref.index}]</Link> {ref.title}
              {ref.doi && <span className="muted"> · DOI {ref.doi}</span>}
            </p>)}
          </div>}
        </div>
      </aside>
    </div>
  </div>
}
