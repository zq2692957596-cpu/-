import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import type { Document } from '../types'
import type { PdfPage } from '../types/workspace'

export function useLibraryDocuments() {
  const [docs, setDocs] = useState<(Document & { pdf_name: string })[]>([])
  const [issue, setIssue] = useState('')
  useEffect(() => {
    let active = true
    api.documents().then(result => { if (active) setDocs(result) })
      .catch(error => { if (active) setIssue(error.message) })
    return () => { active = false }
  }, [])
  return { docs, issue }
}

export function PaperPicker({ docs, ids, setIds, limit }: {
  docs: Document[]; ids: string[]; setIds: (ids: string[]) => void; limit: number
}) {
  const [query, setQuery] = useState('')
  const matches = docs.filter(doc => [doc.title, doc.doi, ...doc.authors]
    .some(value => value?.toLowerCase().includes(query.trim().toLowerCase())))
  const removed = ids.filter(id => !docs.some(doc => doc.id === id))
  return <fieldset className="workspace-picker">
    <legend>来源文献 · 已选 {ids.length}/{limit}</legend>
    {docs.length > 0 ? <>
      <input aria-label="筛选来源文献" placeholder="按标题、作者或 DOI 筛选" value={query}
        onChange={event => setQuery(event.target.value)} />
      <div className="workspace-checkboxes">
        {matches.map(doc => <label key={doc.id}>
          <input type="checkbox" checked={ids.includes(doc.id)} disabled={ids.length >= limit && !ids.includes(doc.id)}
            onChange={event => setIds(event.target.checked ? [...ids, doc.id] : ids.filter(id => id !== doc.id))} />
          {doc.title}
        </label>)}
        {!matches.length && <p>没有符合条件的文献。</p>}
      </div>
    </> : <Link to="/papers">前往文献导入</Link>}
    {removed.map(id => <label key={id}><input type="checkbox" checked onChange={() => setIds(ids.filter(value => value !== id))} />
      原记录当前不可用 · {id}
    </label>)}
  </fieldset>
}

export function PdfAnalysis() {
  const { docs, issue } = useLibraryDocuments()
  const [params] = useSearchParams()
  const [selected, setSelected] = useState(params.get('doc') ?? '')
  const [count, setCount] = useState(0)
  const [readable, setReadable] = useState(0)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<{ page: number; text: string }[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [preview, setPreview] = useState(false)
  const [page, setPage] = useState(Math.max(1, Number(params.get('page')) || 1))
  const [result, setResult] = useState<PdfPage | null>(null)
  const [error, setError] = useState('')
  const [format, setFormat] = useState<'text' | 'blocks' | 'markdown'>('markdown')
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'fulltext' | 'ai' | 'topics' | 'evidence'>('fulltext')
  const [authorized, setAuthorized] = useState(false)
  const [focus, setFocus] = useState('')
  const [report, setReport] = useState<any>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const [topics, setTopics] = useState<any>(null)
  const [budget, setBudget] = useState<any>(null)
  const [feedback, setFeedback] = useState('')
  const available = docs.filter(doc => doc.pdf_name)

  useEffect(() => {
    api.analysisBudget().then(setBudget).catch(() => setBudget(null))
  }, [])

  useEffect(() => {
    let active = true
    setCount(0)
    setResult(null)
    setReport(null)
    setTopics(null)
    setFeedback('')
    setError('')
    if (selected) {
      api.workspacePdf(selected).then(info => {
        if (active) {
          setCount(info.pages)
          setReadable(info.readable)
          setPage(value => Math.min(value, info.pages))
        }
      }).catch(error => { if (active) setError(error.message) })
      api.analysisReport(selected).then(data => { if (active) setReport(data.report) })
        .catch(() => { if (active) setReport(null) })
    }
    return () => { active = false }
  }, [selected])

  useEffect(() => {
    if (!selected || !count) return
    let active = true
    setResult(null)
    setError('')
    setBusy(true)
    api.workspacePage(selected, page).then(data => { if (active) setResult(data) })
      .catch(error => { if (active) setError(error.message) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [selected, count, page])

  async function search() {
    if (!query.trim()) return
    setSearching(true)
    setSearchError('')
    setMatches(null)
    try {
      setMatches(await api.workspaceSearchPdf(selected, query.trim()))
    } catch (error) {
      setSearchError((error as Error).message)
    } finally {
      setSearching(false)
    }
  }

  async function runInterpret(refresh: boolean) {
    if (!selected) return
    setReportBusy(true)
    setError('')
    setFeedback('')
    try {
      const data = await api.analysisInterpret(selected, authorized, refresh, focus)
      setReport(data.report)
      setTab('ai')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setReportBusy(false)
    }
  }

  async function runTopics() {
    if (!selected) return
    setBusy(true)
    setError('')
    try {
      setTopics(await api.cluster(8, [selected]))
      setTab('topics')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveReport() {
    if (!report) return
    try {
      const fieldText = Object.entries(report.fields || {})
        .map(([key, value]) => `${key}：${String(value)}`).join('\n\n')
      const evidenceText = (report.evidence || [])
        .map((item: any) => `[第${item.page}页] ${item.quote}`).join('\n')
      await api.knowledgeToCard({
        title: report.file_name || 'AI 精读报告',
        body: [fieldText, evidenceText].filter(Boolean).join('\n\n'),
        doc_ids: [selected],
        item_ids: [],
      })
      setFeedback('已保存到知识卡片')
    } catch (error) {
      setError((error as Error).message)
    }
  }

  async function saveReportAsMaterial() {
    if (!report) return
    try {
      const fieldText = Object.entries(report.fields || {})
        .map(([key, value]) => `${key}：${String(value)}`).join('\n\n')
      const evidenceText = (report.evidence || [])
        .map((item: any) => `[第${item.page}页] ${item.quote}`).join('\n')
      await api.knowledgeToMaterial({
        title: `${report.file_name || 'AI 精读报告'} · 综述素材`,
        body: [fieldText, evidenceText].filter(Boolean).join('\n\n'),
        doc_ids: [selected],
        item_ids: [],
      })
      setFeedback('已保存为综述素材')
    } catch (error) {
      setError((error as Error).message)
    }
  }

  function downloadPage() {
    if (!result) return
    const url = URL.createObjectURL(new Blob([result.markdown || result.text], { type: 'text/markdown' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `k04-page-${page}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function exportReport() {
    if (!report) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `k04-report-${selected}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <section className="research-page">
    <div className="row">
      <h1>文献解读</h1>
      <div className="row">
        <button aria-pressed={tab === 'fulltext'} onClick={() => setTab('fulltext')}>全文解析</button>
        <button aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}>AI精读</button>
        <button aria-pressed={tab === 'topics'} onClick={() => setTab('topics')}>主题分析</button>
        <button aria-pressed={tab === 'evidence'} onClick={() => setTab('evidence')}>证据核验</button>
      </div>
      <div className="row">
        <button disabled={!selected || reportBusy} onClick={() => runInterpret(true)}>
          {reportBusy ? '分析中…' : '重新分析'}
        </button>
        <button disabled={!report} onClick={() => void saveReport()}>保存知识卡片</button>
        <button disabled={!report} onClick={() => void saveReportAsMaterial()}>存为综述素材</button>
        <button disabled={!report} onClick={exportReport}>导出报告</button>
      </div>
    </div>
    <div className="panel research-stack">
      <label>选择已导入的 PDF
        <select value={selected} disabled={searching} onChange={event => {
          setSelected(event.target.value); setPage(1); setBusy(false); setMatches(null)
          setSearchError(''); setPreview(false); setTab('fulltext')
        }}>
          <option value="">请选择文献</option>
          {available.map(doc => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
        </select>
      </label>
      {!available.length && <Link to="/papers">导入 PDF</Link>}
      {(error || issue || feedback) && <p role={feedback && !error && !issue ? 'status' : 'alert'}>
        {error || issue || feedback}
      </p>}
    </div>

    {tab === 'fulltext' && <>
      {count > 0 && <div className="row">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
        <span>第 {page} / {count} 页</span>
        <button disabled={page >= count} onClick={() => setPage(page + 1)}>下一页</button>
        <a href={`${api.paperPdfUrl(encodeURIComponent(selected))}#page=${page}`} target="_blank" rel="noreferrer">查看原文</a>
      </div>}
      {busy && count > 0 && <p role="status">正在解析本页…</p>}
      {result && <div className={`pdf-comparison${preview ? ' with-preview' : ''}`}>
        {preview && <iframe title="PDF 原文" src={`${api.paperPdfUrl(encodeURIComponent(selected))}#page=${page}`} />}
        <div className="panel research-stack">
          <div className="row">
            <button aria-pressed={format === 'markdown'} onClick={() => setFormat('markdown')}>高级 Markdown</button>
            <button aria-pressed={format === 'text'} onClick={() => setFormat('text')}>原始文本</button>
            <button aria-pressed={format === 'blocks'} onClick={() => setFormat('blocks')}>版面文本块</button>
          </div>
          {result.warning && <p role="status">{result.warning}</p>}
          {format !== 'blocks' ? <pre>{format === 'markdown' ? result.markdown : result.text}</pre>
            : result.blocks.map((block, index) =>
              <details key={index}><summary>文本块 {index + 1} · {block.box.map(value => Math.round(value)).join(', ')}</summary>
                <pre>{block.text}</pre>
              </details>)}
          {result.tables.map((table, index) => <div key={index} className="workspace-table">
            <h3>表格 {index + 1}</h3>
            <table><tbody>{table.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{cell}</td>)}</tr>)}</tbody></table>
          </div>)}
          <div className="row">
            <button onClick={() => setPreview(!preview)} aria-pressed={preview}>原文对照</button>
            <button onClick={downloadPage} disabled={!result.text.trim()}>导出本页 Markdown</button>
          </div>
        </div>
      </div>}
    </>}

    {tab === 'evidence' && count > 0 && <div className="panel research-stack">
      <h2>原文证据搜索</h2>
      <p>可提取文本 {readable} / {count} 页</p>
      <form className="row" onSubmit={event => { event.preventDefault(); void search() }}>
        <input aria-label="搜索 PDF 原文" value={query} maxLength={250} onChange={event => setQuery(event.target.value)} />
        <button disabled={!query.trim() || searching}>{searching ? '搜索中…' : '搜索原文'}</button>
      </form>
      {searchError && <p role="alert">{searchError}</p>}
      {matches?.map(match => <button key={match.page} onClick={() => setPage(match.page)}>
        第 {match.page} 页 · {match.text}
      </button>)}
      {matches?.length === 0 && <p>没有匹配的原文。</p>}
    </div>}

    {tab === 'ai' && <div className="panel research-stack">
      <h2>AI 精读</h2>
      <label><input type="checkbox" checked={authorized} onChange={event => setAuthorized(event.target.checked)} />
        我已授权将 PDF 全文发送至 DeepSeek 进行分析</label>
      <label>关注问题
        <input value={focus} maxLength={300} onChange={event => setFocus(event.target.value)} placeholder="可选：本次重点关注的问题" />
      </label>
      <button className="primary" disabled={!selected || reportBusy} onClick={() => runInterpret(false)}>
        {reportBusy ? '精读中…' : report ? '查看缓存报告' : '开始 AI 精读'}
      </button>
      {budget && <p>预算余额 {budget.remaining_cny} 元 · 已用 {budget.used_percent}%</p>}
      {report && <div className="research-stack">
        <p className="badge">{report.model} · {report.evidence?.length || 0} 条原文证据</p>
        {Object.entries(report.fields || {}).map(([key, value]) => <article className="panel" key={key}>
          <h3>{key}</h3>
          <p>{String(value)}</p>
        </article>)}
        {(report.evidence || []).map((item: any, index: number) => <blockquote key={index}>
          <p>{item.quote}</p>
          <Link to={`/analysis/pdf?doc=${encodeURIComponent(selected)}&page=${item.page}`}>第 {item.page} 页原文</Link>
        </blockquote>)}
      </div>}
    </div>}

    {tab === 'topics' && <div className="panel research-stack">
      <h2>主题分析</h2>
      <button disabled={!selected || busy} onClick={() => void runTopics()}>
        {busy ? '分析中…' : '分析本文主题'}
      </button>
      {topics?.topics?.map((topic: any) => <article className="panel" key={topic.id}>
        <h3>{topic.label}</h3>
        <p>覆盖 {topic.count} 篇 · {topic.keywords?.join('、') || '无关键词'}</p>
      </article>)}
    </div>}
  </section>
}

export function LiteratureAnalysis() {
  const { docs, issue } = useLibraryDocuments()
  const [params] = useSearchParams()
  const [ids, setIds] = useState<string[]>(() => [...new Set(params.getAll('doc'))].slice(0, 10))
  const [comparison, setComparison] = useState<any>(null)
  const [tab, setTab] = useState<'content' | 'performance' | 'conditions' | 'evidence'>('content')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [status, setStatus] = useState('')
  const heading = '文献对比'

  function currentReportId(): string {
    return comparison?.papers?.find((paper: any) => paper.report_id)?.report_id || ''
  }

  async function analyze() {
    setBusy(true)
    setError('')
    setStatus('')
    setComparison(null)
    try {
      const dimension = tab === 'performance' ? 'performance'
        : tab === 'conditions' ? 'conditions' : 'research'
      setComparison(await api.compareReports(ids, dimension))
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function verifyEvidence() {
    const reportId = currentReportId()
    if (!reportId) {
      setError('请先在文献解读中完成至少一篇 AI 精读')
      return
    }
    setVerifying(true)
    setError('')
    try {
      const data = await api.verifyEvidence(reportId)
      setComparison((current: any) => ({ ...current, verification: data.report.verification }))
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setVerifying(false)
    }
  }

  async function reviewEvidence(index: number, status: string) {
    const reportId = currentReportId()
    if (!reportId) return
    try {
      const data = await api.reviewEvidence(reportId, index, status)
      setComparison((current: any) => ({ ...current, verification: data.report.verification }))
    } catch (error) {
      setError((error as Error).message)
    }
  }

  function download(name: string, text: string, type: string) {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function exportComparison(format: 'md' | 'csv') {
    if (!comparison) return
    const matrix = comparison.comparison_matrix || {}
    if (format === 'md') {
      const lines = [`# 文献对比`, `对比编号：${comparison.comparison_id}`, '']
      for (const [group, rows] of Object.entries(matrix)) {
        lines.push(`## ${group}`)
        for (const row of rows as any[]) {
          lines.push(`### ${row.doc_id}`)
          for (const item of row.items || []) {
            if (item.content !== undefined) lines.push(`- ${item.label || item.field}：${item.content}`)
            else lines.push(`- ${item.field}：${item.quote}（${item.locator}）`)
          }
          lines.push('')
        }
      }
      download('k04-comparison.md', lines.join('\n'), 'text/markdown')
      return
    }
    const rows: string[][] = [['doc_id', '维度', '字段', '内容', '证据定位']]
    for (const [group, groupRows] of Object.entries(matrix)) {
      for (const row of groupRows as any[]) {
        for (const item of row.items || []) {
          rows.push([row.doc_id, group, item.label || item.field,
            item.content ?? item.quote, item.locator || (item.evidence?.[0]?.locator ?? '')])
        }
      }
    }
    const csv = rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')
    download('k04-comparison.csv', csv, 'text/csv')
  }

  /** 对比结果转综述素材：保存到知识库并给出跳转入口。 */
  async function saveComparisonAsMaterial() {
    if (!comparison) return
    const matrix = comparison.comparison_matrix || {}
    const lines: string[] = []
    for (const [group, groupRows] of Object.entries(matrix)) {
      lines.push(`## ${group}`)
      for (const row of groupRows as any[]) {
        lines.push(`### ${row.paper_id || row.doc_id}`)
        for (const item of row.items || []) {
          if (item.content !== undefined) lines.push(`- ${item.label || item.field}：${item.content}`)
          else lines.push(`- ${item.field}：${item.quote}（${item.locator}）`)
        }
      }
      lines.push('')
    }
    try {
      await api.knowledgeToMaterial({
        title: `文献对比 · ${ids.length} 篇`,
        body: lines.join('\n'),
        doc_ids: ids,
        item_ids: [],
      })
      setStatus('对比结果已存为综述素材')
    } catch (error) {
      setError((error as Error).message)
    }
  }

  function renderMatrix(group: string) {
    const rows = comparison?.comparison_matrix?.[group] || []
    return rows.map((row: any) => <article className="panel" key={row.doc_id}>
      <h3>{row.paper_id || row.doc_id}</h3>
      {(row.items || []).map((item: any, index: number) => <div key={index}>
        <p><strong>{item.label || item.field}</strong>：{item.content ?? item.quote}</p>
        {(item.evidence || []).map((evidence: any, i: number) => <blockquote key={i}>
          <p>{evidence.quote}</p>
          <Link to={`/analysis/pdf?doc=${encodeURIComponent(row.doc_id)}&page=${evidence.page}`}>
            {evidence.locator} · 查看原文
          </Link>
        </blockquote>)}
      </div>)}
    </article>)
  }

  return <section className="research-page">
    <h1>{heading}</h1>
    <div className="panel research-stack">
      <PaperPicker docs={docs} ids={ids} setIds={setIds} limit={10} />
      <div className="row">
        <button className="primary" disabled={busy || ids.length < 2} onClick={analyze}>
          {busy ? '对比中…' : '开始文献对比'}
        </button>
        <button onClick={() => exportComparison('csv')} disabled={!comparison}>导出 CSV</button>
        <button onClick={() => exportComparison('md')} disabled={!comparison}>导出 Markdown</button>
        <button onClick={() => void saveComparisonAsMaterial()} disabled={!comparison}>存为综述素材</button>
        <Link to={`/gaps?${ids.map(id => `doc=${encodeURIComponent(id)}`).join('&')}`}>传给研究空白分析</Link>
      </div>
      {(error || issue) && <p role="alert">{error || issue}</p>}
      {status && <p role="status">{status}</p>}
    </div>
    {comparison && <>
      <div className="row">
        <button aria-pressed={tab === 'content'} onClick={() => setTab('content')}>科研内容</button>
        <button aria-pressed={tab === 'performance'} onClick={() => setTab('performance')}>性能对比</button>
        <button aria-pressed={tab === 'conditions'} onClick={() => setTab('conditions')}>实验条件</button>
        <button aria-pressed={tab === 'evidence'} onClick={() => setTab('evidence')}>原文证据</button>
      </div>
      {comparison.quality_warnings?.map((warning: string, index: number) =>
        <p role="status" key={index}>{warning}</p>)}
      {tab === 'content' && renderMatrix('research')}
      {tab === 'performance' && renderMatrix('performance')}
      {tab === 'conditions' && renderMatrix('conditions')}
      {tab === 'evidence' && <div className="research-stack">
        <button disabled={verifying || !currentReportId()} onClick={() => void verifyEvidence()}>
          {verifying ? '核验中…' : '核验原文证据'}
        </button>
        {(comparison.verification?.items || []).map((item: any, index: number) =>
          <article className="panel" key={index}>
            <p><strong>{item.auto_status}</strong> · 相似度 {item.score} · {item.locator}</p>
            <blockquote>{item.quote}</blockquote>
            <div className="row">
              <button onClick={() => void reviewEvidence(index, 'confirmed')}>人工确认</button>
              <button onClick={() => void reviewEvidence(index, 'rejected')}>驳回</button>
              <span>{item.manual_status || 'pending'}</span>
            </div>
          </article>)}
        {renderMatrix('evidence')}
      </div>}
    </>}
  </section>
}
