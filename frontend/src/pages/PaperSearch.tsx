import { useEffect, useState } from 'react'
import { api } from '../services/api'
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

export default function PaperSearch() {
  const [queryType, setQueryType] = useState('title')
  const [text, setText] = useState('')
  const [yearFrom, setYearFrom] = useState('')
  const [yearTo, setYearTo] = useState('')
  const [response, setResponse] = useState<PaperSearchResponse | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [downloadPdf, setDownloadPdf] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [hint, setHint] = useState('')

  useEffect(() => {
    api.aiStatus().then(setAi).catch(() => setAi(null))
  }, [])

  const results = response?.results || []
  const selectedResults = results.filter(item => selected.has(resultKey(item)))

  const runSearch = async () => {
    if (!text.trim()) { setError('请先输入检索内容'); return }
    setBusy('search'); setError(''); setMessage(''); setSelected(new Set())
    try {
      const payload = await api.searchPapers({
        query_type: queryType,
        query: text.trim(),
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

  const importSelected = async () => {
    if (!selectedResults.length) return
    setBusy('import'); setError(''); setMessage('')
    try {
      const outcome = await api.importPapers(selectedResults, downloadPdf)
      const created = outcome.created as number
      const attached = (outcome.attached as number) || 0
      const duplicates = outcome.duplicates as number
      const warnings = (outcome.results || []).flatMap((item: any) => item.warnings || [])
      setMessage(`导入完成：新增 ${created} 篇，补附件 ${attached} 篇，重复 ${duplicates} 篇` +
        (warnings.length ? `；${warnings.join('；')}` : ''))
      if (outcome.errors?.length) setError(outcome.errors.join('；'))
      setSelected(new Set())
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '导入失败')
    } finally { setBusy('') }
  }

  return <div>
    <div className="eyebrow">Research Space / Online Search</div>
    <h1>在线文献检索</h1>
    <p className="small muted" style={{ marginTop: -6 }}>
      检索结果来自 OpenAlex（Crossref 兜底）的真实接口，缺字段就留空，不补造任何论文信息。
      DeepSeek 只用于理解输入、补全同义检索词；未配置或调用失败时，直接用你的原始输入检索。
    </p>

    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <select style={{ maxWidth: 130 }} value={queryType} onChange={event => setQueryType(event.target.value)}>
          {QUERY_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <input style={{ flex: 1, minWidth: 240 }} value={text} placeholder={queryType === 'doi' ? '例如 10.1016/j.carbpol.2023.120xxx' : '输入标题、关键词或作者姓名'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void runSearch() }} />
        <input style={{ width: 90 }} placeholder="起始年" value={yearFrom} onChange={event => setYearFrom(event.target.value)} />
        <input style={{ width: 90 }} placeholder="结束年" value={yearTo} onChange={event => setYearTo(event.target.value)} />
        <button className="primary" disabled={busy === 'search'} onClick={() => void runSearch()}>
          {busy === 'search' ? '检索中…' : '检索真实文献'}
        </button>
        <button disabled={busy === 'hint' || !ai?.configured} title={ai?.configured ? '让 DeepSeek 把需求整理成中英文检索词' : '请先配置 DeepSeek（DEEPSEEK_API_KEY）；不配置也可用原始输入直接检索'}
          onClick={() => void suggest()}>
          {busy === 'hint' ? '整理中…' : 'AI 整理关键词'}
        </button>
      </div>
      {hint && <p className="small muted">{hint}</p>}
      {error && <p className="small" style={{ color: 'var(--madder)' }}>{error}</p>}
      {message && <p className="small">{message}</p>}
    </div>

    {response && <div className="batchbar">
      <span className="small">来源：{response.provider}（共 {response.total} 条）</span>
      {response.note && <span className="small muted">{response.note}</span>}
      <span className="spacer" />
      <label className="small"><input type="checkbox" checked={downloadPdf} onChange={event => setDownloadPdf(event.target.checked)} /> 尝试下载开放获取 PDF</label>
      <span className="small muted">已选 {selected.size} 篇</span>
      <button disabled={!selected.size || busy === 'import'} onClick={() => void importSelected()}>
        {busy === 'import' ? '导入中…' : '导入所选文献'}
      </button>
    </div>}

    {results.length > 0 ? <table>
      <thead><tr>
        <th>选择</th><th>标题</th><th>作者</th><th>年份</th><th>期刊</th><th>DOI</th><th>开放获取</th><th>来源</th>
      </tr></thead>
      <tbody>{results.map(item => {
        const key = resultKey(item)
        return <tr key={key}>
          <td><input type="checkbox" checked={selected.has(key)} onChange={() => setSelected(prev => {
            const next = new Set(prev)
            next.has(key) ? next.delete(key) : next.add(key)
            return next
          })} /></td>
          <td style={{ maxWidth: 360 }}>
            <strong>{item.title}</strong>
            {item.abstract && <p className="small muted" style={{ margin: '4px 0 0' }}>{item.abstract.slice(0, 180)}…</p>}
          </td>
          <td>{item.authors.slice(0, 3).join('；') || '—'}</td>
          <td>{item.year || '—'}</td>
          <td>{item.journal || '—'}</td>
          <td>{item.doi || '—'}</td>
          <td>{item.pdf_url ? <span className="badge ok">PDF 可用</span> : <span className="badge">仅题录</span>}</td>
          <td>{item.landing_url
            ? <a href={item.landing_url} target="_blank" rel="noreferrer">来源链接</a>
            : '未知'}</td>
        </tr>
      })}</tbody>
    </table> : <div className="empty">
      {response ? '该条件下没有真实检索结果。可换关键词，或改用 DOI 精确检索。' : '输入标题、DOI、关键词或作者，检索真实文献后勾选导入。'}
    </div>}
  </div>
}
