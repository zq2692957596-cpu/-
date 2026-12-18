import { useContext, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Pencil, X } from 'lucide-react'
import { api } from '../../services/api'
import type { Document, Eligibility } from '../../types'
import { admitSelection, assessDoc, authorYear, isEligible, titleProblem } from '../../utils/eligibility'
import { getAnalysisScope, setAnalysisScope } from '../../utils/analysisScope'
import { InWorkflowContext, requestWorkflowSection } from '../../utils/workflowNav'

/** 分析状态标签：可分析 / 题名待核验 / 待补全 */
function StatusBadge({ info }: { info: Eligibility }) {
  const tone = info.eligible ? 'ok' : info.status === 'title_unverified' ? 'warn' : 'pending'
  const tip = [...info.reasons, ...(info.next_actions.length ? [`下一步：${info.next_actions.join('；')}`] : [])].join('；')
  return <span className={`source-status is-${tone}`} title={tip || info.label}>
    {info.eligible ? <CheckCircle2 size={12} aria-hidden /> : <AlertTriangle size={12} aria-hidden />}
    {info.label}
  </span>
}

/** 题名待核验时的修正入口：保存完整题名后刷新文献列表，资格随之更新。 */
function TitleFix({ doc, onDocsChanged }: { doc: Document; onDocsChanged?: () => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(doc.title || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    const next = value.trim().replace(/\s+/g, ' ')
    const problem = titleProblem(next)
    if (problem) {
      setError(`题名仍不可用：${problem}。请对照原文首页填写完整题名。`)
      return
    }
    setBusy(true)
    setError('')
    try {
      const outcome = await api.updatePaper(doc.id, { title: next })
      setEditing(false)
      if (outcome?.warnings?.length) setError(outcome.warnings.join('；'))
      onDocsChanged?.()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '题名保存失败')
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return <button type="button" className="link-btn source-fix-btn"
      aria-label={`修正《${doc.title || '未命名文献'}》的题名`}
      onClick={() => { setValue(doc.title || ''); setError(''); setEditing(true) }}>
      <Pencil size={12} aria-hidden /> 修正题名
    </button>
  }
  return <div className="source-title-fix">
    <label className="small">修正题名（以原文为准）
      <input value={value} maxLength={250} autoFocus aria-label="修正后的题名"
        onChange={event => setValue(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); void save() }
          if (event.key === 'Escape') setEditing(false)
        }} />
    </label>
    <div className="row">
      <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
        {busy ? '保存中…' : '保存题名'}
      </button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)}>取消</button>
    </div>
    {error && <p role="alert" className="small">{error}</p>}
  </div>
}

/** 待补全文献的下一步入口：缺原文去「我的文献」补传，缺精读去「文献解读」。 */
function NextStepLink({ doc, info }: { doc: Document; info: Eligibility }) {
  const inWorkflow = useContext(InWorkflowContext)
  const needsReport = info.issues.some(issue => issue === 'report_empty' || issue === 'report_untraceable')
  const hasContentIssue = info.issues.some(issue => [
    'bibliographic_only', 'parse_failed', 'parse_pending', 'report_empty', 'report_untraceable',
  ].includes(issue))
  if (info.eligible || !hasContentIssue) return null
  const to = needsReport
    ? `/analysis/interpret?doc=${encodeURIComponent(doc.id)}`
    : `/papers/manage?doc=${encodeURIComponent(doc.id)}`
  return <Link className="source-row-link" to={to}
    onClick={event => {
      // 单页模式：去文献解读补全精读直接带到解读环节，并把这篇加入本批文献
      if (!inWorkflow || !needsReport) return
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      const current = getAnalysisScope()
      if (!current.includes(doc.id)) setAnalysisScope([...current, doc.id].slice(0, 10))
      requestWorkflowSection('interpret')
    }}>
    {needsReport ? '去文献解读补全精读' : '去我的文献补全'}
  </Link>
}

function SelectedDocRow({ doc, onRemove, onDocsChanged }: {
  doc?: Document; onRemove: () => void; onDocsChanged?: () => void
}) {
  if (!doc) {
    return <li className="source-row is-missing">
      <div className="source-row-main">
        <span className="source-row-title">原记录当前不可用（已从文献库移除）</span>
        <span className="source-row-reason">已失效 → 从本批中移除该文献，或重新选择</span>
      </div>
      <span className="source-status is-missing"><AlertTriangle size={12} aria-hidden />已失效</span>
      <button type="button" className="icon-btn" data-tip="移出本批" aria-label="移出本批"
        title="移出本批" onClick={onRemove}><X size={14} /></button>
    </li>
  }
  const info = assessDoc(doc)
  return <li className={`source-row is-${info.status}`}>
    <div className="source-row-main">
      <span className="source-row-title" title={doc.title}>{doc.title || '未命名文献'}</span>
      <span className="source-row-meta">
        {authorYear(doc, '作者 · 年份未知')}{doc.doi ? ` · DOI ${doc.doi}` : ''}
      </span>
      {!info.eligible && <span className="source-row-reason">
        {info.reasons.join('；')}{info.next_actions.length ? ` → 下一步：${info.next_actions.join('；')}` : ''}
      </span>}
      {!info.eligible && <span className="source-row-links">
        {info.issues.includes('title_unverified') && <TitleFix doc={doc} onDocsChanged={onDocsChanged} />}
        <NextStepLink doc={doc} info={info} />
      </span>}
    </div>
    <StatusBadge info={info} />
    <button type="button" className="icon-btn" data-tip="移出本批" aria-label={`将《${doc.title || '未命名文献'}》移出本批`}
      title="移出本批" onClick={onRemove}><X size={14} /></button>
  </li>
}

/**
 * 候选文献选择器：按题名、作者或 DOI 搜索。
 * - 可分析文献可勾选；与已选文献 DOI 相同或已达上限的会禁用并说明原因；
 * - 待补全文献单独成组，写明原因与下一步操作（异常题名可直接修正）；
 * - mode='any' 用于知识库关联文献，待补全文献也可勾选。
 */
export function PaperPicker({ docs, ids, setIds, limit, showLegend = true, onDocsChanged, docsLoaded = true, mode = 'analysis' }: {
  docs: Document[]
  ids: string[]
  setIds: (ids: string[]) => void
  limit: number
  showLegend?: boolean
  onDocsChanged?: () => void
  docsLoaded?: boolean
  mode?: 'analysis' | 'any'
}) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const matchesQuery = (doc: Document) => !needle || [doc.title, doc.doi, ...(doc.authors || [])]
    .some(value => String(value || '').toLowerCase().includes(needle))
  const byId = new Map(docs.map(doc => [doc.id, doc]))
  const candidates = docs.filter(matchesQuery)
  const selectable = candidates.filter(doc => isEligible(doc))
  const incomplete = candidates.filter(doc => !isEligible(doc))
  const removed = ids.filter(id => !byId.has(id))

  /** 已选文献的 DOI -> 文献：用于按 DOI 去重提示 */
  const selectedDois = new Map<string, Document>()
  for (const id of ids) {
    const doc = byId.get(id)
    const doi = (doc?.doi || '').trim().toLowerCase()
    if (doc && doi && !selectedDois.has(doi)) selectedDois.set(doi, doc)
  }
  const doiClash = (doc: Document): Document | undefined => {
    if (ids.includes(doc.id)) return undefined
    const doi = (doc.doi || '').trim().toLowerCase()
    return doi ? selectedDois.get(doi) : undefined
  }

  function toggle(doc: Document, checked: boolean) {
    if (!checked) { setIds(ids.filter(id => id !== doc.id)); return }
    if (ids.includes(doc.id) || ids.length >= limit || doiClash(doc)) return
    setIds([...ids, doc.id])
  }

  return <fieldset className="workspace-picker source-picker">
    {showLegend && <legend>来源文献 · 已选 {ids.length}/{limit}</legend>}
    {!docsLoaded && <p className="small muted">正在载入文献…</p>}
    {docsLoaded && docs.length > 0 && <>
      <input aria-label="按题名、作者或 DOI 搜索文献" placeholder="按题名、作者或 DOI 搜索" value={query}
        onChange={event => setQuery(event.target.value)} />
      <div className="workspace-checkboxes source-candidates">
        {selectable.map(doc => {
          const info = assessDoc(doc)
          const checked = ids.includes(doc.id)
          const clash = doiClash(doc)
          const full = !checked && ids.length >= limit
          const disabled = !checked && (full || Boolean(clash))
          const extra = clash ? ` · 与已选《${clash.title}》DOI 相同，已按 DOI 去重` : full ? ` · 已达 ${limit} 篇上限` : ''
          return <label key={doc.id} className={`source-candidate${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}
            title={extra ? extra.replace(/^ · /, '') : `可分析（${info.source === 'report' ? '精读成功' : '解析成功'}）`}>
            <input type="checkbox" checked={checked} disabled={disabled}
              onChange={event => toggle(doc, event.target.checked)} />
            <span className="source-candidate-main">
              <span className="source-row-title">{doc.title || '未命名文献'}</span>
              <span className="source-row-meta">
                {authorYear(doc, '作者 · 年份未知')}{doc.doi ? ` · DOI ${doc.doi}` : ''}{extra}
              </span>
            </span>
            <StatusBadge info={info} />
          </label>
        })}
        {!selectable.length && <p className="small muted">
          {needle ? '没有符合条件的可分析文献。' : '当前文献库里没有可分析的文献。'}
        </p>}
      </div>
      {incomplete.length > 0 && <div className="source-incomplete">
        <h4>待补全（{incomplete.length}）
          <span className="small muted"> · 补齐原文/精读或修正题名后才能进入对比、研究空白与图谱</span>
        </h4>
        <ul className="source-incomplete-list">
          {incomplete.map(doc => {
            const info = assessDoc(doc)
            const checked = ids.includes(doc.id)
            const canPick = mode === 'any'
            return <li key={doc.id} className={`source-incomplete-row is-${info.status}`}>
              {canPick && <input type="checkbox" checked={checked}
                disabled={!checked && ids.length >= limit}
                aria-label={`选择《${doc.title || '未命名文献'}》`}
                onChange={event => toggle(doc, event.target.checked)} />}
              <div className="source-row-main">
                <span className="source-row-title">{doc.title || '未命名文献'}</span>
                <span className="source-row-meta">
                  {authorYear(doc, '作者 · 年份未知')}{doc.doi ? ` · DOI ${doc.doi}` : ''}
                </span>
                <span className="source-row-reason">
                  {info.reasons.join('；')}{info.next_actions.length ? ` → 下一步：${info.next_actions.join('；')}` : ''}
                </span>
                <span className="source-row-links">
                  {info.issues.includes('title_unverified') && <TitleFix doc={doc} onDocsChanged={onDocsChanged} />}
                  <NextStepLink doc={doc} info={info} />
                </span>
              </div>
              <StatusBadge info={info} />
            </li>
          })}
        </ul>
      </div>}
    </>}
    {docsLoaded && docs.length === 0 && <Link to="/papers">前往文献导入</Link>}
    {removed.map(id => <div key={id} className="source-removed-row">
      <span className="small">原记录当前不可用（已从文献库移除）</span>
      <button type="button" className="link-btn" onClick={() => setIds(ids.filter(value => value !== id))}>移出本批</button>
    </div>)}
  </fieldset>
}

/**
 * 来源文献区（Spec A-4）：
 * - 默认展示本次选中的文献与数量，每条按「真实题名 / 作者 · 年份 / 分析状态」显示；
 * - 点击「调整文献」才展开候选列表（搜索、勾选、待补全分组）；
 * - 待补全 / 题名待核验的文献写明原因与下一步操作，异常题名可直接修正；
 * - 传入 minimum 时提示「还差几篇」，供页面禁用生成按钮。
 */
export function SourceScope({ docs, ids, setIds, limit = 10, open, onToggle, actions, title = '来源文献',
  minimum, onDocsChanged, docsLoaded = true }: {
  docs: Document[]
  ids: string[]
  setIds: (ids: string[]) => void
  limit?: number
  open: boolean
  onToggle: (open: boolean) => void
  /** 固定在标题行、折叠时也露出来的主操作 */
  actions?: React.ReactNode
  title?: string
  /** 生成分析至少需要的可分析文献篇数；不传则不提示缺口 */
  minimum?: number
  /** 修正题名等操作后刷新文献列表 */
  onDocsChanged?: () => void
  /** 文献列表是否已载入（未载入时不把已选文献误判为失效） */
  docsLoaded?: boolean
}) {
  const canonical = [...new Set(ids.filter(Boolean))]
  const byId = new Map(docs.map(doc => [doc.id, doc]))
  const selection = admitSelection(docs, canonical, minimum ?? 0)
  const excludedCount = selection.excluded.length
  const remove = (id: string) => setIds(ids.filter(value => value !== id))

  return <div className="panel research-stack source-scope">
    <div className="row source-scope-head">
      <span className="source-scope-title">{title} · 已选 {canonical.length} 篇
        {limit ? <span className="small muted">（最多 {limit} 篇）</span> : null}
      </span>
      <button type="button" className="btn-light source-scope-adjust" aria-expanded={open}
        aria-label={open ? '收起候选文献' : '调整文献'}
        title={open ? '收起候选文献' : '展开候选文献列表，调整本批文献'}
        onClick={() => onToggle(!open)}>
        {open ? '收起候选' : '调整文献'}
      </button>
      <span className="spacer" />
      {actions}
    </div>

    {!docsLoaded
      ? <p className="small muted">正在载入文献…</p>
      : canonical.length === 0
        ? <p className="small muted">本批还没有文献：点「调整文献」从候选列表中选择。</p>
        : <ul className="source-selected" aria-label={`${title}：已选 ${canonical.length} 篇`}>
          {canonical.map(id => <SelectedDocRow key={id} doc={byId.get(id)}
            onRemove={() => remove(id)} onDocsChanged={onDocsChanged} />)}
        </ul>}

    {docsLoaded && minimum !== undefined && selection.shortage > 0 && <p className="small source-shortage" role="status">
      当前可分析 {selection.eligibleIds.length} 篇，至少需要 {minimum} 篇，还差 {selection.shortage} 篇
      {excludedCount > 0 ? `；另有 ${excludedCount} 篇待补全、题名待核验或重复` : ''}。
    </p>}
    {docsLoaded && minimum !== undefined && selection.shortage === 0 && excludedCount > 0 && <p className="small muted source-shortage">
      {excludedCount} 篇未纳入分析（待补全 / 题名待核验 / 重复），本次只使用可分析的 {selection.eligibleIds.length} 篇。
    </p>}

    <div className="source-scope-body" hidden={!open}>
      <PaperPicker docs={docs} ids={ids} setIds={setIds} limit={limit} showLegend={false}
        onDocsChanged={onDocsChanged} docsLoaded={docsLoaded} />
    </div>
  </div>
}
