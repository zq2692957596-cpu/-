/** 三个分析入口的统一定义：文案、图标、目标页与自动触发参数。
 *
 * 按钮文案、跳转目标与目标页的自动执行都引用这一份定义，
 * 保证「文献解读 / 对比所选 / 研究空白分析」三者一一对应，不会出现文案与行为不一致。
 *
 * 跳转地址统一带 run 编号：目标页据此自动执行一次对应操作；
 * run 值每次点击都不同，重复点击同一入口也能重新触发。
 */
import { BookOpen, ChartColumn, Puzzle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type AnalysisActionKey = 'interpret' | 'compare' | 'gaps'

export type AnalysisAction = {
  /** 按钮上显示的文案 */
  label: string
  /** 按钮跳转到的目标页 */
  path: string
  /** 按钮图标 */
  icon: LucideIcon
  /** 自动触发后的行为说明，鼠标悬停可见 */
  hint: string
}

export const ANALYSIS_ACTIONS: Record<AnalysisActionKey, AnalysisAction> = {
  interpret: {
    label: '文献解读',
    path: '/analysis/pdf',
    icon: BookOpen,
    hint: '自动开始解读：需把 PDF 全文发送至 DeepSeek',
  },
  compare: {
    label: '对比所选',
    path: '/analysis/compare',
    icon: ChartColumn,
    hint: '自动生成所选文献的对比结果',
  },
  gaps: {
    label: '研究空白分析',
    path: '/gaps',
    icon: Puzzle,
    hint: '自动按所选文献提取研究空白',
  },
}

export function analysisAction(key: AnalysisActionKey): AnalysisAction {
  return ANALYSIS_ACTIONS[key]
}

/** 生成带文献 id 与自动触发编号的跳转地址；不传 run 时只带文献预选。 */
export function analysisHref(key: AnalysisActionKey, docIds: string[], run?: string): string {
  const params = new URLSearchParams(docIds.map(id => ['doc', id]))
  if (run) params.set('run', run)
  const query = params.toString()
  return query ? `${ANALYSIS_ACTIONS[key].path}?${query}` : ANALYSIS_ACTIONS[key].path
}

let runSeq = 0

/** 每次点击生成一个唯一编号：目标页按编号判断「这一次需要自动执行」。 */
export function nextRunId(): string {
  runSeq += 1
  return `${Date.now().toString(36)}-${runSeq}`
}
