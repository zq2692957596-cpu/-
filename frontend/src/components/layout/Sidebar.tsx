import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, LogOut, PanelLeftClose, Search } from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { accountMenu, dashboard, groups, home, HomeIcon, topLinks } from './navigation'
import ProjectSection from './ProjectSection'
import RecentSection from './RecentSection'
import { clearCurrentUser, displayNameOf, initialsOf, useCurrentUser } from '../../utils/currentUser'
import { sessionIdFromPath } from '../../utils/chatSessions'

export default function Sidebar({ collapsed, expand, collapse, onSearch }: {
  collapsed: boolean
  expand: () => void
  collapse: () => void
  onSearch: () => void
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const current = groups.find(group => group.pages.some(page => page.path === pathname))?.label
  const [opened, setOpened] = useState<string[]>(() => current ? [current] : [])
  const [accountOpen, setAccountOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const accountRef = useRef<HTMLDivElement>(null)
  const user = useCurrentUser()
  const accountName = displayNameOf(user)
  const accountInitials = initialsOf(user, accountName)
  // 当前打开的对话：用于在「项目」「最近」里高亮同一条记录
  const currentSessionId = sessionIdFromPath(pathname)

  const notify = useCallback((message: string) => setNotice(message), [])

  // 提示语自动消失，避免长期占住侧栏
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (current) setOpened(open => open.includes(current) ? open : [...open, current])
  }, [pathname, current])

  // 切换页面后收起账号面板；点击面板外也收起
  useEffect(() => { setAccountOpen(false) }, [pathname])
  useEffect(() => {
    if (!accountOpen) return
    const onPointer = (event: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) setAccountOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setAccountOpen(false) }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [accountOpen])

  return <aside className="sidebar">
    <div className="brand">
      <div className="brand-row">
        <span className="brand-name">Light</span>
        {!collapsed && <>
          <button type="button" className="icon-btn brand-toggle"
            data-tip="搜索库内文献" aria-label="搜索库内文献" title="搜索库内文献"
            onClick={onSearch}><Search size={15} /></button>
          <button type="button" className="icon-btn brand-toggle"
            data-tip="收起侧栏" aria-label="收起侧栏" title="收起侧栏"
            onClick={collapse}><PanelLeftClose size={15} /></button>
        </>}
      </div>
      <span className="brand-tagline">Illuminate the Unknown.</span>
    </div>
    <nav aria-label="研究空间">
      <NavLink to={home.path} end title={home.label} aria-label={home.label} className="workspace-menu">
        <HomeIcon size={17} /><span className="label">{home.label}</span>
      </NavLink>
      {topLinks.map(page => <NavLink key={page.path} to={page.path} end
        title={page.label} aria-label={page.label} className="workspace-menu">
        <page.icon size={17} /><span className="label">{page.label}</span>
      </NavLink>)}
      {groups.map(group => {
        const visible = !collapsed && opened.includes(group.label)
        return <div key={group.label}>
          <button className={`workspace-menu${current === group.label ? ' in-section' : ''}`}
            title={group.label} aria-label={group.label} aria-expanded={visible}
            onClick={() => {
              if (collapsed) expand()
              setOpened(list => visible ? list.filter(label => label !== group.label)
                : [...new Set([...list, group.label])])
            }}>
            <group.icon size={17} /><span className="label">{group.label}</span>
            {!collapsed && <ChevronDown size={15} className={visible ? 'expanded' : ''} />}
          </button>
          {visible && <div className="nav-sub">
            {group.pages.map(page => {
              const PageIcon = page.icon
              return <NavLink key={page.path} to={page.path} end className="sub">
                {PageIcon && <PageIcon size={14} />}{page.label}
              </NavLink>
            })}
          </div>}
        </div>
      })}
      {/* 数据看板：个人附属功能，在侧栏可见，「项目」「最近」紧随其后 */}
      <NavLink to={dashboard.path} end title={dashboard.label} aria-label={dashboard.label}
        className="workspace-menu">
        <dashboard.icon size={17} /><span className="label">{dashboard.label}</span>
      </NavLink>
    </nav>

    {/* 项目与最近：两块可折叠区块，共享同一份对话记录 */}
    <ProjectSection notify={notify} currentSessionId={currentSessionId} />
    <RecentSection notify={notify} currentSessionId={currentSessionId} />

    {notice && <p className="sidebar-notice" role="status">{notice}</p>}

    {/* 个人账号入口固定在侧栏底部：收起态是头像 + 姓名 + 会员标识的平铺一行，点击向上弹出菜单 */}
    <div className="account-menu" ref={accountRef}>
      {accountOpen && <div className="account-popup" role="menu">
        <div className="account-head">
          <span className="account-avatar" aria-hidden>{accountInitials}</span>
          <span className="account-meta">
            <span className="account-name">{accountName}</span>
            <span className="account-plan">Plus</span>
          </span>
        </div>
        <div className="account-sep" />
        {accountMenu.map(item => <NavLink key={item.path} to={item.path}
          role="menuitem" className="account-item">
          <item.icon size={15} /><span>{item.label}</span>
        </NavLink>)}
        <button type="button" role="menuitem" className="account-item"
          onClick={() => { setAccountOpen(false); clearCurrentUser(); navigate('/login') }}>
          <LogOut size={15} /><span>退出登录</span>
        </button>
      </div>}
      <button type="button" className="account-trigger" aria-label="个人账号"
        aria-expanded={accountOpen} title="个人账号"
        onClick={() => setAccountOpen(open => !open)}>
        <span className="account-avatar" aria-hidden>{accountInitials}</span>
        <span className="account-meta">
          <span className="account-name">{accountName}</span>
          <span className="account-plan">Plus</span>
        </span>
        <ChevronDown size={15} className={accountOpen ? 'expanded' : ''} />
      </button>
    </div>
  </aside>
}
