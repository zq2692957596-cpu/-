import {
  BookOpen, ChartNoAxesColumn, FlaskConical, House, LibraryBig, Sparkles,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export const home = { path: '/', label: '首页' }
export const HomeIcon = House

type Page = { path: string; label: string; icon?: LucideIcon }
type Group = { label: string; icon: LucideIcon; pages: Page[] }

/**
 * 定稿导航：首页 → 文献库 → 文献分析 → 科研知识库 → 数据看板。
 * 数据看板独立为一级导航；账号入口固定在侧栏底部。
 */
export const groups: Group[] = [
  { label: '文献库', icon: LibraryBig, pages: [
    { path: '/papers', label: '文献导入' },
    { path: '/papers/manage', label: '文献管理' },
  ] },
  { label: '文献分析', icon: FlaskConical, pages: [
    { path: '/analysis/pdf', label: '文献解读' },
    { path: '/analysis/compare', label: '文献对比' },
    { path: '/gaps', label: '研究空白分析' },
  ] },
  { label: '科研知识库', icon: BookOpen, pages: [
    { path: '/knowledge/cards', label: '知识卡片' },
    { path: '/knowledge/materials', label: '研究素材' },
    { path: '/knowledge/packages', label: '专题汇编' },
  ] },
]

/** 数据看板独立一级入口。 */
export const dashboard = { path: '/papers/dashboard', label: '数据看板', icon: ChartNoAxesColumn }

/** 账号菜单：个性化、个人资料、设置、帮助、退出登录。 */
export const accountMenu = [
  { path: '/settings', label: '个性化', icon: Sparkles },
  { path: '/profile', label: '个人资料', icon: BookOpen },
  { path: '/settings', label: '设置', icon: LibraryBig },
  { path: '/help', label: '帮助', icon: FlaskConical },
] as const

// 连续浏览顺序不含数据看板；最后一页到底后不再前进。
export const workflow = [home, ...groups.flatMap(group => group.pages)]
