import { useMemo, useState } from 'react'
import { Check, ChevronDown, Filter, Plus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MenuButton } from './ActionMenu'
import type { MenuItem } from './ActionMenu'
import SessionRow from './SessionRow'
import { useProjects } from '../../hooks/useProjects'
import {
  createSession, filterRecent, isMemoryOnly, useSessions,
} from '../../utils/chatSessions'
import type { RecentFilter } from '../../utils/chatSessions'

/**
 * 侧栏「最近」区块：真实的对话记录。
 * 置顶优先、其余按最后聊天时间倒序；
 * 可筛选全部 / 置顶 / 归档，也能直接新建对话。
 */
export default function RecentSection({ notify, currentSessionId }: {
  notify: (message: string) => void
  /** 当前打开的对话 id，用于高亮。 */
  currentSessionId: string
}) {
  const { projects, refresh } = useProjects()
  const sessions = useSessions()
  const navigate = useNavigate()
  const [expanded, setExpanded] = useState(true)
  const [filter, setFilter] = useState<RecentFilter>('all')

  const list = useMemo(() => filterRecent(sessions, filter), [sessions, filter])

  const filterItems: MenuItem[] = [
    {
      key: 'all', label: '全部', icon: filter === 'all' ? <Check size={15} /> : undefined,
      onSelect: () => setFilter('all'),
    },
    {
      key: 'pinned', label: '置顶', icon: filter === 'pinned' ? <Check size={15} /> : undefined,
      onSelect: () => setFilter('pinned'),
    },
    {
      key: 'archived', label: '归档', icon: filter === 'archived' ? <Check size={15} /> : undefined,
      onSelect: () => setFilter('archived'),
    },
  ]

  const newChat = () => {
    const session = createSession('')
    notify('已新建对话。')
    navigate(`/chat/${session.id}`)
  }

  const emptyText = filter === 'pinned'
    ? '还没有置顶的对话。'
    : filter === 'archived'
      ? '没有已归档的对话。在对话菜单里选「归档」可以收起来。'
      : '还没有对话。点「+」新建一个，或从项目里开始。'

  return <div className="recent">
    <div className="recent-head">
      <button type="button" className="recent-toggle" aria-expanded={expanded}
        aria-label="最近" title="最近"
        onClick={() => setExpanded(value => !value)}>
        <span className="label">最近</span>
        <ChevronDown size={15} className={expanded ? 'expanded' : ''} />
      </button>
      <div className="recent-head-actions">
        <MenuButton items={filterItems} placement="below" label="对话筛选"
          renderTrigger={({ open, toggle }) => <button type="button" className="icon-btn recent-filter"
            data-tip="筛选对话" aria-label="筛选对话" title="筛选对话" aria-expanded={open}
            onClick={toggle}>
            <Filter size={15} />
          </button>} />
        <button type="button" className="icon-btn recent-add" data-tip="新建对话"
          aria-label="新建对话" title="新建对话" onClick={newChat}>
          <Plus size={15} />
        </button>
      </div>
    </div>

    {expanded && <div className="recent-list">
      {list.length === 0
        ? <p className="small muted recent-empty">{emptyText}</p>
        : list.map(session => <SessionRow key={session.id} session={session}
          projects={projects}
          current={session.id === currentSessionId}
          onOpen={item => navigate(`/chat/${item.id}`)}
          notify={notify}
          refreshProjects={() => { void refresh() }} />)}
      {isMemoryOnly() && <p className="small muted recent-hint">
        当前浏览器未启用本地存储，对话只保留在本次页面里，刷新后会丢失。
      </p>}
    </div>}
  </div>
}
