/**
 * 分析结果存档。
 *
 * 对比与研究空白的分析结果要能跨页面保留：
 * 用户从对比页切到研究空白页、改选文献再切回来时，
 * 旧结果仍然在，并且标明它自己那批来源文献（篇数与来源 id）。
 *
 * 存档放在 sessionStorage：只在本标签页内保留，关闭标签页即失效。
 */

const COMPARE_KEY = 'k04-compare-result'
const GAPS_KEY = 'k04-gaps-result'

export interface StoredResult<T> {
  /** 结果实际用到的来源文献 id 与顺序 */
  scope: string[]
  /** 结果本身 */
  result: T
  savedAt: number
}

function read<T>(key: string): StoredResult<T> | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.scope)) return null
    return parsed as StoredResult<T>
  } catch { return null }
}

function write<T>(key: string, scope: string[], result: T): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ scope, result, savedAt: Date.now() }))
  } catch { /* 存储不可用时忽略：结果只在当前页有效 */ }
}

export function saveCompareResult(scope: string[], result: unknown): void {
  write(COMPARE_KEY, scope, result)
}

export function readCompareResult(): StoredResult<any> | null {
  return read<any>(COMPARE_KEY)
}

export function saveGapsResult(scope: string[], result: unknown): void {
  write(GAPS_KEY, scope, result)
}

export function readGapsResult(): StoredResult<any> | null {
  return read<any>(GAPS_KEY)
}
