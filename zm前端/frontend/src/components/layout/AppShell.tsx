import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { Menu, PanelLeftClose, Wifi, WifiOff } from 'lucide-react'
import { Sidebar } from './Sidebar'
import { NAV_GROUPS } from './navigation'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import type { StageKey } from '@/hooks/useResearchTask'
import { FLOW_STAGES } from '@/hooks/useResearchTask'

function titleFor(pathname: string): string {
  if (pathname === '/') return '首页'
  if (pathname === '/settings') return '设置'
  for (const g of NAV_GROUPS) {
    const found = g.items.find((i) => i.path === pathname)
    if (found) return `${g.label} · ${found.label}`
  }
  return 'K04 研究工作台'
}

function stageFor(pathname: string): StageKey {
  if (pathname === '/' ) return 'topic'
  if (pathname.startsWith('/analysis/clustering')) return 'cluster'
  if (pathname.startsWith('/analysis/compare')) return 'compare'
  if (pathname.startsWith('/analysis/gaps')) return 'gaps'
  if (pathname.startsWith('/review/materials')) return 'organize'
  if (pathname.startsWith('/review/verify') || pathname.startsWith('/review/packages')) return 'export'
  if (pathname.startsWith('/analysis/corpus')) return 'screen'
  return 'topic'
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false)
  const { pathname } = useLocation()
  const { online, checked } = useBackend()

  // 页面活跃时长埋点：每 30 秒上报一次（真实接口，失败静默）。
  useEffect(() => {
    let seconds = 0
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        seconds += 30
        if (seconds >= 30) { void api.recordEvent('page_active', 30).catch(() => {}); seconds = 0 }
      }
    }, 30000)
    return () => window.clearInterval(id)
  }, [])

  const stage = stageFor(pathname)
  const stageLabel = FLOW_STAGES.find((s) => s.key === stage)?.label

  return (
    <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
      <Sidebar collapsed={collapsed} />
      <div className="main">
        <header className="topbar">
          <button className="icon-btn" onClick={() => setCollapsed((c) => !c)} title={collapsed ? '展开侧栏' : '折叠侧栏'} aria-label="切换侧栏">
            {collapsed ? <Menu size={17} /> : <PanelLeftClose size={17} />}
          </button>
          <h1>{titleFor(pathname)}</h1>
          <span className="spacer" />
          {stageLabel && <span className="badge">阶段：{stageLabel}</span>}
          {checked && (
            <span className={`badge ${online ? 'online' : 'offline'}`}>
              {online ? <Wifi size={13} /> : <WifiOff size={13} />}{online ? '后端已连接' : '后端未连接（演示模式）'}
            </span>
          )}
          <NavLink to="/settings" className="small muted" title="设置">设置</NavLink>
        </header>
        <main className="main-inner">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
