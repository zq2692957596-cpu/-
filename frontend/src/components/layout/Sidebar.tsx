import { useEffect, useState } from 'react'
import { ChevronDown, LogOut, PanelLeftClose, Search, UserRound } from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { accountMenu, groups, home, HomeIcon, topLinks } from './navigation'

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

  useEffect(() => {
    if (current) setOpened(open => open.includes(current) ? open : [...open, current])
  }, [pathname, current])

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
    </nav>

    {/* 账号入口固定在侧栏底部，点击向上弹出菜单 */}
    <div className="account-menu">
      {accountOpen && <div className="account-popup" role="menu">
        {accountMenu.map((item, index) => <NavLink key={`${item.path}-${index}`} to={item.path}
          role="menuitem" className="account-item" onClick={() => setAccountOpen(false)}>
          <item.icon size={15} />{item.label}
        </NavLink>)}
        <button type="button" role="menuitem" className="account-item"
          onClick={() => { setAccountOpen(false); navigate('/login') }}>
          <LogOut size={15} />退出登录
        </button>
      </div>}
      <button type="button" className="workspace-menu account-trigger" aria-label="个人账号"
        aria-expanded={accountOpen} title="个人账号"
        onClick={() => setAccountOpen(open => !open)}>
        <UserRound size={17} /><span className="label">个人账号</span>
        <ChevronDown size={15} className={accountOpen ? 'expanded' : ''} />
      </button>
    </div>
  </aside>
}
