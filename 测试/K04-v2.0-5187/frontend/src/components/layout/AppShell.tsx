import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { workflow } from './navigation'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { api } from '../../services/api'
import { useData } from '../../hooks/useData'

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760)
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)
  const position = workflow.findIndex(page => page.path === pathname)
  const next = position >= 0 ? workflow[(position + 1) % workflow.length] : null
  useEffect(() => { main.current?.scrollTo(0, 0) }, [pathname])
  const { error } = useData()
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

  return <div className={`shell${collapsed ? ' collapsed' : ''}`}>
    <Sidebar collapsed={collapsed} expand={() => setCollapsed(false)} />
    <TopBar collapsed={collapsed} setCollapsed={setCollapsed} />
    <main className="main" ref={main}>
      {error && <div className="panel notice">后端连接失败：{error}</div>}
      <Outlet />
      {next && <footer className="workflow-next">
        <Link to={next.path}>{next.path === '/' ? '返回首页' : `下一步 · ${next.label}`} <ArrowRight size={17} /></Link>
      </footer>}
    </main>
  </div>
}
