import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { ChevronDown, LogOut, PanelLeftClose, Search } from 'lucide-react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { accountMenu, groups, home, HomeIcon, topLinks } from './navigation'
import ProjectSection from './ProjectSection'
import RecentSection from './RecentSection'
import { clearCurrentUser, displayNameOf, initialsOf, useCurrentUser } from '../../utils/currentUser'
import { sessionIdFromPath } from '../../utils/chatSessions'
import {
  isAnalysisSection, isWorkflowPath, requestWorkflowSection, useActiveWorkflowSection, workflowHref,
} from '../../utils/workflowNav'
import type { WorkflowSectionKey } from '../../utils/workflowNav'

export default function Sidebar({ collapsed, expand, collapse, onSearch }: {
  collapsed: boolean
  expand: () => void
  collapse: () => void
  onSearch: () => void
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const activeSection = useActiveWorkflowSection()
  const onWorkflow = isWorkflowPath(pathname)
  // 主工作流单页里按当前滚动到的区块高亮；其他页面沿用按路由匹配分组
  const current = onWorkflow
    ? (isAnalysisSection(activeSection) ? '文献分析' : undefined)
    : groups.find(group => group.pages.some(page => page.path === pathname))?.label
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

  /**
   * 主工作流区块入口：已在工作流单页时只定位并高亮对应区块，不重新加载页面，
   * 已选文献、分析结果与项目选择都保留；不在工作流时正常跳到单页并带上当前这批文献。
   */
  const goSection = (event: ReactMouseEvent<HTMLAnchorElement>, section: WorkflowSectionKey) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (requestWorkflowSection(section)) return
    // 同一标签页里分析范围已存在 sessionStorage，跳转单页后直接沿用，不在地址里重复带 doc 参数
    navigate(workflowHref(section))
  }

  return <aside className="sidebar">
    {/* 顶部常驻：品牌、主导航；小高度窗口下不随中间列表滚动 */}
    <div className="sidebar-top">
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
        {topLinks.map(page => {
          const active = onWorkflow && activeSection === page.section
          return <Link key={page.path} to={workflowHref(page.section)}
            onClick={event => goSection(event, page.section)}
            title={page.label} aria-label={page.label} aria-current={active ? 'location' : undefined}
            className={`workspace-menu${active ? ' active' : ''}`}>
            <page.icon size={17} /><span className="label">{page.label}</span>
          </Link>
        })}
        {groups.map(group => {
          const visible = !collapsed && opened.includes(group.label)
          const inSection = current === group.label
          return <div key={group.label}>
            <button className={`workspace-menu${inSection ? ' in-section' : ''}`}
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
                const section = page.section
                if (section) {
                  const active = onWorkflow && activeSection === section
                  return <Link key={page.path} to={workflowHref(section)}
                    onClick={event => goSection(event, section)}
                    aria-current={active ? 'location' : undefined}
                    className={`sub${active ? ' active' : ''}`}>
                    {PageIcon && <PageIcon size={14} />}{page.label}
                  </Link>
                }
                return <NavLink key={page.path} to={page.path} end className="sub">
                  {PageIcon && <PageIcon size={14} />}{page.label}
                </NavLink>
              })}
            </div>}
          </div>
        })}
      </nav>
    </div>

    {/* 中间独立滚动：项目与最近两块可折叠区块，共享同一份对话记录 */}
    <div className="sidebar-scroll">
      <ProjectSection notify={notify} currentSessionId={currentSessionId} />
      <RecentSection notify={notify} currentSessionId={currentSessionId} />
      {notice && <p className="sidebar-notice" role="status">{notice}</p>}
    </div>

    {/* 底部常驻：个人账号入口，收起态是头像 + 姓名 + 会员标识，点击向上弹出菜单 */}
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
