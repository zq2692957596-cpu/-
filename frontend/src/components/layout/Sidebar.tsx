import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'

const libraryItems: [string, string][] = [
  ['/papers', '文献导入'],
  ['/papers/manage', '文献管理'],
  ['/papers/dashboard', '数据看板'],
]

// 文献库下方的三个一级入口；重复的分析入口不再放在「分析与发现」中
const moduleItems: [string, string][] = [
  ['/clustering', '主题聚类与文献比较'],
  ['/gaps', '研究空白发现'],
  ['/knowledge', '科研知识库'],
]

const groups = [
  { name: '分析与发现', items: [['/graph', '知识图谱'], ['/trends', '文献发表趋势']] },
  { name: '科研写作', items: [['/review', '文献综述生成'], ['/citations', '引用核验']] },
  { name: '其他', items: [['/settings', '项目设置'], ['/help', '帮助与分析方法说明']] },
]

export default function Sidebar({ collapsed }: { collapsed: boolean }) {
  const location = useLocation()
  const navigate = useNavigate()
  const inLibrary = location.pathname.startsWith('/papers')
  const [open, setOpen] = useState(inLibrary)

  useEffect(() => {
    if (inLibrary) setOpen(true)
  }, [inLibrary])

  // 点击整个「文献库」条目：在库内切换展开；从库外进入并展开
  const toggleLibrary = () => {
    if (inLibrary) setOpen(value => !value)
    else { setOpen(true); navigate('/papers') }
  }

  return <aside className="sidebar">
    <div className="brand">
      K04
      <span className="brand-mark">纺织文献研究台</span>
    </div>

    <div className="group">研究空间</div>
    <nav>
      <NavLink to="/" end title="首页" className={({ isActive }) => isActive ? 'active' : ''}>
        <span className="label">首页</span>{collapsed ? '·' : ''}
      </NavLink>

      <div className={`nav-parent${inLibrary ? ' in-section' : ''}`}>
        <a href="#/papers" title="文献库" aria-expanded={open}
          className={inLibrary ? 'active' : ''} onClick={event => { event.preventDefault(); toggleLibrary() }}>
          <span className="label">文献库</span>
          {!collapsed && (open ? <ChevronDown size={13} className="nav-chevron" /> : <ChevronRight size={13} className="nav-chevron" />)}
          {collapsed ? '·' : ''}
        </a>
      </div>

      {open && !collapsed && <div className="nav-sub">
        {libraryItems.map(([path, label]) => <NavLink key={path} to={path} end={path === '/papers'}
          title={label} className={({ isActive }) => isActive ? 'active sub' : 'sub'}>
          <span className="label">{label}</span>
        </NavLink>)}
      </div>}

      {moduleItems.map(([path, label]) => <NavLink key={path} to={path} title={label}
        className={({ isActive }) => isActive ? 'active' : ''}>
        <span className="label">{label}</span>{collapsed ? '·' : ''}
      </NavLink>)}
    </nav>

    {groups.map(group => <div key={group.name}>
      <div className="group">{group.name}</div>
      <nav>{group.items.map(([path, label]) => <NavLink key={path} to={path} title={label}
        className={({ isActive }) => isActive ? 'active' : ''}>
        <span className="label">{label}</span>{collapsed ? '·' : ''}
      </NavLink>)}</nav>
    </div>)}

    <div className="rail-foot">所有引用与线索均需人工核验后才可写入综述。</div>
  </aside>
}
