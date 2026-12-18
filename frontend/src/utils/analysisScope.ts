/**
 * 本次分析范围：文献导入 / 我的文献勾选的文献 id 与顺序。
 *
 * 主工作流的文献解读、文献对比、研究空白分析共用同一份范围（模块级存储 + sessionStorage）：
 * - 在任意分析环节点「调整文献」一次，其他环节立即同步同一批文献且顺序一致；
 * - 页面切换或浏览只带入文献，不自动运行分析，
 *   要等用户点「开始解读 / 开始对比 / 提取线索」才执行；
 * - 滚动定位、上下往返不会重置这份范围，也不会触发重复请求。
 *
 * 范围放在 sessionStorage：关掉标签页即失效，不会污染下次会话。
 */
import { useCallback, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'k04-analysis-scope'

function readStored(): string[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed?.docIds)) return []
    return parsed.docIds.filter((id: unknown): id is string => typeof id === 'string' && !!id)
  } catch { return [] }
}

function normalize(ids: string[]): string[] {
  return [...new Set((ids || []).filter(Boolean))]
}

let currentScope: string[] | null = null
const listeners = new Set<() => void>()

function persist(ids: string[]): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ docIds: ids, updatedAt: Date.now() }))
  } catch { /* 存储不可用时忽略：模块之间仍可用模块级存储共享 */ }
}

/** 读取本次分析范围；顺序与写入时一致。 */
export function readAnalysisScope(): string[] {
  if (currentScope !== null) return currentScope
  return readStored()
}

export function getAnalysisScope(): string[] {
  if (currentScope === null) currentScope = readStored()
  return currentScope
}

/** 更新本次分析范围并通知所有已挂载的分析环节。 */
export function setAnalysisScope(docIds: string[]): void {
  const next = normalize(docIds)
  const prev = currentScope ?? getAnalysisScope()
  if (prev.length === next.length && prev.every((id, index) => id === next[index])) return
  currentScope = next
  persist(next)
  listeners.forEach(listener => listener())
}

export function saveAnalysisScope(docIds: string[]): void {
  setAnalysisScope(docIds)
}

export function clearAnalysisScope(): void {
  currentScope = []
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* 忽略存储异常 */ }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getSnapshot(): string[] { return getAnalysisScope() }

/** 分析环节共享的文献范围 hook：读取与调整都落到同一份存储。 */
export function useAnalysisScope(): [
  string[],
  (next: string[] | ((prev: string[]) => string[])) => void,
] {
  const scope = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const update = useCallback((next: string[] | ((prev: string[]) => string[])) => {
    setAnalysisScope(typeof next === 'function' ? next(getAnalysisScope()) : next)
  }, [])
  return [scope, update]
}

/**
 * 模块页面的初始文献范围：URL 参数优先，其次本次分析范围。
 * 两者都没有时返回空数组，由页面展开选文献。
 */
export function initialScope(urlIds: string[], limit = 10): string[] {
  const fromUrl = [...new Set(urlIds.filter(Boolean))].slice(0, limit)
  if (fromUrl.length) return fromUrl
  return getAnalysisScope().slice(0, limit)
}
