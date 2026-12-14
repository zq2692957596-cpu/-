import { BookOpen, ChartNoAxesColumn, FlaskConical, House, LibraryBig } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export const home = { path: '/', label: '首页' }
export const HomeIcon = House

type Page = { path: string; label: string; icon?: LucideIcon }
type Group = { label: string; icon: LucideIcon; pages: Page[] }

// 侧栏一级顺序固定为：首页 → 文献库 → 文献分析 → 科研知识库。
// 数据看板只挂在「文献分析」下、紧跟研究空白分析，仅从侧栏进入。
export const groups: Group[] = [
  { label: '文献库', icon: LibraryBig, pages: [
    { path: '/papers', label: '文献导入' },
    { path: '/papers/manage', label: '文献管理' },
  ] },
  { label: '文献分析', icon: FlaskConical, pages: [
    { path: '/analysis/pdf', label: '全文解析' },
    { path: '/analysis/compare', label: '文献对比' },
    { path: '/gaps', label: '研究空白分析' },
    { path: '/papers/dashboard', label: '数据看板', icon: ChartNoAxesColumn },
  ] },
  { label: '科研知识库', icon: BookOpen, pages: [
    { path: '/knowledge/materials', label: '综述素材整理' },
    { path: '/knowledge/export', label: '素材导出' },
    { path: '/knowledge/cards', label: '知识卡片' },
    { path: '/knowledge/packages', label: '阶段性素材包' },
  ] },
]

// 连续浏览顺序不含数据看板；最后一页到底后不再前进。
export const workflow = [
  home,
  ...groups.flatMap(group => group.pages).filter(page => page.path !== '/papers/dashboard'),
]
