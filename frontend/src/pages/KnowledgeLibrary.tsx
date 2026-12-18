import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowDown, ArrowRight, ArrowUp, FileText, Pencil, Plus, RefreshCw, Trash2, X,
} from 'lucide-react'
import { api } from '../services/api'
import type {
  Entry, EntryInput, EntryKind, EntryStage, MaterialExcerpt, Source,
} from '../types/workspace'
import { PaperPicker } from '../components/analysis/SourceScope'
import { useLibraryDocuments } from './ResearchWorkspace'

const STAGE_ORDER: EntryStage[] = ['concept', 'principle', 'example']
const STAGE_LABELS: Record<string, string> = {
  concept: '基础概念', principle: '工作原理', example: '文献实例',
}
const entryKey = (entry: Pick<Entry, 'kind' | 'id'>) => `${entry.kind}:${entry.id}`
const kindLabel = (kind: string) => kind === 'card' ? '知识卡片' : kind === 'package' ? '专题汇编' : '研究素材'

type Overview = {
  entries: Record<string, number>; materials: number; cards: number; packages: number
  documents: number; gaps: number; reports: number
}

/** 知识库统计：只展示真实记录数，不补造数字。 */
function KnowledgeStats({ revision }: { revision: number }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  useEffect(() => {
    let alive = true
    api.knowledgeOverview().then(data => { if (alive) setOverview(data) }).catch(() => undefined)
    return () => { alive = false }
  }, [revision])
  if (!overview) return null
  return <p className="small muted kn-stats">
    研究素材 {overview.materials} · 专题汇编 {overview.packages} · 知识卡片 {overview.cards}
    {' '}· 文献 {overview.documents} · 候选空白 {overview.gaps} · AI 精读报告 {overview.reports}
  </p>
}

function DownloadLinks({ entry }: { entry: Entry }) {
  return <div className="row kn-downloads">
    <a href={api.exportEntry(entry.kind, entry.id, 'docx')} download>下载 Word</a>
    <a href={api.exportEntry(entry.kind, entry.id, 'md')} download>下载 Markdown</a>
  </div>
}

function SourceList({ sources }: { sources: Source[] }) {
  if (!sources.length) return null
  return <ul className="kn-source-list">
    {sources.map(source => <li key={source.id}>
      <Link to={`/papers/manage?doc=${encodeURIComponent(source.id)}`}>{source.title}</Link>
      {source.doi && <span className="small muted"> · DOI {source.doi}</span>}
    </li>)}
  </ul>
}

function sourceSummary(entry: Entry): string {
  const titles = (entry.sources || []).map(source => source.title).filter(Boolean)
  if (titles.length) {
    return `来源：${titles.slice(0, 2).join('、')}${titles.length > 2 ? ` 等 ${titles.length} 篇` : ''}`
  }
  return entry.excerpts?.length ? '来源：精读摘录' : ''
}

function useEntries(kind: EntryKind) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const reload = useCallback(async () => {
    try {
      const items = await api.entries(kind)
      setEntries(items)
      setLoadError('')
    } catch (err) {
      setLoadError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [kind])
  useEffect(() => { void reload() }, [reload])
  return { entries, setEntries, loading, loadError, reload }
}

type Prefill = { title?: string; body?: string; doc_ids?: string[]; stage?: EntryStage }

function prefillFromState(state: unknown): Prefill {
  if (!state || typeof state !== 'object') return {}
  const value = state as Record<string, unknown>
  return {
    title: typeof value.title === 'string' ? value.title : '',
    body: typeof value.body === 'string' ? value.body : '',
    doc_ids: Array.isArray(value.doc_ids) ? value.doc_ids.filter((id): id is string => typeof id === 'string') : [],
    stage: STAGE_ORDER.includes(value.stage as EntryStage) ? value.stage as EntryStage : undefined,
  }
}

/* ───────────────────────── 研究素材 ───────────────────────── */

export function MaterialLibrary() {
  const { docs, issue, loaded: docsReady, reload: reloadDocs } = useLibraryDocuments()
  const location = useLocation()
  const { entries, loading, loadError, reload } = useEntries('material')
  const [revision, setRevision] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [form, setForm] = useState<EntryInput>({ title: '', body: '', doc_ids: [], item_ids: [] })
  const [expanded, setExpanded] = useState<string[]>([])
  const [excerptOpen, setExcerptOpen] = useState(false)
  const [excerpts, setExcerpts] = useState<MaterialExcerpt[]>([])
  const [excerptLoading, setExcerptLoading] = useState(false)
  const [excerptQuery, setExcerptQuery] = useState('')
  const [excerptTitle, setExcerptTitle] = useState('')
  const [pickedKeys, setPickedKeys] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  function startCreate() {
    const prefill = prefillFromState(location.state)
    setEditingId('')
    setForm({ title: prefill.title || '', body: prefill.body || '', doc_ids: prefill.doc_ids || [], item_ids: [] })
    setFormOpen(true)
    setStatus('')
    setError('')
  }

  function startEdit(item: Entry) {
    setEditingId(item.id)
    setForm({
      title: item.title, body: item.body, doc_ids: [...(item.doc_ids || [])], item_ids: [...(item.item_ids || [])],
      stage: item.stage || '', excerpts: item.excerpts || [],
    })
    setFormOpen(true)
    setStatus('')
    setError('')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!form.title.trim()) { setError('请填写素材标题'); return }
    setBusy('save')
    setStatus('')
    setError('')
    try {
      const saved = await api.saveEntry('material', form, editingId || undefined)
      await reload()
      setFormOpen(false)
      setRevision(value => value + 1)
      setStatus(editingId ? `已保存素材《${saved.title}》的修改` : `已添加研究素材《${saved.title}》`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function remove(item: Entry) {
    if (!window.confirm(`删除研究素材「${item.title}」？文献本身不会被删除。`)) return
    setBusy(`delete:${item.id}`)
    setStatus('')
    setError('')
    try {
      await api.deleteEntry('material', item.id)
      await reload()
      setRevision(value => value + 1)
      setStatus(`已删除研究素材《${item.title}》`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function syncAll() {
    setBusy('sync')
    setStatus('')
    setError('')
    try {
      const result = await api.knowledgeSync()
      await reload()
      setRevision(value => value + 1)
      setStatus(result.added > 0
        ? `已把 AI 精读结果同步到素材《${result.entry.title}》：新增 ${result.added} 条摘录${result.skipped ? `，去重跳过 ${result.skipped} 条` : ''}。`
        : `精读结果已全部在素材《${result.entry.title}》中，去重跳过 ${result.skipped} 条，未重复添加。`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function openExcerpts() {
    setExcerptOpen(true)
    setExcerptTitle('')
    setExcerptQuery('')
    setPickedKeys([])
    setStatus('')
    setError('')
    setExcerptLoading(true)
    try {
      const result = await api.knowledgeExcerpts()
      setExcerpts(result.items)
    } catch (err) {
      setError((err as Error).message)
      setExcerpts([])
    } finally {
      setExcerptLoading(false)
    }
  }

  function toggleExcerpt(key: string, checked: boolean) {
    setPickedKeys(list => checked ? [...list.filter(item => item !== key), key] : list.filter(item => item !== key))
  }

  async function addExcerpts() {
    if (!pickedKeys.length) return
    setBusy('excerpts')
    setStatus('')
    setError('')
    try {
      const result = await api.knowledgeMaterialFromExcerpts({ keys: pickedKeys, title: excerptTitle.trim() })
      await reload()
      setRevision(value => value + 1)
      if (result.added > 0) {
        setStatus(`已加入素材《${result.entry.title}》：新增 ${result.added} 条摘录${result.skipped ? `，去重跳过 ${result.skipped} 条` : ''}。`)
        setExcerptOpen(false)
        setPickedKeys([])
      } else {
        setStatus(`所选摘录已在素材《${result.entry.title}》中，已自动去重（跳过 ${result.skipped} 条），没有重复添加。`)
        setPickedKeys([])
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  const needle = excerptQuery.trim().toLowerCase()
  const visibleExcerpts = excerpts.filter(item => !needle
    || [item.doc_title, item.label, item.text].some(value => String(value || '').toLowerCase().includes(needle)))
  const excerptDocCount = new Set(visibleExcerpts.map(item => item.doc_id)).size

  return <section className="research-page kn-page">
    <div className="kn-head">
      <div>
        <h1>研究素材</h1>
        <p className="muted small">把手动整理的要点与 AI 精读报告中的具体摘录收进素材库；同一条摘录重复加入会自动去重。AI 分析结果仅供科研参考，正式引用时请以原始文献为准。</p>
      </div>
      <KnowledgeStats revision={revision} />
    </div>

    <div className="row kn-toolbar">
      <button type="button" className="primary kn-primary" onClick={startCreate}>
        <Plus size={15} aria-hidden /> 添加研究素材
      </button>
      <button type="button" className="btn-light" onClick={() => void openExcerpts()}>
        <FileText size={14} aria-hidden /> 从精读结果选取摘录
      </button>
      <button type="button" className="btn-light" disabled={busy === 'sync'} onClick={() => void syncAll()}>
        <RefreshCw size={14} aria-hidden /> {busy === 'sync' ? '同步中…' : '同步精读结果为素材'}
      </button>
      <span className="spacer" />
      <Link className="small" to="/knowledge/export">导出素材与专题</Link>
    </div>

    {status && <p role="status" className="small kn-status">{status}</p>}
    {(error || loadError || issue) && <p role="alert" className="small kn-error">{error || loadError || issue}</p>}

    {formOpen && <form className="panel research-stack kn-form" onSubmit={save}>
      <div className="row kn-form-head">
        <h2>{editingId ? '编辑研究素材' : '添加研究素材'}</h2>
        <span className="spacer" />
        <button type="button" className="btn-light" onClick={() => setFormOpen(false)}><X size={14} aria-hidden /> 取消</button>
      </div>
      <label className="small">素材标题
        <input required maxLength={250} value={form.title} placeholder="例如：织物应变传感器的水洗耐久性要点"
          onChange={event => setForm(value => ({ ...value, title: event.target.value }))} />
      </label>
      <label className="small">素材内容
        <textarea rows={6} maxLength={50000} value={form.body}
          placeholder="手动填写要点、数据或结论；引用原文时请注明页码。"
          onChange={event => setForm(value => ({ ...value, body: event.target.value }))} />
      </label>
      <div className="kn-picker source-scope">
        <PaperPicker docs={docs} ids={form.doc_ids} limit={20} mode="any"
          docsLoaded={docsReady} onDocsChanged={reloadDocs}
          setIds={ids => setForm(value => ({ ...value, doc_ids: ids }))} />
      </div>
      <div className="row kn-form-actions">
        <button className="primary" type="submit" disabled={busy === 'save' || !form.title.trim()}>
          {busy === 'save' ? '保存中…' : editingId ? '保存修改' : '保存素材'}
        </button>
      </div>
    </form>}

    {excerptOpen && <div className="panel research-stack kn-excerpts">
      <div className="row kn-form-head">
        <h2>从精读结果选取摘录</h2>
        <span className="spacer" />
        <button type="button" className="btn-light" onClick={() => setExcerptOpen(false)}><X size={14} aria-hidden /> 关闭</button>
      </div>
      <p className="small muted">摘录来自已保存的 AI 精读报告（字段讲解与带页码的原文证据）；重复加入同一条摘录会自动去重。</p>
      <label className="small">素材标题（可选）
        <input value={excerptTitle} maxLength={250} placeholder="留空则命名为「精读摘录 · N 条」"
          onChange={event => setExcerptTitle(event.target.value)} />
      </label>
      <div className="row kn-excerpts-bar">
        <input aria-label="搜索摘录" placeholder="按文献题名、标签或摘录内容搜索"
          value={excerptQuery} onChange={event => setExcerptQuery(event.target.value)} />
        <span className="small muted">共 {visibleExcerpts.length} 条摘录 · {excerptDocCount} 篇文献 · 已选 {pickedKeys.length} 条</span>
        <span className="spacer" />
        <button type="button" className="primary" disabled={busy === 'excerpts' || !pickedKeys.length}
          onClick={() => void addExcerpts()}>
          {busy === 'excerpts' ? '加入中…' : `加入研究素材（${pickedKeys.length}）`}
        </button>
      </div>
      {excerptLoading
        ? <p className="small muted">正在读取精读报告…</p>
        : excerpts.length === 0
          ? <div className="empty">还没有可选取的精读摘录。先到「文献解读」完成 AI 精读后再来。</div>
          : visibleExcerpts.length === 0
            ? <p className="small muted">没有符合条件的摘录。</p>
            : <ul className="kn-excerpt-list">
              {visibleExcerpts.map(item => <li key={item.key} className="kn-excerpt-row">
                <label>
                  <input type="checkbox" checked={pickedKeys.includes(item.key)}
                    onChange={event => toggleExcerpt(item.key, event.target.checked)} />
                  <span className="kn-excerpt-main">
                    <span className="kn-excerpt-meta small muted">
                      {item.doc_title} · {item.label}{item.page ? ` · 第 ${item.page} 页` : ''}
                    </span>
                    <span className="kn-excerpt-text">{item.text}</span>
                  </span>
                </label>
              </li>)}
            </ul>}
    </div>}

    {loading
      ? <p className="small muted">正在读取研究素材…</p>
      : entries.length === 0
        ? <div className="empty kn-empty">还没有研究素材。点「添加研究素材」手动填写标题、内容和关联文献，或点「从精读结果选取摘录」把精读中的具体内容加入素材。</div>
        : <ul className="kn-list">
          {entries.map(item => {
            const open = expanded.includes(item.id)
            return <li key={item.id} className="kn-item">
              <div className="kn-item-head">
                <div className="kn-item-main">
                  <h3 className="kn-item-title">{item.title}</h3>
                  <p className="small muted kn-item-meta">
                    {sourceSummary(item) || '手动填写 · 未关联文献'}
                    {item.excerpts?.length ? ` · 摘录 ${item.excerpts.length} 条` : ''}
                    {item.body ? ` · ${item.body.length} 字` : ''}
                    {item.updated_at ? ` · 更新于 ${item.updated_at.slice(0, 10)}` : ''}
                  </p>
                </div>
                <div className="row-actions kn-item-actions">
                  <button type="button" className="btn-light"
                    aria-expanded={open}
                    onClick={() => setExpanded(list => open ? list.filter(id => id !== item.id) : [...list, item.id])}>
                    {open ? '收起内容' : '展开内容'}
                  </button>
                  <button type="button" className="btn-light" onClick={() => startEdit(item)}>
                    <Pencil size={13} aria-hidden /> 编辑
                  </button>
                  <button type="button" className="btn-light danger" disabled={busy === `delete:${item.id}`}
                    onClick={() => void remove(item)}>
                    <Trash2 size={13} aria-hidden /> 删除
                  </button>
                </div>
              </div>
              {open && <div className="kn-item-body">
                <pre className="kn-body-text">{item.body || '（暂无内容）'}</pre>
                {item.excerpts?.length > 0 && <p className="small muted kn-excerpt-note">
                  包含精读摘录：{item.excerpts.map(excerpt =>
                    `${excerpt.doc_title} · ${excerpt.label}${excerpt.page ? ` · 第 ${excerpt.page} 页` : ''}`).join('；')}
                </p>}
                {item.sources?.length > 0 && <div className="kn-sources">
                  <span className="small muted">关联文献</span>
                  <SourceList sources={item.sources} />
                </div>}
                <DownloadLinks entry={item} />
              </div>}
            </li>
          })}
        </ul>}
  </section>
}

/* ───────────────────────── 专题汇编 ───────────────────────── */

export function PackageLibrary() {
  const { entries, loading, loadError, reload } = useEntries('package')
  const [choices, setChoices] = useState<Entry[]>([])
  const [revision, setRevision] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [editingItems, setEditingItems] = useState<Entry[]>([])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [itemIds, setItemIds] = useState<string[]>([])
  const [expanded, setExpanded] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  async function loadChoices() {
    const [materials, cards] = await Promise.all([api.entries('material'), api.entries('card')])
    setChoices([...materials, ...cards])
    return [...materials, ...cards]
  }

  async function startCreate() {
    setStatus('')
    setError('')
    try {
      await loadChoices()
      setEditingId('')
      setEditingItems([])
      setTitle('')
      setBody('')
      setItemIds([])
      setFormOpen(true)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function startEdit(item: Entry) {
    setStatus('')
    setError('')
    try {
      await loadChoices()
      setEditingId(item.id)
      setEditingItems(item.items || [])
      setTitle(item.title)
      setBody(item.body || '')
      setItemIds([...(item.item_ids || [])])
      setFormOpen(true)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  /** 可选内容：现有素材与卡片，加上正在编辑的旧专题里已保存但来源已删除的快照条目 */
  const optionMap = useMemo(() => {
    const map = new Map<string, Entry>()
    for (const item of choices) map.set(entryKey(item), item)
    for (const item of editingItems) {
      const key = entryKey(item)
      if (!map.has(key)) map.set(key, item)
    }
    return map
  }, [choices, editingItems])
  const materialOptions = choices.filter(item => item.kind === 'material')
  const cardOptions = choices.filter(item => item.kind === 'card')
  const legacyOptions = [...optionMap.values()].filter(item =>
    !choices.some(choice => entryKey(choice) === entryKey(item)))

  function addKey(key: string, checked: boolean) {
    setItemIds(list => checked ? [...list.filter(value => value !== key), key] : list.filter(value => value !== key))
  }

  function moveItem(index: number, delta: number) {
    setItemIds(list => {
      const target = index + delta
      if (target < 0 || target >= list.length) return list
      const next = [...list]
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!title.trim()) { setError('请填写专题名称'); return }
    setBusy('save')
    setStatus('')
    setError('')
    try {
      const saved = await api.saveEntry('package', {
        title, body, doc_ids: [], item_ids: itemIds, stage: '', excerpts: [],
      }, editingId || undefined)
      await reload()
      setFormOpen(false)
      setRevision(value => value + 1)
      setStatus(`已保存专题《${saved.title}》，共 ${saved.items.length} 条内容`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function remove(item: Entry) {
    if (!window.confirm(`删除专题「${item.title}」？其中的研究素材与知识卡片不会被删除。`)) return
    setBusy(`delete:${item.id}`)
    setStatus('')
    setError('')
    try {
      await api.deleteEntry('package', item.id)
      await reload()
      setRevision(value => value + 1)
      setStatus(`已删除专题《${item.title}》`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  const orderedItems = itemIds.map(key => ({ key, item: optionMap.get(key) }))

  return <section className="research-page kn-page">
    <div className="kn-head">
      <div>
        <h1>专题汇编</h1>
        <p className="muted small">围绕一个专题，把已有的研究素材与知识卡片按阅读顺序汇编在一起；可以先建空专题，再逐步添加内容。</p>
      </div>
      <KnowledgeStats revision={revision} />
    </div>

    <div className="row kn-toolbar">
      <button type="button" className="primary kn-primary" onClick={() => void startCreate()}>
        <Plus size={15} aria-hidden /> 新建专题
      </button>
    </div>

    {status && <p role="status" className="small kn-status">{status}</p>}
    {(error || loadError) && <p role="alert" className="small kn-error">{error || loadError}</p>}

    {formOpen && <form className="panel research-stack kn-form" onSubmit={save}>
      <div className="row kn-form-head">
        <h2>{editingId ? '编辑专题' : '新建专题'}</h2>
        <span className="spacer" />
        <button type="button" className="btn-light" onClick={() => setFormOpen(false)}><X size={14} aria-hidden /> 取消</button>
      </div>
      <label className="small">专题名称
        <input required maxLength={250} value={title} placeholder="例如：智能纺织品水洗耐久性"
          onChange={event => setTitle(event.target.value)} />
      </label>
      <label className="small">专题说明
        <textarea rows={3} maxLength={50000} value={body} placeholder="这个专题要回答什么问题、收录范围是什么（可稍后补充）。"
          onChange={event => setBody(event.target.value)} />
      </label>

      <div className="kn-package-editor">
        <div className="kn-package-pick">
          <h3>添加内容</h3>
          <p className="small muted">勾选要加入专题的素材或知识卡片，新勾选的内容排在最后，可在右侧调整顺序。</p>
          <fieldset className="kn-choice-group">
            <legend>研究素材（{materialOptions.length}）</legend>
            {materialOptions.map(item => {
              const key = entryKey(item)
              return <label key={key} className="kn-choice">
                <input type="checkbox" checked={itemIds.includes(key)} onChange={event => addKey(key, event.target.checked)} />
                <span className="kn-choice-title">{item.title}</span>
              </label>
            })}
            {!materialOptions.length && <p className="small muted">还没有研究素材，可先到「研究素材」页添加；专题也可以先保存为空。</p>}
          </fieldset>
          <fieldset className="kn-choice-group">
            <legend>知识卡片（{cardOptions.length}）</legend>
            {cardOptions.map(item => {
              const key = entryKey(item)
              return <label key={key} className="kn-choice">
                <input type="checkbox" checked={itemIds.includes(key)} onChange={event => addKey(key, event.target.checked)} />
                <span className="kn-choice-title">{item.title}</span>
                <span className="small muted">{STAGE_LABELS[item.stage || ''] || '未分类'}</span>
              </label>
            })}
            {!cardOptions.length && <p className="small muted">还没有知识卡片。</p>}
          </fieldset>
          {legacyOptions.length > 0 && <fieldset className="kn-choice-group">
            <legend>来源已移除的旧快照（{legacyOptions.length}）</legend>
            {legacyOptions.map(item => {
              const key = entryKey(item)
              return <label key={key} className="kn-choice">
                <input type="checkbox" checked={itemIds.includes(key)} onChange={event => addKey(key, event.target.checked)} />
                <span className="kn-choice-title">{kindLabel(item.kind)} · {item.title}</span>
                <span className="small muted">来源记录已删除，仅保留快照</span>
              </label>
            })}
          </fieldset>}
        </div>

        <div className="kn-package-order">
          <h3>已选内容与顺序（{itemIds.length}）</h3>
          <p className="small muted">保存后按此顺序展示；可以移除条目或上移、下移。</p>
          {orderedItems.length === 0
            ? <p className="small muted kn-order-empty">尚未加入内容。可先保存为空专题，之后再点「编辑内容」补充。</p>
            : <ol className="kn-order-list">
              {orderedItems.map(({ key, item }, index) => <li key={key} className="kn-order-row">
                <span className="kn-order-index">{index + 1}</span>
                <span className="kn-order-main">
                  <span className="kn-order-title">{item?.title || '来源记录不可用'}</span>
                  <span className="small muted">{item ? kindLabel(item.kind) : '未知条目'}</span>
                </span>
                <button type="button" className="icon-btn" aria-label={`上移《${item?.title || key}》`}
                  title="上移" disabled={index === 0} onClick={() => moveItem(index, -1)}>
                  <ArrowUp size={14} />
                </button>
                <button type="button" className="icon-btn" aria-label={`下移《${item?.title || key}》`}
                  title="下移" disabled={index === orderedItems.length - 1} onClick={() => moveItem(index, 1)}>
                  <ArrowDown size={14} />
                </button>
                <button type="button" className="icon-btn danger" aria-label={`移除《${item?.title || key}》`}
                  title="移除条目" onClick={() => addKey(key, false)}>
                  <X size={14} />
                </button>
              </li>)}
            </ol>}
        </div>
      </div>

      <div className="row kn-form-actions">
        <button className="primary" type="submit" disabled={busy === 'save' || !title.trim()}>
          {busy === 'save' ? '保存中…' : '保存专题'}
        </button>
        <span className="small muted">允许保存空专题，稍后再添加内容。</span>
      </div>
    </form>}

    {loading
      ? <p className="small muted">正在读取专题汇编…</p>
      : entries.length === 0
        ? <div className="empty kn-empty">还没有专题汇编。点「新建专题」命名专题并填写说明，再选入已有的研究素材或知识卡片；也可以先建空专题。</div>
        : <ul className="kn-list">
          {entries.map(item => {
            const open = expanded.includes(item.id)
            return <li key={item.id} className="kn-item">
              <div className="kn-item-head">
                <div className="kn-item-main">
                  <h3 className="kn-item-title">{item.title}</h3>
                  <p className="small muted kn-item-meta">
                    包含 {item.items?.length || 0} 条内容
                    {item.updated_at ? ` · 更新于 ${item.updated_at.slice(0, 10)}` : ''}
                    {item.body ? ` · 说明 ${item.body.length} 字` : ''}
                  </p>
                </div>
                <div className="row-actions kn-item-actions">
                  <button type="button" className="btn-light" aria-expanded={open}
                    onClick={() => setExpanded(list => open ? list.filter(id => id !== item.id) : [...list, item.id])}>
                    {open ? '收起内容' : '展开内容'}
                  </button>
                  <button type="button" className="btn-light" onClick={() => void startEdit(item)}>
                    <Pencil size={13} aria-hidden /> 编辑内容
                  </button>
                  <button type="button" className="btn-light danger" disabled={busy === `delete:${item.id}`}
                    onClick={() => void remove(item)}>
                    <Trash2 size={13} aria-hidden /> 删除
                  </button>
                </div>
              </div>
              {open && <div className="kn-item-body">
                {item.body && <pre className="kn-body-text">{item.body}</pre>}
                {item.items?.length > 0
                  ? <ol className="kn-preview-list">
                    {item.items.map((entry, index) => <li key={`${entryKey(entry)}:${index}`} className="kn-preview-row">
                      <span className="kn-order-index">{index + 1}</span>
                      <span className="kn-order-main">
                        <span className="kn-order-title">{entry.title}</span>
                        <span className="small muted">{kindLabel(entry.kind)}</span>
                      </span>
                    </li>)}
                  </ol>
                  : <p className="small muted">空专题：点「编辑内容」添加研究素材或知识卡片。</p>}
                <div className="kn-sources">
                  <SourceList sources={item.sources} />
                </div>
                <DownloadLinks entry={item} />
              </div>}
            </li>
          })}
        </ul>}
  </section>
}

/* ───────────────────────── 知识卡片 ───────────────────────── */

export function CardLibrary() {
  const { docs, issue, loaded: docsReady, reload: reloadDocs } = useLibraryDocuments()
  const location = useLocation()
  const { entries, loading, loadError, reload } = useEntries('card')
  const [revision, setRevision] = useState(0)
  const [activeId, setActiveId] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [editingMeta, setEditingMeta] = useState<{ item_ids: string[]; excerpts: EntryInput['excerpts'] }>({ item_ids: [], excerpts: [] })
  const [title, setTitle] = useState('')
  const [stage, setStage] = useState<EntryStage>('concept')
  const [body, setBody] = useState('')
  const [docIds, setDocIds] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  /** 学习路径顺序：基础概念 → 工作原理 → 文献实例，最后是未分类的旧卡片 */
  const ordered = useMemo(() => {
    const sorted = [...entries]
    const groups = STAGE_ORDER.map(stageKey => sorted
      .filter(item => item.stage === stageKey)
      .sort((a, b) => (a.updated_at || '').localeCompare(b.updated_at || '') || a.id.localeCompare(b.id)))
    const others = sorted.filter(item => !STAGE_ORDER.includes(item.stage as EntryStage))
    return groups.flat().concat(others)
  }, [entries])

  const active = ordered.find(item => item.id === activeId) || ordered[0]
  const activeIndex = active ? ordered.findIndex(item => item.id === active.id) : -1
  const nextCard = activeIndex >= 0 ? ordered[activeIndex + 1] : undefined
  const unclassified = ordered.filter(item => !STAGE_ORDER.includes(item.stage as EntryStage))

  useEffect(() => {
    if (activeId && !entries.some(item => item.id === activeId)) setActiveId('')
  }, [entries, activeId])

  function startCreate() {
    const prefill = prefillFromState(location.state)
    setEditingId('')
    setEditingMeta({ item_ids: [], excerpts: [] })
    setTitle(prefill.title || '')
    setStage(prefill.stage || 'concept')
    setBody(prefill.body || '')
    setDocIds(prefill.doc_ids || [])
    setFormOpen(true)
    setStatus('')
    setError('')
  }

  function startEdit(item: Entry) {
    setEditingId(item.id)
    setEditingMeta({ item_ids: [...(item.item_ids || [])], excerpts: item.excerpts || [] })
    setTitle(item.title)
    setStage((STAGE_ORDER.includes(item.stage as EntryStage) ? item.stage : 'concept') as EntryStage)
    setBody(item.body || '')
    setDocIds([...(item.doc_ids || [])])
    setFormOpen(true)
    setStatus('')
    setError('')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!title.trim()) { setError('请填写卡片标题（一个知识点）'); return }
    if (!body.trim()) { setError('请填写通俗解释，一卡讲清一个知识点'); return }
    setBusy('save')
    setStatus('')
    setError('')
    try {
      const saved = await api.saveEntry('card', {
        title, body, doc_ids: docIds, item_ids: editingMeta.item_ids, stage, excerpts: editingMeta.excerpts,
      }, editingId || undefined)
      await reload()
      setActiveId(saved.id)
      setFormOpen(false)
      setRevision(value => value + 1)
      setStatus(editingId ? `已保存卡片《${saved.title}》的修改` : `已制作知识卡片《${saved.title}》`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function remove(item: Entry) {
    if (!window.confirm(`删除知识卡片「${item.title}」？来源文献会保留在文献库，专题汇编中对该卡片的引用会同步移除。`)) return
    setBusy(`delete:${item.id}`)
    setStatus('')
    setError('')
    try {
      const result = await api.deleteEntry('card', item.id)
      const remaining = ordered.filter(entry => entry.id !== item.id)
      const keep = nextCard && nextCard.id !== item.id ? nextCard : remaining[Math.min(Math.max(activeIndex, 0), remaining.length - 1)]
      await reload()
      setActiveId(keep?.id || '')
      setRevision(value => value + 1)
      const count = result.packages_updated?.length || 0
      setStatus(count > 0
        ? `已删除卡片《${item.title}》，来源文献保留；已同步从 ${count} 个专题中移除该卡片引用。`
        : `已删除卡片《${item.title}》，来源文献保留；没有专题引用该卡片。`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy('')
    }
  }

  return <section className="research-page kn-page">
    <div className="kn-head">
      <div>
        <h1>知识卡片</h1>
        <p className="muted small">知识卡片是最后一步可选学习入口：一卡讲清一个知识点，按「基础概念 → 工作原理 → 文献实例」的路径由浅入深阅读。AI 分析结果仅供科研参考，正式引用时请以原始文献为准。</p>
      </div>
      <KnowledgeStats revision={revision} />
    </div>

    <div className="row kn-toolbar">
      <button type="button" className="primary kn-primary" onClick={startCreate}>
        <Plus size={15} aria-hidden /> 制作卡片
      </button>
      <span className="small muted kn-path-hint">
        学习路径：基础概念 <ArrowRight size={12} aria-hidden /> 工作原理 <ArrowRight size={12} aria-hidden /> 文献实例
      </span>
    </div>

    {status && <p role="status" className="small kn-status">{status}</p>}
    {(error || loadError || issue) && <p role="alert" className="small kn-error">{error || loadError || issue}</p>}

    {formOpen && <form className="panel research-stack kn-form" onSubmit={save}>
      <div className="row kn-form-head">
        <h2>{editingId ? '编辑知识卡片' : '制作卡片'}</h2>
        <span className="spacer" />
        <button type="button" className="btn-light" onClick={() => setFormOpen(false)}><X size={14} aria-hidden /> 取消</button>
      </div>
      <div className="kn-form-grid">
        <label className="small">卡片标题（一个知识点）
          <input required maxLength={250} value={title} placeholder="例如：什么是织物的水洗尺寸稳定性"
            onChange={event => setTitle(event.target.value)} />
        </label>
        <label className="small">学习阶段
          <select value={stage} onChange={event => setStage(event.target.value as EntryStage)}>
            {STAGE_ORDER.map(value => <option key={value} value={value}>{STAGE_LABELS[value]}</option>)}
          </select>
        </label>
      </div>
      <label className="small">通俗解释
        <textarea rows={6} maxLength={50000} value={body}
          placeholder="用初学者能看懂的话讲清这一个知识点；涉及数据或结论时注明出自哪篇文献。"
          onChange={event => setBody(event.target.value)} />
      </label>
      <div className="kn-picker source-scope">
        <PaperPicker docs={docs} ids={docIds} limit={100} mode="any" showLegend
          docsLoaded={docsReady} onDocsChanged={reloadDocs} setIds={setDocIds} />
      </div>
      <div className="row kn-form-actions">
        <button className="primary" type="submit" disabled={busy === 'save' || !title.trim() || !body.trim()}>
          {busy === 'save' ? '保存中…' : editingId ? '保存修改' : '保存卡片'}
        </button>
      </div>
    </form>}

    {loading
      ? <p className="small muted">正在读取知识卡片…</p>
      : entries.length === 0
        ? <div className="empty kn-empty">还没有知识卡片。点「制作卡片」写下第一个基础概念，再逐步补充工作原理与文献实例。</div>
        : <>
          <div className="kn-path" aria-label="学习路径">
            {STAGE_ORDER.map(value => {
              const list = ordered.filter(item => item.stage === value)
              return <div key={value} className="kn-stage">
                <span className="kn-stage-label">{STAGE_LABELS[value]}</span>
                <div className="kn-stage-cards">
                  {list.length
                    ? list.map(card => <button key={card.id} type="button"
                      className={`kn-chip${active?.id === card.id ? ' is-active' : ''}`}
                      aria-pressed={active?.id === card.id} title={card.title}
                      onClick={() => { setActiveId(card.id); setStatus('') }}>{card.title}</button>)
                    : <span className="small muted kn-stage-empty">待制作</span>}
                </div>
              </div>
            })}
            {unclassified.length > 0 && <div className="kn-stage kn-stage-other">
              <span className="kn-stage-label">未分类（旧卡片，可点「编辑」归入学习阶段）</span>
              <div className="kn-stage-cards">
                {unclassified.map(card => <button key={card.id} type="button"
                  className={`kn-chip${active?.id === card.id ? ' is-active' : ''}`}
                  aria-pressed={active?.id === card.id} title={card.title}
                  onClick={() => { setActiveId(card.id); setStatus('') }}>{card.title}</button>)}
              </div>
            </div>}
          </div>

          {active && <article key={active.id} className="panel kn-card">
            <div className="kn-card-head">
              <span className="badge kn-stage-badge">{STAGE_LABELS[active.stage || ''] || '未分类'}</span>
              <h2>{active.title}</h2>
              <span className="small muted kn-card-pos">{activeIndex + 1} / {ordered.length}</span>
            </div>
            <div className="kn-card-body">
              <p className="small muted kn-plain-label">通俗解释</p>
              <pre className="kn-body-text kn-card-text">{active.body || '这张卡片还没有填写解释内容，点「编辑」补充。'}</pre>
            </div>
            <div className="kn-card-sources">
              <p className="small muted kn-plain-label">来源文献</p>
              {active.sources?.length
                ? <SourceList sources={active.sources} />
                : <p className="small muted">未关联来源文献</p>}
            </div>
            <div className="row kn-card-foot">
              <button type="button" className="btn-light" onClick={() => startEdit(active)}>
                <Pencil size={13} aria-hidden /> 编辑
              </button>
              <button type="button" className="btn-light danger" disabled={busy === `delete:${active.id}`}
                onClick={() => void remove(active)}>
                <Trash2 size={13} aria-hidden /> 删除
              </button>
              <span className="spacer" />
              {nextCard
                ? <button type="button" className="kn-next" onClick={() => { setActiveId(nextCard.id); setStatus('') }}>
                  下一张卡：{nextCard.title} <ArrowRight size={14} aria-hidden />
                </button>
                : <span className="small muted kn-path-end">已是学习路径的最后一张卡</span>}
            </div>
          </article>}
        </>}
  </section>
}

/* ───────────────────────── 素材导出 ───────────────────────── */

export function MaterialExport() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    Promise.all([api.entries('material'), api.entries('package')]).then(items => setEntries(items.flat()))
      .catch(error => setError(error.message)).finally(() => setLoading(false))
  }, [])
  const entry = entries.find(item => entryKey(item) === selected)
  return <section className="research-page">
    <h1>素材导出</h1>
    <div className="panel research-stack">
      <label>选择已保存的素材或专题汇编
        <select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">请选择</option>
          {entries.map(item => <option key={entryKey(item)} value={entryKey(item)}>
            {kindLabel(item.kind)} · {item.title}
          </option>)}
        </select>
      </label>
      {loading && <p role="status">正在读取已保存的素材…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !entries.length && <Link to="/knowledge/materials">前往研究素材</Link>}
      {entry && <>
        <h2>{entry.title}</h2>
        <pre>{entry.body}</pre>
        <DownloadLinks entry={entry} />
      </>}
    </div>
  </section>
}
