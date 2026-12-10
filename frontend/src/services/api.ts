import type { AiInterpretResult, AiModel, AiReviewResult, AiStatus, Document, Gap, GraphLink, GraphNode, Topic, TrendSeries } from '../types'

const BASE = import.meta.env.VITE_API_BASE || 'http://localhost:5174'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, init)
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    throw new Error(detail.detail || detail.error || `请求失败 ${response.status}`)
  }
  return response.json()
}

export const api = {
  health: () => request<any>('/api/health'),
  mode: () => request<{ mode: string }>('/api/mode'),
  documents: () => request<Document[]>('/api/documents'),
  topics: () => request<Topic[]>('/api/analysis/topics'),
  gaps: () => request<Gap[]>('/api/gaps'),
  graph: () => request<{ nodes: GraphNode[]; links: GraphLink[] }>('/api/graph'),
  trends: () => request<TrendSeries[]>('/api/trends'),
  loadDemo: () => request<any>('/api/demo/load', { method: 'POST' }),
  cluster: (nr_topics = 8) => request<any>('/api/analysis/cluster', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nr_topics }),
  }),
  analyzeGaps: () => request<any>('/api/gaps/analyze', { method: 'POST' }),
  review: () => request<{ markdown: string }>('/api/review/package', { method: 'POST' }),
  aiStatus: () => request<AiStatus>('/api/ai/status'),
  aiModels: () => request<{ models: AiModel[] }>('/api/ai/models'),
  aiReview: (question: string) => request<AiReviewResult>('/api/ai/review', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  }),
  aiInterpret: (doc_id: string) => request<AiInterpretResult>('/api/ai/interpret', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc_id }),
  }),
  verifyGap: (id: string, status: string, note = '') => request<Gap>(`/api/gaps/${id}/verify`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, note }),
  }),
  importFiles: async (files: FileList) => {
    const form = new FormData()
    Array.from(files).forEach(file => form.append('files', file))
    return request<any>('/api/documents/import', { method: 'POST', body: form })
  },
}
