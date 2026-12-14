import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import AiChatPanel from '../components/library/AiChatPanel'
import { api } from '../services/api'
import { isImeEnter } from '../utils/ime'
import type { AiStatus, PaperSearchResponse, PaperSearchResult } from '../types'

const QUERY_TYPES: [string, string][] = [
  ['title', '论文标题'],
  ['doi', 'DOI'],
  ['keywords', '关键词'],
  ['author', '作者'],
  ['natural', '自然语言'],
]

const resultKey = (item: PaperSearchResult) =>
  item.doi || item.external_id || `${item.title}-${item.year ?? ''}`

interface SessionItem {
  key: string
  title: string
  mode: 'upload' | 'online'
  status: string
  detail: string
}

const statusTone = (status: string) =>
  status === 'created' ? 'ok' : status === 'attached' ? 'warn' : status === 'duplicate' ? 'warn' : 'err'

const statusLabel = (status: string) =>
  status === 'created' ? '已入库' : status === 'attached' ? '补附件' : status === 'duplicate' ? '重复' : '失败'

export default function LiteratureImport() {
  const [params] = useSearchParams()
  const [queryType, setQueryType] = useState('title')
  const [text, setText] = useState(params.get('q') || '')
  const [yearFrom, setYearFrom] = useState('')
  const [yearTo, setYearTo] = useState('')
  const [response, setResponse] = useState<PaperSearchResponse | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [downloadPdf, setDownloadPdf] = useState(true)
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [hint, setHint] = useState('')
  const [lastQuery, setLastQuery] = useState<{ text: string; label: string } | null>(null)
  const [session, setSession] = useState<SessionItem[]>([])
  const [summary, setSummary] = useState({ created: 0, attached: 0, duplicates: 0, errors: 0 })
  const [uploads, setUploads] = useState<{ name: string; status: string; message: string; file?: File }[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [total, setTotal] = useState<number | null>(null)
  const autoRan = useRef('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.aiStatus().then(setAi).catch(() => setAi(null))
    api.papers({ page_size: 1 }).then(result => setTotal(result.total)).catch(() => setTotal(null))
  }, [])

  useEffect(() => {
    const initial = params.get('q')
    if (initial) {
      const requested = params.get('type') || ''
      const type = QUERY_TYPES.some(([value]) => value === requested) ? requested : 'natural'
      setText(initial)
      setQueryType(type)
      // 首页提交带 run 编号：按首页填入的内容与检索方式自动检索一次（开发模式的双次执行靠编号去重）
      const run = params.get('run')
      if (run && autoRan.current !== run) {
        autoRan.current = run
        void runSearch({ text: initial, queryType: type })
      }
    }
  }, [params])

  const refreshTotal = () => {
    api.papers({ page_size: 1 }).then(result => setTotal(result.total)).catch(() => setTotal(null))
  }

  const runSearch = async (override?: { text: string; queryType: string }) => {
    const keyword = (override?.text ?? text).trim()
    if (!keyword) { setError('请先输入检索内容'); return }
    if (busy === 'search') return
    const type = override?.queryType ?? queryType
    setBusy('search'); setError(''); setMessage(''); setSelected(new Set())
    setLastQuery({ text: keyword, label: QUERY_TYPES.find(([value]) => value === type)?.[1] || type })
    try {
      const payload = await api.searchPapers({
        query_type: type,
        query: keyword,
        page: 1,
        page_size: 10,
        year_from: yearFrom ? Number(yearFrom) : null,
        year_to: yearTo ? Number(yearTo) : null,
        allow_ai_expand: true,
      })
      setResponse(payload)
      if (!payload.results.length) setMessage(payload.note || '没有检索到真实结果，可换关键词或改用 DOI 精确检索')
    } catch (exc) {
      setResponse(null)
      setError(exc instanceof Error ? exc.message : '检索失败')
    } finally { setBusy('') }
  }

  const suggest = async () => {
    if (!text.trim()) { setError('先写下你的研究需求，再让模型整理关键词'); return }
    setBusy('hint'); setError(''); setHint('')
    try {
      const outcome = await api.queryHints(text.trim())
      setHint(`建议关键词：${outcome.keywords.join('、') || '未给出'}${outcome.explanation ? `；${outcome.explanation}` : ''}`)
      if (outcome.keywords.length) { setQueryType('keywords'); setText(outcome.keywords.join(' ')) }
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '关键词建议失败')
    } finally { setBusy('') }
  }

  const results = response?.results || []
  const selectedResults = results.filter(item => selected.has(resultKey(item)))

  const importSelected = async () => {
    if (!selectedResults.length) return
    setBusy('import'); setError(''); setMessage('')
    try {
      const outcome = await api.importPapers(selectedResults, downloadPdf)
      const rows: SessionItem[] = (outcome.results || []).map((item: any, index: number) => ({
        key: `${item.document?.id || item.title || index}-${Date.now()}-${index}`,
        title: item.document?.title || item.title || selectedResults[index]?.title || '未命名文献',
        mode: 'online',
        status: item.status || 'error',
        detail: item.status === 'duplicate'
          ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id || '库内记录'} 重复（${item.duplicate_of?.reason || '同篇文献'}）`
          : item.status === 'attached'
            ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
            : item.status === 'error' ? (item.message || '导入失败') : '题录已入库，可到文献管理补充信息',
      }))
      const created = (outcome.created as number) || 0
      const attached = (outcome.attached as number) || 0
      const duplicates = (outcome.duplicates as number) || 0
      setSession(prev => [...rows, ...prev])
      setSummary(prev => ({
        created: prev.created + created,
        attached: prev.attached + attached,
        duplicates: prev.duplicates + duplicates,
        errors: prev.errors + (outcome.errors?.length || 0),
      }))
      setMessage(`导入完成：新增 ${created} 篇，补附件 ${attached} 篇，重复 ${duplicates} 篇`)
      if (outcome.errors?.length) setError(outcome.errors.join('；'))
      setSelected(new Set())
      refreshTotal()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '导入失败')
    } finally { setBusy('') }
  }

  const handleFiles = async (files: File[], keepDuplicate = false) => {
    if (!files.length) return
    setBusy('upload'); setError(''); setMessage('')
    setUploads(files.map(file => ({ name: file.name, status: '上传解析中', message: '' })))
    try {
      const result = await api.uploadPapers(files, keepDuplicate)
      const rows: { name: string; status: string; message: string; file?: File }[] =
        (result.results || []).map((item: any, index: number) => ({
        name: item.filename || files[index]?.name || '未命名',
        status: item.status,
        message: item.status === 'duplicate'
          ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id} 重复（${item.duplicate_of?.reason}）`
          : item.status === 'attached'
            ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
            : item.status === 'error' ? (item.message || '解析失败') : '已入库并完成解析',
        file: files[index],
      }))
      setUploads(rows)
      const items: SessionItem[] = rows.map((row, index) => ({
        key: `upload-${Date.now()}-${index}`,
        title: (result.results || [])[index]?.document?.title || row.name,
        mode: 'upload',
        status: row.status,
        detail: row.message,
      }))
      setSession(prev => [...items, ...prev])
      const created = (result.created as number) || 0
      const attached = (result.attached as number) || 0
      const duplicates = (result.duplicates as number) || 0
      setSummary(prev => ({
        created: prev.created + created,
        attached: prev.attached + attached,
        duplicates: prev.duplicates + duplicates,
        errors: prev.errors + (result.errors?.length || 0),
      }))
      setMessage(`本次上传 ${files.length} 篇：新增 ${created} 篇，补附件 ${attached} 篇，重复 ${duplicates} 篇`)
      if (result.errors?.length) setError(result.errors.join('；'))
      refreshTotal()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '上传失败')
    } finally { setBusy('') }
  }

  return <div>
    <div className="eyebrow">Research Space / Literature Library / Import</div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>文献导入</h1>
      <span className="spacer" />
      <span className="small muted">库内共 {total ?? '—'} 篇</span>
      <Link className="badge" to="/papers/manage">文献管理</Link>
    </div>
    <p className="small muted" style={{ marginTop: 0 }}>
      在线检索与本地 PDF 上传合并在这一页；导入成功的文献可直接到「文献管理」分组、收藏或补充信息。
    </p>

    <div className="lib-search" role="search" aria-label="在线检索">
      <select className="search-type" aria-label="检索类型" value={queryType} onChange={event => setQueryType(event.target.value)}>
        {QUERY_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <input className="search-field" aria-label="检索内容" value={text}
        placeholder={queryType === 'doi' ? '例如 10.1016/j.carbpol.2023.120xxx' : '输入标题、关键词或作者姓名'}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !isImeEnter(event)) void runSearch() }} />
      <input className="year-field" aria-label="起始年" placeholder="起始年" value={yearFrom} onChange={event => setYearFrom(event.target.value)} />
      <input className="year-field" aria-label="结束年" placeholder="结束年" value={yearTo} onChange={event => setYearTo(event.target.value)} />
      <button className="primary" disabled={busy === 'search'} onClick={() => void runSearch()}>
        {busy === 'search' ? '检索中…' : '检索'}
      </button>
      <button className="btn-light" disabled={busy === 'hint' || ai?.configured === false}
        title={ai?.configured === false ? '请先配置 DeepSeek（DEEPSEEK_API_KEY）；不配置也可用原始输入直接检索' : '让 DeepSeek 把需求整理成中英文检索词'}
        onClick={() => void suggest()}>
        {busy === 'hint' ? '整理中…' : '智能扩词'}
      </button>
      <span className="small muted">OpenAlex 优先，Crossref 兜底；不编造结果</span>
    </div>
    {hint && <p className="small muted" style={{ margin: '-6px 0 12px' }}>{hint}</p>}

    {message && <div className="panel" style={{ marginBottom: 10 }}>{message}</div>}
    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}

    <div className="lit-grid">
      <div>
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>检索结果</h3>
            {lastQuery && <span className="small muted">本次检索：{lastQuery.text}（{lastQuery.label}）</span>}
            {response && <span className="small muted">来源：{response.provider}（共 {response.total} 条）{response.note ? ` · ${response.note}` : ''}</span>}
          </div>

          {response && <div className="batchbar">
            <label className="small"><input type="checkbox" checked={downloadPdf} onChange={event => setDownloadPdf(event.target.checked)} /> 尝试下载开放获取 PDF</label>
            <span className="spacer" />
            <span className="small muted">已选 {selected.size} 篇</span>
            <button className="primary" disabled={!selected.size || busy === 'import'} onClick={() => void importSelected()}>
              {busy === 'import' ? '加入中…' : '加入'}
            </button>
          </div>}

          {results.length > 0 ? <div style={{ overflowX: 'auto' }}>
            <table className="library-table">
              <thead><tr><th>选择</th><th>标题</th><th>作者</th><th>年份</th><th>期刊</th><th>DOI</th><th>全文</th><th>来源</th></tr></thead>
              <tbody>{results.map(item => {
                const key = resultKey(item)
                return <tr key={key}>
                  <td><input type="checkbox" checked={selected.has(key)} onChange={() => setSelected(prev => {
                    const next = new Set(prev)
                    next.has(key) ? next.delete(key) : next.add(key)
                    return next
                  })} /></td>
                  <td style={{ maxWidth: 320 }}>
                    <strong>{item.title}</strong>
                    {item.abstract && <p className="small muted" style={{ margin: '4px 0 0' }}>{item.abstract.slice(0, 160)}…</p>}
                  </td>
                  <td>{item.authors.slice(0, 3).join('；') || '—'}</td>
                  <td>{item.year || '—'}</td>
                  <td>{item.journal || '—'}</td>
                  <td>{item.doi || '—'}</td>
                  <td>{item.pdf_url ? <span className="badge ok">PDF 可用</span> : <span className="badge">仅题录</span>}</td>
                  <td>{item.landing_url ? <a href={item.landing_url} target="_blank" rel="noreferrer">来源链接</a> : '未知'}</td>
                </tr>
              })}</tbody>
            </table>
          </div> : <div className="empty" style={{ marginTop: 10 }}>
            {response ? '该条件下没有真实检索结果。可换关键词，或改用 DOI 精确检索。' : '输入标题、DOI、关键词或作者，检索真实文献后勾选导入。'}
          </div>}
        </section>

        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>本地 PDF 上传</h3>
            <span className="spacer" />
            <span className="small muted">PDF 只存本地，不进数据库；同篇自动去重</span>
          </div>
          <div className={`dropzone${dragOver ? ' over' : ''}`}
            role="button" tabIndex={0}
            aria-label="拖入 PDF 或点击选择文件（支持多篇）"
            onDragOver={event => { event.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={event => {
              event.preventDefault(); setDragOver(false)
              void handleFiles(Array.from(event.dataTransfer.files).filter(file => file.name.toLowerCase().endsWith('.pdf')))
            }}
            onClick={() => inputRef.current?.click()}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                inputRef.current?.click()
              }
            }}>
            <span className="dropzone-plus" aria-hidden><Plus size={28} strokeWidth={1.6} /></span>
            <p className="dropzone-lead">拖入 PDF 或点击选择文件（支持多篇）</p>
            <p className="small" style={{ margin: '4px 0 0' }}>上传后自动解析标题、作者、年份、DOI、摘要与关键词；解析不到的字段标为待核验，可到文献管理补录</p>
            <input ref={inputRef} type="file" accept=".pdf" multiple style={{ display: 'none' }}
              onChange={event => {
                const files = Array.from(event.target.files || [])
                event.target.value = ''
                void handleFiles(files)
              }} />
            {busy === 'upload' && <p className="small" style={{ margin: '8px 0 0' }}>正在解析…</p>}
          </div>

          {uploads.length > 0 && <div className="upload-list">
            {uploads.map((row, index) => <div className="row" key={`${row.name}-${index}`}>
              <span className={`status-dot ${statusTone(row.status)}`} />
              <span className="small">{row.name}</span>
              <span className="small muted">{row.message}</span>
              {row.status === 'duplicate' && row.file && <button disabled={busy === 'upload'}
                onClick={() => void handleFiles([row.file as File], true)}>仍然保留</button>}
            </div>)}
          </div>}
        </section>

        <section className="panel">
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>本次导入</h3>
            <span className="spacer" />
            <span className="small muted">新增 {summary.created} · 补附件 {summary.attached} · 重复 {summary.duplicates} · 失败 {summary.errors}</span>
            {session.length > 0 && <button onClick={() => { setSession([]); setUploads([]); setSummary({ created: 0, attached: 0, duplicates: 0, errors: 0 }) }}>清空记录</button>}
            <Link className="badge" to="/papers/manage">去管理</Link>
          </div>
          {session.length === 0
            ? <div className="empty">本次会话还没有导入记录。上传 PDF 或在线导入后，这里会列出每篇的处理结果。</div>
            : <div className="session-list">
              {session.map(item => <div className="session-row" key={item.key}>
                <span className={`status-dot ${statusTone(item.status)}`} />
                <span className="session-title">{item.title}</span>
                <span className="badge">{item.mode === 'upload' ? 'PDF 上传' : '在线导入'}</span>
                <span className="small muted">{statusLabel(item.status)} · {item.detail}</span>
              </div>)}
            </div>}
        </section>
      </div>

      <aside>
        <AiChatPanel />
        <div className="panel" style={{ marginTop: 14 }}>
          <h3>导入说明</h3>
          <p className="small muted">在线检索只返回 OpenAlex / Crossref 的真实题录；缺失字段留空，不补造作者、DOI 或摘要。</p>
          <p className="small muted">「仅题录」表示没有拿到全文，AI 分析会提示缺少分析文本；只有摘要的文献会标注「基于摘要」。</p>
        </div>
      </aside>
    </div>
  </div>
}
