// 全局分析快照：一次性拉取文献 / 主题 / 空白 / 图谱 / 趋势，供各页面共享。
// 失败时保持空数组，由各页面用「演示数据」降级，不影响应用启动。
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '@/services/api'
import type { Gap, GraphLink, GraphNode, Paper, Topic } from '@/types'

interface DataState {
  documents: Paper[]
  topics: Topic[]
  gaps: Gap[]
  nodes: GraphNode[]
  links: GraphLink[]
  trends: { topic_id: string; label: string; values: { year: number; count: number }[] }[]
  loading: boolean
  refresh: () => Promise<void>
}

const empty: DataState = { documents: [], topics: [], gaps: [], nodes: [], links: [], trends: [], loading: true, refresh: async () => {} }
const DataContext = createContext<DataState>(empty)

export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DataState>(empty)
  const refresh = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }))
    const [docs, topics, gaps, graph, trends] = await Promise.allSettled([
      api.papers({ page: 1, page_size: 100 }), api.topics(), api.gaps(), api.graph(), api.trends(),
    ])
    setState({
      documents: docs.status === 'fulfilled' ? docs.value.items : [],
      topics: topics.status === 'fulfilled' ? topics.value : [],
      gaps: gaps.status === 'fulfilled' ? gaps.value : [],
      nodes: graph.status === 'fulfilled' ? graph.value.nodes : [],
      links: graph.status === 'fulfilled' ? graph.value.links : [],
      trends: trends.status === 'fulfilled' ? trends.value : [],
      loading: false,
      refresh,
    })
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  return <DataContext.Provider value={state}>{children}</DataContext.Provider>
}

export function useData() { return useContext(DataContext) }
