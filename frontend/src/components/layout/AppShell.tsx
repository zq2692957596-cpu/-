import { useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { useData } from '../../hooks/useData'

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(false)
  const { error } = useData()
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('k04-theme') || 'a'
  }, [])
  return <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
    <Sidebar collapsed={collapsed} />
    <TopBar collapsed={collapsed} setCollapsed={setCollapsed} />
    <main className="main">
      {error && <div className="panel" style={{ borderColor: '#b55', marginBottom: 18 }}>后端连接失败：{error}</div>}
      <Outlet />
    </main>
  </div>
}
