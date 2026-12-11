import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useData } from '../../hooks/useData'
import { isImeEnter } from '../../utils/ime'

const themes: Record<string, string> = { a: '靛蓝染', b: '茜草染', c: '苏木染' }

export default function TopBar({ collapsed, setCollapsed }: { collapsed: boolean; setCollapsed: (v: boolean) => void }) {
  const [query, setQuery] = useState('')
  const { mode } = useData()
  const navigate = useNavigate()
  const theme = localStorage.getItem('k04-theme') || 'a'
  const changeTheme = (value: string) => {
    localStorage.setItem('k04-theme', value)
    document.documentElement.dataset.theme = value
    navigate(location.pathname + location.search)
  }
  return <header className="topbar">
    <div className="row">
      <button onClick={() => setCollapsed(!collapsed)} title={collapsed ? '展开导航' : '折叠导航'} aria-label={collapsed ? '展开导航' : '折叠导航'}>
        {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
      </button>
      <input className="search" placeholder="检索库内文献：标题、作者、DOI、关键词" value={query}
        aria-label="检索库内文献"
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !isImeEnter(e) && query.trim()) navigate(`/papers/manage?q=${encodeURIComponent(query.trim())}`) }} />
    </div>
    <div className="row">
      <span className={`badge ${mode === '演示模式' ? 'demo' : ''}`}>{mode}</span>
      <select aria-label="染色方案" value={theme} onChange={e => changeTheme(e.target.value)}>
        {Object.entries(themes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
  </header>
}
