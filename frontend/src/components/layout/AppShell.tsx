import { useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import LibrarySearch from './LibrarySearch'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { api } from '../../services/api'
import { useData } from '../../hooks/useData'
import { isWorkflowPath } from '../../utils/workflowNav'

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760)
  const [librarySearchOpen, setLibrarySearchOpen] = useState(false)
  const { pathname } = useLocation()
  const main = useRef<HTMLElement>(null)

  // 进入非工作流页面（首页、科研知识库、数据看板等）从顶部开始。
  // 主工作流单页内部各区块的定位由 WorkflowPage 处理，这里不重置滚动。
  useEffect(() => {
    if (isWorkflowPath(pathname)) return
    main.current?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }, [pathname])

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

  const { error } = useData()
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('k04-theme') || 'a'
  }, [])

  return <div className={`shell${collapsed ? ' collapsed' : ''}`}>
    <Sidebar collapsed={collapsed} expand={() => setCollapsed(false)} collapse={() => setCollapsed(true)}
      onSearch={() => setLibrarySearchOpen(true)} />
    <TopBar collapsed={collapsed} expand={() => setCollapsed(false)} onSearch={() => setLibrarySearchOpen(true)} />
    <main className="main" ref={main}>
      {error && <div className="panel notice">后端连接失败：{error}</div>}
      <Outlet />
    </main>
    {librarySearchOpen && <LibrarySearch onClose={() => setLibrarySearchOpen(false)} />}
  </div>
}
