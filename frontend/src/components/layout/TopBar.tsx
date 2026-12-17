import { useLocation, useNavigate } from 'react-router-dom'
import { PanelLeftOpen, Search } from 'lucide-react'

const themes: Record<string, string> = { a: '暖灰', b: '薰衣草', c: '灰紫' }

/** 顶栏只保留配色方案与收起态下的两个图标；库内搜索已移到品牌旁。 */
export default function TopBar({ collapsed, expand, onSearch }: {
  collapsed: boolean
  expand: () => void
  onSearch: () => void
}) {
  const navigate = useNavigate()
  // HashRouter 下 window.location.pathname 恒为 "/"，换主题时用路由里的真实路径，避免跳回首页
  const { pathname, search } = useLocation()
  const theme = localStorage.getItem('k04-theme') || 'a'
  const changeTheme = (value: string) => {
    localStorage.setItem('k04-theme', value)
    document.documentElement.dataset.theme = value
    navigate(pathname + search)
  }
  return <header className="topbar">
    <div className="row">
      {collapsed && <>
        <button type="button" className="icon-btn expand-toggle"
          data-tip="展开侧栏" aria-label="展开侧栏" title="展开侧栏"
          onClick={expand}><PanelLeftOpen size={16} /></button>
        <button type="button" className="icon-btn expand-toggle"
          data-tip="搜索库内文献" aria-label="搜索库内文献" title="搜索库内文献"
          onClick={onSearch}><Search size={16} /></button>
      </>}
    </div>
    <div className="row">
      <select aria-label="配色方案" value={theme} onChange={e => changeTheme(e.target.value)}>
        {Object.entries(themes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
  </header>
}
