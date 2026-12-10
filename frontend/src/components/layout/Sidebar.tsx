import { NavLink } from 'react-router-dom'

const groups = [
  { name: '研究空间', items: [['/', '研究工作台'], ['/papers', '文献库'], ['/papers/search', '在线文献检索'], ['/search', '智能文献检索'], ['/library', '文献管理']] },
  { name: '分析与发现', items: [['/clustering', '文献主题聚类'], ['/graph', '知识图谱'], ['/trends', '文献发表趋势'], ['/gaps', '研究空白发现']] },
  { name: '科研写作', items: [['/review', '文献综述生成'], ['/citations', '引用核验']] },
  { name: '其他', items: [['/settings', '项目设置'], ['/help', '帮助与分析方法说明']] },
]

export default function Sidebar({ collapsed }: { collapsed: boolean }) {
  return <aside className="sidebar">
    <div className="brand">
      K04
      <span className="brand-mark">纺织文献研究台</span>
    </div>
    {groups.map(group => <div key={group.name}>
      <div className="group">{group.name}</div>
      <nav>{group.items.map(([path, label]) => <NavLink key={path} to={path} end={path === '/' || path === '/papers'} title={label}
        className={({ isActive }) => isActive ? 'active' : ''}>
        <span className="label">{label}</span>{collapsed ? '·' : ''}
      </NavLink>)}</nav>
    </div>)}
    <div className="rail-foot">所有引用与线索均需人工核验后才可写入综述。</div>
  </aside>
}
