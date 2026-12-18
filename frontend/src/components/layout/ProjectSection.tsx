import { useEffect, useMemo, useState } from 'react'
import {
  Beaker, BookOpen, Brush, Check, ChevronDown, Filter, Folder, FlaskConical,
  GraduationCap, Leaf, Lightbulb, MoreHorizontal, Pin, PinOff, Plus, Search,
  Settings2, SlidersHorizontal, Sparkles, SquarePen, Trash2, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MenuButton } from './ActionMenu'
import type { MenuItem } from './ActionMenu'
import SessionRow from './SessionRow'
import { api } from '../../services/api'
import { useProjects } from '../../hooks/useProjects'
import { projectDisplayName } from '../../utils/projects'
import { createSession, moveSessionToProject, sessionsOfProject, useSessions } from '../../utils/chatSessions'
import type { ChatSort } from '../../utils/chatSessions'
import { readSidebarPrefs, saveSidebarPrefs } from '../../utils/sidebarPrefs'
import type { Project } from '../../types'

/**
 * 侧栏「项目」区块：项目用来把对话归在一起。
 * 标题行可折叠，提供筛选（全部 / 置顶）与新建；
 * 项目行显示置顶图钉、名称（过长省略）与「…」菜单（置顶、项目设置、删除）；
 * 展开项目后列出项目内的对话，并可直接在项目里新建对话。
 */

const MEMORY_OPTIONS: { value: Project['memory_mode']; label: string; description: string }[] = [
  {
    value: 'default',
    label: '默认记忆',
    description: '此项目可访问其他聊天中的记忆，其他聊天也可访问此项目的记忆。',
  },
  {
    value: 'project_only',
    label: '仅限项目的记忆',
    description: '此项目只能访问自己的记忆，其记忆不会向外部聊天公开。此类项目无法使用云端工作。',
  },
]

/** 项目可选图标：与后端 PROJECT_ICONS 白名单一致。 */
const PROJECT_ICON_OPTIONS: { value: string; label: string; icon: LucideIcon }[] = [
  { value: 'folder', label: '文件夹', icon: Folder },
  { value: 'book', label: '书本', icon: BookOpen },
  { value: 'graduation', label: '毕业帽', icon: GraduationCap },
  { value: 'flask', label: '烧瓶', icon: FlaskConical },
  { value: 'brush', label: '画笔', icon: Brush },
  { value: 'beaker', label: '试管', icon: Beaker },
  { value: 'sparkles', label: '星芒', icon: Sparkles },
  { value: 'leaf', label: '叶子', icon: Leaf },
]

/** 项目可选颜色：空串表示使用默认主题色。 */
const PROJECT_COLOR_OPTIONS = [
  '', '#6366f1', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#10b981', '#0ea5e9',
]

const iconOf = (value: string): LucideIcon =>
  PROJECT_ICON_OPTIONS.find(option => option.value === value)?.icon ?? Folder

type ProjectFilter = 'all' | 'pinned'

export default function ProjectSection({ notify, currentSessionId }: {
  notify: (message: string) => void
  /** 当前打开的对话 id，用于高亮。 */
  currentSessionId: string
}) {
  const { projects, refresh } = useProjects()
  const sessions = useSessions()
  const navigate = useNavigate()
  const [expanded, setExpanded] = useState(() => readSidebarPrefs().showProjects)
  const [openProjects, setOpenProjects] = useState<string[]>([])
  const [filter, setFilter] = useState<ProjectFilter>('all')
  const [chatSort, setChatSort] = useState<ChatSort>(() => readSidebarPrefs().chatSort)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [mode, setMode] = useState<Project['memory_mode']>('default')
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [icon, setIcon] = useState('folder')
  const [color, setColor] = useState('')
  const [iconPickerOpen, setIconPickerOpen] = useState(false)
  const [iconQuery, setIconQuery] = useState('')
  const [editing, setEditing] = useState<Project | null>(null)
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [deleting, setDeleting] = useState<Project | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // 显示板块设置来自「最近」的列表设置，收到变更后同步显隐与排序偏好
  useEffect(() => {
    const sync = () => {
      const next = readSidebarPrefs()
      setExpanded(next.showProjects)
      setChatSort(next.chatSort)
    }
    window.addEventListener('k04-sidebar-prefs', sync)
    const onStorage = (event: StorageEvent) => { if (event.key === 'k04-sidebar-prefs') sync() }
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('k04-sidebar-prefs', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const visibleProjects = useMemo(
    () => (filter === 'pinned' ? projects.filter(project => project.pinned) : projects),
    [filter, projects],
  )

  const toggleExpanded = () => setExpanded(value => {
    saveSidebarPrefs({ showProjects: !value })
    return !value
  })

  const changeChatSort = (sort: ChatSort) => {
    setChatSort(sort)
    saveSidebarPrefs({ chatSort: sort })
  }

  const collapseAll = () => setOpenProjects([])

  const toggleProject = (id: string) => {
    setOpenProjects(list => list.includes(id) ? list.filter(item => item !== id) : [...list, id])
  }

  const openCreate = () => {
    setCreating(true); setName(''); setDescription(''); setMode('default')
    setIcon('folder'); setColor(''); setIconPickerOpen(false); setIconQuery(''); setError('')
  }

  const closeDialog = () => {
    setCreating(false); setName(''); setDescription(''); setMode('default')
    setIcon('folder'); setColor(''); setIconPickerOpen(false); setIconQuery(''); setMemoryOpen(false); setError('')
  }

  const submitCreate = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true); setError('')
    try {
      const project = await api.createProject(trimmed, mode, description.trim(), icon, color)
      await refresh()
      setOpenProjects(list => [...list, project.id])
      closeDialog()
      notify(`已创建项目「${project.name}」。`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '创建项目失败')
    } finally { setBusy(false) }
  }

  const openSettings = (project: Project) => {
    setEditing(project); setEditName(project.name); setEditDescription(project.description || ''); setError('')
  }

  const submitSettings = async () => {
    if (!editing) return
    const trimmed = editName.trim()
    if (!trimmed) { setError('项目名称不能为空'); return }
    setBusy(true); setError('')
    try {
      await api.updateProject(editing.id, { name: trimmed, description: editDescription.trim() })
      await refresh()
      setEditing(null)
      notify('已保存项目设置。')
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '保存项目设置失败')
    } finally { setBusy(false) }
  }

  const togglePin = async (project: Project) => {
    try {
      await api.updateProject(project.id, { pinned: !project.pinned })
      await refresh()
      notify(project.pinned ? `已取消置顶「${project.name}」。` : `已置顶「${project.name}」。`)
    } catch (exc) {
      notify(exc instanceof Error ? exc.message : '置顶失败')
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    const target = deleting
    setBusy(true); setError('')
    try {
      await api.deleteProject(target.id)
      // 项目里的对话不跟着删除：从项目中移除后仍留在「最近」
      sessions.filter(session => session.projectId === target.id)
        .forEach(session => moveSessionToProject(session.id, ''))
      await refresh()
      setDeleting(null)
      notify(`已删除项目「${target.name}」，其中的对话仍保留在「最近」。`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除项目失败')
    } finally { setBusy(false) }
  }

  /** 项目内新建对话：建空白草稿并打开输入区，列表按消息内容显示。 */
  const newChat = (projectId: string) => {
    const session = createSession(projectId, '')
    navigate(`/chat/${session.id}`)
  }

  const filterItems: MenuItem[] = [
    { key: 'all', label: '全部项目', icon: filter === 'all' ? <Check size={15} /> : undefined,
      onSelect: () => setFilter('all') },
    { key: 'pinned', label: '仅置顶', icon: filter === 'pinned' ? <Check size={15} /> : undefined,
      onSelect: () => setFilter('pinned') },
  ]

  const menuItems = (project: Project): MenuItem[] => [
    {
      key: 'pin', label: project.pinned ? '取消置顶' : '置顶',
      icon: project.pinned ? <PinOff size={15} /> : <Pin size={15} />,
      onSelect: () => void togglePin(project),
    },
    { key: 'settings', label: '项目设置', icon: <Settings2 size={15} />, onSelect: () => openSettings(project) },
    { key: 'delete', label: '删除项目', danger: true, icon: <Trash2 size={15} />, onSelect: () => setDeleting(project) },
  ]

  const modeLabel = MEMORY_OPTIONS.find(option => option.value === mode)?.label || '默认记忆'

  return <>
    <div className="projects">
      <div className="projects-head">
        <button type="button" className="projects-toggle" aria-expanded={expanded}
          aria-label="项目" title="项目" onClick={toggleExpanded}>
          <span className="label">项目</span>
          <ChevronDown size={15} className={expanded ? 'expanded' : ''} />
        </button>
        <div className="projects-head-actions">
          <MenuButton placement="below" label="项目列表设置"
            renderTrigger={({ open, toggle }) => <button type="button" className="icon-btn projects-filter"
              data-tip="列表设置" aria-label="项目列表设置" title="列表设置" aria-expanded={open}
              onClick={toggle}>
              <SlidersHorizontal size={15} />
            </button>}
            children={<div className="sidebar-settings-panel">
              <p className="action-menu-group">聊天排序方式</p>
              <button type="button" data-menu-item className="action-menu-item"
                onClick={() => changeChatSort('updated')}>
                <span className="action-menu-icon">{chatSort === 'updated' ? <Check size={15} /> : null}</span>
                <span className="action-menu-label">最近更新</span>
              </button>
              <button type="button" data-menu-item className="action-menu-item"
                onClick={() => changeChatSort('created')}>
                <span className="action-menu-icon">{chatSort === 'created' ? <Check size={15} /> : null}</span>
                <span className="action-menu-label">创建时间</span>
              </button>
              <div className="action-menu-sep" role="separator" />
              <button type="button" data-menu-item className="action-menu-item"
                onClick={() => { collapseAll(); }}>
                <span className="action-menu-icon"><ChevronDown size={15} /></span>
                <span className="action-menu-label">折叠所有项目</span>
              </button>
              <div className="action-menu-sep" role="separator" />
              <p className="action-menu-group">筛选项目</p>
              {filterItems.map(item => <button type="button" data-menu-item className="action-menu-item"
                key={item.key} onClick={item.onSelect}>
                <span className="action-menu-icon">{item.icon}</span>
                <span className="action-menu-label">{item.label}</span>
              </button>)}
            </div>} />
          <button type="button" className="icon-btn projects-add" data-tip="创建项目"
            aria-label="创建项目" title="创建项目" onClick={openCreate}>
            <Plus size={15} />
          </button>
        </div>
      </div>

      {expanded && <div className="projects-list">
        {visibleProjects.length === 0
          ? <p className="small muted projects-empty">
            {filter === 'pinned' ? '还没有置顶的项目。' : '还没有项目。点「+」新建一个，把相关对话集中保存。'}
          </p>
          : visibleProjects.map(project => {
            const open = openProjects.includes(project.id)
            const projectSessions = sessionsOfProject(project.id, sessions, chatSort)
            const ProjectIcon = iconOf(project.icon)
            return <div key={project.id} className={`project-item${open ? ' is-open' : ''}`}>
              <div className="project-row-wrap">
                <button type="button" className="project-row" aria-expanded={open}
                  onClick={() => toggleProject(project.id)}
                  title={project.name}>
                  {project.pinned && <Pin size={12} className="project-pin" aria-label="已置顶" />}
                  <span className="project-icon" style={project.color ? { color: project.color } : undefined}>
                    <ProjectIcon size={13} aria-hidden />
                  </span>
                  <span className="label">{projectDisplayName(project, projects)}</span>
                  {project.memory_mode === 'project_only' && <span className="kw">独立记忆</span>}
                  <ChevronDown size={13} className={open ? 'expanded' : ''} />
                </button>
                <button type="button" className="icon-btn project-new-chat-icon"
                  data-tip="在此项目新建对话" aria-label={`在「${project.name}」中新建对话`}
                  title="在此项目新建对话"
                  onClick={event => { event.stopPropagation(); newChat(project.id) }}>
                  <SquarePen size={13} />
                </button>
                <MenuButton items={menuItems(project)} label={`${project.name} 的更多操作`}
                  renderTrigger={({ open, toggle }) => <button type="button" className="icon-btn project-more"
                    data-tip="更多" aria-label={`${project.name} 的更多操作`} title="更多"
                    aria-expanded={open}
                    onClick={event => { event.stopPropagation(); toggle() }}>
                    <MoreHorizontal size={14} />
                  </button>} />
              </div>
              {open && <div className="project-sessions">
                {projectSessions.length === 0
                  ? <p className="small muted project-empty">这个项目还没有对话。</p>
                  : projectSessions.map(session => <SessionRow key={session.id} session={session}
                    projects={projects}
                    current={session.id === currentSessionId}
                    onOpen={item => navigate(`/chat/${item.id}`)}
                    notify={notify}
                    refreshProjects={() => { void refresh() }} />)}
              </div>}
            </div>
          })}
      </div>}
    </div>

    {/* 创建项目弹窗 */}
    {creating && <div className="modal-mask" onClick={closeDialog}>
      <div className="modal-card project-dialog" role="dialog" aria-modal="true" aria-label="创建项目"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>创建项目</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={closeDialog}><X size={16} /></button>
        </div>

        <label className="field">
          <span>项目名称</span>
          <span className="project-name-combo">
            <button type="button" className="project-icon-button" aria-label="选择图标与颜色"
              data-tip="选择图标与颜色" title="选择图标与颜色"
              aria-expanded={iconPickerOpen}
              style={color ? { color } : undefined}
              onClick={() => setIconPickerOpen(value => !value)}>
              {(() => { const Chosen = iconOf(icon); return <Chosen size={18} aria-hidden /> })()}
            </button>
            <input value={name} placeholder="哥本哈根之旅" maxLength={60}
              onChange={event => setName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') void submitCreate() }} />
            {iconPickerOpen && <div className="project-icon-popover">
              <div className="project-icon-search">
                <Search size={14} aria-hidden />
                <input value={iconQuery} placeholder="搜索图标" aria-label="搜索图标"
                  onChange={event => setIconQuery(event.target.value)} />
              </div>
              <p className="project-picker-label">选择颜色</p>
              <div className="project-color-row">
                {PROJECT_COLOR_OPTIONS.map((option, index) => <button type="button" key={index}
                  className={`project-color-swatch${color === option ? ' active' : ''}`}
                  aria-label={option ? `颜色 ${option}` : '默认颜色'} title={option || '默认颜色'}
                  style={{ background: option || 'var(--paper)', borderColor: option || 'var(--line)' }}
                  onClick={() => setColor(option)} />)}
              </div>
              <p className="project-picker-label">选择图标</p>
              <div className="project-icon-grid">
                {PROJECT_ICON_OPTIONS
                  .filter(option => !iconQuery.trim() || option.label.includes(iconQuery.trim()))
                  .map(option => {
                    const OptionIcon = option.icon
                    return <button type="button" key={option.value}
                      className={`project-icon-option${icon === option.value ? ' active' : ''}`}
                      title={option.label} aria-label={option.label}
                      style={color ? { color } : undefined}
                      onClick={() => { setIcon(option.value); setIconPickerOpen(false) }}>
                      <OptionIcon size={18} aria-hidden />
                    </button>
                  })}
              </div>
            </div>}
          </span>
        </label>

        <label className="field">
          <span>项目简介（可选）</span>
          <input value={description} placeholder="这个项目在做什么" maxLength={120}
            onChange={event => setDescription(event.target.value)} />
        </label>

        <div className="project-tip">
          <Lightbulb size={17} aria-hidden />
          <p>项目功能可将聊天、文件和自定义指令集中保存。可将其用于持续进行的工作，或仅用于保持内容整洁有序。</p>
        </div>

        {error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}

        <div className="modal-foot">
          <div className="memory-select">
            <button type="button" className="memory-button" aria-expanded={memoryOpen}
              aria-haspopup="listbox" onClick={() => setMemoryOpen(value => !value)}>
              <span>{modeLabel}</span><ChevronDown size={15} className={memoryOpen ? 'expanded' : ''} />
            </button>
            {memoryOpen && <div className="memory-menu" role="listbox">
              {MEMORY_OPTIONS.map(option => <button type="button" key={option.value} role="option"
                className={`memory-option${mode === option.value ? ' active' : ''}`}
                aria-selected={mode === option.value}
                onClick={() => { setMode(option.value); setMemoryOpen(false) }}>
                <span className="memory-option-text">
                  <strong>{option.label}</strong>
                  <span className="small muted">{option.description}</span>
                </span>
                {mode === option.value && <Check size={15} aria-hidden />}
              </button>)}
            </div>}
          </div>
          <button type="button" className="primary" disabled={!name.trim() || busy}
            onClick={() => void submitCreate()}>
            {busy ? '创建中…' : '创建项目'}
          </button>
        </div>
      </div>
    </div>}

    {/* 项目设置：名称与简介 */}
    {editing && <div className="modal-mask" onClick={() => setEditing(null)}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="项目设置"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>项目设置</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={() => setEditing(null)}><X size={16} /></button>
        </div>
        <label className="field">
          <span>项目名称</span>
          <span className="project-name-input">
            <Folder size={16} aria-hidden />
            <input value={editName} maxLength={60}
              onChange={event => setEditName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') void submitSettings() }} />
          </span>
        </label>
        <label className="field">
          <span>项目简介</span>
          <textarea rows={3} value={editDescription} maxLength={200} placeholder="这个项目在做什么"
            onChange={event => setEditDescription(event.target.value)} />
        </label>
        {error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <div className="modal-foot">
          <button type="button" onClick={() => setEditing(null)}>取消</button>
          <button type="button" className="primary" disabled={busy || !editName.trim()}
            onClick={() => void submitSettings()}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>}

    {/* 删除项目确认：只删项目，对话保留在「最近」 */}
    {deleting && <div className="modal-mask" onClick={() => setDeleting(null)}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="删除项目"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>删除项目</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={() => setDeleting(null)}><X size={16} /></button>
        </div>
        <p className="confirm-text">确定删除项目「{deleting.name}」吗？</p>
        <p className="small muted">
          仅删除项目，其中的对话将保留在最近列表；对话内容、链接与最后聊天时间都不受影响。
        </p>
        {error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <div className="modal-foot">
          <button type="button" onClick={() => setDeleting(null)}>取消</button>
          <button type="button" className="danger" disabled={busy} onClick={() => void confirmDelete()}>
            {busy ? '删除中…' : '删除项目'}
          </button>
        </div>
      </div>
    </div>}
  </>
}
