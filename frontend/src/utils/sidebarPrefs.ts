import type { ChatSort } from './chatSessions'

/**
 * 侧栏偏好：排序、筛选与显示板块统一持久化到 localStorage，刷新后恢复。
 * 读取时对取值做白名单校验，避免历史脏数据影响渲染。
 */
const KEY = 'k04-sidebar-prefs'

export type RecentSectionFilter = 'all' | 'pinned' | 'project' | 'unassigned'

export interface SidebarPrefs {
  /** 项目内对话与最近列表的排序口径 */
  chatSort: ChatSort
  /** 最近区筛选：全部 / 已置顶 / 项目内对话 / 未归入项目 */
  recentFilter: RecentSectionFilter
  /** 是否显示「项目」区块 */
  showProjects: boolean
  /** 是否显示「最近」区块 */
  showRecent: boolean
}

const DEFAULT: SidebarPrefs = {
  chatSort: 'updated',
  recentFilter: 'all',
  showProjects: true,
  showRecent: true,
}

const SORTS: ChatSort[] = ['updated', 'created']
const FILTERS: RecentSectionFilter[] = ['all', 'pinned', 'project', 'unassigned']

export function readSidebarPrefs(): SidebarPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULT }
    const parsed = JSON.parse(raw) as Partial<SidebarPrefs>
    return {
      chatSort: SORTS.includes(parsed.chatSort as ChatSort) ? parsed.chatSort as ChatSort : DEFAULT.chatSort,
      recentFilter: FILTERS.includes(parsed.recentFilter as RecentSectionFilter)
        ? parsed.recentFilter as RecentSectionFilter : DEFAULT.recentFilter,
      showProjects: typeof parsed.showProjects === 'boolean' ? parsed.showProjects : DEFAULT.showProjects,
      showRecent: typeof parsed.showRecent === 'boolean' ? parsed.showRecent : DEFAULT.showRecent,
    }
  } catch {
    return { ...DEFAULT }
  }
}

export function saveSidebarPrefs(patch: Partial<SidebarPrefs>): SidebarPrefs {
  const next = { ...readSidebarPrefs(), ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 浏览器禁用本地存储时，偏好只在本次会话内生效
  }
  return next
}
