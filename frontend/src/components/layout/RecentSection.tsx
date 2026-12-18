import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, SlidersHorizontal, SquarePen } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MenuButton } from './ActionMenu'
import type { MenuItem } from './ActionMenu'
import SessionRow from './SessionRow'
import { useProjects } from '../../hooks/useProjects'
import {
  createSession, filterRecent, isMemoryOnly, moveSessionToProject, sortSessionsBy, useSessions,
} from '../../utils/chatSessions'
import type { ChatSession, ChatSort } from '../../utils/chatSessions'
import { readSidebarPrefs, saveSidebarPrefs } from '../../utils/sidebarPrefs'
import type { RecentSectionFilter } from '../../utils/sidebarPrefs'

/**
 * 侧栏「最近」区块：真实的对话记录。
 * 置顶优先、其余按最后聊天时间倒序；
 * 列表设置含整理、排序、筛选与显示板块四项，偏好持久化；标题行铅笔新建普通对话。
 */
export default function RecentSection({ notify, currentSessionId }: {
  notify: (message: string) => void
  /** 当前打开的对话 id，用于高亮。 */
  currentSessionId: string
}) {
  const { projects, refresh } = useProjects()
  const sessions = useSessions()
  const navigate = useNavigate()
  const prefs = useMemo(() => readSidebarPrefs(), [])
  const [expanded, setExpanded] = useState(prefs.showRecent)
  const [filter, setFilter] = useState<RecentSectionFilter>(prefs.recentFilter)
  const [chatSort, setChatSort] = useState<ChatSort>(prefs.chatSort)
  const [organizing, setOrganizing] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [moveTarget, setMoveTarget] = useState('')

  useEffect(() => {
    const sync = () => {
      const next = readSidebarPrefs()
      setExpanded(next.showRecent)
      setChatSort(next.chatSort)
      setFilter(next.recentFilter)
    }
    window.addEventListener('k04-sidebar-prefs', sync)
    const onStorage = (event: StorageEvent) => { if (event.key === 'k04-sidebar-prefs') sync() }
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('k04-sidebar-prefs', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const list = useMemo(() => {
    const sorted = sortSessionsBy(sessions, chatSort)
    const real = sorted.filter(session =>
      session.messages.some(message => Boolean(message.content && message.content.trim())))
    if (filter === 'pinned') return real.filter(session => session.pinned && !session.archived)
    if (filter === 'project') return real.filter(session => Boolean(session.projectId) && !session.archived)
    if (filter === 'unassigned') return real.filter(session => !session.projectId && !session.archived)
    return filterRecent(real, 'all')
  }, [sessions, filter, chatSort])

  const toggleExpanded = () => setExpanded(value => {
    saveSidebarPrefs({ showRecent: !value })
    return !value
  })
  const changeFilter = (value: RecentSectionFilter) => {
    setFilter(value); saveSidebarPrefs({ recentFilter: value })
  }
  const changeSort = (value: ChatSort) => {
    setChatSort(value); saveSidebarPrefs({ chatSort: value })
  }
  const toggleSection = (key: 'showProjects' | 'showRecent') => {
    const next = !readSidebarPrefs()[key]
    saveSidebarPrefs({ [key]: next })
    // 显示板块变化通过事件通知父组件重新读取（本项目无全局 store，重载侧栏区段由 storage 事件驱动）
    window.dispatchEvent(new CustomEvent('k04-sidebar-prefs'))
  }

  const newChat = () => {
    // 先建空白草稿并打开输入区；列表按消息内容过滤，发出第一条消息后才显示
    const session = createSession('')
    navigate(`/chat/${session.id}`)
  }

  const confirmOrganize = () => {
    if (!moveTarget || selected.length === 0) return
    selected.forEach(id => moveSessionToProject(id, moveTarget))
    setSelected([]); setMoveTarget(''); setOrganizing(false)
    void refresh()
    notify(`已将 ${selected.length} 条对话移入项目。`)
  }

  const filterLabels: Record<RecentSectionFilter, string> = {
    all: '全部', pinned: '已置顶', project: '项目内对话', unassigned: '未归入项目',
  }

  const filterItems: MenuItem[] = (['all', 'pinned', 'project', 'unassigned'] as RecentSectionFilter[])
    .map(key => ({
      key, label: filterLabels[key], icon: filter === key ? <Check size={15} /> : undefined,
      onSelect: () => changeFilter(key),
    }))

  const settingsPanel = <div className="sidebar-settings-panel">
    <p className="action-menu-group">整理侧边栏</p>
    <button type="button" data-menu-item className="action-menu-item" onClick={() => setOrganizing(true)}>
      <span className="action-menu-icon"><SquarePen size={15} /></span>
      <span className="action-menu-label">批量移入项目…</span>
    </button>
    <div className="action-menu-sep" />
    <p className="action-menu-group">排序方式</p>
    <button type="button" data-menu-item className="action-menu-item" onClick={() => changeSort('updated')}>
      <span className="action-menu-icon">{chatSort === 'updated' ? <Check size={15} /> : null}</span>
      <span className="action-menu-label">最近更新</span>
    </button>
    <button type="button" data-menu-item className="action-menu-item" onClick={() => changeSort('created')}>
      <span className="action-menu-icon">{chatSort === 'created' ? <Check size={15} /> : null}</span>
      <span className="action-menu-label">创建时间</span>
    </button>
    <div className="action-menu-sep" />
    <p className="action-menu-group">筛选条件</p>
    {filterItems.map(item => <button type="button" data-menu-item className="action-menu-item"
      key={item.key} onClick={item.onSelect}>
      <span className="action-menu-icon">{item.icon}</span>
      <span className="action-menu-label">{item.label}</span>
    </button>)}
    <div className="action-menu-sep" />
    <p className="action-menu-group">显示板块</p>
    <button type="button" data-menu-item className="action-menu-item" onClick={() => toggleSection('showProjects')}>
      <span className="action-menu-icon">{readSidebarPrefs().showProjects ? <Check size={15} /> : null}</span>
      <span className="action-menu-label">显示「项目」</span>
    </button>
    <button type="button" data-menu-item className="action-menu-item" onClick={() => toggleSection('showRecent')}>
      <span className="action-menu-icon">{readSidebarPrefs().showRecent ? <Check size={15} /> : null}</span>
      <span className="action-menu-label">显示「最近」</span>
    </button>
  </div>

  const emptyText = filter === 'pinned'
    ? '还没有置顶的对话。'
    : filter === 'project'
      ? '还没有归入项目的对话。'
      : filter === 'unassigned'
        ? '所有对话都已归入项目。'
        : '还没有对话。点右侧铅笔新建一个，或从项目里开始。'

  return <div className="recent">
    <div className="recent-head">
      <button type="button" className="recent-toggle" aria-expanded={expanded}
        aria-label="最近" title="最近" onClick={toggleExpanded}>
        <span className="label">最近</span>
        <ChevronDown size={15} className={expanded ? 'expanded' : ''} />
      </button>
      <div className="recent-head-actions">
        <MenuButton placement="below" label="最近列表设置" children={settingsPanel}
          renderTrigger={({ open, toggle }) => <button type="button" className="icon-btn recent-filter"
            data-tip="列表设置" aria-label="最近列表设置" title="列表设置" aria-expanded={open}
            onClick={toggle}>
            <SlidersHorizontal size={15} />
          </button>} />
        <button type="button" className="icon-btn recent-add" data-tip="新建对话"
          aria-label="新建对话" title="新建对话" onClick={newChat}>
          <SquarePen size={15} />
        </button>
      </div>
    </div>

    {expanded && <div className="recent-list">
      {organizing && <div className="recent-organize">
        <p className="small muted">勾选要移动的对话，选择目标项目：</p>
        <div className="recent-organize-row">
          <select aria-label="目标项目" value={moveTarget} onChange={e => setMoveTarget(e.target.value)}>
            <option value="">选择项目…</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <button type="button" className="primary" disabled={!moveTarget || selected.length === 0}
            onClick={confirmOrganize}>移入</button>
          <button type="button" onClick={() => { setOrganizing(false); setSelected([]) }}>取消</button>
        </div>
      </div>}
      {list.length === 0
        ? <p className="small muted recent-empty">{emptyText}</p>
        : list.map(session => organizing
          ? <label key={session.id} className="recent-organize-item">
            <input type="checkbox" checked={selected.includes(session.id)}
              onChange={() => setSelected(ids => ids.includes(session.id)
                ? ids.filter(id => id !== session.id) : [...ids, session.id])} />
            <span>{session.title || '新对话'}</span>
          </label>
          : <SessionRow key={session.id} session={session} projects={projects}
            current={session.id === currentSessionId}
            onOpen={item => navigate(`/chat/${item.id}`)}
            notify={notify} refreshProjects={() => { void refresh() }} />)}
      {isMemoryOnly() && <p className="small muted recent-hint">
        当前浏览器未启用本地存储，对话只保留在本次页面里，刷新后会丢失。
      </p>}
    </div>}
  </div>
}
