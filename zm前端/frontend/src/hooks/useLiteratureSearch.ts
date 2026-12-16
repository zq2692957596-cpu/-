// 文献检索共用服务：首页与文献分析工作区共用同一套检索逻辑与数据管理。
// 真实接口走 POST /api/papers/search；后端不可达时使用清晰标注的演示结果。
import { useCallback, useState } from 'react'
import { api } from '@/services/api'
import { MOCK_SEARCH_RESULTS } from '@/services/mock'
import type { QueryType, SearchResult } from '@/types'

export function detectQueryType(input: string): QueryType {
  if (/^10\.\d{4,9}\//i.test(input.trim())) return 'doi'
  return 'natural'
}

export interface SearchState {
  results: SearchResult[]
  loading: boolean
  error: string
  usedDemo: boolean
  total: number
  provider: string
  note: string
}

export function useLiteratureSearch() {
  const [state, setState] = useState<SearchState>({ results: [], loading: false, error: '', usedDemo: false, total: 0, provider: '', note: '' })

  const search = useCallback(async (query: string, queryType: QueryType, yearFrom?: number, yearTo?: number) => {
    if (!query.trim()) {
      setState((s) => ({ ...s, error: '请输入研究主题、标题或 DOI', results: [] }))
      return
    }
    setState((s) => ({ ...s, loading: true, error: '', results: [] }))
    try {
      const res = await api.searchPapers({ query_type: queryType, query, year_from: yearFrom, year_to: yearTo })
      setState({ results: res.results || [], total: res.total ?? res.results?.length ?? 0, provider: res.provider || '', note: res.note || '', loading: false, error: '', usedDemo: false })
    } catch (e) {
      const msg = e instanceof Error ? e.message : '检索失败'
      // 后端不可达/未启动时降级为演示结果，并明确标注 usedDemo。
      setState({
        results: MOCK_SEARCH_RESULTS, total: MOCK_SEARCH_RESULTS.length, provider: '演示数据源',
        note: `后端检索不可用（${msg}）。以下为演示结果，不代表真实检索。`,
        loading: false, error: '', usedDemo: true,
      })
    }
  }, [])

  return { ...state, search }
}
