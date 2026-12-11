import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { api } from '../../services/api'
import { useData } from '../../hooks/useData'

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760)
  const { error } = useData()
  const { pathname } = useLocation()
  // 文献库三个页面及其侧栏区域启用文献库主题，其余页面沿用染整色板
  const inLibrary = pathname.startsWith('/papers')
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('k04-theme') || 'a'
  }, [])

  // 页面活跃时长：仅在标签页可见时累计，每 30 秒上报一次
  useEffect(() => {
    let pending = 0
    let since = document.visibilityState === 'visible' ? Date.now() : null
    const collect = () => {
      if (since !== null) {
        pending += (Date.now() - since) / 1000
        since = null
      }
    }
    const resume = () => {
      if (document.visibilityState === 'visible' && since === null) since = Date.now()
    }
    const flush = () => {
      collect()
      if (pending >= 5) {
        api.recordEvent('page_active', Math.round(pending)).catch(() => {})
        pending = 0
      }
      resume()
    }
    const timer = window.setInterval(flush, 30000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') resume()
      else flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  return <div className={`shell${collapsed ? ' collapsed' : ''}${inLibrary ? ' lib-scope' : ''}`}>
    <Sidebar collapsed={collapsed} />
    <TopBar collapsed={collapsed} setCollapsed={setCollapsed} />
    <main className="main">
      {error && <div className="panel notice">后端连接失败：{error}</div>}
      <Outlet />
    </main>
  </div>
}
