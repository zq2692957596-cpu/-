/**
 * 来源页返回快照。
 *
 * 从文献导入页 / 我的文献页进入「文献解读」「文献对比」后，
 * 再返回来源页时要恢复原来的勾选、筛选与滚动位置。
 * 快照放在 sessionStorage：解读 → 对比 → 返回这条链路要连续保留，
 * 回到来源页并恢复后再清除。
 */

export type AnalysisSource = 'import' | 'manage' | 'interpret'

export interface AnalysisReturnSnapshot {
  /** 来源页类型 */
  source: AnalysisSource
  /** 来源页路径（含查询串） */
  path: string
  /** 来源页勾选的行标识（导入页是行 key，管理页是文献 id） */
  selected: string[]
  /** 来源页勾选的文献 id */
  docIds: string[]
  /** 来源页的筛选、分页与视图状态 */
  filters: Record<string, unknown>
  /** 主内容区的滚动位置 */
  scrollTop: number
}

const STORAGE_KEY = 'k04-analysis-return'

export function saveAnalysisReturn(snapshot: AnalysisReturnSnapshot): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
  } catch { /* 存储不可用时忽略，返回时按默认状态展示 */ }
}

export function readAnalysisReturn(): AnalysisReturnSnapshot | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.selected)) return null
    return parsed as AnalysisReturnSnapshot
  } catch { return null }
}

export function clearAnalysisReturn(): void {
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* 忽略存储异常 */ }
}

/** 主内容区是 .main（overflow: auto），滚动位置记在这里。 */
export function mainScrollTop(): number {
  const main = document.querySelector<HTMLElement>('.main')
  return main ? main.scrollTop : window.scrollY
}

/** 恢复主内容区滚动位置；内容还没渲染完时由调用方稍后重试。 */
export function restoreMainScroll(top: number): boolean {
  const main = document.querySelector<HTMLElement>('.main')
  if (main) { main.scrollTop = top; return true }
  window.scrollTo(0, top)
  return false
}

/**
 * 等列表内容渲染到足够高再恢复滚动位置。
 * 文献列表是异步加载的，直接设 scrollTop 会因为内容还没撑开而失效。
 */
export function restoreScrollWhenReady(top: number, attempts = 12): void {
  if (!top) return
  let tries = 0
  const tick = () => {
    tries += 1
    const main = document.querySelector<HTMLElement>('.main')
    if (main && main.scrollHeight > main.clientHeight + 4) {
      main.scrollTop = top
      return
    }
    if (tries >= attempts) { window.scrollTo(0, top); return }
    window.setTimeout(tick, 80)
  }
  tick()
}
