import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { useData } from '../../hooks/useData'

const themes: Record<string, string> = { a: '自然学术风', b: '冷静研究风', c: '人文编辑风' }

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
      <button onClick={() => setCollapsed(!collapsed)} title="折叠导航">
        {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
      </button>
      <input className="search" placeholder="全局研究问题检索…" value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') navigate(`/search?q=${encodeURIComponent(query)}`) }} />
    </div>
    <div className="row">
      <span className={`badge ${mode === '演示模式' ? 'demo' : ''}`}>{mode}</span>
      <select style={{ width: 150 }} value={theme} onChange={e => changeTheme(e.target.value)}>
        {Object.entries(themes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
  </header>
}
