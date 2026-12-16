import { NavLink } from 'react-router-dom'
import { House, Settings as SettingsIcon } from 'lucide-react'
import { HOME_NAV, NAV_GROUPS, SETTINGS_NAV } from './navigation'
import { useTheme } from '@/theme/ThemeProvider'

export function Sidebar({ collapsed }: { collapsed: boolean }) {
  const { choice } = useTheme()
  return (
    <aside className="sidebar">
      <NavLink to="/" className="brand">
        <span className="brand-mark">K</span>
        <span className="brand-text">K04 研究工作台<span className="brand-sub">独立前端 · zm前端</span></span>
      </NavLink>

      <NavLink to={HOME_NAV.path} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
        <House size={18} /> <span>{HOME_NAV.label}</span>
      </NavLink>

      {NAV_GROUPS.map((g) => (
        <div key={g.key} style={{ width: '100%' }}>
          <div className="nav-group-title">{g.label}</div>
          <div className="nav-sub">
            {g.items.map((item) => (
              <NavLink key={item.path} to={item.path} className={({ isActive }) => `sub ${isActive ? 'active' : ''}`}>
                {item.label}
              </NavLink>
            ))}
          </div>
        </div>
      ))}

      <div className="sidebar-footer">
        <NavLink to={SETTINGS_NAV.path} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <SettingsIcon size={18} /> <span>设置</span>
        </NavLink>
        {!collapsed && <div className="small muted" style={{ padding: '8px 10px' }}>主题方案：{choice === 'auto' ? '跟随系统' : choice}</div>}
      </div>
    </aside>
  )
}
