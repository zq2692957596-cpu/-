/**
 * 三个分析入口的统一定义：文案、图标与目标页。
 *
 * 按钮文案、跳转目标都引用这一份定义，
 * 保证「文献解读 / 对比所选 / 研究空白分析」三者一一对应，不会出现文案与行为不一致。
 *
 * 跳转地址只带文献 id：目标页带入这批文献后不自动运行，
 * 要等用户点「开始解读 / 开始对比 / 提取线索」才执行。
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
  /** 按钮的悬停说明 */
  hint: string
}

export const ANALYSIS_ACTIONS: Record<AnalysisActionKey, AnalysisAction> = {
  interpret: {
    label: '文献解读',
    path: '/analysis/interpret',
    icon: BookOpen,
    hint: '带入所选文献，在解读页点「开始解读」',
  },
  compare: {
    label: '对比所选',
    path: '/analysis/compare',
    icon: ChartColumn,
    hint: '带入所选文献，在对比页点「开始对比」',
  },
  gaps: {
    label: '研究空白分析',
    path: '/gaps',
    icon: Puzzle,
    hint: '带入所选文献，在空白页点「提取线索」',
  },
}

export function analysisAction(key: AnalysisActionKey): AnalysisAction {
  return ANALYSIS_ACTIONS[key]
}

/** 生成带文献 id 的跳转地址；只带文献，不自动运行分析。 */
export function analysisHref(key: AnalysisActionKey, docIds: string[]): string {
  const params = new URLSearchParams(docIds.map(id => ['doc', id]))
  const query = params.toString()
  return query ? `${ANALYSIS_ACTIONS[key].path}?${query}` : ANALYSIS_ACTIONS[key].path
}
