import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeft, BookOpen, CheckCircle2, Download, FileText, FileWarning,
  Loader2, Play, RotateCcw,
} from 'lucide-react'
import { api } from '../services/api'
import ChatPanel from '../components/chat/ChatPanel'
import type { ChatSuggestion } from '../components/chat/ChatPanel'
import { useChatThread } from '../components/chat/useChatThread'
import { SourceScope } from '../components/analysis/SourceScope'
import { useLibraryDocuments } from './ResearchWorkspace'
import type { Paper } from '../types'
import { mainScrollTop, readAnalysisReturn, restoreScrollWhenReady, saveAnalysisReturn } from '../utils/analysisReturn'
import { useAnalysisScope } from '../utils/analysisScope'
import { InWorkflowContext, requestWorkflowSection } from '../utils/workflowNav'

/**
 * 文献解读页（支持一批多篇）。
 *
 * 左侧是本批文献的篇名与状态，右侧是当前这一篇的研究问题、方法、结果、
 * 局限与原文依据；每篇的结果彼此独立，切换查看互不影响。
 *
 * 规则：
 * - 已有精读结果直接复用，不重复调用大模型；
 * - 逐篇解读，逐篇显示进度；某篇失败只标记该篇并可单独重试，其余继续；
 * - 缺 PDF 全文的文献明确提示补传，也允许改用摘要解读并标明依据；
 * - 可从本批中再选 2–10 篇直接进入对比，不会自动切换。
 */

type ItemStatus = 'idle' | 'running' | 'done' | 'failed' | 'no_fulltext' | 'summary'

interface InterpretItem {
  id: string
  title: string
  paper: Paper | null
  status: ItemStatus
  error: string
  /** 全文精读报告 */
  report: any | null
  /** 摘要解读结果（字段名与全文报告不同，单独存） */
  summaryFields: Record<string, string> | null
  /** 依据说明：全文精读 / 摘要解读 / 复用已有结果 */
  basis: string
  /** 是否复用了库里已有的结果 */
  reused: boolean
}

const STATUS_LABEL: Record<ItemStatus, string> = {
  idle: '待解读',
  running: '解读中',
  done: '已完成',
  failed: '失败',
  no_fulltext: '缺全文',
  summary: '摘要解读',
}

/** 全文报告里这四个字段对应右侧的四个区块。 */
const FULLTEXT_FIELDS: { key: string; label: string }[] = [
  { key: 'objective', label: '研究问题' },
  { key: 'methods', label: '方法' },
  { key: 'results', label: '结果' },
  { key: 'limitations', label: '局限' },
]

/** 摘要解读的字段名与全文报告不同，单独映射。 */
const SUMMARY_FIELDS: { key: string; label: string }[] = [
  { key: 'question', label: '研究问题' },
  { key: 'methods', label: '方法' },
  { key: 'findings', label: '结果' },
  { key: 'limitations', label: '局限' },
]

const COMPARE_MIN = 2
const COMPARE_MAX = 10

/** 阅读位置：离开本页去对比时记下，返回后恢复。 */
const SCROLL_KEY = 'k04-interpret-scroll'

/**
 * 以本批文献 id 作为键：离开时地址栏可能没有 doc 参数，
 * 返回时又带着 doc 参数，用地址栏当键会读不到自己存的位置。
 */
function saveInterpretScroll(batchKey: string, top: number): void {
  try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ batchKey, top })) } catch { /* 忽略存储异常 */ }
}

function readInterpretScroll(batchKey: string): number {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    return parsed?.batchKey === batchKey ? Number(parsed.top) || 0 : 0
  } catch { return 0 }
}

/** 解读页的问答示例：类别 + 具体示例 */
const INTERPRET_SUGGESTIONS: ChatSuggestion[] = [
  { label: '归纳共性', text: '这批文献的研究问题有什么共性', prompt: '请归纳本批文献在研究问题上的共性与差异，并标注各自来源。' },
  { label: '对比方法', text: '对比它们的实验方法与表征手段', prompt: '请对比本批文献采用的研究方法、实验条件与表征手段，并标注各自来源。' },
  { label: '汇总结论', text: '哪些结论之间互相矛盾', prompt: '请汇总本批文献的主要结论，说明哪些结论之间存在矛盾，并标注各自来源。' },
  { label: '提炼空白', text: '还有哪些问题没人回答', prompt: '请基于本批文献指出尚未被回答的问题、可能的研究空白与验证方式。' },
]

export default function InterpretWorkspace() {
  const inWorkflow = useContext(InWorkflowContext)
  const navigate = useNavigate()
  const { docs, issue, loaded: docsReady, reload } = useLibraryDocuments()

  const [items, setItems] = useState<InterpretItem[]>([])
  const [activeId, setActiveId] = useState('')
  const [comparePicked, setComparePicked] = useState<string[]>([])
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ index: 0, total: 0 })
  const [authorized, setAuthorized] = useState(
    () => localStorage.getItem('k04-interpret-authorized') === '1')
  const [focus, setFocus] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  /** 本次分析范围：与文献对比、研究空白分析共用同一批文献与顺序 */
  const [docIds, setDocIds] = useAnalysisScope()
  /** 来源区默认展示本次选中的文献与状态，点「调整文献」才展开候选列表 */
  const [sourceOpen, setSourceOpen] = useState(false)
  /** 上一次解读实际用到的文献：结果始终标明自己的来源篇数 */
  const [lastRunIds, setLastRunIds] = useState<string[]>([])

  /** 本批文献的稳定标识：离开再回来时用它找到上次记下的阅读位置 */
  const batchKey = docIds.join(',')
  /**
   * 阅读位置：滚动时实时记下。
   * 卸载那一刻主容器可能已被新页面重置，直接读 scrollTop 会存到错的值。
   */
  const lastScroll = useRef(0)
  useEffect(() => {
    const main = document.querySelector('.main')
    if (!main) return
    const onScroll = () => { lastScroll.current = main.scrollTop }
    main.addEventListener('scroll', onScroll)
    return () => { main.removeEventListener('scroll', onScroll) }
  }, [])

  // 右侧面板在「解读详情」与「问答」之间切换：只换面板，
  // 左侧文献列表、页面阅读位置与「选入对比」的勾选状态都保留。
  const [rightTab, setRightTab] = useState<'detail' | 'chat'>('detail')
  /** 解读详情面板的阅读位置：切到问答时记下，切回来时恢复 */
  const detailScroll = useRef(0)
  const chatThread = useChatThread(docIds)
  const switchTab = (next: 'detail' | 'chat') => {
    // 单页模式各区块共用同一个滚动容器，切换面板不能改动整页滚动位置
    if (!inWorkflow) {
      const main = document.querySelector('.main')
      if (next === 'chat') {
        // 只在离开解读详情时记录位置，切回来时不要用问答面板的位置覆盖它
        detailScroll.current = main ? main.scrollTop : 0
      } else {
        // 切回解读详情时先把位置放回去，再交给下面的 effect 兜底
        if (main) main.scrollTop = detailScroll.current
      }
    }
    setRightTab(next)
  }
  // 切回解读详情后回到原来的阅读位置
  useLayoutEffect(() => {
    if (inWorkflow || rightTab !== 'detail') return
    const main = document.querySelector('.main')
    if (main) main.scrollTop = detailScroll.current
  }, [rightTab, inWorkflow])

  /** 用 ref 读最新一批，批次执行不依赖列表是否已渲染。 */
  const itemsRef = useRef<InterpretItem[]>([])
  useEffect(() => { itemsRef.current = items }, [items])

  const active = items.find(item => item.id === activeId) || items[0] || null
  const doneCount = items.filter(item => item.status === 'done' || item.status === 'summary').length
  const failedCount = items.filter(item => item.status === 'failed').length

  const patchItem = useCallback((id: string, patch: Partial<InterpretItem>) => {
    setItems(list => list.map(item => (item.id === id ? { ...item, ...patch } : item)))
  }, [])

  /** 载入本批文献，并顺带把库里已有的精读结果直接取出来复用。 */
  const loadBatch = useCallback(async (ids: string[]) => {
    if (!ids.length) { setItems([]); return }
    setLoading(true)
    setError('')
    const loaded: InterpretItem[] = []
    for (const id of ids) {
      let paper: Paper | null = null
      try { paper = await api.paper(id) } catch { paper = null }
      const item: InterpretItem = {
        id,
        title: paper?.title || id,
        paper,
        status: 'idle',
        error: '',
        report: null,
        summaryFields: null,
        basis: '',
        reused: false,
      }
      // 已有结果直接复用，不重复调用大模型
      try {
        const cached = await api.analysisReport(id)
        if (cached?.report) {
          item.report = cached.report
          item.status = 'done'
          item.reused = true
          item.basis = '复用库里已有的精读结果'
        }
      } catch { /* 没有缓存报告是正常情况 */ }
      loaded.push(item)
      setItems([...loaded])
    }
    setActiveId(current => current || ids[0] || '')
    setLoading(false)
  }, [])

  useEffect(() => {
    void loadBatch(docIds)
  }, [docIds, loadBatch])

  /**
   * 本批解读结果渲染完后，再恢复一次阅读位置。
   * 解读内容是异步载入的，第一次恢复时页面还没撑开，只能停在很靠上的位置。
   */
  const pendingScroll = useRef(0)
  useEffect(() => {
    if (inWorkflow || loading || !items.length || !pendingScroll.current) return
    restoreScrollWhenReady(pendingScroll.current)
    pendingScroll.current = 0
  }, [loading, items.length, inWorkflow])

  /** 解读单篇：缺全文与解析失败单独标记，其余交给接口；已有结果直接复用。 */
  const interpretOne = useCallback(async (id: string, opts: { refresh?: boolean } = {}) => {
    if (!authorized) {
      setNotice('请先勾选「我已确认有权将 PDF 全文发送至 DeepSeek 进行分析」，再开始解读。')
      return
    }
    const known = itemsRef.current.find(entry => entry.id === id)
    // 列表还没载入完成时直接取文献，避免批次空跑
    const paper = known?.paper || await api.paper(id).catch(() => null)
    if (!paper) { patchItem(id, { status: 'failed', error: '文献不存在或已被删除。' }); return }
    if (!paper.pdf_path) {
      patchItem(id, {
        status: 'no_fulltext',
        error: '这篇文献没有 PDF 全文，无法做全文精读。请到文献库补传 PDF 后重试。',
        basis: '未做全文精读',
      })
      return
    }
    if (paper.parse_status === '失败' || paper.parse_status === '未提取到文本') {
      patchItem(id, {
        status: 'failed',
        error: `PDF 解析失败（${paper.parse_status}），无法读取原文。请重新上传可检索文本的 PDF 后重试。`,
        basis: '未做全文精读',
      })
      return
    }
    patchItem(id, { status: 'running', error: '' })
    try {
      const data = await api.analysisInterpret(id, authorized, Boolean(opts.refresh), focus)
      patchItem(id, {
        status: 'done',
        report: data.report,
        error: '',
        reused: Boolean(data.cached),
        basis: data.cached ? '复用库里已有的精读结果' : '依据：PDF 全文精读',
      })
    } catch (exc) {
      patchItem(id, {
        status: 'failed',
        error: exc instanceof Error ? exc.message : '解读失败',
        basis: '未完成精读',
      })
    }
  }, [patchItem, authorized, focus])

  /** 逐篇解读：一篇失败不打断其余，完成一篇算一篇。 */
  const runBatch = useCallback(async (ids: string[], opts: { refresh?: boolean } = {}) => {
    if (!ids.length) return
    if (!authorized) {
      setNotice('请先勾选「我已确认有权将 PDF 全文发送至 DeepSeek 进行分析」，再开始解读。')
      return
    }
    setRunning(true)
    setError('')
    setNotice('')
    setLastRunIds(ids)
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index]
      setProgress({ index: index + 1, total: ids.length })
      setActiveId(id)
      await interpretOne(id, opts)
    }
    setRunning(false)
    setProgress({ index: 0, total: 0 })
  }, [authorized, interpretOne])

  /** 缺全文或解析失败的文献可以改用摘要解读，并标明依据。 */
  const runSummary = useCallback(async (id: string) => {
    const known = itemsRef.current.find(entry => entry.id === id)
    const paper = known?.paper || await api.paper(id).catch(() => null)
    if (!paper) return
    patchItem(id, { status: 'running', error: '' })
    try {
      const updated = await api.analyzePaper(id)
      const fields = (updated.ai_result?.fields || {}) as Record<string, string>
      patchItem(id, {
        status: 'summary',
        paper: updated,
        summaryFields: fields,
        error: '',
        basis: updated.analysis_basis || '依据：摘要解读',
      })
    } catch (exc) {
      patchItem(id, {
        status: 'failed',
        error: exc instanceof Error ? exc.message : '摘要解读失败',
      })
    }
  }, [patchItem])

  const toggleCompare = (id: string) => {
    setComparePicked(list => list.includes(id)
      ? list.filter(value => value !== id)
      : list.length >= COMPARE_MAX ? list : [...list, id])
  }

  const startCompare = () => {
    if (comparePicked.length < COMPARE_MIN) return
    // 单页模式：把所选文献写入共享范围并滚动定位到「文献对比」区块，不重新加载页面
    if (inWorkflow) {
      setDocIds(comparePicked)
      if (requestWorkflowSection('compare')) return
    }
    const params = new URLSearchParams(comparePicked.map(id => ['doc', id]))
    // 返回时回到本页，并恢复离开前的阅读位置
    const back = new URLSearchParams(docIds.map(id => ['doc', id]))
    saveAnalysisReturn({
      source: 'interpret',
      path: `/analysis/interpret?${back.toString()}`,
      selected: comparePicked,
      docIds: comparePicked,
      filters: {},
      scrollTop: mainScrollTop(),
    })
    saveInterpretScroll(batchKey, lastScroll.current || mainScrollTop())
    navigate(`/analysis/compare?${params.toString()}`)
  }

  // 从对比页返回本页时恢复上次的阅读位置（单页模式下面板状态与位置本来就保留）
  useEffect(() => {
    if (inWorkflow) return
    const top = readInterpretScroll(batchKey)
    if (!top) return
    pendingScroll.current = top
    restoreScrollWhenReady(top)
  }, [batchKey, inWorkflow])

  // 离开本页时记下阅读位置，返回后接着读。
  // 只在还没有记录时补写：跳去对比页时已经按跳转那一刻的位置存过，
  // 卸载时容器可能已被新页面重置，再写会把正确的位置覆盖掉。
  useEffect(() => {
    if (inWorkflow) return
    return () => {
      if (!readInterpretScroll(batchKey)) {
        saveInterpretScroll(batchKey, lastScroll.current || mainScrollTop())
      }
    }
  }, [batchKey, inWorkflow])

  const backToSource = () => {
    if (inWorkflow) { requestWorkflowSection('manage'); return }
    const snapshot = readAnalysisReturn()
    navigate(snapshot?.path || '/papers/manage')
  }

  const evidence: any[] = active?.report?.evidence || []
  const currentFields = active?.status === 'summary'
    ? (active.summaryFields || {})
    : (active?.report?.fields || {})

  return <section className="research-page interpret-page">
    <div className="interpret-head">
      <div>
        <h1>文献解读</h1>
        <p className="muted">
          一批多篇逐篇解读，每篇结果独立。AI 分析结果仅供科研参考，正式引用请以原始文献为准。
        </p>
      </div>
      <button type="button" className="icon-btn" data-tip="返回来源页" aria-label="返回来源页"
        title="返回来源页" onClick={backToSource}>
        <ArrowLeft size={15} />
      </button>
    </div>

    <div className="panel research-stack">
      <div className="row">
        <label><input type="checkbox" checked={authorized} onChange={event => {
          const next = event.target.checked
          setAuthorized(next)
          localStorage.setItem('k04-interpret-authorized', next ? '1' : '0')
          // 入口自动触发时若还缺授权，这里勾选后立即补跑一次
          if (next && notice) { setNotice(''); void runBatch(docIds) }
        }} />
          我已确认有权将 PDF 全文发送至 DeepSeek 进行分析</label>
      </div>
      <label>关注问题
        <input value={focus} maxLength={300} onChange={event => setFocus(event.target.value)}
          placeholder="可选：本次重点关注的问题（对整批生效）" />
      </label>
      {notice && <p role="status" className="small">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </div>

    <SourceScope docs={docs} ids={docIds} setIds={setDocIds} limit={10}
      open={sourceOpen} onToggle={setSourceOpen}
      onDocsChanged={reload} docsLoaded={docsReady}
      actions={<>
        <button className="primary" disabled={running || !items.length}
          onClick={() => void runBatch(items.map(item => item.id))}>
          {running ? `解读中 ${progress.index}/${progress.total}…` : '开始解读'}
        </button>
        <button type="button" className="icon-btn" data-tip="重新解读全部" aria-label="重新解读全部"
          title="重新解读全部" disabled={running || !items.length}
          onClick={() => void runBatch(items.map(item => item.id), { refresh: true })}>
          <RotateCcw size={15} />
        </button>
      </>} />

    <p className="small muted">
      {items.length ? `本批 ${items.length} 篇 · 已完成 ${doneCount} 篇` : '本批暂无文献'}
      {failedCount ? ` · 失败 ${failedCount} 篇` : ''}
      {lastRunIds.length ? ` · 上次解读基于 ${lastRunIds.length} 篇文献` : ''}
    </p>

    <div className="interpret-layout">
      {/* 左侧：本批篇名与状态 */}
      <aside className="interpret-list panel">
        <div className="interpret-list-head">
          <h2>本批文献</h2>
          <span className="small muted">已选 {docIds.length} 篇</span>
        </div>
        {loading && <p className="small muted">正在载入文献…</p>}
        {!loading && !items.length && <p className="small muted">
          还没有待解读的文献。请先到文献导入页或我的文献页勾选文献。
        </p>}
        <ul className="interpret-items">
          {items.map(item => <li key={item.id}
            className={`interpret-item is-${item.status}${item.id === active?.id ? ' is-active' : ''}`}>
            <button type="button" className="interpret-item-main"
              onClick={() => setActiveId(item.id)}>
              <span className="interpret-item-title">{item.title}</span>
              <span className={`interpret-status is-${item.status}`}>
                {item.status === 'running' && <Loader2 size={12} className="spin" aria-hidden />}
                {item.status === 'done' && <CheckCircle2 size={12} aria-hidden />}
                {(item.status === 'failed' || item.status === 'no_fulltext') && <FileWarning size={12} aria-hidden />}
                {STATUS_LABEL[item.status]}
              </span>
            </button>
            <div className="interpret-item-actions">
              <label className="small">
                <input type="checkbox" checked={comparePicked.includes(item.id)}
                  disabled={!comparePicked.includes(item.id) && comparePicked.length >= COMPARE_MAX}
                  onChange={() => toggleCompare(item.id)} />
                选入对比
              </label>
              {item.status === 'idle' && <button type="button" className="icon-btn"
                data-tip="解读这一篇" aria-label="解读这一篇" title="解读这一篇" disabled={running}
                onClick={() => void interpretOne(item.id)}>
                <Play size={14} />
              </button>}
              {item.status === 'failed' && <button type="button" className="icon-btn"
                data-tip="重试这一篇" aria-label="重试这一篇" title="重试这一篇" disabled={running}
                onClick={() => void interpretOne(item.id, { refresh: true })}>
                <RotateCcw size={14} />
              </button>}
              {(item.status === 'no_fulltext' || item.status === 'failed') && item.paper?.abstract && (
                <button type="button" className="icon-btn" data-tip="按摘要解读" aria-label="按摘要解读"
                  title="按摘要解读" disabled={running} onClick={() => void runSummary(item.id)}>
                  <FileText size={14} />
                </button>)}
            </div>
          </li>)}
        </ul>
        <div className="interpret-compare">
          <button className="primary" disabled={comparePicked.length < COMPARE_MIN}
            onClick={startCompare}>
            对比所选
          </button>
          <p className="small muted">已选 {comparePicked.length} 篇，需 2 至 10 篇；对比不会自动开始，由你确认后再发起。</p>
        </div>
      </aside>

      {/* 右侧：当前这一篇的解读结果，或就本批文献提问 */}
      <div className="interpret-detail panel">
        <div className="interpret-detail-head">
          <h2>{rightTab === 'chat' ? '问问 Light' : (active?.title || '解读结果')}</h2>
          <span className="spacer" />
          {rightTab === 'detail' && active && <span className={`interpret-status is-${active.status}`}>{STATUS_LABEL[active.status]}</span>}
        </div>
        <div className="interpret-tabs" role="tablist" aria-label="解读页视图">
          <button type="button" role="tab" aria-selected={rightTab === 'detail'}
            className={rightTab === 'detail' ? 'active' : ''}
            onClick={() => switchTab('detail')}>解读详情</button>
          <button type="button" role="tab" aria-selected={rightTab === 'chat'}
            className={rightTab === 'chat' ? 'active' : ''}
            onClick={() => switchTab('chat')}>问答</button>
        </div>
        {rightTab === 'chat'
          ? <ChatPanel
            variant="inline"
            messages={chatThread.messages}
            busy={chatThread.busy}
            error={chatThread.error}
            onSend={value => void chatThread.send(value)}
            onRetry={chatThread.retry}
            suggestions={INTERPRET_SUGGESTIONS}
            welcomeTitle="就本批文献提问"
            welcomeDesc={`只依据本批 ${docIds.length} 篇文献的题录与摘要作答，不编造文献、数据与结论。`}
            welcomeNote="没有选中文献时先在入口勾选文献，这里只针对本批文献回答。"
            placeholder={docIds.length ? 'Enter 发送，Shift+Enter 换行' : '请先在文献导入页或我的文献页勾选文献'}
            disabled={!docIds.length}
          />
          : <>
        {!active && <p className="muted">左侧选择一篇文献查看解读结果。</p>}
        {active && <>
          {active.paper && <p className="muted small">
            {[active.paper.authors?.slice(0, 3).join('、'), active.paper.journal,
            active.paper.year ? String(active.paper.year) : '', active.paper.doi ? `DOI：${active.paper.doi}` : '']
              .filter(Boolean).join(' · ')}
          </p>}
          {active.basis && <p className="small muted">依据：{active.basis}</p>}
          {active.error && <p role="alert" className="small">
            <AlertTriangle size={13} aria-hidden /> {active.error}
          </p>}

          {(active.status === 'done' || active.status === 'summary') && <>
            <div className="interpret-fields">
              {(active.status === 'summary' ? SUMMARY_FIELDS : FULLTEXT_FIELDS).map(field => <div key={field.key}
                className="field-block">
                <h3>{field.label}</h3>
                <p className="report-text">{currentFields?.[field.key] || '未提及'}</p>
              </div>)}
            </div>

            <h3>原文依据</h3>
            {active.status === 'summary'
              ? (currentFields?.quotable
                ? <blockquote><p>{currentFields.quotable}</p></blockquote>
                : <p className="muted">摘要里没有可引用的原文句子。</p>)
              : evidence.length ? <ul className="interpret-evidence">
                {evidence.map((item: any, index: number) => <li key={index}>
                  <span className="small muted">{item.field ? fieldLabel(item.field) : '原文'} · 第 {item.page || '—'} 页</span>
                  <p>{item.quote}</p>
                  {item.page ? <a href={`${api.paperPdfUrl(encodeURIComponent(active.id))}#page=${item.page}`}
                    target="_blank" rel="noreferrer">打开原文第 {item.page} 页</a> : null}
                </li>)}
              </ul>
                : <p className="muted">这次解读没有提取到原文证据。</p>}
            {active.status === 'summary'
              ? <p className="small muted">摘要解读只能依据摘要文本，未提供全文证据定位。</p>
              : <p className="small muted">以上归纳与摘录由 AI 生成，正式引用时请以原始文献为准。</p>}
          </>}

          {active.status === 'idle' && <p className="muted">这篇还没有开始解读。</p>}
          {active.status === 'running' && <p role="status">正在解读这一篇…</p>}

          <div className="row interpret-detail-actions">
            <Link className="icon-btn" to={`/analysis/pdf?doc=${encodeURIComponent(active.id)}`}
              data-tip="查看全文解析、原文证据与知识图谱" aria-label="查看全文解析、原文证据与知识图谱"
              title="查看全文解析、原文证据与知识图谱">
              <BookOpen size={15} />
            </Link>
            {active.status === 'idle' && <button type="button" className="icon-btn"
              data-tip="解读这一篇" aria-label="解读这一篇" title="解读这一篇" disabled={running}
              onClick={() => void interpretOne(active.id)}>
              <Play size={15} />
            </button>}
            {active.status === 'failed' && <button type="button" className="icon-btn"
              data-tip="重试这一篇" aria-label="重试这一篇" title="重试这一篇" disabled={running}
              onClick={() => void interpretOne(active.id, { refresh: true })}>
              <RotateCcw size={15} />
            </button>}
            {active.paper?.pdf_path && <a className="icon-btn" href={api.paperPdfUrl(encodeURIComponent(active.id))}
              target="_blank" rel="noreferrer" data-tip="打开 PDF 原文" aria-label="打开 PDF 原文"
              title="打开 PDF 原文">
              <Download size={15} />
            </a>}
          </div>
        </>}
          </>}
      </div>
    </div>
  </section>
}

/** 报告字段名转中文标签，标签表与单篇精读页保持一致。 */
const FIELD_LABELS: Record<string, string> = {
  overview: '研究概述', objective: '研究目标', materials: '材料体系', methods: '实验方法',
  results: '性能结果', limitations: '研究局限', future_work: '未来方向', conclusion: '研究结论',
}
function fieldLabel(key: string) { return FIELD_LABELS[key] || key }
