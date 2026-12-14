import { BookOpen, FlaskConical, House, LibraryBig } from 'lucide-react'

export const home = { path: '/', label: '首页' }
export const HomeIcon = House

export const groups = [
  { label: '文献库', icon: LibraryBig, pages: [
    { path: '/papers', label: '文献导入' },
    { path: '/papers/manage', label: '文献管理' },
    { path: '/papers/dashboard', label: '数据看板' },
  ] },
  { label: '文献分析', icon: FlaskConical, pages: [
    { path: '/analysis/pdf', label: '全文解析' },
    { path: '/analysis/compare', label: '文献对比' },
    { path: '/gaps', label: '研究空白分析' },
  ] },
  { label: '科研知识库', icon: BookOpen, pages: [
    { path: '/knowledge/materials', label: '综述素材整理' },
    { path: '/knowledge/export', label: '素材导出' },
    { path: '/knowledge/cards', label: '知识卡片' },
    { path: '/knowledge/packages', label: '阶段性素材包' },
  ] },
]

export const workflow = [home, ...groups.flatMap(group => group.pages)]
