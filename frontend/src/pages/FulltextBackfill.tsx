import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileDown, ShieldCheck } from 'lucide-react'
import { api, apiBase } from '../services/api'
import type { BackfillCandidate, BackfillJobEvent } from '../types'
import '../styles/fulltext.css'

export default function FulltextBackfill() {
  const [candidates, setCandidates] = useState<BackfillCandidate[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [cooldownHours, setCooldownHours] = useState(24)
  const [allowProxy, setAllowProxy] = useState(false)
  const [jobId, setJobId] = useState('')
  const [events, setEvents] = useState<BackfillJobEvent[]>([])
  const [report, setReport] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(() => {
    api.backfillCandidates().then(rows => {
      setCandidates(rows)
      setSelected(new Set(rows.filter(row => row.candidate).map(row => row.id)))
    }).catch(exc => setError(exc instanceof Error ? exc.message : '无法加载候选文献'))
  }, [])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    if (!jobId) return
    const source = new EventSource(`${apiBase()}/api/fulltext/backfill/${encodeURIComponent(jobId)}/events`)
    source.onmessage = message => {
      const event = JSON.parse(message.data) as BackfillJobEvent
      setEvents(previous => [...previous, event])
      if (event.type === 'start') {
        setNotice(`任务已启动，共 ${event.total ?? 0} 篇（含跳过项）`)
      }
      if (event.type === 'done') {
        setBusy(false)
        setReport(event.report || '')
        const summary = event.summary
        if (summary) {
          setNotice(`完成：成功 ${summary.succeeded} 篇，失败 ${summary.failed - summary.skipped} 篇，跳过 ${summary.skipped} 篇`)
        }
        refresh()
        source.close()
      }
    }
    source.onerror = () => {
      setError('实时连接中断，可重新打开页面查看状态')
      setBusy(false)
      source.close()
    }
    return () => source.close()
  }, [jobId, refresh])

  const selectable = useMemo(() => candidates.filter(row => row.candidate), [candidates])
  const progress = events.filter(event => event.type === 'progress')

  const start = async () => {
    if (!selectable.length || busy) return
    setBusy(true); setError(''); setNotice(''); setEvents([]); setReport('')
    try {
      const result = await api.startBackfill(
        Array.from(selected), cooldownHours, allowProxy)
      setJobId(result.job_id)
      setSelected(new Set(result.candidates.map(item => item.id)))
    } catch (exc) {
      setBusy(false)
      setError(exc instanceof Error ? exc.message : '启动补全文任务失败')
    }
  }

  const toggle = (id: string) => {
    setSelected(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function downloadReport() {
    if (!report) return
    const url = URL.createObjectURL(new Blob([report], { type: 'text/markdown;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `批量补全文报告-${jobId || 'latest'}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  return <div className="backfill-page">
    <div className="backfill-head">
      <div className="eyebrow">Full text / Open access</div>
      <h1>批量补全文</h1>
      <p className="muted small">
        为「仅题录」且尚无 PDF 的文献自动查找合法开放获取全文。优先使用已有 DOI；
        无 DOI 时按标题、第一作者与年份核对题录，标题相似度低于 0.8 不采信。
      </p>
      <p className="backfill-compliance">
        <ShieldCheck size={15} />
        仅检索合法开放获取资源：Unpaywall → arXiv → Europe PMC → OpenAIRE。
        机构代理仅作为可选扩展，默认不启用；不调用侵权下载源。
      </p>
    </div>

    <section className="panel backfill-panel">
      <div className="backfill-toolbar">
        <label className="field compact">
          <span>失败冷却期（小时）</span>
          <input type="number" min={1} max={720} value={cooldownHours}
            onChange={event => setCooldownHours(Number(event.target.value) || 24)} />
        </label>
        <label className="backfill-check">
          <input type="checkbox" checked={allowProxy}
            onChange={event => setAllowProxy(event.target.checked)} />
          允许机构代理（需服务端配置，默认关闭）
        </label>
        <button className="primary" onClick={() => void start()}
          disabled={busy || selected.size === 0}>
          <FileDown size={16} />{busy ? '补全中…' : `批量补全文（${selected.size}）`}
        </button>
      </div>
      {error && <p className="backfill-error" role="alert">{error}</p>}
      {notice && <p className="small muted" role="status">{notice}</p>}

      <table className="backfill-table">
        <thead><tr>
          <th aria-label="选择" />
          <th>题名</th><th>DOI</th><th>年份</th><th>状态</th><th>说明</th>
        </tr></thead>
        <tbody>
          {candidates.length === 0 && <tr><td colSpan={6} className="muted">暂无仅有题录的文献</td></tr>}
          {candidates.map(item => <tr key={item.id} className={item.candidate ? '' : 'is-skipped'}>
            <td><input type="checkbox" disabled={!item.candidate || busy}
              checked={selected.has(item.id)} onChange={() => toggle(item.id)} /></td>
            <td>{item.title}</td>
            <td>{item.doi || '—'}</td>
            <td>{item.year || '—'}</td>
            <td>{item.fulltext_status || item.parse_status || '仅题录'}</td>
            <td className="small muted">{item.reason || '可尝试补全'}</td>
          </tr>)}
        </tbody>
      </table>
    </section>

    {(jobId || events.length > 0) && <section className="panel backfill-panel">
      <h3>实时进度</h3>
      <p className="small muted">任务号：{jobId || '—'}</p>
      <ul className="backfill-log">
        {events.map((event, index) => (
          <li key={index} className={`is-${event.status || event.type}`}>
            {event.type === 'start' && `开始处理，共 ${event.total} 篇`}
            {event.type === 'progress' && <>
              <strong>{event.title || event.id}</strong>
              {event.status === 'success' && ` · 成功（${event.source || '开放源'}，${event.pages || 0} 页，相似度 ${event.similarity ?? '—'}）`}
              {event.status === 'failed' && ` · 失败：${event.reason}`}
              {event.status === 'skipped' && ` · 跳过：${event.reason}`}
            </>}
            {event.type === 'done' && `完成：成功 ${event.summary?.succeeded ?? 0}，失败 ${(event.summary?.failed ?? 0) - (event.summary?.skipped ?? 0)}，跳过 ${event.summary?.skipped ?? 0}`}
          </li>
        ))}
      </ul>
    </section>}

    {report && <section className="panel backfill-panel">
      <div className="backfill-report-head">
        <h3>Markdown 报告</h3>
        <button className="ghost" onClick={downloadReport}>下载报告</button>
      </div>
      <pre className="backfill-report">{report}</pre>
    </section>}
  </div>
}
