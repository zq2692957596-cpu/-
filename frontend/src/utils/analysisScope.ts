/**
 * 本次分析范围：文献导入 / 我的文献勾选的文献 id 与顺序。
 *
 * 文献解读、文献对比、研究空白分析共用这一份范围：
 * - 从侧栏或结果页切换模块时自动带入同一批文献（顺序一致）；
 * - 页面切换只带入文献，不自动运行分析，
 *   要等用户点「开始解读 / 开始对比 / 提取线索」才执行；
 * - 页面里调整选择后立即写回，切换到别的模块时带的是调整后的范围。
 *
 * 范围放在 sessionStorage：解读 → 对比 → 空白这条链路要连续保留，
 * 关掉标签页即失效，不会污染下次会话。
 */

const STORAGE_KEY = 'k04-analysis-scope'

export function saveAnalysisScope(docIds: string[]): void {
  try {
    const ids = [...new Set(docIds.filter(Boolean))]
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ docIds: ids, updatedAt: Date.now() }))
  } catch { /* 存储不可用时忽略：模块之间仍可用 URL 参数带入 */ }
}

/** 读取本次分析范围；顺序与写入时一致。 */
export function readAnalysisScope(): string[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed?.docIds)) return []
    return parsed.docIds.filter((id: unknown): id is string => typeof id === 'string' && !!id)
  } catch { return [] }
}

export function clearAnalysisScope(): void {
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* 忽略存储异常 */ }
}

/**
 * 模块页面的初始文献范围：URL 参数优先，其次本次分析范围。
 * 两者都没有时返回空数组，由页面展开选文献。
 */
export function initialScope(urlIds: string[], limit = 10): string[] {
  const fromUrl = [...new Set(urlIds.filter(Boolean))].slice(0, limit)
  if (fromUrl.length) return fromUrl
  return readAnalysisScope().slice(0, limit)
}
