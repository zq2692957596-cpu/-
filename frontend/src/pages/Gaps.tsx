import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BookOpen, BookmarkPlus, ChevronDown, ChevronUp,
} from 'lucide-react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import type { Gap } from '../types'
import type { Entry } from '../types/workspace'
import { SourceScope } from '../components/analysis/SourceScope'
import Pagination from '../components/Pagination'
import { useLibraryDocuments } from './ResearchWorkspace'
import { useAnalysisScope } from '../utils/analysisScope'
import { readGapsResult, saveGapsResult } from '../utils/analysisResults'
import { admitSelection, exclusionSummary, isEligible } from '../utils/eligibility'

/**
 * 研究空白分析页。
 *
 * 排版顺序：来源文献 → 候选线索 →（收起的）历史候选。
 * - 来源区默认展示本次选中的文献与数量（题名 / 作者·年份 / 分析状态），
 *   点「调整文献」才展开候选列表；待补全与题名待核验的文献不能进入提取。
 * - 候选线索是紧凑卡片：默认只显示简短问题标题、一句话说明、支持文献数、证据强度；
 *   点开后才依次显示支持证据、反向证据或不确定性、建议验证方向。
 * - 核验状态与核验操作已移除（Spec D），证据与结论仅供科研参考。
 * - 本次提取的结果排在前面，之前的候选收进「历史候选」。
 * - 每次结果都记着自己那批来源文献；旧批次中已失效或待补全的文献
 *   不进入证据展示、历史候选与转为知识卡片，并提示用户调整。
 */

const PAGE_SIZE = 5
type EvidenceItem = { doc_id: string; title: string; quote: string; locator: string; page: number }

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '').trim()
}

/** 支持文献数：按支持证据里出现过的真实文献 ID 去重计数 */
function supportCount(gap: Gap): number {
  const ids = new Set((gap.support_evidence || []).map(item => item.doc_id).filter(Boolean))
  return ids.size || (gap.support_evidence?.length ?? 0)
}

function levelKey(level?: string): 'high' | 'mid' | 'low' {
  return level === '高' ? 'high' : level === '中' ? 'mid' : 'low'
}

/** 简短问题标题：新结果直接用提炼好的问题；旧候选按句首问题短语兜底 */
function cardTitle(gap: Gap): string {
  if (gap.summary) return cleanText(gap.name || '') || '未命名线索'
  const raw = cleanText(gap.unresolved || gap.evidence_sentence || gap.question || '')
  if (raw && raw.length <= 26 && /[？?]$/.test(raw)) return raw
  const parts = raw.split(/[，,；;。！？!?\n]/)
    .map(part => part.replace(/^(然而|但是|但|此外|同时|另外|因此|目前|当前|本文|文中|本研究|该研究|作者)[，,：:\s]*/, '').trim())
    .filter(Boolean)
  const core = parts.find(part => /局限|不足|缺乏|尚未|难以|问题|挑战|瓶颈|制约|有待|需/.test(part)) || parts[0] || raw
  if (!core) return '未命名线索'
  const trimmed = core.length > 24 ? `${core.slice(0, 23)}…` : core
  return `如何解决「${trimmed}」？`
}

/** 一句话说明：新结果用后端浓缩陈述；旧候选回退到原句截断 */
function cardSummary(gap: Gap): string {
  if (gap.summary) return cleanText(gap.summary)
  const raw = cleanText(gap.evidence_sentence || gap.unresolved || gap.name || gap.question || '')
  const body = raw.replace(/[。；;，,]+$/, '')
  return body.length > 52 ? `${body.slice(0, 50)}…` : body
}

function EvidenceLinks({ items }: { items: EvidenceItem[] }) {
  return <>{items.map((item, index) => <blockquote className="gap-evidence-item" key={`${item.doc_id}-${index}`}>
    <p className="small gap-evidence-quote">{item.quote}</p>
    <Link className="small gap-evidence-source"
      to={`/analysis/pdf?doc=${encodeURIComponent(item.doc_id)}&page=${item.page || 1}`}>
      {item.title} · {item.locator || '位置未标注'}
    </Link>
  </blockquote>)}</>
}

export default function Gaps() {
  const { gaps, refresh, mode, loading, documents } = useData()
  const { docs, issue, loaded: docsReady, reload } = useLibraryDocuments()

  /** 本次分析范围：与文献解读、文献对比共用同一批文献与顺序 */
  const [scoped, setScoped] = useAnalysisScope()
  /** 候选列表默认收起：来源区先展示本次选中的文献，点「调整文献」再展开 */
  const [sourceOpen, setSourceOpen] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [issueText, setIssueText] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  /** 本次提取出来的候选：优先展示 */
  const [generated, setGenerated] = useState<Gap[] | null>(() => readGapsResult()?.result?.gaps ?? null)
  /** 本批结果实际用到的文献：结果始终标明自己的来源篇数 */
  const [batchScope, setBatchScope] = useState<string[]>(() => readGapsResult()?.scope ?? [])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [cards, setCards] = useState<Entry[]>([])
  const listRef = useRef<HTMLDivElement>(null)

  // 已转成知识卡片的候选：按实际关联状态显示入口
  useEffect(() => {
    let active = true
    api.knowledgeResults().then(data => {
      if (active) setCards((data.entries || []).filter(entry => entry.kind === 'card'))
    }).catch(() => { if (active) setCards([]) })
    return () => { active = false }
  }, [])

  /** 来源准入：至少 2 篇可分析文献才能提取；待补全 / 题名待核验 / 重复不如入 */
  const selection = useMemo(() => admitSelection(docs, scoped, 2), [docs, scoped])
  const usableIds = docsReady ? selection.eligibleIds : scoped
  const shortage = docsReady ? selection.shortage : Math.max(0, 2 - scoped.length)

  /** 当前仍合格的文献 id：旧批次里失效或待补全的文献不能带入空白分析与知识卡片 */
  const validIds = useMemo(
    () => new Set(docs.filter(doc => isEligible(doc)).map(doc => doc.id)), [docs])

  const filterGap = useCallback((gap: Gap): Gap | null => {
    if (!docsReady) return gap
    const support = (gap.support_evidence || []).filter(item => validIds.has(item.doc_id))
    const counter = (gap.counter_evidence || []).filter(item => validIds.has(item.doc_id))
    const hadSupport = (gap.support_evidence || []).length > 0
    if (hadSupport && support.length === 0) return null
    return { ...gap, support_evidence: support, counter_evidence: counter }
  }, [docsReady, validIds])

  const batchIds = useMemo(() => new Set((generated || []).map(gap => gap.id)), [generated])
  /** 候选线索池：本批结果排在前面，其余按保存顺序跟上 */
  const primaryRows = useMemo(() => {
    const batch = generated || []
    const rest = gaps.filter(gap => !batchIds.has(gap.id))
    const rows = [...batch, ...rest]
    if (!docsReady) return rows
    return rows.map(filterGap).filter((gap): gap is Gap => gap !== null)
  }, [generated, gaps, batchIds, docsReady, filterGap])
  /** 历史候选：本次提取之外的旧线索，单独收起；本批没有结果时不重复列出 */
  const historyRows = useMemo(
    () => (generated && generated.length ? primaryRows.filter(gap => !batchIds.has(gap.id)) : []),
    [generated, primaryRows, batchIds])
  /** 旧批次校验提示：被隐藏的线索数、被移除证据的线索数、批次里已失效的来源文献 */
  const stale = useMemo(() => {
    if (!docsReady) return { hidden: 0, trimmed: 0, invalidScope: 0 }
    const rawTotal = (generated || []).length + gaps.filter(gap => !batchIds.has(gap.id)).length
    const trimmed = primaryRows.filter(gap => {
      const original = [...(generated || []), ...gaps].find(item => item.id === gap.id)
      return Boolean(original) && ((original!.support_evidence || []).length !== (gap.support_evidence || []).length
        || (original!.counter_evidence || []).length !== (gap.counter_evidence || []).length)
    }).length
    return {
      hidden: rawTotal - primaryRows.length,
      trimmed,
      invalidScope: batchScope.filter(id => !validIds.has(id)).length,
    }
  }, [docsReady, generated, gaps, primaryRows, batchIds, batchScope, validIds])
  const filteredRows = primaryRows
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const pageRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  // 默认全部收起为紧凑卡片；点卡片展开，点同一张收起，点其它卡片切换
  function changePage(next: number) {
    setPage(next)
    // 翻页后定位到候选列表顶部，来源文献勾选保留
    window.requestAnimationFrame(() => listRef.current?.scrollIntoView({ block: 'start' }))
  }

  async function extract(scope?: string[]) {
    const target = scope && scope.length ? scope : usableIds
    setIssueText('')
    setStatus('')
    setBusy(true)
    try {
      const result = await api.analyzeGaps(target)
      setGenerated(result.gaps ?? [])
      setBatchScope(result.scope?.doc_ids || target)
      // 结果连同它自己的来源文献存档：只记实际进入提取的合格文献
      saveGapsResult(result.scope?.doc_ids || target, result)
      await refresh()
      // 提取成功后收起候选列表
      setSourceOpen(false)
      setPage(1)
      setOpenId(null)
      const excluded = result.scope?.excluded || []
      const scopeText = result.scope?.doc_ids?.length ? `所选 ${result.scope.doc_ids.length} 篇文献` : '全库中可分析的文献'
      const tail = excluded.length ? `；已排除 ${exclusionSummary(excluded)}` : ''
      setStatus(result.gaps?.length
        ? `已按${scopeText}生成 ${result.gaps.length} 条候选线索，其中新增 ${result.new_count ?? 0} 条${tail}`
        : `已按${scopeText}重新提取，本次没有生成候选线索${tail}`)
    } catch (error) {
      setIssueText((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function hasCard(gap: Gap): boolean {
    return cards.some(card => (card.item_ids || []).includes(`gap:${gap.id}`)
      || (card.item_ids || []).includes(gap.id))
  }

  async function saveAsCard(gap: Gap) {
    setSaving(true)
    setIssueText('')
    setStatus('')
    try {
      const support = gap.support_evidence || []
      const counter = gap.counter_evidence || []
      const saved = await api.knowledgeToCard({
        title: gap.name || gap.question,
        body: [
          `未解决问题：${gap.unresolved || gap.evidence_sentence}`,
          `现有进展：${gap.progress || '未提及'}`,
          `潜在方向：${gap.potential_direction || '需人工判断'}`,
          `证据充分度：${gap.evidence_level || '低'}`,
          support.length ? `支持证据：\n${support.map(item => `· ${item.title} · ${item.locator}\n${item.quote}`).join('\n')}` : '',
          counter.length ? `反向证据：\n${counter.map(item => `· ${item.title} · ${item.locator}\n${item.quote}`).join('\n')}` : '',
        ].filter(Boolean).join('\n\n'),
        doc_ids: [...new Set([...support, ...counter].map(item => item.doc_id))],
        item_ids: [`gap:${gap.id}`],
      })
      setCards(list => [...list, saved])
      setStatus('候选线索已转为知识卡片')
    } catch (error) {
      setIssueText((error as Error).message)
    } finally {
      setSaving(false)
    }
  }

  function renderRow(gap: Gap) {
    const open = openId === gap.id
    const title = cardTitle(gap)
    const summary = cardSummary(gap)
    const level = gap.evidence_level || '低'
    const support = gap.support_evidence || []
    const counter = gap.counter_evidence || []
    return <div className={`gap-row${open ? ' is-open' : ''}`} key={gap.id}>
      <button type="button" className="gap-row-head" aria-expanded={open}
        aria-label={open ? `收起《${title}》详情` : `展开《${title}》详情`}
        title={open ? `收起《${title}》详情` : `展开《${title}》详情`}
        onClick={() => setOpenId(open ? null : gap.id)}>
        <span className="gap-card-main">
          <span className="gap-row-title">{title}</span>
          {summary && <span className="gap-card-summary">{summary}</span>}
          <span className="gap-card-meta">
            {batchIds.has(gap.id) && <span className="gap-row-batch">本批</span>}
            <span className="gap-meta-pill">支持文献 {supportCount(gap)} 篇</span>
            <span className={`gap-meta-pill gap-level-${levelKey(level)}`}>证据强度 {level}</span>
          </span>
        </span>
        {open ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
      </button>
      {open && <div className="gap-row-detail">
        <section className="gap-detail-section">
          <h4>支持证据</h4>
          {support.length > 0
            ? <EvidenceLinks items={support} />
            : <p className="small muted">暂无可回查的支持证据。</p>}
        </section>
        <section className="gap-detail-section">
          <h4>反向证据或不确定性</h4>
          {counter.length > 0
            ? <EvidenceLinks items={counter} />
            : <p className="small muted">暂未发现明确的反向证据；结论主要基于单篇文献，仍需结合原文进一步核对。</p>}
        </section>
        <section className="gap-detail-section">
          <h4>建议验证方向</h4>
          <p className="small">{gap.potential_direction || '结合原文进一步验证'}</p>
        </section>
        <div className="row gap-row-actions">
          {hasCard(gap)
            ? <Link className="icon-btn" to="/knowledge/cards" data-tip="查看知识卡片" aria-label="查看知识卡片"
              title="查看知识卡片"><BookOpen size={15} /></Link>
            : <button type="button" className="icon-btn" data-tip="转为知识卡片" aria-label="转为知识卡片"
              title="转为知识卡片" disabled={saving} onClick={() => void saveAsCard(gap)}>
              <BookmarkPlus size={15} />
            </button>}
        </div>
      </div>}
    </div>
  }

  return <div className="workbench gaps-page">
    <div>
      <div className="row"><h1>研究空白线索</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
      <p className="muted small">以下是候选研究方向与待验证线索，并非已证实的研究空白；正式引用请以原始文献为准。</p>

      <SourceScope docs={docs} ids={scoped} setIds={setScoped} limit={10}
        open={sourceOpen} title="来源文献" minimum={2}
        onDocsChanged={reload} docsLoaded={docsReady}
        onToggle={setSourceOpen}
        actions={<button className="primary" disabled={busy || shortage > 0}
          title={shortage > 0 ? `还差 ${shortage} 篇可分析文献` : undefined}
          onClick={() => void extract()}>
          {busy ? '提取中…' : '提取线索'}
        </button>} />

      {(issueText || issue) && <p role="alert" className="small">{issueText || issue}</p>}
      {status && <p role="status" className="small">{status}</p>}

      <div className="gaps-list-head" ref={listRef}>
        <h2>候选研究方向（{filteredRows.length}）</h2>
      </div>

      {batchScope.length > 0 && <p className="small muted">
        本批结果基于 {docsReady ? batchScope.length - stale.invalidScope : batchScope.length} 篇文献提取。
      </p>}
      {(stale.invalidScope > 0 || stale.hidden > 0 || stale.trimmed > 0) && <p role="status" className="small gaps-stale">
        {stale.invalidScope > 0 && `本批结果原有 ${stale.invalidScope} 篇来源文献已失效或转为待补全，已从结果中移除；`}
        {stale.hidden > 0 && `有 ${stale.hidden} 条候选线索因支持证据的来源文献失效或待补全未显示；`}
        {stale.trimmed > 0 && `有 ${stale.trimmed} 条候选的部分证据来自失效或待补全文献，已从展示与转为知识卡片中移除；`}
        请调整来源文献后重新提取，失效文献不能带入空白分析。
      </p>}

      {pageRows.length > 0 && <div className="gap-rows">{pageRows.map(renderRow)}</div>}
      {!pageRows.length && (generated
        ? <div className="empty">本次没有生成候选线索（证据不足时可为 0 条），可扩大文献范围或补充 PDF 后再试。</div>
        : <div className="empty">尚未提取线索：选好来源文献后点「提取线索」。</div>)}

      <Pagination page={page} pageCount={pageCount} onChange={changePage} strict />

      {historyRows.length > 0 && <div className="panel research-stack gaps-history">
        <button type="button" className="gaps-history-toggle" aria-expanded={historyOpen}
          aria-label={historyOpen ? '收起历史候选' : '展开历史候选'}
          title={historyOpen ? '收起历史候选' : '展开历史候选'}
          onClick={() => setHistoryOpen(open => !open)}>
          <span>历史候选（{historyRows.length}）</span>
          {historyOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
        {historyOpen && <>
          <p className="small muted">这些是本次提取之前的候选，也在上方候选线索列表里；来源文献已失效的候选不再显示。</p>
          <ul className="gaps-history-list">
            {historyRows.map(gap => <li key={gap.id}>
              <span className="gap-row-title">{cardTitle(gap)}</span>
              <span className="small muted">支持文献 {supportCount(gap)} 篇</span>
            </li>)}
          </ul>
        </>}
      </div>}

      {documents.length === 0 && <p className="small">
        文献库还没有文献，提取研究空白需要先有文献。<Link to="/papers/manage">去我的文献选择</Link>
      </p>}
    </div>
  </div>
}
