import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, BookmarkPlus, ChevronDown, ChevronUp, ClipboardCopy, Download, ExternalLink,
  FileJson, FileText,
} from 'lucide-react'
import { api } from '../services/api'
import { AnalysisActionButton } from '../components/AnalysisActionButton'
import LiteratureGraph from '../components/analysis/LiteratureGraph'
import { SourceScope } from '../components/analysis/SourceScope'
import { readAnalysisReturn } from '../utils/analysisReturn'
import { useAnalysisScope } from '../utils/analysisScope'
import { InWorkflowContext, requestWorkflowSection } from '../utils/workflowNav'
import { readCompareResult, saveCompareResult } from '../utils/analysisResults'
import { admitSelection, exclusionSummary, isEligible } from '../utils/eligibility'
import type { Document, Paper } from '../types'
import type { PdfPage } from '../types/workspace'

export function useLibraryDocuments() {
  const [docs, setDocs] = useState<Document[]>([])
  const [issue, setIssue] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    api.documents().then(result => {
      if (!active) return
      setDocs(result)
      setIssue('')
    }).catch(error => { if (active) setIssue(error.message) })
      .finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [revision])
  /** 修正题名、补传 PDF 等操作后重新拉取文献库与最新资格 */
  const reload = useCallback(() => setRevision(value => value + 1), [])
  return { docs, issue, loaded, reload }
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
  | 'evidence' | 'download' | 'fulltext' | 'topics' | 'graph'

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
  { key: 'fulltext', label: '全文解析' },
  { key: 'topics', label: '主题分析' },
  { key: 'graph', label: '知识图谱' },
]

function reportMarkdown(report: any): string {
  if (!report) return ''
  const lines = ['# 单篇文献科研分析报告', '',
    'AI 分析结果仅供科研参考，正式引用时请以原始文献为准。', '',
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

  /** 原文证据的自动定位提示：只反映文本匹配情况，不代表结论正确。 */
  const verification: any[] = report?.verification?.items || []
  const statusLabel = report ? '已完成' : reportBusy ? '分析中' : '未开始'
  function evidenceStatus(item: any): string {
    if (item?.display_status) return item.display_status
    if (item?.source_available === false || report?.verification?.source_available === false) return '原文不可用'
    const map: Record<string, string> = {
      exact: '已定位原文', normalized: '已定位原文', similar: '可能匹配', not_found: '未定位原文',
    }
    return map[item?.auto_status] || '未定位原文'
  }

  return <section className="research-page">
    <div>
      <h1>文献解读</h1>
      <p className="muted">科研报告 · 性能数据 · 原文证据 · AI 分析结果仅供科研参考</p>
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
      <p className="muted small">仅等价展示原文数值；实验条件不同的数据不直接排名，请以原始文献为准。</p>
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
      <p className="muted small">
        生成报告后已自动定位原文位置；下列状态只表示文本匹配情况，不代表科研结论已被验证。
      </p>
      {evidence.length > 0 ? <>
        <label>选择原文摘录
          <select value={evidencePick} onChange={event => setEvidencePick(Number(event.target.value))}>
            {evidence.map((item: any, index: number) =>
              <option key={index} value={index}>
                {fieldLabel(item.field || '')} · 第 {item.page || '—'} 页 · 摘录 {index + 1}
                {verification[index] ? ` · ${evidenceStatus(verification[index])}` : ''}
              </option>)}
          </select>
        </label>
        {evidence[evidencePick] && <blockquote>
          <p className="small">
            <span className="badge">{verification[evidencePick] ? evidenceStatus(verification[evidencePick]) : '未定位原文'}</span>
            {' '}来源：{currentDoc?.title || report.file_name || '来源文献'}
            {currentDoc?.doi ? ` · DOI ${currentDoc.doi}` : ''}
          </p>
          <p>第 {evidence[evidencePick].page || '—'} 页：{evidence[evidencePick].quote}</p>
          <div className="row">
            {Number(evidence[evidencePick].page) > 0 &&
              <button onClick={() => gotoPage(Number(evidence[evidencePick].page))}>查看本页原文解析</button>}
            <a href={`${api.paperPdfUrl(encodeURIComponent(selected))}#page=${evidence[evidencePick].page || 1}`}
              target="_blank" rel="noreferrer">打开 PDF 原文</a>
          </div>
          {verification[evidencePick] &&
            <details className="small muted">
              <summary>定位详情</summary>
              匹配方式：{verification[evidencePick].auto_status || '—'} ·
              相似度 {verification[evidencePick].score ?? '—'}（仅为技术参考）
            </details>}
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

type CompareTab = 'content' | 'performance' | 'conditions' | 'evidence'
type CompareGroup = 'research' | 'performance' | 'conditions' | 'evidence'

/** 对比页保留四个文字页签；导出、复制、图谱等工具操作用图标按钮。 */
const COMPARE_TABS: { key: CompareTab; label: string }[] = [
  { key: 'content', label: '研究内容' },
  { key: 'performance', label: '性能指标' },
  { key: 'conditions', label: '实验条件' },
  { key: 'evidence', label: '原文证据' },
]

/** 每个页签对应后端的比较分组；表格行放比较维度，列放论文。 */
const TAB_GROUP: Record<CompareTab, CompareGroup> = {
  content: 'research', performance: 'performance', conditions: 'conditions', evidence: 'evidence',
}
const TAB_FIELDS: Record<'content' | 'performance' | 'conditions', string[]> = {
  content: ['overview', 'objective', 'conclusion'],
  performance: ['results'],
  conditions: ['materials', 'methods'],
}

const COMPARE_MIN = 2
const COMPARE_MAX = 10
/** 单元格正文超过这个长度先折叠，点展开图标才显示全文 */
const CELL_PREVIEW = 140

export function LiteratureAnalysis() {
  const { docs, issue, loaded: docsReady, reload } = useLibraryDocuments()
  const inWorkflow = useContext(InWorkflowContext)
  const navigate = useNavigate()
  /** 本次分析范围：与文献解读、研究空白分析共用同一批文献与顺序 */
  const [ids, setIds] = useAnalysisScope()
  /** 来源列表：默认只展示已选文献与数量，点「调整文献」才展开候选列表 */
  const [pickerOpen, setPickerOpen] = useState(false)
  const [comparison, setComparison] = useState<any>(() => readCompareResult()?.result ?? null)
  const [tab, setTab] = useState<CompareTab>('content')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  /** 已展开长说明的单元格 */
  const [expanded, setExpanded] = useState<string[]>([])

  /** 来源准入：只有题名可识别且可追溯到原文的文献才能进入对比 */
  const selection = useMemo(() => admitSelection(docs, ids, COMPARE_MIN), [docs, ids])
  const usableIds = docsReady ? selection.eligibleIds : ids
  const shortage = docsReady ? selection.shortage : Math.max(0, COMPARE_MIN - ids.length)

  const papers: any[] = useMemo(() => comparison?.papers || [], [comparison])
  const paperMap = useMemo(
    () => new Map<string, any>(papers.map(paper => [paper.doc_id, paper])), [papers])
  /** 旧批次回显校验：结果里的文献现在仍合格才带入矩阵、图谱与导出 */
  const validIds = useMemo(
    () => new Set(docs.filter(doc => isEligible(doc)).map(doc => doc.id)), [docs])
  const visiblePapers = useMemo(
    () => (docsReady ? papers.filter(paper => validIds.has(paper.doc_id)) : papers),
    [papers, docsReady, validIds])
  const stalePapers = useMemo(
    () => (docsReady ? papers.filter(paper => !validIds.has(paper.doc_id)) : []),
    [papers, docsReady, validIds])
  const visibleIds = visiblePapers.map(paper => paper.doc_id)

  /** 论文标题：只展示题录信息，不出现内部 id */
  function paperTitle(docId: string): string {
    return paperMap.get(docId)?.title || '未命名文献'
  }
  /** 公开编号（P001 这类），没有时留空 */
  function paperLabel(docId: string): string {
    return paperMap.get(docId)?.label || ''
  }
  /** 旧结果里标为「仅题录」的列（新结果不再包含仅题录文献，保留兼容旧存档） */
  function isBibliographic(docId: string): boolean {
    return paperMap.get(docId)?.source === 'bibliographic'
  }
  function matrixItem(docId: string, field: string): any {
    const rows = comparison?.comparison_matrix?.[TAB_GROUP[tab]] || []
    const row = rows.find((entry: any) => entry.doc_id === docId)
    return (row?.items || []).find((item: any) => item.field === field)
  }
  function evidenceItems(docId: string, field: string): any[] {
    const rows = comparison?.comparison_matrix?.evidence || []
    const row = rows.find((entry: any) => entry.doc_id === docId)
    return (row?.items || []).filter((item: any) => item.field === field)
  }
  /** 当前页签的行（比较维度） */
  const activeFields = useMemo(() => {
    if (tab !== 'evidence') return TAB_FIELDS[tab]
    const seen = new Set<string>()
    for (const row of comparison?.comparison_matrix?.evidence || []) {
      for (const item of row.items || []) if (item.field) seen.add(item.field)
    }
    const ordered = Object.keys(FIELD_LABELS).filter(key => seen.has(key))
    for (const key of seen) if (!ordered.includes(key)) ordered.push(key)
    return ordered
  }, [comparison, tab])
  /** 维度行的名称：优先用后端给的名称 */
  function fieldLabelOf(field: string): string {
    for (const paper of papers) {
      const item = matrixItem(paper.doc_id, field)
      if (item?.label) return item.label
    }
    return fieldLabel(field)
  }

  async function analyze() {
    const target = usableIds
    if (target.length < COMPARE_MIN) {
      setError(docsReady
        ? `可分析文献不足：${exclusionSummary(selection.excluded) || `还差 ${shortage} 篇`}。请调整来源文献后再生成对比。`
        : '请至少选择 2 篇文献再生成对比')
      return
    }
    if (target.length > COMPARE_MAX) { setError('一次最多对比 10 篇文献，请先减少勾选'); return }
    setBusy(true)
    setError('')
    setStatus('')
    setExpanded([])
    try {
      const result = await api.compareReports(target, 'research')
      setComparison(result)
      // 结果连同它自己的来源文献存档：只记实际进入对比的合格文献
      saveCompareResult(result.scope?.doc_ids || result.papers.map((paper: any) => paper.doc_id), result)
      // 生成后收起候选列表，首屏直接显示对比表
      setPickerOpen(false)
      const excluded = result.scope?.excluded || []
      const base = `已生成 ${result.paper_count} 篇文献的对比结果。`
      setStatus(excluded.length
        ? `${base}另有 ${exclusionSummary(excluded)}，未带入对比矩阵与导出。`
        : base)
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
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

  function csvEscape(value: any) { return `"${String(value ?? '').replace(/"/g, '""')}"` }

  /** 当前页签的表格内容：复制与导出都用它（只含仍合格的文献列） */
  function currentTable(): { header: string[]; rows: string[][] } {
    const header = ['比较维度', ...visiblePapers.map((paper: any) =>
      `${paperLabel(paper.doc_id) ? `${paperLabel(paper.doc_id)} ` : ''}${paper.title}`)]
    const rows = activeFields.map((field: string) => [
      fieldLabelOf(field),
      ...visiblePapers.map((paper: any) => {
        if (isBibliographic(paper.doc_id)) return '仅题录'
        if (tab === 'evidence') {
          const quotes = evidenceItems(paper.doc_id, field)
          return quotes.length
            ? quotes.map((item: any) => `第${item.page || '—'}页：${item.quote}`).join(' / ')
            : '未报告'
        }
        const item = matrixItem(paper.doc_id, field)
        if (!item || item.status !== 'reported') return '未报告'
        return String(item.content || '')
      }),
    ])
    return { header, rows }
  }

  /** 完整对比结果：旧结果里有失效文献时先剔除，再导出 */
  function exportPayload(): any {
    if (!comparison) return null
    if (!stalePapers.length) return comparison
    const keep = new Set(visibleIds)
    const matrix: Record<string, any[]> = {}
    for (const [name, rows] of Object.entries<any[]>(comparison.comparison_matrix || {})) {
      matrix[name] = (rows || []).filter((row: any) => keep.has(row.doc_id))
    }
    return {
      ...comparison,
      paper_count: visiblePapers.length,
      papers: visiblePapers,
      comparison_matrix: matrix,
      scope: {
        ...(comparison.scope || {}),
        doc_ids: visibleIds,
        excluded: stalePapers.map((paper: any) => ({
          doc_id: paper.doc_id, title: paper.title, label: '已失效',
          reasons: ['旧结果中的文献已失效或转为待补全'], next_actions: ['调整来源文献后重新生成对比'],
        })),
      },
    }
  }

  function downloadCurrentCsv() {
    const table = currentTable()
    const text = [table.header, ...table.rows]
      .map(row => row.map(csvEscape).join(',')).join('\n')
    download('literature_comparison.csv', text, 'text/csv')
  }

  async function copyCurrentTable() {
    const table = currentTable()
    const text = [table.header, ...table.rows].map(row => row.join('\t')).join('\n')
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const area = document.createElement('textarea')
        area.value = text
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        document.body.removeChild(area)
      }
      setStatus('已复制当前对比表。')
    } catch {
      setError('浏览器未授权剪贴板，请手动选中表格内容复制。')
    }
  }

  function openPdf(docId: string, page: number) {
    if (!page) return
    window.open(`${api.paperPdfUrl(encodeURIComponent(docId))}#page=${page}`, '_blank', 'noopener,noreferrer')
  }

  async function saveComparisonAsMaterial() {
    if (!comparison || visiblePapers.length < COMPARE_MIN) return
    const table = currentTable()
    const lines: string[] = ['# 文献对比', '', table.header.join(' | ')]
    for (const row of table.rows) lines.push(row.join(' | '))
    try {
      await api.knowledgeToMaterial({
        title: `文献对比 · ${visiblePapers.length} 篇`, body: lines.join('\n'),
        doc_ids: visibleIds, item_ids: [],
      })
      setStatus('对比结果已存为综述素材')
    } catch (error) { setError((error as Error).message) }
  }

  /** 长说明按需展开：只保留折叠后的前段，展开后显示全文 */
  function renderTextCell(paper: any, field: string) {
    if (isBibliographic(paper.doc_id)) {
      return <span className="compare-flag is-bibliographic">仅题录</span>
    }
    const item = matrixItem(paper.doc_id, field)
    if (!item || item.status !== 'reported' || !String(item.content || '').trim()) {
      return <span className="compare-flag is-unreported">未报告</span>
    }
    const text = String(item.content)
    const key = `${tab}:${field}:${paper.doc_id}`
    const isOpen = expanded.includes(key)
    const evidence: any[] = item.evidence || []
    return <>
      <p className="compare-cell-text">
        {text.length > CELL_PREVIEW && !isOpen ? `${text.slice(0, CELL_PREVIEW)}…` : text}
      </p>
      <div className="compare-cell-foot">
        {text.length > CELL_PREVIEW && <button type="button" className="icon-btn"
          data-tip={isOpen ? '收起说明' : '展开说明'} title={isOpen ? '收起说明' : '展开说明'}
          aria-label={isOpen ? '收起说明' : '展开说明'} aria-expanded={isOpen}
          onClick={() => setExpanded(list => (isOpen
            ? list.filter(value => value !== key)
            : [...list, key]))}>
          {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>}
        {evidence.map((entry: any, index: number) => <button key={index} type="button" className="icon-btn"
          data-tip={`打开原文第 ${entry.page || '—'} 页`} title={`打开原文第 ${entry.page || '—'} 页`}
          aria-label={`打开原文第 ${entry.page || '—'} 页`}
          onClick={() => openPdf(paper.doc_id, Number(entry.page) || 1)}>
          <FileText size={13} />
        </button>)}
      </div>
    </>
  }

  /** 原文证据页签：每个维度一行，格子里是可追溯的原文摘录 */
  function renderEvidenceCell(paper: any, field: string) {
    if (isBibliographic(paper.doc_id)) {
      return <span className="compare-flag is-bibliographic">仅题录</span>
    }
    const quotes = evidenceItems(paper.doc_id, field)
    if (!quotes.length) return <span className="compare-flag is-unreported">未报告</span>
    return <ul className="compare-quotes">
      {quotes.map((item: any, index: number) => <li key={index}>
        <p>{item.quote}</p>
        <div className="compare-cell-foot">
          <span className="small muted">第 {item.page || '—'} 页</span>
          <button type="button" className="icon-btn" data-tip={`打开原文第 ${item.page || '—'} 页`}
            title={`打开原文第 ${item.page || '—'} 页`} aria-label={`打开原文第 ${item.page || '—'} 页`}
            onClick={() => openPdf(paper.doc_id, Number(item.page) || 1)}>
            <ExternalLink size={13} />
          </button>
        </div>
      </li>)}
    </ul>
  }

  const performanceRows = (comparison?.comparison_matrix?.performance || [])
    .filter((row: any) => visibleIds.includes(row.doc_id))
    .flatMap((row: any) => row.items || [])
  const allEvidence = (comparison?.comparison_matrix?.evidence || [])
    .filter((row: any) => visibleIds.includes(row.doc_id))
    .flatMap((row: any) => row.items || [])
  const conditionWarnings = (comparison?.quality_warnings || []) as string[]
  const hasVisibleResult = Boolean(comparison) && visiblePapers.length >= COMPARE_MIN
  /** 结果的来源与当前选择一致：说明这份结果就是现在这批可分析文献生成的 */
  const sameScope = stalePapers.length === 0 && visibleIds.join(',') === usableIds.join(',')

  return <section className="research-page compare-page">
    <div className="compare-head">
      <div>
        <h1>文献对比</h1>
        <p className="muted">行是比较维度，列是论文；只依据已完成的精读与解析结果，请以原始文献为准。</p>
      </div>
      <button type="button" className="icon-btn" data-tip="返回来源页" aria-label="返回来源页"
        title="返回来源页" onClick={() => {
          if (inWorkflow) { requestWorkflowSection('manage'); return }
          navigate(readAnalysisReturn()?.path || '/papers/manage')
        }}>
        <ArrowLeft size={15} />
      </button>
    </div>

    <SourceScope docs={docs} ids={ids} setIds={setIds} limit={COMPARE_MAX}
      open={pickerOpen} onToggle={setPickerOpen} minimum={COMPARE_MIN} title="确认本批文献"
      onDocsChanged={reload} docsLoaded={docsReady}
      actions={<>
        <button className="primary" disabled={busy || shortage > 0} onClick={() => void analyze()}
          title={shortage > 0 ? `还差 ${shortage} 篇可分析文献` : undefined}>
          {busy ? '对比中…' : comparison ? '更新对比' : '开始对比'}
        </button>
        <AnalysisActionButton action="gaps" docIds={usableIds} variant="compact"
          disabled={docsReady && usableIds.length < 2}
          disabledTip={`研究空白分析至少需要 2 篇可分析文献，还差 ${Math.max(0, 2 - usableIds.length)} 篇`} />
      </>} />

    {(error || issue) && <p role="alert">{error || issue}</p>}
    {status && <p role="status">{status}</p>}

    {comparison && stalePapers.length > 0 && <p role="alert" className="small compare-stale">
      上次对比结果中有 {stalePapers.length} 篇文献已失效或转为待补全（
      {stalePapers.map((paper: any) => `${paperLabel(paper.doc_id) ? `${paperLabel(paper.doc_id)} ` : ''}${paper.title || paper.doc_id}`).join('、')}
      ），已从对比矩阵、关键词图谱、导出与复制中移除；请调整来源文献后点「更新对比」重新生成。
    </p>}

    {comparison && visiblePapers.length < COMPARE_MIN && <div className="empty">
      上次对比结果中可继续使用的文献不足 2 篇；请调整来源文献后重新生成对比。
    </div>}

    {hasVisibleResult && <>
      <p className="small muted compare-stats">
        {sameScope ? '本次对比基于' : '上次对比结果基于'} {visiblePapers.length} 篇文献 ·
        性能记录 {performanceRows.length} 条 ·
        单位换算 {comparison.normalization?.converted_count || 0} 处 ·
        原文引用 {allEvidence.length} 条 · 质量提示 {conditionWarnings.length} 条
      </p>
      {!sameScope && <p className="small muted">
        当前选择的可分析文献为 {usableIds.length} 篇，与结果来源不同，点「更新对比」按现在的选择重新生成；下方仍是上次结果的 {visiblePapers.length} 篇。
      </p>}

      <section className="compare-section" aria-labelledby="compare-graph-title">
        <div className="compare-section-head">
          <h2 id="compare-graph-title">主题关系图谱</h2>
          <p className="small muted">
            与下方对比矩阵使用同一批已确认的 {visibleIds.length} 篇文献：统计各篇 PDF 原文、精读条目与题录摘要中的高频概念，
            默认显示中文概念名并合并中英文同义词，过滤无主题意义的泛词，保留化学式与规范缩写，原文术语列在节点详情中。
            颜色区分主题簇，方形为文献、圆点为概念；共现或共享文献越多，布局越近、连线越粗；圆点大小表示概念覆盖的本批文献数。
            只读本地文本，不调用大模型；词频与共现只反映文本出现情况，不代表因果或已验证结论。
          </p>
        </div>
        <LiteratureGraph docIds={visibleIds} title="主题关系图谱" />
      </section>

      <section className="compare-section" aria-labelledby="compare-matrix-title">
        <div className="compare-section-head">
          <h2 id="compare-matrix-title">详细对比矩阵</h2>
          <p className="small muted">按维度对照这 {visiblePapers.length} 篇文献的精读结果与原文证据；请以原始文献为准。</p>
        </div>

        <div className="row compare-tools">
          <Tabs tabs={COMPARE_TABS} value={tab} onChange={setTab} />
          <span className="spacer" />
          <button type="button" className="icon-btn" data-tip="导出当前表格 CSV" aria-label="导出当前表格 CSV"
            title="导出当前表格 CSV" onClick={downloadCurrentCsv}>
            <Download size={15} />
          </button>
          <button type="button" className="icon-btn" data-tip="复制当前对比表" aria-label="复制当前对比表"
            title="复制当前对比表" onClick={() => void copyCurrentTable()}>
            <ClipboardCopy size={15} />
          </button>
          <button type="button" className="icon-btn" data-tip="导出完整对比 JSON" aria-label="导出完整对比 JSON"
            title="导出完整对比 JSON"
            onClick={() => download(`literature_comparison_${comparison.comparison_id?.slice(0, 12) || 'result'}.json`,
              JSON.stringify(exportPayload(), null, 2), 'application/json')}>
            <FileJson size={15} />
          </button>
          <button type="button" className="icon-btn" data-tip="存为综述素材" aria-label="存为综述素材"
            title="存为综述素材" onClick={() => void saveComparisonAsMaterial()}>
            <BookmarkPlus size={15} />
          </button>
        </div>

        <div className="table-scroll compare-table-wrap">
          <table className="compare-table">
            <thead><tr>
              <th scope="col">比较维度</th>
              {visiblePapers.map((paper: any) => <th scope="col" key={paper.doc_id}>
                {paperLabel(paper.doc_id) && <span className="compare-col-label">{paperLabel(paper.doc_id)}</span>}
                <span className="compare-col-title" title={paper.title}>{paper.title}</span>
                {isBibliographic(paper.doc_id) && <span className="compare-flag is-bibliographic">仅题录</span>}
                {!paper.has_report && <span className="compare-flag is-bibliographic">仅解析·未精读</span>}
              </th>)}
            </tr></thead>
            <tbody>{activeFields.map((field: string) => <tr key={field}>
              <th scope="row">{fieldLabelOf(field)}</th>
              {visiblePapers.map((paper: any) => <td key={paper.doc_id}>
                {tab === 'evidence' ? renderEvidenceCell(paper, field) : renderTextCell(paper, field)}
              </td>)}
            </tr>)}</tbody>
          </table>
        </div>

        {conditionWarnings.length > 0 && <ul className="compare-warnings">
          {conditionWarnings.map((warning, index) => <li key={index}>{warning}</li>)}
        </ul>}

        {tab === 'evidence' && <p className="small muted">
          上方摘录来自各篇精读报告，页码与「打开原文」可直接回查 PDF；文本定位只反映匹配情况，不代表结论正确。
        </p>}
      </section>
    </>}
  </section>
}
