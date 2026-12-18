import { PanelLeftOpen, Search } from 'lucide-react'

/** 顶栏只保留收起态下的两个图标；配色方案统一在左下角圆点切换。 */
export default function TopBar({ collapsed, expand, onSearch }: {
  collapsed: boolean
  expand: () => void
  onSearch: () => void
}) {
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
  </header>
}
