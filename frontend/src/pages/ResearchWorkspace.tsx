import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { AnalysisActionButton } from '../components/AnalysisActionButton'
import LiteratureGraph from '../components/analysis/LiteratureGraph'
import type { Document, Paper } from '../types'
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

/* ── 文献解读 / 文献对比 共用的展示件 ─────────────────────────
   颜色、字体全部沿用 global.css / tokens.css 的 CSS 变量，随整体主题切换，
   不引入 zip / Streamlit 的独立配色与字体设置。 */

const FIELD_LABELS: Record<string, string> = {
  overview: '研究概述', objective: '研究目标', materials: '材料体系', methods: '实验方法',
  results: '性能结果', limitations: '研究局限', future_work: '未来方向', conclusion: '研究结论',
}
function fieldLabel(key: string) { return FIELD_LABELS[key] || key }

function Tabs<K extends string>({ tabs, value, onChange }: {
  tabs: { key: K; label: string }[]; value: K; onChange: (key: K) => void
}) {
  return <div className="research-tabs" role="tablist">
    {tabs.map(tab => <button key={tab.key} type="button" role="tab" aria-pressed={value === tab.key}
      className={value === tab.key ? 'active' : ''} onClick={() => onChange(tab.key)}>{tab.label}</button>)}
  </div>
}

function FieldBlock({ label, text }: { label: string; text: string }) {
  return <div className="field-block">
    <h3>{label}</h3>
    <p className="report-text">{text || '未提及'}</p>
  </div>
}

function EvidenceTable({ items, onPage }: { items: any[]; onPage: (page: number) => void }) {
  if (!items.length) return <p className="muted">没有原文摘录。</p>
  return <div className="table-scroll"><table>
    <thead><tr><th>科研条目</th><th>原文摘录</th><th>PDF 页码</th></tr></thead>
    <tbody>{items.map((ev, index) => <tr key={index}>
      <td>{fieldLabel(ev.field || '')}</td>
      <td>{ev.quote}</td>
      <td><button onClick={() => onPage(Number(ev.page) || 1)}>第 {ev.page || '—'} 页</button></td>
    </tr>)}</tbody>
  </table></div>
}

type PdfTab = 'synthesis' | 'materials' | 'performance' | 'mechanism' | 'outlook'
  | 'evidence' | 'download' | 'review' | 'fulltext' | 'topics' | 'graph'

/** 文献下拉里的占位项：选它就跳到文献导入页新增文献 */
const IMPORT_OPTION = '__import__'

const PDF_TABS: { key: PdfTab; label: string }[] = [
  { key: 'synthesis', label: '全文归纳' },
  { key: 'materials', label: '材料与工艺' },
  { key: 'performance', label: '性能数据' },
  { key: 'mechanism', label: '机理与创新' },
  { key: 'outlook', label: '研究局限与展望' },
  { key: 'evidence', label: '原文证据' },
  { key: 'download', label: '报告下载' },
  { key: 'review', label: '证据复核' },
  { key: 'fulltext', label: '全文解析' },
  { key: 'topics', label: '主题分析' },
  { key: 'graph', label: '知识图谱' },
]

function reportMarkdown(report: any): string {
  if (!report) return ''
  const lines = ['# 单篇文献科研分析报告', '', '注意：AI 提取与归纳尚需人工核验。', '',
    `文献：${report.file_name || ''}`, '']
  for (const [key, label] of Object.entries(FIELD_LABELS)) {
    lines.push(`## ${label}`, '', String(report.fields?.[key] || '未提及'), '')
  }
  lines.push('## 原文证据', '')
  for (const ev of report.evidence || []) lines.push(`- 第 ${ev.page} 页：${ev.quote}`)
  return lines.join('\n')
}

export function PdfAnalysis() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  /** 入口带进来的文献：页面上再次点别的文献入口时也跟着切换 */
  const docParam = params.get('doc') || ''
  const [selected, setSelected] = useState(docParam)
  /** 只取当前选中的那一篇文献，不加载整个文献库 */
  const [paper, setPaper] = useState<Paper | null>(null)
  /** 入口按钮带的自动触发编号：带上就自动开始一次解读 */
  const run = params.get('run') || ''
  const autoRan = useRef('')
  /** 已触发但还在等授权确认的编号：勾选授权后立即补跑 */
  const pendingRun = useRef('')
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
  const [tab, setTab] = useState<PdfTab>('synthesis')
  const [authorized, setAuthorized] = useState(
    () => localStorage.getItem('k04-interpret-authorized') === '1')
  const [focus, setFocus] = useState('')
  const [report, setReport] = useState<any>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const [topics, setTopics] = useState<any>(null)
  const [budget, setBudget] = useState<any>(null)
  const [feedback, setFeedback] = useState('')
  /** 自动触发的提示：独立存放，避免被选中文献时的重置覆盖 */
  const [autoNotice, setAutoNotice] = useState('')
  const [evidencePick, setEvidencePick] = useState(0)
  const [issue, setIssue] = useState('')
  const currentDoc = paper
  const evidence: any[] = report?.evidence || []

  useEffect(() => {
    api.analysisBudget().then(setBudget).catch(() => setBudget(null))
  }, [])

  // 入口带进来的文献变化时跟着切换，保证「再次点击别的文献入口」能切到新文献
  useEffect(() => {
    if (docParam && docParam !== selected) setSelected(docParam)
  }, [docParam])

  // 只读取当前选中的那一篇文献，不拉整个文献库
  useEffect(() => {
    if (!selected) { setPaper(null); return }
    let active = true
    setIssue('')
    api.paper(selected).then(data => { if (active) setPaper(data) })
      .catch(error => { if (active) { setPaper(null); setIssue(error.message) } })
    return () => { active = false }
  }, [selected])

  useEffect(() => {
    let active = true
    setCount(0)
    setResult(null)
    setReport(null)
    setTopics(null)
    setFeedback('')
    setError('')
    setEvidencePick(0)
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

  // 入口按钮带 run 编号进入本页时自动开始解读；按编号去重，开发模式的双次执行只跑一次
  useEffect(() => {
    if (!run || autoRan.current === run) return
    autoRan.current = run
    pendingRun.current = run
    void autoInterpret()
  }, [run, docParam])

  async function search() {
    if (!query.trim() || !selected) return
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

  async function runInterpret(refresh: boolean, auth = authorized, docId = selected) {
    if (!docId) return
    setReportBusy(true)
    setError('')
    setFeedback('')
    try {
      const data = await api.analysisInterpret(docId, auth, refresh, focus)
      setReport(data.report)
      setAutoNotice('')
      setTab('synthesis')
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setReportBusy(false)
    }
  }

  /** 入口按钮自动触发：带 run 编号进入本页即开始解读；
   *  尚未确认发送授权时先提示，勾选授权后立即补跑。 */
  async function autoInterpret() {
    const target = docParam || selected
    if (!target) { setError('未指定要解读的文献，请在上方选择'); return }
    if (!authorized) {
      setAutoNotice('已按入口自动进入文献解读：勾选「我已确认有权将 PDF 全文发送至 DeepSeek 进行分析」后立即开始解读。')
    }
    await runInterpret(false, authorized, target)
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

  function cardBody() {
    const fieldText = Object.entries(report?.fields || {})
      .map(([key, value]) => `${fieldLabel(key)}：${String(value)}`).join('\n\n')
    const evidenceText = evidence.map((item: any) => `[第${item.page}页] ${item.quote}`).join('\n')
    return [fieldText, evidenceText].filter(Boolean).join('\n\n')
  }

  async function saveReport() {
    if (!report) return
    try {
      await api.knowledgeToCard({
        title: report.file_name || 'AI 精读报告', body: cardBody(), doc_ids: [selected], item_ids: [],
      })
      setFeedback('已保存到知识卡片')
    } catch (error) { setError((error as Error).message) }
  }

  async function saveReportAsMaterial() {
    if (!report) return
    try {
      await api.knowledgeToMaterial({
        title: `${report.file_name || 'AI 精读报告'} · 综述素材`, body: cardBody(),
        doc_ids: [selected], item_ids: [],
      })
      setFeedback('已保存为综述素材')
    } catch (error) { setError((error as Error).message) }
  }

  function download(name: string, text: string, type: string) {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function downloadPage() {
    if (!result) return
    download(`k04-page-${page}.md`, result.markdown || result.text, 'text/markdown')
  }

  function exportReport() {
    if (!report) return
    download(`k04-report-${selected}.json`, JSON.stringify(report, null, 2), 'application/json')
  }

  function gotoPage(value: number) { setPage(value); setTab('fulltext') }

  async function verifyEvidence() {
    const reportId = report?.report_id
    if (!reportId) { setError('请先完成 AI 精读'); return }
    setReportBusy(true)
    setError('')
    try {
      const data = await api.verifyEvidence(reportId)
      setReport(data.report)
      setFeedback('证据核验已更新')
    } catch (error) { setError((error as Error).message) }
    finally { setReportBusy(false) }
  }

  async function reviewEvidence(index: number, status: string) {
    const reportId = report?.report_id
    if (!reportId) return
    try {
      const data = await api.reviewEvidence(reportId, index, status)
      setReport(data.report)
    } catch (error) { setError((error as Error).message) }
  }

  const verification: any[] = report?.verification?.items || []
  const statusLabel = report ? '已完成' : reportBusy ? '分析中' : '未开始'

  return <section className="research-page">
    <div>
      <h1>文献解读</h1>
      <p className="muted">科研报告 · 性能数据 · 原文证据 · AI 生成与归纳均须人工核验</p>
    </div>

    <div className="panel research-stack">
      <label>选择已导入的 PDF
        <select value={selected} disabled={!docParam || searching} onChange={event => {
          const value = event.target.value
          if (value === IMPORT_OPTION) { navigate('/papers'); return }
          setSelected(value); setPage(1); setBusy(false); setMatches(null)
          setSearchError(''); setPreview(false); setTab('synthesis')
        }}>
          {currentDoc
            ? <>
              <option value={currentDoc.id}>{currentDoc.title}</option>
              <option value={IMPORT_OPTION}>+ 前往文献导入</option>
            </>
            : <option value="">{issue ? '文献不可用' : docParam ? '载入中…' : '暂无选中文献'}</option>}
        </select>
      </label>
      {docParam
        ? <p className="small muted">
          当前为选中文献，如需更换其他文献，请先在我的文献页重新选择；新增文献可点击下方「+ 前往文献导入」。
        </p>
        : <>
          <p className="small muted">暂无选中文献，请先在我的文献页选择文献。</p>
          <p className="small muted"><Link to="/papers">+ 前往文献导入</Link></p>
        </>}
      <label><input type="checkbox" checked={authorized} onChange={event => {
        const next = event.target.checked
        setAuthorized(next)
        localStorage.setItem('k04-interpret-authorized', next ? '1' : '0')
        // 入口自动触发时若还缺授权，这里勾选后立即补跑一次解读
        if (next && pendingRun.current) {
          pendingRun.current = ''
          setAutoNotice('')
          void runInterpret(false, true)
        }
      }} />
        我已确认有权将 PDF 全文发送至 DeepSeek 进行分析</label>
      <label>关注问题
        <input value={focus} maxLength={300} onChange={event => setFocus(event.target.value)}
          placeholder="可选：本次重点关注的问题" />
      </label>
      <div className="row">
        <button className="primary" disabled={!selected || reportBusy}
          onClick={() => void runInterpret(false)}>
          {reportBusy ? '分析中…' : report ? '查看缓存报告' : '开始智能分析'}
        </button>
        <button disabled={!selected || reportBusy} onClick={() => void runInterpret(true)}>重新分析</button>
        <button disabled={!selected || busy} onClick={() => void runTopics()}>
          {busy ? '分析中…' : '主题分析'}
        </button>
      </div>
      {budget && <p className="small muted">预算余额 {budget.remaining_cny} 元 · 已用 {budget.used_percent}%</p>}
      {(error || issue || feedback) && <p role={feedback && !error && !issue ? 'status' : 'alert'}>
        {error || issue || feedback}
      </p>}
      {autoNotice && <p role="status" className="small">{autoNotice}</p>}
    </div>

    <div className="metric-grid four">
      <div className="metric"><strong>{count || report?.page_count || 0}</strong><span className="metric-label">PDF 页数</span></div>
      <div className="metric"><strong>{statusLabel}</strong><span className="metric-label">分析状态</span></div>
      <div className="metric"><strong>{evidence.length}</strong><span className="metric-label">原文证据</span></div>
      <div className="metric"><strong className="small">{report?.model || '—'}</strong><span className="metric-label">使用模型</span></div>
    </div>

    {report && <div className="panel research-stack research-meta">
      <h2>{currentDoc?.title || report.file_name || '文献信息'}</h2>
      <p className="muted">
        {currentDoc ? [
          currentDoc.authors?.join('、'), currentDoc.journal, currentDoc.year,
          currentDoc.doi ? `DOI：${currentDoc.doi}` : '',
        ].filter(Boolean).join(' · ') : report.file_name}
      </p>
    </div>}

    <Tabs tabs={PDF_TABS} value={tab} onChange={setTab} />

    {!report && tab !== 'fulltext' && tab !== 'topics' && tab !== 'graph' && <p className="muted">
      尚无科研报告，请先在上方完成智能分析。
    </p>}

    {report && tab === 'synthesis' && <div className="panel research-stack">
      <FieldBlock label="全文归纳 · 研究概述" text={report.fields?.overview} />
      <FieldBlock label="全文归纳 · 研究目标" text={report.fields?.objective} />
      <p className="muted small">来源：AI 全文归纳 · 证据编号以「原文证据」页为准。</p>
    </div>}

    {report && tab === 'materials' && <div className="panel research-stack">
      <FieldBlock label="材料体系" text={report.fields?.materials} />
      <FieldBlock label="实验方法" text={report.fields?.methods} />
    </div>}

    {report && tab === 'performance' && <div className="panel research-stack">
      <FieldBlock label="性能结果" text={report.fields?.results} />
      <h3>性能数据原文摘录</h3>
      <EvidenceTable items={evidence.filter((item: any) => item.field === 'results')}
        onPage={gotoPage} />
      <p className="muted small">仅等价展示原文数值；实验条件不同的数据不直接排名，须人工核验。</p>
    </div>}

    {report && tab === 'mechanism' && <div className="panel research-stack">
      <FieldBlock label="研究结论（机理与创新）" text={report.fields?.conclusion} />
    </div>}

    {report && tab === 'outlook' && <div className="panel research-stack">
      <FieldBlock label="研究局限" text={report.fields?.limitations} />
      <FieldBlock label="未来方向" text={report.fields?.future_work} />
    </div>}

    {report && tab === 'evidence' && <div className="panel research-stack">
      <h2>原文证据</h2>
      {evidence.length > 0 ? <>
        <label>选择原文摘录
          <select value={evidencePick} onChange={event => setEvidencePick(Number(event.target.value))}>
            {evidence.map((item: any, index: number) =>
              <option key={index} value={index}>{fieldLabel(item.field || '')} · 第 {item.page} 页 · 摘录 {index + 1}</option>)}
          </select>
        </label>
        {evidence[evidencePick] && <blockquote>
          <p>第 {evidence[evidencePick].page} 页：{evidence[evidencePick].quote}</p>
          <button onClick={() => gotoPage(Number(evidence[evidencePick].page) || 1)}>查看本页原文解析</button>
          <a href={`${api.paperPdfUrl(encodeURIComponent(selected))}#page=${evidence[evidencePick].page}`}
            target="_blank" rel="noreferrer">打开 PDF 原文</a>
        </blockquote>}
      </> : <p className="muted">报告未提取到原文证据。</p>}
      <h3>全文检索</h3>
      <form className="row" onSubmit={event => { event.preventDefault(); void search() }}>
        <input aria-label="搜索 PDF 原文" value={query} maxLength={250} onChange={event => setQuery(event.target.value)} />
        <button disabled={!query.trim() || searching || !selected}>{searching ? '搜索中…' : '搜索原文'}</button>
      </form>
      {searchError && <p role="alert">{searchError}</p>}
      {matches?.map(match => <button key={match.page} onClick={() => gotoPage(match.page)}>
        第 {match.page} 页 · {match.text}
      </button>)}
      {matches?.length === 0 && <p>没有匹配的原文。</p>}
    </div>}

    {report && tab === 'download' && <div className="panel research-stack">
      <h2>报告下载</h2>
      <div className="row">
        <button onClick={() => download(`${selected}_analysis.json`, JSON.stringify(report, null, 2), 'application/json')}>
          下载完整 JSON
        </button>
        <button onClick={() => download(`${selected}_analysis.md`, reportMarkdown(report), 'text/markdown')}>
          下载 Markdown 报告
        </button>
        <button disabled={!report} onClick={() => void saveReport()}>保存知识卡片</button>
        <button disabled={!report} onClick={() => void saveReportAsMaterial()}>存为综述素材</button>
      </div>
      <p className="muted small">导出内容可能受版权或保密约束，请仅作授权范围内的科研使用。</p>
    </div>}

    {report && tab === 'review' && <div className="panel research-stack">
      <h2>原文证据核验中心</h2>
      <div className="row"><button disabled={reportBusy} onClick={() => void verifyEvidence()}>
        {reportBusy ? '核验中…' : '一键自动核验（免费）'}
      </button></div>
      {verification.length > 0 ? <>
        <p className="muted small">文本定位不代表科研结论正确；高亮仅为候选位置，须人工确认。</p>
        {verification.map((item: any, index: number) => <article className="panel" key={index}>
          <p><span className="badge">{item.auto_status}</span> · 相似度 {item.score} · 第 {item.page} 页</p>
          <blockquote>{item.quote}</blockquote>
          <p className="small muted">人工复核：{item.manual_status || 'pending'}{item.manual_note ? ` · ${item.manual_note}` : ''}</p>
          <div className="row">
            <button onClick={() => void reviewEvidence(index, 'confirmed')}>确认</button>
            <button onClick={() => void reviewEvidence(index, 'rejected')}>驳回</button>
            <button onClick={() => void reviewEvidence(index, 'uncertain')}>暂不确定</button>
            <button onClick={() => gotoPage(Number(item.page) || 1)}>查看原文</button>
          </div>
        </article>)}
      </> : <p className="muted">尚未核验，请点击「一键自动核验」。</p>}
    </div>}

    {tab === 'fulltext' && <>
      {count > 0 && <div className="row">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
        <span>第 {page} / {count} 页 · 可提取文本 {readable} 页</span>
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

    {tab === 'topics' && <div className="panel research-stack">
      <h2>主题分析</h2>
      {topics?.topics?.map((topic: any) => <article className="panel" key={topic.id}>
        <h3>{topic.label}</h3>
        <p>覆盖 {topic.count} 篇 · {topic.keywords?.join('、') || '无关键词'}</p>
      </article>)}
      {!topics && <p className="muted">点击上方「主题分析」生成结果。</p>}
    </div>}

    {tab === 'graph' && <div className="panel research-stack">
      <h2>关键词知识图谱</h2>
      <p className="muted small">
        统计本篇文献 PDF 原文与精读条目中的高频术语，并列出在同一句或同一段中共现的关键词对。
        只读本地文本，不调用大模型；词频与共现只反映文本出现情况，不代表因果或已验证结论。
      </p>
      <LiteratureGraph docIds={selected ? [selected] : []} title="单篇关键词图谱" />
    </div>}
  </section>
}

type CompareTab = 'content' | 'performance' | 'conditions' | 'evidence' | 'export' | 'graph'
type CompareGroup = 'research' | 'performance' | 'conditions' | 'evidence'

const COMPARE_TABS: { key: CompareTab; label: string }[] = [
  { key: 'content', label: '科研内容' },
  { key: 'performance', label: '性能对比' },
  { key: 'conditions', label: '实验条件' },
  { key: 'evidence', label: '原文证据' },
  { key: 'export', label: '结果导出' },
  { key: 'graph', label: '知识图谱' },
]

function rowsOf(comparison: any, group: CompareGroup): any[] {
  return comparison?.comparison_matrix?.[group] || []
}
function itemsOf(comparison: any, group: CompareGroup): any[] {
  return rowsOf(comparison, group).flatMap((row: any) =>
    (row.items || []).map((item: any) => ({ ...item, doc_id: row.doc_id, paper_id: row.paper_id })))
}
function pageList(item: any): string {
  const pages = (item.evidence || []).map((e: any) => Number(e.page)).filter((p: number) => p > 0)
  return pages.length ? [...new Set(pages)].join('、') : '—'
}
function csvEscape(value: any) { return `"${String(value ?? '').replace(/"/g, '""')}"` }

export function LiteratureAnalysis() {
  const { docs, issue } = useLibraryDocuments()
  const [params] = useSearchParams()
  /** 入口带进来的文献：页面上再次点别的入口时也跟着切换 */
  const docKey = params.getAll('doc').join(',')
  const [ids, setIds] = useState<string[]>(() => [...new Set(params.getAll('doc'))].slice(0, 10))
  /** 入口按钮带的自动触发编号：带上就自动生成一次对比 */
  const run = params.get('run') || ''
  const autoRan = useRef('')
  const [comparison, setComparison] = useState<any>(null)
  const [tab, setTab] = useState<CompareTab>('content')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [status, setStatus] = useState('')
  const [contentField, setContentField] = useState('')
  const [contentItem, setContentItem] = useState(0)
  const [perfQuery, setPerfQuery] = useState('')
  const [evidencePaper, setEvidencePaper] = useState('')
  const [evidenceField, setEvidenceField] = useState('')
  const [evidenceQuery, setEvidenceQuery] = useState('')
  const [evidencePick, setEvidencePick] = useState(0)

  function currentReportId(): string {
    return comparison?.papers?.find((paper: any) => paper.report_id)?.report_id || ''
  }

  async function analyze(docList?: string[]) {
    const target = docList && docList.length ? docList : ids
    if (target.length < 2) { setError('请至少选择 2 篇文献再生成对比'); return }
    setBusy(true)
    setError('')
    setStatus('')
    setComparison(null)
    try {
      setComparison(await api.compareReports(target, 'research'))
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // 入口按钮带 run 编号进入本页时自动生成对比；按编号去重，开发模式的双次执行只跑一次
  useEffect(() => {
    if (!run || autoRan.current === run) return
    autoRan.current = run
    void analyze(docKey ? [...new Set(docKey.split(','))].slice(0, 10) : undefined)
  }, [run, docKey])

  // 入口带进来的文献变化时跟着切换
  useEffect(() => {
    if (!docKey) return
    const next = [...new Set(docKey.split(','))].slice(0, 10)
    if (next.join(',') !== ids.join(',')) setIds(next)
  }, [docKey])

  async function verifyEvidence() {
    const reportId = currentReportId()
    if (!reportId) { setError('请先在文献解读中完成至少一篇 AI 精读'); return }
    setVerifying(true)
    setError('')
    try {
      const data = await api.verifyEvidence(reportId)
      setComparison((current: any) => ({ ...current, verification: data.report.verification }))
    } catch (error) { setError((error as Error).message) }
    finally { setVerifying(false) }
  }

  async function reviewEvidence(index: number, reviewStatus: string) {
    const reportId = currentReportId()
    if (!reportId) return
    try {
      const data = await api.reviewEvidence(reportId, index, reviewStatus)
      setComparison((current: any) => ({ ...current, verification: data.report.verification }))
    } catch (error) { setError((error as Error).message) }
  }

  function download(name: string, text: string, type: string) {
    const url = URL.createObjectURL(new Blob([text], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function tableCsv(headers: string[], rows: string[][]): string {
    return [headers, ...rows].map(row => row.map(csvEscape).join(',')).join('\n')
  }

  function paperTitle(docId: string): string {
    return comparison?.papers?.find((paper: any) => paper.doc_id === docId)?.title || docId
  }

  function openPdf(docId: string, page: number) {
    if (!page) return
    window.open(`${api.paperPdfUrl(encodeURIComponent(docId))}#page=${page}`, '_blank', 'noopener,noreferrer')
  }

  async function saveComparisonAsMaterial() {
    if (!comparison) return
    const lines: string[] = ['# 文献对比']
    for (const group of ['research', 'performance', 'conditions'] as CompareGroup[]) {
      lines.push(`## ${group === 'research' ? '科研内容' : group === 'performance' ? '性能对比' : '实验条件'}`)
      for (const item of itemsOf(comparison, group)) {
        lines.push(`- ${paperTitle(item.doc_id)} · ${item.label || fieldLabel(item.field)}：${item.content ?? ''}`)
      }
      lines.push('')
    }
    try {
      await api.knowledgeToMaterial({
        title: `文献对比 · ${ids.length} 篇`, body: lines.join('\n'), doc_ids: ids, item_ids: [],
      })
      setStatus('对比结果已存为综述素材')
    } catch (error) { setError((error as Error).message) }
  }

  const papers: any[] = comparison?.papers || []
  const fieldOptions = (['research', 'performance', 'conditions'] as CompareGroup[])
    .flatMap(group => itemsOf(comparison, group).map((item: any) => ({
      field: item.field, label: item.label || fieldLabel(item.field), group,
    })))
    .filter((option, index, all) => all.findIndex(value => value.field === option.field) === index)
  const activeOption = fieldOptions.find(option => option.field === contentField) || fieldOptions[0]
  const activeField = activeOption?.field || ''
  const contentRows = activeOption ? itemsOf(comparison, activeOption.group).filter((item: any) => item.field === activeField) : []
  const performanceRows = itemsOf(comparison, 'performance')
  const filteredPerformance = performanceRows.filter((item: any) =>
    !perfQuery.trim() || `${item.content} ${paperTitle(item.doc_id)}`.toLowerCase().includes(perfQuery.trim().toLowerCase()))
  const conditionRows = itemsOf(comparison, 'conditions')
  const conditionWarnings = (comparison?.quality_warnings || []) as string[]
  const allEvidence = itemsOf(comparison, 'evidence').map((item: any, index: number) => ({ ...item, key: index }))
  const evidenceFields = [...new Set(allEvidence.map((item: any) => item.field))]
  const filteredEvidence = allEvidence.filter((item: any) =>
    (!evidencePaper || item.doc_id === evidencePaper) &&
    (!evidenceField || item.field === evidenceField) &&
    (!evidenceQuery.trim() || `${item.quote || ''}`.toLowerCase().includes(evidenceQuery.trim().toLowerCase())))
  const pickedEvidence = filteredEvidence[evidencePick] || filteredEvidence[0]
  const verification: any[] = comparison?.verification?.items || []

  return <section className="research-page">
    <div>
      <h1>文献对比</h1>
      <p className="muted">选择已完成并入库的科研报告，比较材料体系、实验方法、性能与原文证据。</p>
    </div>

    <div className="panel research-stack">
      <PaperPicker docs={docs} ids={ids} setIds={setIds} limit={10} />
      <div className="row">
        <button className="primary" disabled={busy || ids.length < 2} onClick={() => void analyze()}>
          {busy ? '对比中…' : '生成 / 刷新文献对比'}
        </button>
        <AnalysisActionButton action="gaps" docIds={ids} variant="compact" />
      </div>
      {(error || issue) && <p role="alert">{error || issue}</p>}
      {status && <p role="status">{status}</p>}
    </div>

    {comparison && <>
      <div className="metric-grid four">
        <div className="metric"><strong>{comparison.paper_count}</strong><span className="metric-label">对比论文</span></div>
        <div className="metric"><strong>{performanceRows.length}</strong><span className="metric-label">性能记录</span></div>
        <div className="metric"><strong>{comparison.normalization?.converted_count || 0}</strong><span className="metric-label">已规范化 / 换算</span></div>
        <div className="metric"><strong>{allEvidence.length}</strong><span className="metric-label">全字段原文引用</span></div>
      </div>

      <details className="panel" open>
        <summary>所选论文及 DOI</summary>
        <div className="table-scroll"><table>
          <thead><tr><th>编号</th><th>论文标题</th><th>DOI</th><th>科研报告</th></tr></thead>
          <tbody>{papers.map((paper: any) => <tr key={paper.doc_id}>
            <td>{paper.paper_id || paper.doc_id}</td>
            <td>{paper.title}</td>
            <td>{paper.doi || '未提供'}</td>
            <td>{paper.has_report ? `R${paper.report_id}` : '未分析'}</td>
          </tr>)}</tbody>
        </table></div>
      </details>

      {conditionWarnings.map((warning, index) => <p role="status" key={index}>{warning}</p>)}

      <Tabs tabs={COMPARE_TABS} value={tab} onChange={setTab} />

      {tab === 'content' && <div className="panel research-stack">
        <h2>科研字段对比</h2>
        {fieldOptions.length ? <>
          <label>选择对比维度
            <select value={activeField} onChange={event => { setContentField(event.target.value); setContentItem(0) }}>
              {fieldOptions.map(option => <option key={option.field} value={option.field}>{option.label}</option>)}
            </select>
          </label>
          <div className="table-scroll"><table>
            <thead><tr><th>论文</th><th>提取条目数</th><th>科研内容</th></tr></thead>
            <tbody>{[...new Set(contentRows.map((item: any) => item.doc_id))].map((docId: string) => {
              const items = contentRows.filter((item: any) => item.doc_id === docId)
              return <tr key={docId}>
                <td>{paperTitle(docId)}</td>
                <td>{items.length}</td>
                <td>{items.map((item: any) => item.content).join('\n\n') || '未提取（不代表原文没有）'}</td>
              </tr>
            })}</tbody>
          </table></div>
          <details><summary>查看逐条科研记录与证据编号</summary>
            <div className="table-scroll"><table>
              <thead><tr><th>论文</th><th>条目</th><th>内容</th><th>PDF 页码</th></tr></thead>
              <tbody>{contentRows.map((item: any, index: number) => <tr key={index}>
                <td>{paperTitle(item.doc_id)}</td>
                <td>{index + 1}</td>
                <td>{item.content}</td>
                <td>{pageList(item)}</td>
              </tr>)}</tbody>
            </table></div>
          </details>
          {contentRows.length > 0 && <>
            <label>展开某一条科研记录
              <select value={contentItem} onChange={event => setContentItem(Number(event.target.value))}>
                {contentRows.map((item: any, index: number) =>
                  <option key={index} value={index}>
                    {paperTitle(item.doc_id)} · 条目 {index + 1} · {String(item.content).slice(0, 60)}
                  </option>)}
              </select>
            </label>
            {contentRows[contentItem] && <div className="panel research-stack">
              <p>{contentRows[contentItem].content}</p>
              <EvidenceTable items={contentRows[contentItem].evidence || []}
                onPage={value => openPdf(contentRows[contentItem].doc_id, value)} />
            </div>}
          </>}
        </> : <p className="muted">所选论文尚未提取到可对比的科研字段。</p>}
        <h2>已有单篇 AI 全文归纳</h2>
        {papers.filter((paper: any) => paper.has_report).map((paper: any) => {
          const modules = itemsOf(comparison, 'research').filter((item: any) => item.doc_id === paper.doc_id)
          return <details key={paper.doc_id} className="panel">
            <summary>{paper.paper_id || paper.doc_id} · {paper.title}</summary>
            {modules.length ? modules.map((item: any, index: number) => <div key={index} className="field-block">
              <h3>{item.label || fieldLabel(item.field)}</h3>
              <p className="report-text">{item.content || '未提供'}</p>
              <p className="muted small">来源：{paper.model || 'AI 归纳'}</p>
            </div>) : <p className="muted">该文献未提取归纳模块。</p>}
          </details>
        })}
      </div>}

      {tab === 'performance' && <div className="panel research-stack">
        <h2>性能指标与归一化</h2>
        <p className="muted small">引擎：{comparison.normalization?.engine || '—'} · 已换算 {comparison.normalization?.converted_count || 0} 处 ·
          白名单指标 {comparison.normalization?.metric_count || 0} 项 / 单位 {comparison.normalization?.unit_count || 0} 个。</p>
        <form className="row" onSubmit={event => event.preventDefault()}>
          <input aria-label="搜索性能记录" placeholder="搜索样品、指标或实验条件" value={perfQuery}
            onChange={event => setPerfQuery(event.target.value)} />
          <button type="button" disabled={!filteredPerformance.length}
            onClick={() => download('comparison_performance.csv',
              tableCsv(['论文', '指标', '归一化内容', 'PDF页码'], filteredPerformance.map((item: any) =>
                [paperTitle(item.doc_id), item.label || fieldLabel(item.field), item.content, pageList(item)])), 'text/csv')}>
            下载当前筛选性能 CSV
          </button>
        </form>
        <p className="muted small">显示 {filteredPerformance.length} / {performanceRows.length} 条。区间、缺失值与未知指标保留原文，不补零。</p>
        <div className="table-scroll"><table>
          <thead><tr><th>论文</th><th>指标</th><th>归一化内容</th><th>PDF 页码</th></tr></thead>
          <tbody>{filteredPerformance.map((item: any, index: number) => <tr key={index}>
            <td>{paperTitle(item.doc_id)}</td>
            <td>{item.label || fieldLabel(item.field)}</td>
            <td>{item.content}</td>
            <td>{pageList(item)}</td>
          </tr>)}</tbody>
        </table></div>
      </div>}

      {tab === 'conditions' && <div className="panel research-stack">
        <h2>实验条件可比性</h2>
        <p role="status">同指标、同量纲只是进入比较的必要条件；没有自动排名，也不推断不同发电机理或测试方法等效。</p>
        <button type="button" disabled={!conditionRows.length}
          onClick={() => download('comparison_conditions.csv',
            tableCsv(['论文', '维度', '内容', 'PDF页码'], conditionRows.map((item: any) =>
              [paperTitle(item.doc_id), item.label || fieldLabel(item.field), item.content, pageList(item)])), 'text/csv')}>
          下载实验条件 CSV
        </button>
        <div className="table-scroll"><table>
          <thead><tr><th>论文</th><th>维度</th><th>内容</th><th>PDF 页码</th></tr></thead>
          <tbody>{conditionRows.map((item: any, index: number) => <tr key={index}>
            <td>{paperTitle(item.doc_id)}</td>
            <td>{item.label || fieldLabel(item.field)}</td>
            <td>{item.content}</td>
            <td>{pageList(item)}</td>
          </tr>)}</tbody>
        </table></div>
      </div>}

      {tab === 'evidence' && <div className="panel research-stack">
        <h2>跨文献证据查询</h2>
        <div className="row">
          <label>来源论文
            <select value={evidencePaper} onChange={event => { setEvidencePaper(event.target.value); setEvidencePick(0) }}>
              <option value="">全部</option>
              {papers.map((paper: any) => <option key={paper.doc_id} value={paper.doc_id}>{paperTitle(paper.doc_id)}</option>)}
            </select>
          </label>
          <label>科研类别
            <select value={evidenceField} onChange={event => { setEvidenceField(event.target.value); setEvidencePick(0) }}>
              <option value="">全部</option>
              {evidenceFields.map((field: string) => <option key={field} value={field}>{fieldLabel(field)}</option>)}
            </select>
          </label>
        </div>
        <form className="row" onSubmit={event => event.preventDefault()}>
          <input aria-label="搜索原文或提取内容" placeholder="搜索原文摘录" value={evidenceQuery}
            onChange={event => { setEvidenceQuery(event.target.value); setEvidencePick(0) }} />
        </form>
        <p className="muted small">匹配 {filteredEvidence.length} 条原文引用。</p>
        {pickedEvidence && <blockquote>
          <p>{pickedEvidence.quote}</p>
          <p className="small muted">{paperTitle(pickedEvidence.doc_id)} · {fieldLabel(pickedEvidence.field)} · 第 {pickedEvidence.page} 页</p>
          <button onClick={() => openPdf(pickedEvidence.doc_id, Number(pickedEvidence.page) || 1)}>预览此页原文</button>
        </blockquote>}
        <h2>单篇证据核验</h2>
        <button disabled={verifying || !currentReportId()} onClick={() => void verifyEvidence()}>
          {verifying ? '核验中…' : '核验原文证据'}
        </button>
        {verification.map((item: any, index: number) => <article className="panel" key={index}>
          <p><span className="badge">{item.auto_status}</span> · 相似度 {item.score} · 第 {item.page} 页</p>
          <blockquote>{item.quote}</blockquote>
          <p className="small muted">人工复核：{item.manual_status || 'pending'}</p>
          <div className="row">
            <button onClick={() => void reviewEvidence(index, 'confirmed')}>人工确认</button>
            <button onClick={() => void reviewEvidence(index, 'rejected')}>驳回</button>
            <button onClick={() => void reviewEvidence(index, 'uncertain')}>暂不确定</button>
          </div>
        </article>)}
      </div>}

      {tab === 'export' && <div className="panel research-stack">
        <h2>导出本次完整对比</h2>
        <div className="row">
          <button className="primary" onClick={() => download(
            `literature_comparison_${comparison.comparison_id?.slice(0, 12) || 'result'}.json`,
            JSON.stringify(comparison, null, 2), 'application/json')}>下载完整对比 JSON</button>
          <button onClick={() => download('literature_performance.csv',
            tableCsv(['论文', '指标', '归一化内容', 'PDF页码'], performanceRows.map((item: any) =>
              [paperTitle(item.doc_id), item.label || fieldLabel(item.field), item.content, pageList(item)])), 'text/csv')}>
            下载全部性能 CSV</button>
          <button onClick={() => download('literature_conditions.csv',
            tableCsv(['论文', '维度', '内容', 'PDF页码'], conditionRows.map((item: any) =>
              [paperTitle(item.doc_id), item.label || fieldLabel(item.field), item.content, pageList(item)])), 'text/csv')}>
            下载实验条件 CSV</button>
          <button onClick={() => void saveComparisonAsMaterial()}>存为综述素材</button>
        </div>
        <p className="muted small">CSV 采用 UTF-8 编码；导出的论文内容可能受版权或保密约束，请仅作授权范围内的科研使用。下载不写入数据库。</p>
      </div>}

      {tab === 'graph' && <div className="panel research-stack">
        <h2>多文献关键词图谱</h2>
        <p className="muted small">
          统计所选 {ids.length} 篇文献 PDF 原文与精读条目中的高频术语，深色节点表示在多篇文献中共同出现，
          虚线表示两个词在同一句或同一段中共现。只读本地文本，不调用大模型；
          词频与共现只反映文本出现情况，不代表因果或已验证结论。
        </p>
        <LiteratureGraph docIds={ids} title="多文献关键词图谱" />
      </div>}
    </>}
  </section>
}
