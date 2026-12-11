import type { AiInterpretResult, AiModel, AiReviewResult, AiStatus, Document, Gap, GraphLink, GraphNode, Paper, PaperList, PaperSearchResponse, PaperSearchResult, Topic, TrendSeries } from '../types'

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

  // ---- 文献库 ----
  papers: (params: { q?: string; category?: string; sort?: string; page?: number; page_size?: number } = {}) => {
    const query = new URLSearchParams()
    if (params.q) query.set('q', params.q)
    query.set('category', params.category || 'all')
    query.set('sort', params.sort || 'year_desc')
    query.set('page', String(params.page || 1))
    query.set('page_size', String(params.page_size || 20))
    return request<PaperList>(`/api/papers?${query.toString()}`)
  },
  paper: (id: string) => request<Paper>(`/api/papers/${id}`),
  paperPdfUrl: (id: string, download = false) => `${BASE}/api/papers/${id}/pdf${download ? '?download=1' : ''}`,
  uploadPapers: async (files: File[], keepDuplicate = false) => {
    const form = new FormData()
    files.forEach(file => form.append('files', file))
    if (keepDuplicate) form.append('keep_duplicate', 'true')
    return request<any>(`/api/papers/upload${keepDuplicate ? '?keep_duplicate=true' : ''}`, { method: 'POST', body: form })
  },
  searchPapers: (payload: {
    query_type: string; query: string; page?: number; page_size?: number
    year_from?: number | null; year_to?: number | null; allow_ai_expand?: boolean
  }) => request<PaperSearchResponse>('/api/papers/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }),
  importPapers: (papers: PaperSearchResult[], downloadPdf = true) => request<any>('/api/papers/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ papers, download_pdf: downloadPdf }),
  }),
  updatePaper: (id: string, body: Record<string, unknown>) => request<{ document: Paper; warnings: string[] }>(`/api/papers/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }),
  deletePaper: (id: string) => request<any>(`/api/papers/${id}`, { method: 'DELETE' }),
  batchDeletePapers: (ids: string[]) => request<any>('/api/papers/batch-delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  }),
  analyzePaper: (id: string) => request<Paper>(`/api/papers/${id}/analyze`, { method: 'POST' }),
  reparsePaper: (id: string) => request<Paper>(`/api/papers/${id}/reparse`, { method: 'POST' }),
  deletePaperPdf: (id: string) => request<any>(`/api/papers/${id}/pdf`, { method: 'DELETE' }),
  attachPaperPdf: async (id: string, file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<{ document: Paper; warnings: string[] }>(`/api/papers/${id}/attach-pdf`, {
      method: 'POST', body: form,
    })
  },
  queryHints: (query: string) => request<{ keywords: string[]; explanation: string; model: string }>('/api/papers/query-hints', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query_type: 'natural', query }),
  }),
}
