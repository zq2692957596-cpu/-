import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import type { Document } from '../types'
import type { Finding, PdfPage } from '../types/workspace'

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
  const available = docs.filter(doc => doc.pdf_name)
  useEffect(() => {
    let active = true
    setCount(0)
    setResult(null)
    setError('')
    if (selected) api.workspacePdf(selected).then(info => {
      if (active) {
        setCount(info.pages)
        setReadable(info.readable)
        setPage(value => Math.min(value, info.pages))
      }
    }).catch(error => { if (active) setError(error.message) })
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

  function downloadPage() {
    if (!result) return
    const url = URL.createObjectURL(new Blob([result.markdown || result.text], { type: 'text/markdown' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `k04-page-${page}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <section className="research-page">
    <h1>PDF 高级解析</h1>
    <div className="panel research-stack">
      <label>选择已导入的 PDF
        <select value={selected} disabled={searching} onChange={event => { setSelected(event.target.value); setPage(1); setBusy(false); setMatches(null); setSearchError(''); setPreview(false) }}>
          <option value="">请选择文献</option>
          {available.map(doc => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
        </select>
      </label>
      {!available.length && <Link to="/papers">导入 PDF</Link>}
      {count > 0 && <div className="row">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
        <span>第 {page} / {count} 页</span>
        <button disabled={page >= count} onClick={() => setPage(page + 1)}>下一页</button>
        <a href={`${api.paperPdfUrl(encodeURIComponent(selected))}#page=${page}`} target="_blank" rel="noreferrer">查看原文</a>
      </div>}
      {(error || issue) && <p role="alert">{error || issue}</p>}
      {busy && count > 0 && <p role="status">正在解析本页…</p>}
    </div>
    {count > 0 && <div className="panel research-stack">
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
    {result && <div className={`pdf-comparison${preview ? ' with-preview' : ''}`}>
      {preview && <iframe title="PDF 原文" src={`${api.paperPdfUrl(encodeURIComponent(selected))}#page=${page}`} />}
      <div className="panel research-stack">
      <div className="row">
        <button aria-pressed={format === 'markdown'} onClick={() => setFormat('markdown')}>高级 Markdown</button>
        <button aria-pressed={format === 'text'} onClick={() => setFormat('text')}>原始文本</button>
        <button aria-pressed={format === 'blocks'} onClick={() => setFormat('blocks')}>版面文本块</button>
      </div>
      {result.warning && <p role="status">{result.warning}</p>}
      {format !== 'blocks' ? <pre>{format === 'markdown' ? result.markdown : result.text}</pre> : result.blocks.map((block, index) =>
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
  </section>
}

export function LiteratureAnalysis({ action }: { action: 'compare' | 'gaps' }) {
  const { docs, issue } = useLibraryDocuments()
  const [params] = useSearchParams()
  const [ids, setIds] = useState<string[]>(() => [...new Set(params.getAll('doc'))].slice(0, 10))
  const [results, setResults] = useState<Finding[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const heading = action === 'compare' ? '文献对比' : '研究空白分析'

  async function analyze() {
    setBusy(true)
    setError('')
    setResults(null)
    try {
      setResults((await api.workspaceAnalysis(action, ids)).items)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="research-page">
    <h1>{heading}</h1>
    <div className="panel research-stack">
      <PaperPicker docs={docs} ids={ids} setIds={setIds} limit={10} />
      <button className="primary" disabled={busy || ids.length < 2} onClick={analyze}>
        {busy ? '分析中…' : `开始${heading}`}
      </button>
      {(error || issue) && <p role="alert">{error || issue}</p>}
    </div>
    {results && <div className="research-stack">
      <h2>{action === 'gaps' ? '候选研究空白' : '文献对比结果'}</h2>
      {!results.length && <p>本次没有生成可回查证据的条目。</p>}
      {results.map((result, index) => <article className="panel" key={index}>
        <h3>{result.title} <span className="badge">{result.status}</span></h3>
        <p>{result.summary}</p>
        {result.evidence.map((item, i) => <blockquote key={i}>
          <p>{item.quote}</p>
          <Link to={item.page ? `/analysis/pdf?doc=${encodeURIComponent(item.doc_id)}&page=${item.page}`
            : `/papers/manage?doc=${encodeURIComponent(item.doc_id)}`}>{item.title} · {item.locator}</Link>
        </blockquote>)}
        <Link to="/knowledge/materials" state={{
          title: result.title,
          body: [result.summary, ...result.evidence.map(item => `${item.title} · ${item.locator}\n${item.quote}`)].join('\n\n'),
          doc_ids: [...new Set(result.evidence.map(item => item.doc_id))],
        }}>加入综述素材</Link>
      </article>)}
    </div>}
  </section>
}
