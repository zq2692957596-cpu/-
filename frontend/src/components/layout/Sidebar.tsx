import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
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

/* 主题配色：三套主题只在左下角圆点切换。key 与 tokens.css 的 data-theme 对应，
   a=雾霾蓝（默认）、b=薰衣草紫、c=极简灰；选择写入 localStorage，刷新后保留。 */
const THEMES = [
  { key: 'b', label: '薰衣草紫', dot: '#6b5a8b' },
  { key: 'a', label: '雾霾蓝', dot: '#3e6684' },
  { key: 'c', label: '极简灰', dot: '#5a5a5a' },
] as const
type ThemeKey = typeof THEMES[number]['key']
const readTheme = (): ThemeKey => {
  try {
    const value = localStorage.getItem('k04-theme')
    if (value === 'a' || value === 'b' || value === 'c') return value
  } catch { /* 存储不可用时使用默认主题 */ }
  return 'a'
}
const applyTheme = (key: ThemeKey) => {
  try { localStorage.setItem('k04-theme', key) } catch { /* 存储不可用时仍即时切换 */ }
  document.documentElement.dataset.theme = key
  window.dispatchEvent(new CustomEvent('k04-theme-change', { detail: key }))
}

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
  const [themeOpen, setThemeOpen] = useState(false)
  const [themePopupPos, setThemePopupPos] = useState<CSSProperties>({})
  const [theme, setTheme] = useState<ThemeKey>(readTheme)
  const [notice, setNotice] = useState('')
  const accountRef = useRef<HTMLDivElement>(null)
  const themeRef = useRef<HTMLDivElement>(null)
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

  // 切换页面后收起主题面板；点击面板外或按 Esc 也收起
  useEffect(() => { setThemeOpen(false) }, [pathname])
  useEffect(() => {
    if (!themeOpen) return
    const onPointer = (event: MouseEvent) => {
      if (themeRef.current && !themeRef.current.contains(event.target as Node)) setThemeOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setThemeOpen(false) }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [themeOpen])

  const changeTheme = (key: ThemeKey) => {
    applyTheme(key)
    setTheme(key)
    setThemeOpen(false)
  }

  // 收起态侧栏 overflow:hidden，弹层用 fixed 定位到入口上方，避免被裁切
  const toggleTheme = () => {
    if (!themeOpen && themeRef.current) {
      const rect = themeRef.current.getBoundingClientRect()
      setThemePopupPos({ left: rect.left, bottom: window.innerHeight - rect.top + 8 })
    }
    setThemeOpen(open => !open)
  }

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

    {/* 底部常驻：主题圆点（展开横排三个；收起态收进一个入口，点击向上弹出）+ 个人账号 */}
    <div className="theme-switcher" ref={themeRef}>
      {!collapsed ? <div className="theme-dots" role="group" aria-label="主题配色">
        {THEMES.map(item => <button key={item.key} type="button"
          className={`theme-dot${theme === item.key ? ' selected' : ''}`}
          style={{ ['--dot' as string]: item.dot }}
          title={item.label} aria-label={`切换到${item.label}主题`}
          aria-pressed={theme === item.key}
          onClick={() => changeTheme(item.key)} />)}
      </div> : <>
        {themeOpen && <div className="theme-popup" role="menu" aria-label="主题配色" style={themePopupPos}>
          {THEMES.map(item => <button key={item.key} type="button" role="menuitem"
            className={`theme-option${theme === item.key ? ' selected' : ''}`}
            onClick={() => changeTheme(item.key)}>
            <span className="theme-dot" style={{ ['--dot' as string]: item.dot }} aria-hidden />
            <span>{item.label}</span>
          </button>)}
        </div>}
        <button type="button" className="theme-mini" aria-label="切换主题"
          title="切换主题" aria-expanded={themeOpen}
          onClick={toggleTheme}>
          <span className="theme-dot" style={{ ['--dot' as string]: THEMES.find(item => item.key === theme)!.dot }} aria-hidden />
        </button>
      </>}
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
