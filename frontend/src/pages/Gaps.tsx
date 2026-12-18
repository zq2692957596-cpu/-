import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  BookOpen, BookmarkPlus, Check, ChevronDown, ChevronUp, Flag, HelpCircle,
} from 'lucide-react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import type { Gap } from '../types'
import type { Entry } from '../types/workspace'
import { SourceScope } from '../components/analysis/SourceScope'
import Pagination from '../components/Pagination'
import { useLibraryDocuments } from './ResearchWorkspace'
import { initialScope, saveAnalysisScope } from '../utils/analysisScope'
import { readGapsResult, saveGapsResult } from '../utils/analysisResults'

/**
 * 研究空白分析页。
 *
 * 排版顺序：来源文献 → 候选线索 →（收起的）历史候选。
 * - 来源文献默认收起，只显示「已选 N/10」与展开箭头；没有结果时展开。
 * - 候选线索是紧凑列表，点开一行才在下方显示完整问题、方向、证据与核验操作。
 * - 本次提取的结果排在前面，之前的候选收进「历史候选」。
 * - 每次结果都记着自己那批来源文献，调整选择不会改写旧结果的来源。
 */

const LEVEL_STEPS: Record<string, number> = { 低: 1, 中: 2, 高: 3 }
const PAGE_SIZE = 5
const STATUS_OPTIONS = ['全部', '待核验', '已核验', '存在疑问']

function sourceCount(gap: Gap): number {
  const ids = new Set([...(gap.support_evidence || []), ...(gap.counter_evidence || [])]
    .map(item => item.doc_id).filter(Boolean))
  return ids.size || gap.match_count || 0
}

function EvidenceLinks({ items }: { items: { doc_id: string; title: string; quote: string; locator: string; page: number }[] }) {
  if (!items.length) return <p className="small muted">暂无可回查证据，需人工判断。</p>
  return <>{items.map((item, index) => <blockquote key={index}>
    <p className="small">{item.quote}</p>
    <Link className="small" to={`/analysis/pdf?doc=${encodeURIComponent(item.doc_id)}&page=${item.page || 1}`}>
      {item.title} · {item.locator}
    </Link>
  </blockquote>)}</>
}

export default function Gaps() {
  const { gaps, refresh, mode, loading, documents } = useData()
  const { docs, issue } = useLibraryDocuments()
  const [params] = useSearchParams()
  const docKey = params.getAll('doc').join(',')

  /** 本次分析范围：URL 参数优先，其次「文献导入 / 我的文献」勾选的同一批文献 */
  const [scoped, setScoped] = useState<string[]>(() => initialScope(params.getAll('doc'), 10))
  const [sourceOpen, setSourceOpen] = useState(true)
  const [filter, setFilter] = useState('全部')
  const [openId, setOpenId] = useState<string | null>(null)
  const [note, setNote] = useState('')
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
  const userToggled = useRef(false)
  const autoOpened = useRef(false)

  // 调整选择后写回本次分析范围：切换到别的分析模块时带的是这一批
  useEffect(() => { saveAnalysisScope(scoped) }, [scoped])

  // 入口带进来的文献变化时跟着切换
  useEffect(() => {
    if (!docKey) return
    const next = [...new Set(docKey.split(','))].filter(Boolean).slice(0, 10)
    if (next.join(',') !== scoped.join(',')) setScoped(next)
  }, [docKey])

  // 已有候选结果时默认收起来源文献（用户手动展开过就不再自动收起）
  useEffect(() => {
    if (userToggled.current || loading) return
    if (gaps.length) setSourceOpen(false)
  }, [gaps, loading])

  // 已转成知识卡片的候选：按实际关联状态显示入口
  useEffect(() => {
    let active = true
    api.knowledgeResults().then(data => {
      if (active) setCards((data.entries || []).filter(entry => entry.kind === 'card'))
    }).catch(() => { if (active) setCards([]) })
    return () => { active = false }
  }, [])

  const batchIds = useMemo(() => new Set((generated || []).map(gap => gap.id)), [generated])
  /** 候选线索池：本批结果排在前面，其余按保存顺序跟上 */
  const primaryRows = useMemo(() => {
    const batch = generated || []
    const rest = gaps.filter(gap => !batchIds.has(gap.id))
    return [...batch, ...rest]
  }, [generated, gaps, batchIds])
  /** 历史候选：本次提取之外的旧线索，单独收起；本批没有结果时不重复列出 */
  const historyRows = useMemo(
    () => (generated && generated.length ? gaps.filter(gap => !batchIds.has(gap.id)) : []),
    [generated, gaps, batchIds])
  const filteredRows = useMemo(
    () => primaryRows.filter(gap => filter === '全部' || gap.status === filter), [primaryRows, filter])
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))
  const pageRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  // 默认展开一条；点同一行收起，点其它行切换
  useEffect(() => {
    if (autoOpened.current || !filteredRows.length) return
    autoOpened.current = true
    setOpenId(filteredRows[0].id)
  }, [filteredRows])

  function changeFilter(value: string) {
    setFilter(value)
    setPage(1)
    autoOpened.current = false
  }

  function changePage(next: number) {
    setPage(next)
    // 翻页后定位到候选列表顶部，来源文献勾选保留
    window.requestAnimationFrame(() => listRef.current?.scrollIntoView({ block: 'start' }))
  }

  async function extract(scope?: string[]) {
    const target = scope && scope.length ? scope : scoped
    setIssueText('')
    setStatus('')
    setBusy(true)
    try {
      const result = await api.analyzeGaps(target)
      setGenerated(result.gaps ?? [])
      setBatchScope(result.scope?.doc_ids || target)
      // 结果连同它自己的来源文献存档：切换页面再回来仍能查到
      saveGapsResult(result.scope?.doc_ids || target, result)
      await refresh()
      // 提取成功后自动收起来源文献
      setSourceOpen(false)
      setPage(1)
      autoOpened.current = false
      const scopeText = result.scope?.doc_ids?.length ? `所选 ${result.scope.doc_ids.length} 篇文献` : '全库文献'
      setStatus(result.gaps?.length
        ? `已按${scopeText}生成 ${result.gaps.length} 条候选线索，其中新增 ${result.new_count ?? 0} 条`
        : `已按${scopeText}重新提取，本次没有生成候选线索`)
    } catch (error) {
      setIssueText((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function verify(id: string, gapStatus: string) {
    setIssueText('')
    try {
      await api.verifyGap(id, gapStatus, note)
      await refresh()
      setStatus('已更新核验状态')
    } catch (error) {
      setIssueText((error as Error).message)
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
    const title = gap.name || gap.question || '未命名线索'
    const level = LEVEL_STEPS[gap.evidence_level || '低'] || 1
    const sources = [...new Set([...(gap.support_evidence || []), ...(gap.counter_evidence || [])]
      .map(item => item.title).filter(Boolean))]
    return <div className={`gap-row${open ? ' is-open' : ''}`} key={gap.id}>
      <button type="button" className="gap-row-head" aria-expanded={open}
        aria-label={open ? `收起《${title}》详情` : `展开《${title}》详情`}
        title={open ? `收起《${title}》详情` : `展开《${title}》详情`}
        onClick={() => setOpenId(open ? null : gap.id)}>
        <span className="gap-row-title">{title}</span>
        {batchIds.has(gap.id) && <span className="gap-row-batch">本批</span>}
        <span className="small muted">{sourceCount(gap)} 篇</span>
        <span className="gap-row-status">{gap.status || '待核验'}</span>
        {open ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
      </button>
      {open && <div className="gap-row-detail">
        <p className="small"><strong>完整问题：</strong>{gap.unresolved || gap.question || '未提及'}</p>
        <p className="small"><strong>潜在方向：</strong>{gap.potential_direction || '需人工判断'}</p>
        <p className="small row gap-level">
          <strong>证据充分度：</strong>
          {[1, 2, 3].map(step => <span key={step} aria-hidden="true"
            style={{ opacity: step <= level ? 1 : 0.2 }}>■</span>)}
          <span>{gap.evidence_level || '低'}</span>
        </p>
        <h4 className="small">支持证据</h4>
        <EvidenceLinks items={gap.support_evidence || []} />
        <h4 className="small">反向证据 / 不确定性</h4>
        <EvidenceLinks items={gap.counter_evidence || []} />
        <h4 className="small">来源文献</h4>
        <p className="small">{sources.length ? sources.join('、') : (gap.source_title || '未标注来源')}</p>
        <p className="small"><strong>核验状态：</strong>{gap.status || '待核验'}
          {gap.human_status ? `（${gap.human_status}）` : ''}</p>
        {gap.verification_note && <p className="small"><strong>核验备注：</strong>{gap.verification_note}</p>}
        <textarea placeholder="核验备注" value={note} onChange={event => setNote(event.target.value)} />
        <div className="row gap-row-actions">
          <button type="button" className="icon-btn" data-tip="确认已核验" aria-label="确认已核验"
            title="确认已核验" onClick={() => void verify(gap.id, '已核验')}>
            <Check size={15} />
          </button>
          <button type="button" className="icon-btn" data-tip="标记存在疑问" aria-label="标记存在疑问"
            title="标记存在疑问" onClick={() => void verify(gap.id, '存在疑问')}>
            <Flag size={15} />
          </button>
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
      <div className="row"><h1>研究空白分析</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>

      <SourceScope docs={docs} ids={scoped} setIds={setScoped} limit={10}
        open={sourceOpen} title="来源文献"
        onToggle={open => { userToggled.current = true; setSourceOpen(open) }}
        actions={<button className="primary" disabled={busy || scoped.length < 2}
          onClick={() => void extract()}>
          {busy ? '提取中…' : '提取线索'}
        </button>} />

      {(issueText || issue) && <p role="alert" className="small">{issueText || issue}</p>}
      {status && <p role="status" className="small">{status}</p>}

      <div className="gaps-list-head" ref={listRef}>
        <h2>候选线索（{filteredRows.length}）</h2>
        <span className="spacer" />
        <select aria-label="筛选候选核验状态" value={filter} onChange={event => changeFilter(event.target.value)}>
          {STATUS_OPTIONS.map(option => <option key={option}>{option}</option>)}
        </select>
      </div>

      {batchScope.length > 0 && <p className="small muted">本批结果基于 {batchScope.length} 篇文献提取。</p>}

      {pageRows.length > 0 && <div className="gap-rows">{pageRows.map(renderRow)}</div>}
      {!pageRows.length && (primaryRows.length
        ? <div className="empty">当前筛选无结果，换个核验状态看看。</div>
        : generated
          ? <div className="empty">本次没有生成候选线索，可扩大文献范围或补充 PDF 后再试。</div>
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
          <p className="small muted">这些是本次提取之前的候选，也在上方候选线索列表里，可用状态筛选定位。</p>
          <ul className="gaps-history-list">
            {historyRows.map(gap => <li key={gap.id}>
              <span className="gap-row-title">{gap.name || gap.question || '未命名线索'}</span>
              <span className="small muted">{sourceCount(gap)} 篇</span>
              <span className="gap-row-status">{gap.status || '待核验'}</span>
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
