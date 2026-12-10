import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api } from '../services/api'
import type { Document, Gap, GraphLink, GraphNode, Topic, TrendSeries } from '../types'

interface DataState {
  documents: Document[]
  topics: Topic[]
  gaps: Gap[]
  nodes: GraphNode[]
  links: GraphLink[]
  trends: TrendSeries[]
  mode: string
  loading: boolean
  error: string
  refresh: () => Promise<void>
  loadDemo: () => Promise<void>
  importFiles: (files: FileList) => Promise<string[]>
  runCluster: (n?: number) => Promise<void>
  runGaps: () => Promise<void>
}

const Ctx = createContext<DataState | null>(null)

export function DataProvider({ children }: { children: React.ReactNode }) {
  const [documents, setDocuments] = useState<Document[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [gaps, setGaps] = useState<Gap[]>([])
  const [nodes, setNodes] = useState<GraphNode[]>([])
  const [links, setLinks] = useState<GraphLink[]>([])
  const [trends, setTrends] = useState<TrendSeries[]>([])
  const [mode, setMode] = useState('真实分析')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const [d, t, g, graph, tr, m] = await Promise.all([
        api.documents(), api.topics(), api.gaps(), api.graph(), api.trends(), api.mode(),
      ])
      setDocuments(d); setTopics(t); setGaps(g)
      setNodes(graph.nodes); setLinks(graph.links); setTrends(tr); setMode(m.mode)
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法连接后端服务')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const loadDemo = useCallback(async () => {
    setLoading(true)
    try { await api.loadDemo(); await refresh() } finally { setLoading(false) }
  }, [refresh])

  const importFiles = useCallback(async (files: FileList) => {
    const result = await api.importFiles(files)
    await refresh()
    return result.errors as string[]
  }, [refresh])

  const runCluster = useCallback(async (n = 8) => {
    setLoading(true)
    try { await api.cluster(n); await refresh() } finally { setLoading(false) }
  }, [refresh])

  const runGaps = useCallback(async () => {
    setLoading(true)
    try { await api.analyzeGaps(); await refresh() } finally { setLoading(false) }
  }, [refresh])

  return <Ctx.Provider value={{ documents, topics, gaps, nodes, links, trends, mode, loading, error, refresh, loadDemo, importFiles, runCluster, runGaps }}>
    {children}
  </Ctx.Provider>
}

export function useData() {
  const value = useContext(Ctx)
  if (!value) throw new Error('useData must be used inside DataProvider')
  return value
}
