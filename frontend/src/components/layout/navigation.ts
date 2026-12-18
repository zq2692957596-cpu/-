import {
  BookOpen, ChartNoAxesColumn, FileInput, Files, FlaskConical, House,
  MessageCircleQuestion, Sparkles, UserRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export const home = { path: '/', label: '首页' }
export const HomeIcon = House

type Page = { path: string; label: string; icon?: LucideIcon }
type Group = { label: string; icon: LucideIcon; pages: Page[] }

/** 一级直连页面：文献导入、我的文献。图标全部为线性风格，与页面内容同一套灰调。 */
export const topLinks: (Page & { icon: LucideIcon })[] = [
  { path: '/papers', label: '文献导入', icon: FileInput },
  { path: '/papers/manage', label: '我的文献', icon: Files },
]

/**
 * 定稿导航：首页 → 文献导入 → 我的文献 → 文献分析 → 科研知识库。
 * 文献导入与我的文献是平铺的一级入口；文献分析与科研知识库可展开为二级页面。
 * 数据看板不再占用侧栏一级位置，作为个人附属功能收进账号菜单与个人资料页。
 */
export const groups: Group[] = [
  { label: '文献分析', icon: FlaskConical, pages: [
    { path: '/analysis/interpret', label: '文献解读' },
    { path: '/analysis/compare', label: '文献对比' },
    { path: '/gaps', label: '研究空白分析' },
  ] },
  { label: '科研知识库', icon: BookOpen, pages: [
    { path: '/knowledge/cards', label: '知识卡片' },
    { path: '/knowledge/materials', label: '研究素材' },
    { path: '/knowledge/packages', label: '专题汇编' },
  ] },
]

/** 数据看板：个人附属功能入口，只出现在账号菜单与个人资料页。 */
export const dashboard = { path: '/papers/dashboard', label: '数据看板', icon: ChartNoAxesColumn }

/** 账号菜单：只出现在侧栏底部的个人账号下拉面板里，侧边导航不再单列数据看板。 */
export const accountMenu = [
  { path: dashboard.path, label: dashboard.label, icon: dashboard.icon },
  { path: '/profile', label: '个人信息', icon: UserRound },
  { path: '/settings', label: '偏好设置', icon: Sparkles },
  { path: '/help', label: '帮助反馈', icon: MessageCircleQuestion },
] as const

// 连续浏览顺序：不含数据看板；最后一页到底后不再前进。
export const workflow = [home, ...topLinks, ...groups.flatMap(group => group.pages)]
