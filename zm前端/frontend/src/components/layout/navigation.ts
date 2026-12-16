// 统一信息架构（IA）—— 本次产品调整的核心配置。
// 首页与设置独立，不计入一级导航；一级导航只保留三个。
// 注意：原「素材包管理」与「阶段性素材包」属同一功能，已合并为一个入口
// （综述工作台 › 素材包管理），资料中心不再重复列出，避免重复设计。
import { FlaskConical, LibraryBig, NotebookPen, House, Settings as SettingsIcon, type LucideIcon } from 'lucide-react'

export interface NavItem { path: string; label: string; icon?: LucideIcon }
export interface NavGroup { key: string; label: string; icon: LucideIcon; items: NavItem[] }

export const HOME_NAV: NavItem = { path: '/', label: '首页', icon: House }
export const SETTINGS_NAV: NavItem = { path: '/settings', label: '设置', icon: SettingsIcon }

export const NAV_GROUPS: NavGroup[] = [
  {
    key: 'analysis', label: '文献分析', icon: FlaskConical,
    items: [
      { path: '/analysis/corpus', label: '文献集与全文解析' },
      { path: '/analysis/clustering', label: '主题聚类' },
      { path: '/analysis/compare', label: '跨文献比较' },
      { path: '/analysis/gaps', label: '研究空白探索' },
    ],
  },
  {
    key: 'review', label: '综述工作台', icon: NotebookPen,
    items: [
      { path: '/review/materials', label: '综述素材整理' },
      { path: '/review/packages', label: '素材包管理' },
      { path: '/review/verify', label: '素材核验与导出' },
    ],
  },
  {
    key: 'center', label: '资料中心', icon: LibraryBig,
    items: [
      { path: '/center/library', label: '历史文献库' },
      { path: '/center/cards', label: '知识卡片' },
    ],
  },
]

export function groupOfPath(pathname: string): string | null {
  for (const g of NAV_GROUPS) {
    if (g.items.some((i) => pathname === i.path || pathname.startsWith(i.path + '/'))) return g.key
  }
  return null
}
