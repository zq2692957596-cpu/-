import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  ArrowDown, ArrowUp, BookOpenText, Download, FileText, Folder, FolderPlus, LayoutGrid, LayoutList,
  LibraryBig, ListFilter, Pencil, Plus, RotateCcw, Search, Sparkles, Star, StarOff, Trash2, Wand2, X,
} from 'lucide-react'
import { api } from '../services/api'
import { AnalysisActionButton } from '../components/AnalysisActionButton'
import ChatPanel from '../components/chat/ChatPanel'
import type { ChatSuggestion } from '../components/chat/ChatPanel'
import { useChatThread } from '../components/chat/useChatThread'
import FavoriteToast from '../components/FavoriteToast'
import EmptyLibrary from '../components/EmptyLibrary'
import Pagination from '../components/Pagination'
import PaperEntry from '../components/PaperEntry'
import SmartGroupForm, { emptySmartRule } from '../components/SmartGroupForm'
import type { SmartRule } from '../components/SmartGroupForm'
import {
  clearAnalysisReturn, mainScrollTop, readAnalysisReturn, restoreScrollWhenReady, saveAnalysisReturn,
} from '../utils/analysisReturn'
import { saveAnalysisScope } from '../utils/analysisScope'
import { InWorkflowContext, requestWorkflowSection } from '../utils/workflowNav'
import { admitSelection, assessDoc } from '../utils/eligibility'
import type { Document, LibraryFolder, Paper, PaperList, SmartRuleFields, TrashPaper } from '../types'

/** 每页最多展示 10 篇文献，所有模块共用这一分页规则 */
const PAGE_SIZE = 10

/** 文献详情里的问答示例：类别 + 具体示例 */
const DETAIL_SUGGESTIONS: ChatSuggestion[] = [
  { label: '总结要点', text: '用三句话总结核心贡献', prompt: '请用三句话总结这篇文献的核心贡献，并标注来源。' },
  { label: '提取方法', text: '它用了什么实验方法与表征手段', prompt: '请列出这篇文献使用的研究方法、实验条件与表征手段。' },
  { label: '对照局限', text: '这篇文献的局限在哪里', prompt: '请指出这篇文献的局限之处，并说明判断依据。' },
  { label: '延伸方向', text: '给我 3 个可以继续研究的方向', prompt: '基于这篇文献，请给出 3 个可以继续研究的方向。' },
]

type ModuleKey = 'library' | 'groups' | 'favorites' | 'trash'

const MODULES: { key: ModuleKey; label: string; icon: typeof LibraryBig }[] = [
  { key: 'library', label: '我的文献', icon: LibraryBig },
  { key: 'groups', label: '我的分组', icon: Folder },
  { key: 'favorites', label: '我的收藏', icon: Star },
  { key: 'trash', label: '回收站', icon: Trash2 },
]

/** Spec C：排序只有四个字段，方向单独用箭头切换。 */
type SortField = 'created' | 'published' | 'read' | 'title'
type SortDir = 'desc' | 'asc'

const SORT_FIELDS: { value: SortField; label: string; defaultDir: SortDir }[] = [
  { value: 'created', label: '导入时间', defaultDir: 'desc' },
  { value: 'published', label: '发表时间', defaultDir: 'desc' },
  { value: 'read', label: '最近阅读', defaultDir: 'desc' },
  { value: 'title', label: '文献标题', defaultDir: 'asc' },
]

/** 把字段+方向映射为后端 sort 参数。前三项默认最近在前，标题默认升序。 */
const sortParam = (field: SortField, dir: SortDir): string => `${field}_${dir}`

/** 方向箭头悬停提示，写清当前与点击后的含义。 */
const directionHint = (field: SortField, dir: SortDir): string => {
  const label = SORT_FIELDS.find(option => option.value === field)?.label || field
  const near = field === 'title' ? (dir === 'asc' ? 'A→Z' : 'Z→A') : (dir === 'desc' ? '最近在前' : '最早在前')
  const after = field === 'title' ? (dir === 'asc' ? 'Z→A' : 'A→Z') : (dir === 'desc' ? '最早在前' : '最近在前')
  return `当前：${label}${near}，点击改为${after}`
}

const CATEGORIES: [string, string][] = [
  ['all', '全部状态'],
  ['imported', '已导入'],
  ['pending_parse', '待解析'],
  ['parsed', '已解析'],
  ['pending_ai', '待 AI 分析'],
  ['analyzed', '已完成分析'],
  ['failed', '导入失败'],
]

/** 每个模块独立保存的界面状态：分页位置、筛选条件、视图与所选分组 */
interface ModuleState {
  page: number
  q: string
  sort: string
  category: string
  view: 'list' | 'card'
  groupId: string
}

const SORT_PREF_KEY = 'k04-library-sort'

/** 读取上次选择的排序（字段 + 方向）；非法值回落为导入时间倒序。 */
const readSortPref = (): string => {
  try {
    const raw = localStorage.getItem(SORT_PREF_KEY)
    const [field, dir] = (raw || '').split('_') as [SortField, SortDir]
    if (SORT_FIELDS.some(option => option.value === field) && (dir === 'asc' || dir === 'desc')) {
      return `${field}_${dir}`
    }
  } catch { /* ignore */ }
  return 'created_desc'
}

const saveSortPref = (sort: string) => {
  try { localStorage.setItem(SORT_PREF_KEY, sort) } catch { /* ignore */ }
}

const splitSort = (sort: string): { field: SortField; dir: SortDir } => {
  const [field, dir] = sort.split('_') as [SortField, SortDir]
  const validField = SORT_FIELDS.some(option => option.value === field) ? field : 'created'
  const validDir = dir === 'asc' || dir === 'desc' ? dir : 'desc'
  return { field: validField, dir: validDir }
}

const makeState = (): ModuleState => ({
  page: 1, q: '', sort: readSortPref(), category: 'all',
  view: (localStorage.getItem('k04-library-view') === 'card' ? 'card' : 'list'),
  groupId: '',
})

const emptyEdit = (paper: Paper) => ({
  title: paper.title,
  authors: paper.authors.join('; '),
  year: paper.year ? String(paper.year) : '',
  doi: paper.doi,
  journal: paper.journal,
  keywords: paper.keywords.join('; '),
  published_at: paper.published_at,
  abstract: paper.abstract,
  methods: paper.methods,
  materials: paper.materials,
  results: paper.results,
})

const pdfState = (paper: Paper) => {
  if (paper.pdf_path) return paper.parse_status === '未提取到文本' ? '未提取到文本' : '已上传'
  return paper.parse_status === '仅题录' ? '仅题录' : '未上传'
}

const metaLine = (paper: Paper) => [
  paper.authors.slice(0, 3).join('；') || '作者未知',
  paper.year ? `${paper.year}` : '年份未知',
  paper.journal || '期刊未知',
  paper.doi || '无 DOI',
].join(' · ')

export default function LiteratureManage() {
  const inWorkflow = useContext(InWorkflowContext)
  const [params] = useSearchParams()
  const location = useLocation()
  const [moduleKey, setModuleKey] = useState<ModuleKey>('library')
  const [states, setStates] = useState<Record<ModuleKey, ModuleState>>(() => ({
    library: makeState(), groups: makeState(), favorites: makeState(), trash: makeState(),
  }))
  const [selection, setSelection] = useState<Record<ModuleKey, Set<string>>>({
    library: new Set(), groups: new Set(), favorites: new Set(), trash: new Set(),
  })
  const [items, setItems] = useState<Paper[]>([])
  /** 全部库内文献的资格信息：勾选跨页时也能按可分析资格统计（仅列表用，不参与渲染） */
  const [allDocs, setAllDocs] = useState<Document[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [trash, setTrash] = useState<TrashPaper[]>([])
  const [groups, setGroups] = useState<LibraryFolder[]>([])
  const [collections, setCollections] = useState<LibraryFolder[]>([])
  const [detail, setDetail] = useState<Paper | null>(null)
  // 文献详情里的内嵌问答：只针对当前这篇文献，换文献时清空对话
  const [detailChatOpen, setDetailChatOpen] = useState(false)
  const detailThread = useChatThread(detail ? [detail.id] : [])
  const detailChatId = detail?.id || ''
  useEffect(() => { detailThread.reset() }, [detailChatId])
  const [edit, setEdit] = useState<Record<string, string> | null>(null)
  const [targetGroup, setTargetGroup] = useState('')
  const [targetCollection, setTargetCollection] = useState('')
  const [newGroup, setNewGroup] = useState('')
  const [newCollection, setNewCollection] = useState('')
  const [creatingFolder, setCreatingFolder] = useState<'' | 'group' | 'collection'>('')
  const [editingFolder, setEditingFolder] = useState<{ kind: 'group' | 'collection'; id: string; name: string } | null>(null)
  const [smartDraft, setSmartDraft] = useState<{ id?: string; name: string; rule: SmartRule } | null>(null)
  const [showMeta, setShowMeta] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState<string[]>([])
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [confirmPdf, setConfirmPdf] = useState(false)
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [favorited, setFavorited] = useState<{ count: number; ids: string[] } | null>(null)
  const attachRef = useRef<HTMLInputElement>(null)

  const state = states[moduleKey]
  const selected = selection[moduleKey]

  const patch = (next: Partial<ModuleState>) => setStates(prev => ({
    ...prev, [moduleKey]: { ...prev[moduleKey], ...next },
  }))

  /**
   * 改动勾选时同步写入本次分析范围：解读、对比、研究空白三个模块共用这一批文献与顺序。
   * 只在用户改动勾选的操作里写，切换到其他文献模块或单页里其他环节的改动都不会清空它。
   */
  const patchSelection = (next: Set<string>, syncScope = true) => {
    setSelection(prev => ({ ...prev, [moduleKey]: next }))
    if (syncScope) saveAnalysisScope([...next])
  }

  const loadFolders = useCallback(async () => {
    try {
      const [groupList, collectionList] = await Promise.all([api.folders('group'), api.folders('collection')])
      setGroups(groupList.items)
      setCollections(collectionList.items)
    } catch { /* 分组读取失败不阻塞文献列表 */ }
  }, [])

  const load = useCallback(async () => {
    setError('')
    try {
      // 回收站数量与收藏数在所有模块都要实时，所以始终先读一次回收站与库内汇总
      const trashResult = await api.trash()
      setTrash(trashResult.items)
      if (moduleKey === 'trash') {
        setTotal(trashResult.total)
        setItems([])
        return
      }
      if (moduleKey === 'groups') {
        const [folderResult, summary] = await Promise.all([
          state.groupId ? api.folderPapers('group', state.groupId, state.sort) : Promise.resolve(null),
          api.papers({ page: 1, page_size: 1 }),
        ])
        setCounts(summary.counts)
        if (!folderResult) { setItems([]); setTotal(0); return }
        const start = (state.page - 1) * PAGE_SIZE
        setItems(folderResult.items.slice(start, start + PAGE_SIZE))
        setTotal(folderResult.total)
        return
      }
      const result: PaperList = await api.papers({
        q: state.q, category: state.category, sort: state.sort, page: state.page,
        page_size: PAGE_SIZE, starred: moduleKey === 'favorites',
      })
      setItems(result.items)
      setTotal(result.total)
      setCounts(result.counts)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '无法读取文献库')
    }
  }, [moduleKey, state.page, state.q, state.sort, state.category, state.groupId])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    let alive = true
    api.documents().then(list => { if (alive) setAllDocs(list) }).catch(() => { /* 资格统计失败时退回当前页数据 */ })
    return () => { alive = false }
  }, [items, moduleKey])
  useEffect(() => { void loadFolders() }, [loadFolders])
  useEffect(() => {
    api.aiStatus().then(status => setAiConfigured(status.configured)).catch(() => setAiConfigured(false))
  }, [])
  useEffect(() => {
    // 同一路由内再次深链（顶栏搜索、首页跳转）时组件不会重新挂载，需要手动同步查询词
    setStates(prev => ({ ...prev, library: { ...prev.library, q: params.get('q') ?? '', page: 1 } }))
  }, [params])
  useEffect(() => {
    const docId = params.get('doc')
    if (!docId) return
    // 单页里分析环节带入的 doc 参数表示「本批文献范围」，不是要打开文献详情抽屉；
    // 只有直接进入我的文献（/papers/manage?doc=…）时才自动展开详情。
    if (inWorkflow && location.pathname !== '/papers/manage') return
    void openDetail(docId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const openDetail = async (id: string) => {
    setError('')
    try {
      const paper = await api.paper(id)
      setDetail(paper)
      setEdit(emptyEdit(paper))
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '无法读取文献详情')
    }
  }

  const switchModule = (key: ModuleKey) => {
    setModuleKey(key)
    setDetail(null); setEdit(null); setConfirmDelete([]); setError(''); setMessage('')
  }

  const switchView = (view: 'list' | 'card') => {
    patch({ view })
    localStorage.setItem(`k04-library-view-${moduleKey}`, view)
  }

  const iconButton = (label: string, icon: ReactNode, onClick: () => void, className = '', disabled = false) =>
    <button type="button" className={`icon-btn${className ? ` ${className}` : ''}`}
      data-tip={label} aria-label={label} title={label} disabled={disabled} onClick={onClick}>{icon}</button>

  const rowActions = (paper: Paper) => {
    const starred = Boolean(paper.starred)
    if (moduleKey === 'trash') {
      return <>
        {iconButton('恢复', <RotateCcw size={15} />, () => void restoreSelected([paper.id]), '', busy === 'restore')}
        {iconButton('彻底删除', <Trash2 size={15} />, () => void purgeSelected([paper.id]), 'danger', busy === 'purge')}
      </>
    }
    return <>
      {paper.pdf_path && <a className="icon-btn" data-tip="下载" aria-label="下载" title="下载"
        href={api.paperPdfUrl(paper.id, true)}><Download size={15} /></a>}
      {iconButton('查看详情', <FileText size={15} />, () => void openDetail(paper.id))}
      {iconButton(starred ? '取消收藏' : '收藏',
        <Star size={15} strokeWidth={2} fill={starred ? 'var(--rose)' : 'none'} />,
        () => void setStars([paper.id], !starred), starred ? 'starred' : '', busy === 'star')}
      {iconButton('删除', <Trash2 size={15} />, () => setConfirmDelete([paper.id]), 'danger')}
    </>
  }

  const paperTags = (paper: Paper) => {
    const info = assessDoc(paper)
    const tip = info.eligible
      ? '可进入文献对比、研究空白与主题图谱'
      : [...info.reasons, ...(info.next_actions.length ? [`下一步：${info.next_actions.join('；')}`] : [])].join('；')
    return <>
    {paper.missing_fields.length > 0 &&
      <span className="badge" title={`缺失字段：${paper.missing_fields.join('、')}，可补充题录信息`}>信息不完整</span>}
    <span className="badge">{pdfState(paper)}</span>
    <span className={`badge${paper.ai_status === '已完成' ? ' ok' : ''}`}>{paper.ai_status}</span>
    <span className={`badge${info.eligible ? ' ok' : ''} eligibility-badge`} data-status={info.status} title={tip}>{info.label}</span>
    {[...(paper.folders?.groups || []), ...(paper.folders?.collections || [])].map(item =>
      <span className="kw" key={item.id}>{item.name}</span>)}
  </>}

  const visible: Paper[] = moduleKey === 'trash' ? trash : items
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const allSelected = visible.length > 0 && visible.every(item => selected.has(item.id))
  const toggleAll = () => patchSelection(allSelected ? new Set() : new Set(visible.map(item => item.id)))
  const toggleSelect = (id: string) => patchSelection(new Set(
    [...selected].filter(item => item !== id).concat(selected.has(id) ? [] : [id])))
  const activeGroup = groups.find(folder => folder.id === state.groupId)
  const { field: sortField, dir: sortDir } = splitSort(state.sort)
  /** 切换排序字段：使用该字段的默认方向（标题升序，其余最近/最新在前）。 */
  const changeSortField = (field: SortField) => {
    const defaultDir = SORT_FIELDS.find(option => option.value === field)?.defaultDir || 'desc'
    const next = sortParam(field, defaultDir)
    saveSortPref(next)
    patch({ sort: next, page: 1 })
  }
  /** 反转当前方向。 */
  const toggleSortDir = () => {
    const next = sortParam(sortField, sortDir === 'desc' ? 'asc' : 'desc')
    saveSortPref(next)
    patch({ sort: next, page: 1 })
  }

  /** 进入解读 / 对比前记下勾选、筛选与滚动位置，返回本页时恢复。 */
  const saveSnapshot = useCallback(() => {
    saveAnalysisReturn({
      source: 'manage',
      path: `${location.pathname}${location.search}`,
      selected: [...selected],
      docIds: [...selected],
      filters: {
        moduleKey, page: state.page, q: state.q, sort: state.sort,
        category: state.category, view: state.view, groupId: state.groupId,
      },
      scrollTop: mainScrollTop(),
    })
  }, [location.pathname, location.search, selected, moduleKey, state])

  /** 从解读 / 对比返回本页：恢复原来的模块、筛选、分页、勾选与滚动位置。 */
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    // 单页模式里本页始终挂载，勾选与筛选状态本就在，不需要用旧快照覆盖或改滚动位置
    if (inWorkflow) return
    const snapshot = readAnalysisReturn()
    if (!snapshot || snapshot.source !== 'manage') return
    const filters = snapshot.filters || {}
    const key = (typeof filters.moduleKey === 'string' ? filters.moduleKey : 'library') as ModuleKey
    setModuleKey(key)
    setStates(prev => ({
      ...prev,
      [key]: {
        ...prev[key],
        page: typeof filters.page === 'number' ? filters.page : prev[key].page,
        q: typeof filters.q === 'string' ? filters.q : prev[key].q,
        sort: typeof filters.sort === 'string' ? filters.sort : prev[key].sort,
        category: typeof filters.category === 'string' ? filters.category : prev[key].category,
        view: filters.view === 'list' || filters.view === 'card' ? filters.view : prev[key].view,
        groupId: typeof filters.groupId === 'string' ? filters.groupId : prev[key].groupId,
      },
    }))
    setSelection(prev => ({ ...prev, [key]: new Set(snapshot.selected) }))
    clearAnalysisReturn()
    restoreScrollWhenReady(snapshot.scrollTop)
  }, [])

  const setStars = async (ids: string[], starred: boolean) => {
    if (!ids.length) return
    setBusy('star'); setError('')
    try {
      const outcome = await api.starPapers(ids, starred)
      setMessage(starred ? `已收藏 ${outcome.updated} 篇` : `已取消收藏 ${outcome.updated} 篇`)
      if (starred) setFavorited({ count: outcome.updated, ids: [...ids] })
      if (detail && ids.includes(detail.id)) {
        const paper = await api.paper(detail.id)
        setDetail(paper); setEdit(edit ? emptyEdit(paper) : edit)
      }
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '更新收藏失败')
    } finally { setBusy('') }
  }

  const createFavoritedCollection = async (name: string) => {
    if (!favorited) return
    setBusy('folder'); setError('')
    try {
      const folder = await api.createFolder('collection', name)
      await api.addFolderPapers('collection', folder.id, favorited.ids)
      await loadFolders()
      await load()
      setMessage(`已创建收藏夹「${name}」并加入 ${favorited.ids.length} 篇`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '创建收藏夹失败')
    } finally { setBusy('') }
  }

  const createFolder = async (kind: 'group' | 'collection') => {
    const name = (kind === 'group' ? newGroup : newCollection).trim()
    if (!name) { setError('请输入名称'); return }
    setBusy('folder'); setError('')
    try {
      await api.createFolder(kind, name)
      if (kind === 'group') setNewGroup(''); else setNewCollection('')
      setCreatingFolder('')
      await loadFolders()
      setMessage(`已创建${kind === 'group' ? '分组' : '收藏夹'}「${name}」`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '创建失败')
    } finally { setBusy('') }
  }

  const saveFolderName = async () => {
    if (!editingFolder) return
    const name = editingFolder.name.trim()
    if (!name) { setError('名称不能为空'); return }
    setBusy('folder'); setError('')
    try {
      await api.renameFolder(editingFolder.kind, editingFolder.id, name)
      setEditingFolder(null)
      await loadFolders()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '重命名失败')
    } finally { setBusy('') }
  }

  const saveSmartGroup = async (name: string, rule: SmartRule) => {
    setBusy('folder'); setError('')
    try {
      if (smartDraft?.id) await api.renameFolder('group', smartDraft.id, name, rule)
      else await api.createFolder('group', name, rule)
      setSmartDraft(null)
      await loadFolders()
      setMessage(smartDraft?.id ? '已更新智能分组规则' : `已创建智能分组「${name}」`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '保存智能分组失败')
    } finally { setBusy('') }
  }

  const removeFolder = async (kind: 'group' | 'collection', folder: LibraryFolder) => {
    if (!window.confirm(`删除${kind === 'group' ? '分组' : '收藏夹'}「${folder.name}」？文献本身不会被删除。`)) return
    setBusy('folder'); setError('')
    try {
      await api.deleteFolder(kind, folder.id)
      if (moduleKey === 'groups' && state.groupId === folder.id) patch({ groupId: '', page: 1 })
      await loadFolders()
      await load()
      setMessage('已删除，文献仍在库内')
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除失败')
    } finally { setBusy('') }
  }

  const addSelectedTo = async (kind: 'group' | 'collection') => {
    const id = kind === 'group' ? targetGroup : targetCollection
    if (!id || selected.size === 0) return
    setBusy('folder'); setError('')
    try {
      const outcome = await api.addFolderPapers(kind, id, [...selected])
      setMessage(`已加入 ${outcome.added ?? 0} 篇`)
      await loadFolders()
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '加入失败')
    } finally { setBusy('') }
  }

  const toggleMembership = async (kind: 'group' | 'collection', folderId: string, checked: boolean) => {
    if (!detail) return
    setBusy('folder'); setError('')
    try {
      if (checked) await api.addFolderPapers(kind, folderId, [detail.id])
      else await api.removeFolderPapers(kind, folderId, [detail.id])
      const paper = await api.paper(detail.id)
      setDetail(paper); setEdit(emptyEdit(paper))
      await loadFolders()
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '更新归属失败')
    } finally { setBusy('') }
  }

  const removeSelected = async () => {
    const ids = confirmDelete
    if (!ids.length) return
    setBusy('delete'); setError('')
    try {
      const outcome = ids.length === 1 ? await api.deletePaper(ids[0]) : await api.batchDeletePapers(ids)
      setMessage(`已将 ${outcome.deleted} 篇移入回收站，保留 30 天，可随时恢复`)
      patchSelection(new Set())
      setConfirmDelete([])
      if (detail && ids.includes(detail.id)) { setDetail(null); setEdit(null) }
      await load()
      await loadFolders()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除失败')
    } finally { setBusy('') }
  }

  const restoreSelected = async (ids: string[]) => {
    if (!ids.length) return
    setBusy('restore'); setError('')
    try {
      const outcome = await api.restoreTrash(ids)
      setMessage(`已恢复 ${outcome.restored} 篇，附件与分组关系一并还原`)
      patchSelection(new Set())
      setDetail(null); setEdit(null)
      await load()
      await loadFolders()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '恢复失败')
    } finally { setBusy('') }
  }

  const purgeSelected = async (ids: string[]) => {
    if (!ids.length) return
    setBusy('purge'); setError('')
    try {
      const outcome = await api.emptyTrash(false, ids)
      setMessage(`已彻底删除 ${outcome.purged} 篇，附件副本同步清理`)
      patchSelection(new Set())
      setDetail(null); setEdit(null)
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '彻底删除失败')
    } finally { setBusy('') }
  }

  const emptyTrash = async () => {
    setBusy('purge'); setError('')
    try {
      const outcome = await api.emptyTrash(true)
      setMessage(`回收站已清空，共清理 ${outcome.purged} 篇`)
      setConfirmEmpty(false)
      setDetail(null); setEdit(null); patchSelection(new Set())
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '清空回收站失败')
    } finally { setBusy('') }
  }

  const saveDetail = async () => {
    if (!detail || !edit) return
    setBusy('save'); setError('')
    try {
      const outcome = await api.updatePaper(detail.id, {
        title: edit.title,
        authors: edit.authors,
        year: edit.year ? Number(edit.year) : null,
        doi: edit.doi,
        journal: edit.journal,
        keywords: edit.keywords,
        published_at: edit.published_at,
        abstract: edit.abstract,
        methods: edit.methods,
        materials: edit.materials,
        results: edit.results,
      })
      setDetail(outcome.document)
      setEdit(emptyEdit(outcome.document))
      setMessage('元数据已保存')
      if (outcome.warnings.length) setError(outcome.warnings.join('；'))
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '保存失败')
    } finally { setBusy('') }
  }

  const reparseDetail = async () => {
    if (!detail) return
    setBusy('reparse'); setError('')
    try {
      const paper = await api.reparsePaper(detail.id)
      setDetail(paper); setEdit(emptyEdit(paper))
      setMessage('已重新解析 PDF 并更新元数据')
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '重新解析失败')
    } finally { setBusy('') }
  }

  const deletePdf = async () => {
    if (!detail) return
    setBusy('pdf'); setError('')
    try {
      await api.deletePaperPdf(detail.id)
      setConfirmPdf(false)
      const paper = await api.paper(detail.id)
      setDetail(paper); setEdit(emptyEdit(paper))
      setMessage('PDF 附件已删除，元数据保留')
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除附件失败')
    } finally { setBusy('') }
  }

  const attachPdf = async (file: File) => {
    if (!detail) return
    setBusy('attach'); setError('')
    try {
      const outcome = await api.attachPaperPdf(detail.id, file)
      setDetail(outcome.document); setEdit(emptyEdit(outcome.document))
      setMessage('已补充 PDF 附件')
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '补充附件失败')
    } finally { setBusy('') }
  }

  // 对比 / 研究空白只把「可分析」文献带入：待补全、题名待核验、重复 DOI 的文献先排除并写明还差几篇
  const admitted = admitSelection(allDocs.length ? allDocs : items, [...selected], 2, allDocs.length > 0)
  const eligibleCount = admitted.eligibleIds.length
  const excludedCount = admitted.excluded.length
  const tooMany = selected.size > 10
  const compareTip = selected.size === 0
    ? '勾选 2 至 10 篇可分析文献后生成对比'
    : tooMany
      ? '一次最多对比 10 篇，请先减少勾选'
      : admitted.shortage > 0
        ? `已选 ${selected.size} 篇，其中可分析 ${eligibleCount} 篇，还差 ${admitted.shortage} 篇（待补全或题名待核验的文献不能进入对比）`
        : '勾选 2 至 10 篇可分析文献后生成对比'
  const gapsTip = selected.size === 0
    ? '勾选至少 2 篇可分析文献后自动提取研究空白'
    : admitted.shortage > 0
      ? `已选 ${selected.size} 篇，其中可分析 ${eligibleCount} 篇，还差 ${admitted.shortage} 篇（待补全或题名待核验的文献不能进入研究空白）`
      : '勾选至少 2 篇可分析文献后自动提取研究空白'

  const batchIcons = <div className="row-actions">
    {iconButton('清除选择', <X size={15} />, () => patchSelection(new Set()), '', selected.size === 0)}
    {iconButton(showMeta ? '精简视图' : '题录视图', <BookOpenText size={15} />, () => setShowMeta(value => !value))}
    {iconButton('智能分组', <Wand2 size={15} />, () => setSmartDraft({ name: '', rule: emptySmartRule() }))}
    <AnalysisActionButton action="interpret"
      docIds={selected.size >= 1 && selected.size <= 10 ? [...selected] : []}
      disabled={selected.size === 0 || selected.size > 10}
      disabledTip={selected.size > 10 ? '一次最多解读 10 篇，请先减少勾选' : '勾选 1 至 10 篇文献后可逐篇解读'}
      onBeforeNavigate={saveSnapshot} />
    <AnalysisActionButton action="compare"
      docIds={!tooMany && admitted.shortage === 0 ? admitted.eligibleIds : []}
      disabled={tooMany || admitted.shortage > 0}
      disabledTip={compareTip}
      onBeforeNavigate={saveSnapshot} />
    <AnalysisActionButton action="gaps"
      docIds={admitted.shortage === 0 ? admitted.eligibleIds : []}
      disabled={admitted.shortage > 0}
      disabledTip={gapsTip}
      onBeforeNavigate={saveSnapshot} />
    {iconButton('收藏所选', <Star size={15} fill="none" />, () => void setStars([...selected], true), '', selected.size === 0 || busy === 'star')}
    {iconButton('取消收藏', <StarOff size={15} />, () => void setStars([...selected], false), '', selected.size === 0 || busy === 'star')}
    {iconButton('删除所选', <Trash2 size={15} />, () => setConfirmDelete([...selected]), 'danger', selected.size === 0)}
  </div>

  const groupSide = <aside className="group-side">
    <div className="row" style={{ marginBottom: 8 }}>
      <strong>我的分组</strong>
      <span className="spacer" />
      {iconButton('新建手动分组', <FolderPlus size={15} />, () => { setCreatingFolder('group'); setSmartDraft(null) })}
      {iconButton('新建智能分组', <Wand2 size={15} />, () => { setSmartDraft({ name: '', rule: emptySmartRule() }); setCreatingFolder('') })}
    </div>
    {smartDraft && <div className="panel smart-form-panel">
      <SmartGroupForm name={smartDraft.name} rule={smartDraft.rule} busy={busy === 'folder'}
        onCancel={() => setSmartDraft(null)} onSubmit={(name, rule) => void saveSmartGroup(name, rule)} />
    </div>}
    {groups.length === 0 && !smartDraft && <p className="small muted">还没有分组。可新建手动分组，或用智能分组按规则自动归类。</p>}
    <div className="folder-list">
      {groups.map(folder => <div key={folder.id}
        className={`folder-row${state.groupId === folder.id ? ' active' : ''}`}>
        {editingFolder?.kind === 'group' && editingFolder.id === folder.id
          ? <input autoFocus value={editingFolder.name}
            onChange={event => setEditingFolder({ ...editingFolder, name: event.target.value })}
            onBlur={() => void saveFolderName()}
            onKeyDown={event => {
              if (event.key === 'Enter') void saveFolderName()
              if (event.key === 'Escape') setEditingFolder(null)
            }} />
          : <button className="folder-name" onClick={() => { patch({ groupId: folder.id, page: 1 }); patchSelection(new Set()) }}>
            {folder.smart ? <Wand2 size={13} aria-hidden /> : <Folder size={13} aria-hidden />}
            <span>{folder.name}</span>
            {folder.smart && <span className="kw">智能</span>}
          </button>}
        <span className="small muted">{folder.count}</span>
        {folder.smart
          ? iconButton('编辑规则', <Pencil size={13} />, () => setSmartDraft({
            id: folder.id, name: folder.name, rule: { ...emptySmartRule(), ...(folder.rule || {}) } as SmartRule,
          }))
          : iconButton('重命名分组', <Pencil size={13} />,
            () => setEditingFolder({ kind: 'group', id: folder.id, name: folder.name }))}
        {iconButton('删除分组', <X size={13} />, () => void removeFolder('group', folder), 'danger')}
      </div>)}
      {creatingFolder === 'group' && <div className="row" style={{ marginTop: 6 }}>
        <input style={{ flex: 1, minWidth: 0 }} placeholder="新分组名称" value={newGroup}
          onChange={event => setNewGroup(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void createFolder('group') }} />
        <button disabled={busy === 'folder'} onClick={() => void createFolder('group')}>添加</button>
      </div>}
    </div>
  </aside>

  const listBody = moduleKey === 'trash'
    ? (trash.length === 0
      ? <EmptyLibrary title="回收站是空的"
        subtitle="删除的文献会在这里保留 30 天，可随时恢复或彻底删除。" />
      : <div className="paper-list">
        {trash.map(paper => <PaperEntry key={paper.id} id={paper.id} label={paper.label || '—'}
          title={paper.title} meta={`${paper.year || '年份未知'} · 删除于 ${paper.deleted_at?.slice(0, 10) || '—'} · 剩余 ${paper.days_left} 天`}
          tags={<span className={`badge${paper.days_left <= 3 ? '' : ' ok'}`}>{paper.days_left} 天后清理</span>}
          selected={selected.has(paper.id)} onToggle={() => toggleSelect(paper.id)}
          actions={rowActions(paper)} />)}
      </div>)
    : (items.length === 0
      ? (moduleKey === 'groups'
        ? (state.groupId
          ? <EmptyLibrary title="该分组下还没有文献"
            subtitle="智能分组会按规则自动归入；手动分组可在列表中勾选文献后加入这里。" />
          : <EmptyLibrary title="还没有选择分组"
            subtitle="在左侧新建手动分组，或用智能分组按关键词、年份、期刊、作者自动归类。" />)
        : moduleKey === 'favorites'
          ? <EmptyLibrary title="还没有收藏的文献"
            subtitle="点亮行内或详情里的星标，即可在这里快速找到它们。" />
          : <EmptyLibrary title="这里还没有文献"
            subtitle="快去导入一些文献，建立你的个人文献库吧"
            action={{ to: '/papers', label: '去导入文献' }} />)
      : state.view === 'list'
        ? <div className="paper-list">
          {items.map(paper => <PaperEntry key={paper.id} id={paper.id} label={paper.label || '—'}
            title={paper.title} meta={showMeta ? metaLine(paper) : undefined}
            tags={paperTags(paper)} selected={selected.has(paper.id)}
            onToggle={() => toggleSelect(paper.id)} onOpen={() => void openDetail(paper.id)}
            actions={rowActions(paper)} />)}
        </div>
        : <div className="paper-cards paper-grid">
          {items.map(paper => <div className={`paper-card${selected.has(paper.id) ? ' selected' : ''}`} key={paper.id}>
            <input type="checkbox" checked={selected.has(paper.id)} onChange={() => toggleSelect(paper.id)} />
            <div className="paper-card-main">
              <div className="paper-entry-title">
                <span className="paper-entry-label">{paper.label || '—'}</span>
                <button className="link-title" onClick={() => void openDetail(paper.id)}>{paper.title}</button>
              </div>
              {showMeta && <p className="small muted paper-entry-meta">{metaLine(paper)}</p>}
              <div className="paper-entry-tags">{paperTags(paper)}</div>
            </div>
            <div className="row-actions paper-entry-actions">{rowActions(paper)}</div>
          </div>)}
        </div>)

  return <div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>我的文献</h1>
      <span className="spacer" />
      <Link className="badge" to="/papers" onClick={event => {
        if (!inWorkflow) return
        event.preventDefault()
        requestWorkflowSection('import')
      }}>文献导入</Link>
    </div>

    {message && <div className="panel" style={{ marginBottom: 10 }}>{message}</div>}
    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}
    {aiConfigured === false && <div className="panel" style={{ marginBottom: 10 }}>
      <p className="small" style={{ margin: 0 }}>请先在仓库根目录 .env 配置 DeepSeek（DEEPSEEK_API_KEY）并重启后端，再进行文献解读、对比所选或研究空白分析；导入、检索与管理不受影响。</p>
    </div>}

    <nav className="module-tabs" aria-label="文献模块">
      {MODULES.map(item => {
        const Icon = item.icon
        const badge = item.key === 'favorites' ? (counts.starred ?? 0)
          : item.key === 'trash' ? (trash.length || 0)
            : item.key === 'groups' ? groups.length : (counts.all ?? total)
        return <button type="button" key={item.key}
          className={`module-tab${moduleKey === item.key ? ' active' : ''}`}
          aria-current={moduleKey === item.key ? 'page' : undefined}
          onClick={() => switchModule(item.key)}>
          <Icon size={15} aria-hidden /><span>{item.label}</span>
          <span className="module-count">{badge}</span>
        </button>
      })}
      <span className="spacer" />
      <div className="view-switch" role="group" aria-label="视图切换">
        <button type="button" className={state.view === 'list' ? 'active' : ''}
          data-tip="列表视图" aria-label="列表视图" aria-pressed={state.view === 'list'}
          onClick={() => switchView('list')}><LayoutList size={16} /></button>
        <button type="button" className={state.view === 'card' ? 'active' : ''}
          data-tip="卡片视图" aria-label="卡片视图" aria-pressed={state.view === 'card'}
          onClick={() => switchView('card')}><LayoutGrid size={16} /></button>
      </div>
    </nav>

    {moduleKey === 'groups' ? <div className="group-layout">
      {groupSide}
      <section className="group-content">
        <div className="row" style={{ marginBottom: 8 }}>
          <strong style={{ fontSize: 15 }}>{activeGroup ? activeGroup.name : '分组文献'}</strong>
          <span className="small muted">共 {total} 篇</span>
          <span className="spacer" />
          {activeGroup?.smart && <span className="badge">智能分组 · 按规则自动归入</span>}
        </div>
        <div className="batchbar">
          <label className="small"><input type="checkbox" checked={allSelected} onChange={toggleAll} /> 全选当前页</label>
          <span className="small muted">已选 {selected.size} 篇
            {selected.size > 0 && excludedCount > 0 ? `（其中可分析 ${eligibleCount} 篇）` : ''}</span>
          {batchIcons}
        </div>
        {confirmDelete.length > 0 && <div className="confirm-bar">
          <p style={{ margin: '0 0 8px' }}>
            将把 {confirmDelete.length} 篇移入回收站，保留 30 天；期间 PDF 仍可打开，恢复时分组与收藏关系一并还原。
          </p>
          <div className="row">
            <button className="primary" disabled={busy === 'delete'} onClick={() => void removeSelected()}>
              {busy === 'delete' ? '处理中…' : `移入回收站 ${confirmDelete.length} 篇`}
            </button>
            <button onClick={() => setConfirmDelete([])}>取消</button>
          </div>
        </div>}
        {listBody}
        <Pagination page={state.page} pageCount={pageCount} onChange={page => patch({ page })} />
      </section>
    </div> : <section>
      <div className="library-filterbar">
        <div className="filterbar-left">
          <span className="small muted filterbar-label"><ListFilter size={14} /> 筛选</span>
          {moduleKey !== 'trash' && <>
            <span className="filter-search"><Search size={14} aria-hidden />
              <input aria-label="库内搜索标题、作者、DOI、关键词" placeholder="库内搜索标题、作者、DOI、关键词"
                value={state.q}
                onChange={event => patch({ q: event.target.value, page: 1 })} />
            </span>
            <select aria-label="处理状态" value={state.category}
              onChange={event => patch({ category: event.target.value, page: 1 })}>
              {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </>}
        </div>
        <div className="filterbar-right">
          <span className="small muted">共 {total} 篇</span>
          {moduleKey !== 'trash' && <span className="sort-controls">
            <select aria-label="排序字段" value={sortField}
              onChange={event => changeSortField(event.target.value as SortField)}>
              {SORT_FIELDS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            <button type="button" className="icon-btn sort-direction"
              aria-label={directionHint(sortField, sortDir)} title={directionHint(sortField, sortDir)}
              onClick={toggleSortDir}>
              {sortDir === 'desc' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
            </button>
          </span>}
        </div>
      </div>

      <div className="batchbar">
        <label className="small"><input type="checkbox" checked={allSelected} onChange={toggleAll} /> 全选当前页</label>
        <span className="small muted">已选 {selected.size} 篇
          {selected.size > 0 && moduleKey !== 'trash' && excludedCount > 0 ? `（其中可分析 ${eligibleCount} 篇）` : ''}</span>
        {moduleKey === 'trash' ? <>
          {iconButton('恢复所选', <RotateCcw size={15} />, () => void restoreSelected([...selected]), '', selected.size === 0 || busy === 'restore')}
          {iconButton('彻底删除所选', <Trash2 size={15} />, () => void purgeSelected([...selected]), 'danger', selected.size === 0 || busy === 'purge')}
          <span className="spacer" />
          {iconButton('清空回收站', <Trash2 size={15} />, () => setConfirmEmpty(true), 'danger', trash.length === 0 || busy === 'purge')}
        </> : <>
          {batchIcons}
          <div className="batch-groups">
            <span className="small muted">组织：</span>
            <select aria-label="选择分组" value={targetGroup} onChange={event => setTargetGroup(event.target.value)}>
              <option value="">选择分组</option>
              {groups.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
            {iconButton('新建分组', <Plus size={15} />, () => setCreatingFolder('group'), '', false)}
            {iconButton('加入分组', <FolderPlus size={15} />, () => void addSelectedTo('group'), '', !targetGroup || selected.size === 0 || busy === 'folder')}
            <select aria-label="选择收藏夹" value={targetCollection} onChange={event => setTargetCollection(event.target.value)}>
              <option value="">选择收藏夹</option>
              {collections.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
            {iconButton('新建收藏夹', <Plus size={15} />, () => setCreatingFolder('collection'), '', false)}
            {iconButton('加入收藏夹', <FolderPlus size={15} />, () => void addSelectedTo('collection'), '', !targetCollection || selected.size === 0 || busy === 'folder')}
          </div>
        </>}
      </div>

      {creatingFolder === 'collection' && <div className="row" style={{ marginBottom: 8 }}>
        <input style={{ flex: 1, maxWidth: 260 }} placeholder="新收藏夹名称" value={newCollection}
          onChange={event => setNewCollection(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void createFolder('collection') }} />
        <button disabled={busy === 'folder'} onClick={() => void createFolder('collection')}>创建</button>
        <button onClick={() => { setCreatingFolder(''); setNewCollection('') }}>取消</button>
      </div>}

      {confirmDelete.length > 0 && <div className="confirm-bar">
        <p style={{ margin: '0 0 8px' }}>
          将把 {confirmDelete.length} 篇移入回收站，保留 30 天；期间 PDF 仍可打开，恢复时分组与收藏关系一并还原。
        </p>
        <div className="row">
          <button className="primary" disabled={busy === 'delete'} onClick={() => void removeSelected()}>
            {busy === 'delete' ? '处理中…' : `移入回收站 ${confirmDelete.length} 篇`}
          </button>
          <button onClick={() => setConfirmDelete([])}>取消</button>
        </div>
      </div>}

      {confirmEmpty && <div className="confirm-bar">
        <p style={{ margin: '0 0 8px' }}>清空回收站会彻底删除其中 {trash.length} 篇记录及其附件副本，无法恢复。</p>
        <div className="row">
          <button className="primary" disabled={busy === 'purge'} onClick={() => void emptyTrash()}>
            {busy === 'purge' ? '清理中…' : '确认清空'}
          </button>
          <button onClick={() => setConfirmEmpty(false)}>取消</button>
        </div>
      </div>}

      {listBody}
      <Pagination page={state.page} pageCount={pageCount} onChange={page => patch({ page })} />
    </section>}

    {/* 文献详情：点击「查看详情」后从页面右侧滑出的抽屉面板，不新开页面 */}
    {detail && <div className="drawer-mask" onClick={() => { setDetail(null); setEdit(null) }} />}
    <aside className={`paper-drawer${detail ? ' open' : ''}`} aria-hidden={!detail}>
      <div className="panel paper-detail">
        <div className="row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, border: 0, padding: 0 }}>{moduleKey === 'trash' ? '回收站详情' : '文献详情'}</h3>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label="关闭详情" title="关闭详情"
            onClick={() => { setDetail(null); setEdit(null) }}><X size={15} /></button>
        </div>
        {!detail ? <p className="small muted">点击标题或「查看详情」查看文献；可编辑元数据、预览 PDF、归入分组与收藏夹。</p> : <>
          <p className="small muted">{detail.label || '—'} · 来源 {detail.source} · 导入于 {detail.created_at || '—'}</p>
          {moduleKey === 'trash' && <p className="small" style={{ color: 'var(--madder)' }}>
            已移入回收站，剩余 {trash.find(item => item.id === detail.id)?.days_left ?? '—'} 天；恢复后附件与分组关系仍有效。
          </p>}
          <p className="small" style={{ wordBreak: 'break-all' }}>来源链接：
            {detail.source_url ? <a href={detail.source_url} target="_blank" rel="noreferrer">{detail.source_url}</a> : '未知'}
          </p>
          <div className="row" style={{ marginBottom: 10 }}>
            {moduleKey !== 'trash' && <button type="button" className={`icon-btn${detail.starred ? ' starred' : ''}`}
              data-tip={detail.starred ? '取消收藏' : '收藏'} aria-label={detail.starred ? '取消收藏' : '收藏'}
              title={detail.starred ? '取消收藏' : '收藏'} aria-pressed={Boolean(detail.starred)}
              disabled={busy === 'star'} onClick={() => void setStars([detail.id], !Boolean(detail.starred))}>
              <Star size={15} strokeWidth={2} fill={detail.starred ? 'var(--rose)' : 'none'} />
            </button>}
            {iconButton('预览 PDF', <FileText size={15} />, () => window.open(api.paperPdfUrl(detail.id), '_blank'), '', !detail.pdf_path)}
            {detail.pdf_path && <a className="icon-btn" data-tip="下载" aria-label="下载"
              title="下载" href={api.paperPdfUrl(detail.id, true)}><Download size={15} /></a>}
            {moduleKey !== 'trash' && !detail.pdf_path && iconButton('补充附件', <Plus size={15} />,
              () => attachRef.current?.click(), '', busy === 'attach')}
            {moduleKey !== 'trash' && iconButton('重新解析', <RotateCcw size={15} />, () => void reparseDetail(), '', busy === 'reparse' || !detail.pdf_path)}
            {moduleKey !== 'trash' && detail.pdf_path && <AnalysisActionButton action="interpret"
              docIds={[detail.id]} />}
            {moduleKey !== 'trash' && <button type="button" className="btn-light"
              aria-expanded={detailChatOpen}
              onClick={() => setDetailChatOpen(value => !value)}
              title="只依据这篇文献提问">
              <Sparkles size={14} /> {detailChatOpen ? '收起问答' : '问 AI'}
            </button>}
          </div>
          <input ref={attachRef} type="file" accept=".pdf" style={{ display: 'none' }}
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void attachPdf(file)
            }} />
          {confirmPdf ? <div className="confirm-bar">
            <p style={{ margin: '0 0 8px' }}>删除 PDF 附件后，解析状态会回到「未上传」，元数据保留。</p>
            <div className="row">
              <button className="primary" disabled={busy === 'pdf'} onClick={() => void deletePdf()}>确认删除附件</button>
              <button onClick={() => setConfirmPdf(false)}>取消</button>
            </div>
          </div> : <p className="small" style={{ marginBottom: 8 }}>
            附件：{detail.pdf_name || (detail.parse_status === '仅题录' ? '仅题录（未获取全文）' : '未上传')}{detail.pdf_size ? `（${(detail.pdf_size / 1024).toFixed(0)} KB）` : ''}
            {detail.pdf_uploaded_at ? ` · ${detail.pdf_uploaded_at}` : ''}
            {moduleKey !== 'trash' && detail.pdf_path && <button style={{ marginLeft: 8 }} onClick={() => setConfirmPdf(true)}>删除附件</button>}
          </p>}
          <p className="small muted" style={{ marginBottom: 8 }}>
            解析状态：{detail.parse_status}{detail.parse_message ? ` · ${detail.parse_message}` : ''}
          </p>

          {detail.pdf_path && <iframe className="paper-pdf" title="PDF 预览" src={api.paperPdfUrl(detail.id)} />}

          {moduleKey !== 'trash' && edit && <div style={{ marginTop: 12 }}>
            {([
              ['title', '标题'], ['authors', '作者（用 ; 分隔）'], ['year', '年份'], ['doi', 'DOI'],
              ['journal', '期刊'], ['keywords', '关键词（用 ; 分隔）'], ['published_at', '发表日期'],
            ] as [string, string][]).map(([key, label]) => <div className="field" key={key}>
              <label>{label}</label>
              <input placeholder="未知" value={edit[key]} onChange={event => setEdit({ ...edit, [key]: event.target.value })} />
            </div>)}
            {([
              ['abstract', '摘要'], ['methods', '研究方法'], ['materials', '研究材料'], ['results', '主要结果'],
            ] as [string, string][]).map(([key, label]) => <div className="field" key={key}>
              <label>{label}</label>
              <textarea style={{ minHeight: key === 'abstract' ? 110 : 60 }} value={edit[key]}
                onChange={event => setEdit({ ...edit, [key]: event.target.value })} />
            </div>)}
            <div className="row">
              <button className="primary" disabled={busy === 'save'} onClick={() => void saveDetail()}>
                {busy === 'save' ? '保存中…' : '保存修改'}
              </button>
              <button onClick={() => setEdit(emptyEdit(detail))}>还原</button>
            </div>
            {detail.missing_fields.length > 0 && <p className="small" style={{ color: 'var(--madder)' }}>
              待补录：{detail.missing_fields.join('、')}
            </p>}
          </div>}

          {moduleKey !== 'trash' && <div style={{ marginTop: 14 }}>
            <h4 style={{ marginBottom: 6 }}>分组与收藏</h4>
            <div className="folder-checks">
              {[...groups, ...collections].length === 0 && <p className="small muted" style={{ margin: 0 }}>还没有分组或收藏夹，先在「我的分组」里新建。</p>}
              {groups.map(folder => <label className="small" key={`g-${folder.id}`}>
                <input type="checkbox" disabled={folder.smart}
                  checked={Boolean(detail.folders?.groups.some(item => item.id === folder.id))}
                  onChange={event => void toggleMembership('group', folder.id, event.target.checked)} />
                {folder.smart ? <Wand2 size={13} aria-hidden /> : <Folder size={13} aria-hidden />}
                分组 · {folder.name}{folder.smart ? '（智能分组自动归入）' : ''}
              </label>)}
              {collections.map(folder => <label className="small" key={`c-${folder.id}`}>
                <input type="checkbox"
                  checked={Boolean(detail.folders?.collections.some(item => item.id === folder.id))}
                  onChange={event => void toggleMembership('collection', folder.id, event.target.checked)} />
                <Folder size={13} aria-hidden /> 收藏 · {folder.name}
              </label>)}
            </div>
          </div>}

          <div className="detail-info" style={{ marginTop: 14 }}>
            <h4 style={{ marginBottom: 6 }}>AI 分析</h4>
            <p className="small muted">状态：{detail.ai_status}{detail.ai_analyzed_at ? ` · ${detail.ai_analyzed_at}` : ''}</p>
            <p className="small muted">分析依据：{detail.analysis_basis || '尚未分析'}</p>
            {detail.ai_result?.fields
              ? Object.entries(detail.ai_result.fields).map(([key, value]) => <p className="small" key={key}>
                <strong>{key}</strong>：{value}
              </p>)
              : <p className="small muted">
                {detail.pdf_path ? '尚未分析。可点上方「AI 分析」。'
                  : detail.abstract ? '仅基于摘要：没有全文，分析结果会标注依据。'
                    : '缺少 PDF 与摘要，暂时无法分析。'}
              </p>}
          </div>

          {/* 内嵌问答：只切换问答面板，外层文献、阅读位置与勾选状态都保留 */}
          {detailChatOpen && <div className="detail-chat">
            <h4 style={{ marginBottom: 6 }}>问问 Light（只依据这一篇）</h4>
            <ChatPanel
              variant="inline"
              messages={detailThread.messages}
              busy={detailThread.busy}
              error={detailThread.error}
              onSend={value => void detailThread.send(value)}
              onRetry={detailThread.retry}
              suggestions={DETAIL_SUGGESTIONS}
              welcomeTitle="就这一篇提问"
              welcomeDesc="只依据这篇文献的题录与摘要作答，不编造文献、数据与结论。"
              placeholder="Enter 发送，Shift+Enter 换行"
            />
          </div>}
        </>}
      </div>
    </aside>

    <FavoriteToast open={Boolean(favorited)} count={favorited?.count ?? 0}
      onDismiss={() => setFavorited(null)}
      onCreateCollection={createFavoritedCollection} />
  </div>
}
