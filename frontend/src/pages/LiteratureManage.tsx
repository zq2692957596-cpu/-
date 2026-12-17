import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ChevronDown, Download, FileText, Folder, LayoutList, ListFilter, PanelLeftClose,
  PanelLeftOpen, Pencil, Plus, RotateCcw, Star, StarOff, Table2, Trash2, X,
} from 'lucide-react'
import { api } from '../services/api'
import { AnalysisActionButton } from '../components/AnalysisActionButton'
import FavoriteToast from '../components/FavoriteToast'
import type { LibraryFolder, Paper, PaperList, TrashPaper } from '../types'

const CATEGORIES: [string, string][] = [
  ['all', '全部文献'],
  ['imported', '已导入'],
  ['pending_parse', '待解析'],
  ['parsed', '已解析'],
  ['pending_ai', '待 AI 分析'],
  ['analyzed', '已完成分析'],
  ['failed', '导入失败'],
]

const SORT_OPTIONS: [string, string][] = [
  ['year_desc', '年份：新→旧'],
  ['year_asc', '年份：旧→新'],
  ['created_desc', '导入时间：新→旧'],
  ['created_asc', '导入时间：旧→新'],
]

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

const parseTone = (status: string) =>
  status === '成功' || status === '部分成功' ? 'ok'
    : status === '失败' || status === '未提取到文本' ? 'err' : 'warn'

const pdfState = (paper: Paper) => {
  if (paper.pdf_path) return paper.parse_status === '未提取到文本' ? '未提取到文本' : '已上传'
  return paper.parse_status === '仅题录' ? '仅题录' : '未上传'
}

type Filter = { kind: 'group' | 'collection'; id: string; name: string } | null

export default function LiteratureManage() {
  const [params] = useSearchParams()
  const [items, setItems] = useState<Paper[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [q, setQ] = useState(params.get('q') || '')
  const [category, setCategory] = useState('all')
  const [starredOnly, setStarredOnly] = useState(false)
  const [sort, setSort] = useState('year_desc')
  const [page, setPage] = useState(1)
  const [view, setView] = useState<'table' | 'list'>(() => (localStorage.getItem('k04-library-view') === 'list' ? 'list' : 'table'))
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [detail, setDetail] = useState<Paper | null>(null)
  const [edit, setEdit] = useState<Record<string, string> | null>(null)
  const [groups, setGroups] = useState<LibraryFolder[]>([])
  const [collections, setCollections] = useState<LibraryFolder[]>([])
  const [filter, setFilter] = useState<Filter>(null)
  const [trashMode, setTrashMode] = useState(false)
  const [trash, setTrash] = useState<TrashPaper[]>([])
  const [targetGroup, setTargetGroup] = useState('')
  const [targetCollection, setTargetCollection] = useState('')
  const [newGroup, setNewGroup] = useState('')
  const [newCollection, setNewCollection] = useState('')
  const [editingFolder, setEditingFolder] = useState<{ kind: 'group' | 'collection'; id: string; name: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string[]>([])
  const [confirmPdf, setConfirmPdf] = useState(false)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(true)
  const [statusOpen, setStatusOpen] = useState(false)
  const [foldersOpen, setFoldersOpen] = useState({ group: false, collection: false })
  const [creatingFolder, setCreatingFolder] = useState<'' | 'group' | 'collection'>('')
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  /** 收藏成功提示：记录本次收藏的篇数与文献 id，供「+ 新建收藏夹」使用 */
  const [favorited, setFavorited] = useState<{ count: number; ids: string[] } | null>(null)
  const attachRef = useRef<HTMLInputElement>(null)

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
      if (trashMode) {
        const result = await api.trash()
        setTrash(result.items)
        setTotal(result.total)
        setItems([])
        setSelected(new Set())
        return
      }
      if (filter) {
        const result = await api.folderPapers(filter.kind, filter.id)
        setItems(result.items)
        setTotal(result.total)
        setSelected(prev => new Set([...prev].filter(id => result.items.some(item => item.id === id))))
        return
      }
      const result: PaperList = await api.papers({ q, category, sort, page, page_size: 20, starred: starredOnly })
      setItems(result.items)
      setTotal(result.total)
      setCounts(result.counts)
      setSelected(prev => new Set([...prev].filter(id => result.items.some(item => item.id === id))))
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '无法读取文献库')
    }
  }, [trashMode, filter, q, category, starredOnly, sort, page])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void loadFolders() }, [loadFolders])
  useEffect(() => {
    api.aiStatus().then(status => setAiConfigured(status.configured)).catch(() => setAiConfigured(false))
  }, [])

  useEffect(() => {
    // 同一路由内再次深链（顶栏搜索、首页跳转）时组件不会重新挂载，需要手动同步查询词
    setQ(params.get('q') ?? '')
    setPage(1)
    setFilter(null)
    setTrashMode(false)
    setStarredOnly(false)
  }, [params])

  useEffect(() => {
    const docId = params.get('doc')
    if (docId) void openDetail(docId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const switchView = (next: 'table' | 'list') => {
    setView(next)
    localStorage.setItem('k04-library-view', next)
  }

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

  const enterLibrary = () => {
    setTrashMode(false); setFilter(null); setPage(1); setDetail(null); setEdit(null)
    setCategory('all'); setStarredOnly(false)
  }

  const enterStarred = () => {
    setTrashMode(false); setFilter(null); setPage(1); setDetail(null); setEdit(null); setSelected(new Set())
    setCategory('all'); setStarredOnly(true)
  }

  const enterTrash = () => {
    setTrashMode(true); setFilter(null); setDetail(null); setEdit(null); setSelected(new Set()); setStarredOnly(false)
  }

  const enterFolder = (kind: 'group' | 'collection', folder: LibraryFolder) => {
    setTrashMode(false); setFilter({ kind, id: folder.id, name: folder.name }); setStarredOnly(false)
    setDetail(null); setEdit(null); setSelected(new Set())
  }

  // 收藏星标：与收藏夹相互独立，星标只做快速标记
  const setStars = async (ids: string[], starred: boolean) => {
    if (!ids.length) return
    setBusy('star'); setError('')
    try {
      const outcome = await api.starPapers(ids, starred)
      setMessage(starred ? `已收藏 ${outcome.updated} 篇` : `已取消收藏 ${outcome.updated} 篇`)
      // 收藏成功给出悬浮提示，可直接新建收藏夹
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

  /** 收藏提示里的「+ 新建收藏夹」：建好收藏夹后把本次收藏的文献放进去 */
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

  const pickCategory = (value: string) => {
    setCategory(value); setPage(1); setFilter(null); setTrashMode(false); setStarredOnly(false)
  }

  const createFolder = async (kind: 'group' | 'collection') => {
    const name = (kind === 'group' ? newGroup : newCollection).trim()
    if (!name) { setError('请输入名称'); return }
    setBusy('folder'); setError('')
    try {
      await api.createFolder(kind, name)
      if (kind === 'group') setNewGroup(''); else setNewCollection('')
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
      if (filter && filter.id === editingFolder.id) setFilter({ ...filter, name })
      setEditingFolder(null)
      await loadFolders()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '重命名失败')
    } finally { setBusy('') }
  }

  const removeFolder = async (kind: 'group' | 'collection', folder: LibraryFolder) => {
    if (!window.confirm(`删除${kind === 'group' ? '分组' : '收藏夹'}「${folder.name}」？文献本身不会被删除。`)) return
    setBusy('folder'); setError('')
    try {
      await api.deleteFolder(kind, folder.id)
      if (filter?.id === folder.id) { setFilter(null); setPage(1) }
      await loadFolders()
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
      setSelected(new Set())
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
      setSelected(new Set())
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
      setSelected(new Set())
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
      setDetail(null); setEdit(null); setSelected(new Set())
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

  const toggleSelect = (id: string) => setSelected(prev => {
    const next = new Set(prev)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  })

  const visible: Paper[] = trashMode ? trash : items
  const singleSelected = selected.size === 1 ? items.find(item => selected.has(item.id)) : undefined
  const canReadSelected = Boolean(singleSelected?.pdf_path)
  const allSelected = visible.length > 0 && visible.every(item => selected.has(item.id))
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.map(item => item.id)))
  const totalPages = Math.max(1, Math.ceil(total / 20))
  const activeFilterLabel = trashMode ? '回收站'
    : filter ? `${filter.kind === 'group' ? '分组' : '收藏夹'}：${filter.name}`
      : starredOnly ? '已收藏' : '全部文献'
  const activeStatus = !trashMode && !filter && !starredOnly && category !== 'all'
    ? CATEGORIES.find(([value]) => value === category) : null

  const iconButton = (label: string, icon: ReactNode, onClick: () => void, className = '', disabled = false) =>
    <button type="button" className={`icon-btn${className ? ` ${className}` : ''}`}
      data-tip={label} aria-label={label} title={label} disabled={disabled} onClick={onClick}>{icon}</button>

  const rowActions = (paper: Paper) => {
    const starred = Boolean(paper.starred)
    return <div className="row-actions">
      {paper.pdf_path && <a className="icon-btn" data-tip="下载 PDF 原文" aria-label="下载 PDF 原文"
        title="下载 PDF 原文" href={api.paperPdfUrl(paper.id, true)}><Download size={15} /></a>}
      {iconButton('查看详情', <FileText size={15} />, () => void openDetail(paper.id))}
      {iconButton(starred ? '取消收藏' : '收藏',
        <Star size={15} strokeWidth={2} fill={starred ? 'var(--rose)' : 'none'} />,
        () => void setStars([paper.id], !starred), starred ? 'starred' : '', busy === 'star')}
      {iconButton('移入回收站', <Trash2 size={15} />, () => setConfirmDelete([paper.id]), 'danger')}
    </div>
  }

  return <div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>我的文献</h1>
      <span className="spacer" />
      <Link className="badge" to="/papers">文献导入</Link>
    </div>

    {message && <div className="panel" style={{ marginBottom: 10 }}>{message}</div>}
    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}
    {aiConfigured === false && <div className="panel" style={{ marginBottom: 10 }}>
      <p className="small" style={{ margin: 0 }}>请先在仓库根目录 .env 配置 DeepSeek（DEEPSEEK_API_KEY）并重启后端，再进行文献解读、对比所选或研究空白分析；导入、检索与管理不受影响。</p>
    </div>}
    {params.get('guide') === 'compare' && <div className="panel" style={{ marginBottom: 10 }}>
      <p className="small" style={{ margin: 0 }}>
        <strong>比较多篇文献：</strong>先在下方列表勾选 2 篇以上文献，再点「对比所选」，会自动跳到文献对比页并直接生成对比结果，所选文献会自动带入，无需再次勾选。
      </p>
    </div>}

    <div className={`library-layout${filtersOpen ? '' : ' filters-collapsed'}`}>
      {filtersOpen && <aside>
        <div className="library-cats">
          <div className="cat-row">
            <button className={!trashMode && !filter && !starredOnly ? 'active' : ''} onClick={enterLibrary}>
              <span>全部文献</span><span>{trashMode || filter ? '' : counts.all ?? total}</span>
            </button>
            <button type="button" className="icon-btn cat-collapse"
              data-tip="收起筛选" aria-label="收起筛选" title="收起筛选"
              onClick={event => { event.stopPropagation(); setFiltersOpen(false) }}>
              <PanelLeftClose size={15} />
            </button>
          </div>
          <button className={!trashMode && !filter && starredOnly ? 'active' : ''} onClick={enterStarred}>
            <span>已收藏</span><span>{counts.starred ?? 0}</span>
          </button>
          <button className={trashMode ? 'active' : ''} onClick={enterTrash}>
            <span>回收站</span><span>{trash.length || ''}</span>
          </button>
        </div>

        <div className="filter-section">
          <div className="filter-section-head">
            <button className="filter-section-head" aria-expanded={statusOpen}
              onClick={() => setStatusOpen(value => !value)}>
              <span>处理状态</span>
              {activeStatus && !statusOpen && <span className="filter-active">{activeStatus[1]}</span>}
              <ChevronDown size={14} className={statusOpen ? 'expanded' : ''} />
            </button>
            {activeStatus && !statusOpen && iconButton('清除状态筛选', <X size={13} />,
              () => pickCategory('all'), '', busy !== '')}
          </div>
          {statusOpen && <div className="filter-section-body">
            {CATEGORIES.filter(([value]) => value !== 'all').map(([value, label]) => <button key={value}
              className={`library-cats${!trashMode && !filter && !starredOnly && category === value ? ' active' : ''}`}
              onClick={() => pickCategory(value)}>
              <span>{label}</span><span>{counts[value] ?? 0}</span>
            </button>)}
          </div>}
        </div>

        {([['group', '分组', groups, newGroup, setNewGroup],
          ['collection', '收藏夹', collections, newCollection, setNewCollection]] as const).map(
          ([kind, label, folders, draft, setDraft]) => {
            const open = foldersOpen[kind] || creatingFolder === kind
            return <div className="filter-section" key={kind}>
              <div className="filter-section-head">
                <button aria-expanded={open} onClick={() => {
                  setFoldersOpen(prev => ({ ...prev, [kind]: !prev[kind] }))
                  if (creatingFolder === kind) setCreatingFolder('')
                }}><span>{label}</span><ChevronDown size={14} className={open ? 'expanded' : ''} /></button>
                <button className="mini-add" data-tip={`新建${label}`} aria-label={`新建${label}`}
                  title={`新建${label}`} onClick={() => {
                    setFoldersOpen(prev => ({ ...prev, [kind]: true }))
                    setCreatingFolder(kind)
                  }}><Plus size={13} /></button>
              </div>
              {open && <div className="folder-list">
                {folders.length === 0 && <p className="small muted" style={{ margin: 0 }}>还没有{label}。</p>}
                {folders.map(folder => <div key={folder.id} className={`folder-row${filter?.id === folder.id ? ' active' : ''}`}>
                  {editingFolder?.kind === kind && editingFolder.id === folder.id
                    ? <input autoFocus value={editingFolder.name}
                      onChange={event => setEditingFolder({ ...editingFolder, name: event.target.value })}
                      onBlur={() => void saveFolderName()}
                      onKeyDown={event => {
                        if (event.key === 'Enter') void saveFolderName()
                        if (event.key === 'Escape') setEditingFolder(null)
                      }} />
                    : <button className="folder-name" onClick={() => enterFolder(kind, folder)}>
                      <Folder size={13} aria-hidden /><span>{folder.name}</span>
                    </button>}
                  <span className="small muted">{folder.count}</span>
                  {iconButton(`重命名${label}`, <Pencil size={13} />,
                    () => setEditingFolder({ kind, id: folder.id, name: folder.name }))}
                  {iconButton(`删除${label}`, <X size={13} />, () => void removeFolder(kind, folder), 'danger')}
                </div>)}
                {creatingFolder === kind && <div className="row" style={{ marginTop: 6 }}>
                  <input style={{ flex: 1, minWidth: 0 }} placeholder={`新${label}名称`} value={draft}
                    onChange={event => setDraft(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') void createFolder(kind) }} />
                  <button disabled={busy === 'folder'} onClick={() => void createFolder(kind)}>添加</button>
                </div>}
              </div>}
            </div>
          }
        )}
      </aside>}

      <section>
        <div className="row" style={{ marginBottom: 10 }}>
          {!filtersOpen && iconButton('展开筛选栏', <PanelLeftOpen size={16} />,
            () => setFiltersOpen(true), 'library-expand')}
          <strong style={{ fontSize: 15 }}>{activeFilterLabel}</strong>
          <span className="small muted">{trashMode ? `${total} 篇待清理` : `共 ${total} 篇`}</span>
          <span className="spacer" />
          {!trashMode && filter && <button onClick={enterLibrary}>返回全部</button>}
        </div>

        {filtersOpen && <div className="library-filterbar">
          <span className="small muted filterbar-label"><ListFilter size={14} /> 筛选</span>
          <div className="view-switch" role="group" aria-label="视图切换">
            <button type="button" className={view === 'table' ? 'active' : ''}
              data-tip="表格视图" aria-label="表格视图" aria-pressed={view === 'table'}
              onClick={() => switchView('table')}><Table2 size={15} /></button>
            <button type="button" className={view === 'list' ? 'active' : ''}
              data-tip="列表视图" aria-label="列表视图" aria-pressed={view === 'list'}
              onClick={() => switchView('list')}><LayoutList size={15} /></button>
          </div>
          {!trashMode && <>
            <input style={{ maxWidth: 220 }} placeholder="库内搜索标题、作者、DOI、关键词" value={q}
              onChange={event => { setQ(event.target.value); setPage(1) }} />
            <select style={{ maxWidth: 150 }} value={sort} onChange={event => setSort(event.target.value)}>
              {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </>}
        </div>}

        {!trashMode && <div className="batchbar">
          <label className="small"><input type="checkbox" checked={allSelected} onChange={toggleAll} /> 全选当前页</label>
          <span className="small muted">已选 {selected.size} 篇</span>
          {iconButton('取消选择', <X size={15} />, () => setSelected(new Set()), '', selected.size === 0)}
          {/* 三个分析入口：图标 + 文案，点击后跳到对应页面并自动执行一次该操作 */}
          <AnalysisActionButton action="interpret"
            docIds={canReadSelected && singleSelected ? [singleSelected.id] : []}
            disabled={!canReadSelected}
            disabledTip="勾选 1 篇带 PDF 的文献后可解读" />
          <AnalysisActionButton action="compare"
            docIds={selected.size >= 2 && selected.size <= 10 ? [...selected] : []}
            disabledTip="勾选 2 至 10 篇文献后自动生成对比" />
          <AnalysisActionButton action="gaps"
            docIds={selected.size >= 2 ? [...selected] : []}
            disabledTip="勾选 2 篇以上文献后自动提取研究空白" />
          {iconButton('收藏所选', <Star size={15} fill="none" />, () => void setStars([...selected], true), '', selected.size === 0 || busy === 'star')}
          {iconButton('取消收藏', <StarOff size={15} />, () => void setStars([...selected], false), '', selected.size === 0 || busy === 'star')}
          {iconButton('删除所选', <Trash2 size={15} />, () => setConfirmDelete([...selected]), 'danger', selected.size === 0)}
          <div className="batch-groups">
            <span className="small muted">组织：</span>
            <select style={{ maxWidth: 140 }} value={targetGroup} onChange={event => setTargetGroup(event.target.value)}>
              <option value="">选择分组</option>
              {groups.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
            {iconButton('加入分组', <Plus size={15} />, () => void addSelectedTo('group'), '', !targetGroup || selected.size === 0 || busy === 'folder')}
            <select style={{ maxWidth: 140 }} value={targetCollection} onChange={event => setTargetCollection(event.target.value)}>
              <option value="">选择收藏夹</option>
              {collections.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
            {iconButton('加入收藏夹', <Plus size={15} />, () => void addSelectedTo('collection'), '', !targetCollection || selected.size === 0 || busy === 'folder')}
          </div>
        </div>}

        {trashMode && <div className="batchbar">
          <label className="small"><input type="checkbox" checked={allSelected} onChange={toggleAll} /> 全选</label>
          <span className="small muted">已选 {selected.size} 篇 · 保留 30 天</span>
          {iconButton('恢复所选', <RotateCcw size={15} />, () => void restoreSelected([...selected]), '', selected.size === 0 || busy === 'restore')}
          {iconButton('彻底删除所选', <Trash2 size={15} />, () => void purgeSelected([...selected]), 'danger', selected.size === 0 || busy === 'purge')}
          <span className="spacer" />
          {iconButton('清空回收站', <Trash2 size={15} />, () => setConfirmEmpty(true), 'danger', trash.length === 0 || busy === 'purge')}
        </div>}

        {confirmDelete.length > 0 && <div className="confirm-bar">
          <p style={{ margin: '0 0 8px' }}>
            将把 {confirmDelete.length} 篇移入回收站，保留 30 天；期间 PDF 仍可打开，恢复时分组与收藏关系一并还原。
            到期后只清理应用内记录与附件副本，你电脑上的原始文件不受影响。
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

        {trashMode
          ? (trash.length === 0
            ? <div className="empty">回收站是空的。删除的文献会在这里保留 30 天，可随时恢复。</div>
            : <div className="table-scroll">
              <table className="library-table">
                <thead><tr>
                  <th><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                  <th>编号</th><th>标题</th><th>年份</th><th>删除时间</th><th>剩余</th><th>操作</th>
                </tr></thead>
                <tbody>{trash.map(paper => <tr key={paper.id}>
                  <td><input type="checkbox" checked={selected.has(paper.id)} onChange={() => toggleSelect(paper.id)} /></td>
                  <td>{paper.label || '—'}</td>
                  <td style={{ maxWidth: 320 }}>
                    <button className="link-title" onClick={() => { setDetail(paper); setEdit(null) }}>{paper.title}</button>
                  </td>
                  <td>{paper.year || '未知'}</td>
                  <td>{paper.deleted_at?.slice(0, 10) || '—'}</td>
                  <td><span className={`badge ${paper.days_left <= 3 ? '' : 'ok'}`}>{paper.days_left} 天</span></td>
                  <td><div className="row">
                    {iconButton('恢复', <RotateCcw size={15} />, () => void restoreSelected([paper.id]), '', busy === 'restore')}
                    {iconButton('彻底删除', <Trash2 size={15} />, () => void purgeSelected([paper.id]), 'danger', busy === 'purge')}
                  </div></td>
                </tr>)}</tbody>
              </table>
            </div>)
          : (items.length === 0
            ? <div className="empty">
              {filter ? '该分组下还没有文献，可在上方批量操作里把文献加入这里。'
                : starredOnly ? '还没有收藏的文献。点亮行内或详情里的星标，即可在这里快速找到它们。'
                  : '文献库还没有记录。去「文献导入」上传 PDF 或在线导入真实文献。'}
            </div>
            : view === 'table'
              ? <div className="table-scroll">
                <table className="library-table">
                  <thead><tr>
                    <th><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                    <th>编号</th><th>标题</th><th>作者</th><th>年份</th><th>期刊</th><th>归属</th>
                    <th>PDF</th><th>AI 分析</th><th>操作</th>
                  </tr></thead>
                  <tbody>{items.map(paper => <tr key={paper.id} className={selected.has(paper.id) ? 'selected' : ''}>
                    <td><input type="checkbox" checked={selected.has(paper.id)} onChange={() => toggleSelect(paper.id)} /></td>
                    <td>{paper.label || '—'}</td>
                    <td style={{ maxWidth: 300 }}>
                      <button className="link-title" onClick={() => void openDetail(paper.id)}>{paper.title}</button>
                      {paper.missing_fields.length > 0 && <span className="badge" style={{ marginLeft: 6 }}>待核验</span>}
                    </td>
                    <td>{paper.authors.length ? paper.authors.slice(0, 2).join('；') : '未知'}</td>
                    <td>{paper.year || '未知'}</td>
                    <td>{paper.journal || '未知'}</td>
                    <td>
                      {(paper.folders?.groups.length || 0) + (paper.folders?.collections.length || 0) === 0
                        ? '—'
                        : [...(paper.folders?.groups || []), ...(paper.folders?.collections || [])]
                          .map(item => <span className="kw" key={item.id}>{item.name}</span>)}
                    </td>
                    <td>{pdfState(paper)}</td>
                    <td><span className={`status-dot ${paper.ai_status === '已完成' ? 'ok' : 'warn'}`} />{paper.ai_status}</td>
                    <td>{rowActions(paper)}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              : <div className="paper-cards">
                {items.map(paper => <div className={`paper-card${detail?.id === paper.id ? ' active' : ''}${selected.has(paper.id) ? ' selected' : ''}`} key={paper.id}>
                  <input type="checkbox" checked={selected.has(paper.id)} onChange={() => toggleSelect(paper.id)} />
                  <div className="paper-card-main">
                    <button className="link-title" onClick={() => void openDetail(paper.id)}>{paper.title}</button>
                    <p className="small muted" style={{ margin: '2px 0 0' }}>
                      {paper.authors.slice(0, 3).join('；') || '作者未知'} · {paper.year || '年份未知'} · {paper.journal || '期刊未知'} · {paper.doi || '无 DOI'}
                    </p>
                    <div className="row" style={{ marginTop: 4 }}>
                      {paper.missing_fields.length > 0 && <span className="badge">待核验</span>}
                      <span className="badge">{pdfState(paper)}</span>
                      <span className={`badge ${paper.ai_status === '已完成' ? 'ok' : ''}`}>{paper.ai_status}</span>
                      {[...(paper.folders?.groups || []), ...(paper.folders?.collections || [])].map(item =>
                        <span className="kw" key={item.id}>{item.name}</span>)}
                    </div>
                  </div>
                  {rowActions(paper)}
                </div>)}
              </div>)}

        {!trashMode && !filter && total > 20 && <div className="pager">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
          <span>第 {page} / {totalPages} 页</span>
          <button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
      </section>
    </div>

    {/* 文献详情：点击「查看详情」后从页面右侧滑出的抽屉面板，不新开页面 */}
    {detail && <div className="drawer-mask" onClick={() => { setDetail(null); setEdit(null) }} />}
    <aside className={`paper-drawer${detail ? ' open' : ''}`} aria-hidden={!detail}>
      <div className="panel paper-detail">
        <div className="row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, border: 0, padding: 0 }}>{trashMode ? '回收站详情' : '文献详情'}</h3>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label="关闭详情" title="关闭详情"
            onClick={() => { setDetail(null); setEdit(null) }}><X size={15} /></button>
        </div>
        {!detail ? <p className="small muted">点击标题或「详情」查看文献；可编辑元数据、预览 PDF、归入分组与收藏夹。</p> : <>
            <p className="small muted">{detail.label || '—'} · 来源 {detail.source} · 导入于 {detail.created_at || '—'}</p>
            {trashMode && <p className="small" style={{ color: 'var(--madder)' }}>
              已移入回收站，剩余 {trash.find(item => item.id === detail.id)?.days_left ?? '—'} 天；恢复后附件与分组关系仍有效。
            </p>}
            <p className="small" style={{ wordBreak: 'break-all' }}>来源链接：
              {detail.source_url ? <a href={detail.source_url} target="_blank" rel="noreferrer">{detail.source_url}</a> : '未知'}
            </p>
            <div className="row" style={{ marginBottom: 10 }}>
              {!trashMode && <button type="button" className={`icon-btn${detail.starred ? ' starred' : ''}`}
                data-tip={detail.starred ? '取消收藏' : '收藏'} aria-label={detail.starred ? '取消收藏' : '收藏'}
                title={detail.starred ? '取消收藏' : '收藏'} aria-pressed={Boolean(detail.starred)}
                disabled={busy === 'star'} onClick={() => void setStars([detail.id], !Boolean(detail.starred))}>
                <Star size={15} strokeWidth={2} fill={detail.starred ? 'var(--rose)' : 'none'} />
              </button>}
              {iconButton('预览 PDF', <FileText size={15} />, () => window.open(api.paperPdfUrl(detail.id), '_blank'), '', !detail.pdf_path)}
              {detail.pdf_path && <a className="icon-btn" data-tip="下载原文" aria-label="下载原文"
                title="下载原文" href={api.paperPdfUrl(detail.id, true)}><Download size={15} /></a>}
              {!trashMode && !detail.pdf_path && iconButton('补充附件', <Plus size={15} />,
                () => attachRef.current?.click(), '', busy === 'attach')}
              {!trashMode && iconButton('重新解析', <RotateCcw size={15} />, () => void reparseDetail(), '', busy === 'reparse' || !detail.pdf_path)}
              {!trashMode && detail.pdf_path && <AnalysisActionButton action="interpret"
                docIds={[detail.id]} />}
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
              {!trashMode && detail.pdf_path && <button style={{ marginLeft: 8 }} onClick={() => setConfirmPdf(true)}>删除附件</button>}
            </p>}
            <p className="small muted" style={{ marginBottom: 8 }}>
              解析状态：{detail.parse_status}{detail.parse_message ? ` · ${detail.parse_message}` : ''}
            </p>

            {detail.pdf_path && <iframe className="paper-pdf" title="PDF 预览" src={api.paperPdfUrl(detail.id)} />}

            {!trashMode && edit && <div style={{ marginTop: 12 }}>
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

            {!trashMode && <div style={{ marginTop: 14 }}>
              <h4 style={{ marginBottom: 6 }}>分组与收藏</h4>
              <div className="folder-checks">
                {[...groups, ...collections].length === 0 && <p className="small muted" style={{ margin: 0 }}>还没有分组或收藏夹，先在左侧新建。</p>}
                {groups.map(folder => <label className="small" key={`g-${folder.id}`}>
                  <input type="checkbox"
                    checked={Boolean(detail.folders?.groups.some(item => item.id === folder.id))}
                    onChange={event => void toggleMembership('group', folder.id, event.target.checked)} />
                  <Folder size={13} aria-hidden /> 分组 · {folder.name}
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
          </>}
        </div>
    </aside>

    <FavoriteToast open={Boolean(favorited)} count={favorited?.count ?? 0}
      onDismiss={() => setFavorited(null)}
      onCreateCollection={createFavoritedCollection} />
  </div>
}
