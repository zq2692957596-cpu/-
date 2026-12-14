import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { NavLink, useLocation } from 'react-router-dom'
import { groups, home, HomeIcon } from './navigation'

export default function Sidebar({ collapsed, expand }: { collapsed: boolean; expand: () => void }) {
  const { pathname } = useLocation()
  const current = groups.find(group => group.pages.some(page => page.path === pathname))?.label
  const [opened, setOpened] = useState<string[]>(() => current ? [current] : [])

  useEffect(() => {
    if (current) setOpened(open => open.includes(current) ? open : [...open, current])
  }, [pathname, current])

  return <aside className="sidebar">
    <div className="brand"><span className="brand-name">Light</span><span className="brand-tagline">Illuminate the Unknown.</span></div>
    <nav aria-label="研究空间">
      <NavLink to={home.path} end title={home.label} aria-label={home.label} className="workspace-menu">
        <HomeIcon size={17} /><span className="label">{home.label}</span>
      </NavLink>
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
  </aside>
}
