import { createContext, useSyncExternalStore } from 'react'

/**
 * 主工作流单页区块：文献导入 → 我的文献 → 文献解读 → 文献对比 → 研究空白分析。
 * 五个环节在 /workflow 同一可滚动页面中上下连续排列；科研知识库不在其中。
 */
export type WorkflowSectionKey = 'import' | 'manage' | 'interpret' | 'compare' | 'gaps'

export interface WorkflowSectionDef {
  key: WorkflowSectionKey
  label: string
  anchor: string
}

export const WORKFLOW_SECTIONS: WorkflowSectionDef[] = [
  { key: 'import', label: '文献导入', anchor: 'wf-import' },
  { key: 'manage', label: '我的文献', anchor: 'wf-manage' },
  { key: 'interpret', label: '文献解读', anchor: 'wf-interpret' },
  { key: 'compare', label: '文献对比', anchor: 'wf-compare' },
  { key: 'gaps', label: '研究空白分析', anchor: 'wf-gaps' },
]

export const ANALYSIS_SECTIONS: WorkflowSectionKey[] = ['interpret', 'compare', 'gaps']

export function isWorkflowSectionKey(value: string | null | undefined): value is WorkflowSectionKey {
  return WORKFLOW_SECTIONS.some(section => section.key === value)
}

export function isAnalysisSection(key: WorkflowSectionKey): boolean {
  return ANALYSIS_SECTIONS.includes(key)
}

/** 旧入口路径同样落到主工作流单页（同一组件类型，切换时保留已挂载状态与分析结果）。 */
const WORKFLOW_PATHS = new Set([
  '/workflow', '/papers', '/papers/manage', '/analysis/interpret', '/analysis/compare', '/gaps',
])

export function isWorkflowPath(pathname: string): boolean {
  return WORKFLOW_PATHS.has(pathname)
}

/** 兼容旧路径：没有 ?section= 时按路径判断所属区块。 */
export function workflowSectionFromPath(pathname: string): WorkflowSectionKey {
  if (pathname === '/papers/manage') return 'manage'
  if (pathname === '/analysis/interpret') return 'interpret'
  if (pathname === '/analysis/compare') return 'compare'
  if (pathname === '/gaps') return 'gaps'
  return 'import'
}

/** 组件是否挂载在主工作流单页里：决定链接是页内定位还是正常路由跳转。 */
export const InWorkflowContext = createContext(false)

/** 生成主工作流区块地址；可附带本批文献 id。 */
export function workflowHref(key: WorkflowSectionKey, docIds: string[] = []): string {
  const params = new URLSearchParams()
  params.set('section', key)
  docIds.forEach(id => { if (id) params.append('doc', id) })
  return `/workflow?${params.toString()}`
}

/** 从 URL 取本批文献 id（兼容 doc=a&doc=b 与 doc=a,b 两种写法）。 */
export function analysisDocIdsFromParams(params: URLSearchParams): string[] {
  return [...new Set(params.getAll('doc').join(',').split(',').map(value => value.trim()).filter(Boolean))]
}

// 当前高亮的主工作流区块：侧栏与页面滚动监听共用同一份状态
let activeSection: WorkflowSectionKey = 'import'
const listeners = new Set<() => void>()

export function setActiveWorkflowSection(key: WorkflowSectionKey): void {
  if (activeSection === key) return
  activeSection = key
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getSnapshot(): WorkflowSectionKey { return activeSection }

export function useActiveWorkflowSection(): WorkflowSectionKey {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// 当前已挂载的工作流页面注册的滚动定位入口；不在 /workflow 时为空，侧栏走正常路由跳转
type ScrollHandler = (key: WorkflowSectionKey) => void
let scrollHandler: ScrollHandler | null = null

export function registerWorkflowScroller(handler: ScrollHandler): () => void {
  scrollHandler = handler
  return () => { if (scrollHandler === handler) scrollHandler = null }
}

export function requestWorkflowSection(key: WorkflowSectionKey): boolean {
  if (!scrollHandler) return false
  scrollHandler(key)
  return true
}
