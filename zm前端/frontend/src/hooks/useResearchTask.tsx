// 当前研究任务（研究主题 / 纳入文献 / 当前阶段），持久化到 localStorage。
// 作用：让首页能显示「当前研究任务」「继续未完成的分析」，并在文献/分析/综述之间保持关联。
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export const FLOW_STAGES = [
  { key: 'topic', label: '确定主题与检索', path: '/' },
  { key: 'screen', label: '文献筛选与确认', path: '/analysis/corpus' },
  { key: 'parse', label: '全文解析与提取', path: '/analysis/corpus' },
  { key: 'cluster', label: '主题聚类', path: '/analysis/clustering' },
  { key: 'compare', label: '单篇解读与跨文献比较', path: '/analysis/compare' },
  { key: 'gaps', label: '研究空白探索', path: '/analysis/gaps' },
  { key: 'organize', label: '综述素材整理', path: '/review/materials' },
  { key: 'export', label: '核验、保存与导出', path: '/review/verify' },
] as const

export type StageKey = typeof FLOW_STAGES[number]['key']

export interface ResearchTask {
  topic: string
  queryType: string
  selectedIds: string[]
  stage: StageKey
  runId: string
  updatedAt: string
}

const EMPTY: ResearchTask = { topic: '', queryType: 'natural', selectedIds: [], stage: 'topic', runId: '', updatedAt: '' }
const KEY = 'zm-research-task'

interface Ctx {
  task: ResearchTask
  hasActiveTask: boolean
  startTask: (topic: string, queryType?: string, runId?: string) => void
  setSelected: (ids: string[]) => void
  goStage: (stage: StageKey) => void
  reset: () => void
}

const TaskContext = createContext<Ctx>({
  task: EMPTY, hasActiveTask: false,
  startTask: () => {}, setSelected: () => {}, goStage: () => {}, reset: () => {},
})

export function ResearchTaskProvider({ children }: { children: ReactNode }) {
  const [task, setTask] = useState<ResearchTask>(() => {
    try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return EMPTY }
  })
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(task)) }, [task])

  const startTask = useCallback((topic: string, queryType = 'natural', runId = '') => {
    setTask((t) => ({ ...t, topic, queryType, runId: runId || String(Date.now()), selectedIds: [], stage: 'screen', updatedAt: new Date().toISOString() }))
  }, [])
  const setSelected = useCallback((ids: string[]) => {
    setTask((t) => ({ ...t, selectedIds: ids, updatedAt: new Date().toISOString() }))
  }, [])
  const goStage = useCallback((stage: StageKey) => {
    setTask((t) => ({ ...t, stage, updatedAt: new Date().toISOString() }))
  }, [])
  const reset = useCallback(() => setTask(EMPTY), [])

  return (
    <TaskContext.Provider value={{ task, hasActiveTask: Boolean(task.topic), startTask, setSelected, goStage, reset }}>
      {children}
    </TaskContext.Provider>
  )
}

export function useResearchTask() { return useContext(TaskContext) }
