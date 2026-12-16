// 统一 API 请求层（独立前端唯一的网络出口）。
// 责任：集中管理 baseURL、认证占位、错误处理、请求体序列化。
// 数据转换/降级在 adapters.ts 完成；此处只做「原样取回 + 统一报错」。
// 后端无鉴权（见审查报告），因此认证钩子默认为空，未来接入只需改 getAuthHeaders。

import type {
  AiStatus, AnalysisItem, AppMode, Entry, EntryKind, Gap, GraphLink, GraphNode,
  HubResult, Material, Paper, PdfPage, QueryType, SearchResponse, Topic,
} from '@/types'

export const API_BASE: string =
  (import.meta.env.VITE_API_BASE as string | undefined) ||
  (import.meta.env.DEV && import.meta.env.VITE_DEV_PROXY === '1' ? '/api' : 'http://localhost:5174')

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function getAuthHeaders(): Record<string, string> {
  // 预留：后端当前无鉴权。未来若加入登录，在此读取 token 即可，页面无需改动。
  return {}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { ...getAuthHeaders(), ...(init?.headers || {}) },
    })
  } catch {
    throw new ApiError('无法连接后端服务，请确认服务已启动后重试', 0)
  }
  if (!response.ok) {
    let message = `请求失败 ${response.status}`
    try {
      const data = await response.json()
      const detail = data?.detail
      if (typeof detail === 'string') message = detail
      else if (Array.isArray(detail)) message = detail.map((d: { msg?: string }) => d?.msg || '').filter(Boolean).join('；') || message
      else if (typeof data?.error === 'string') message = data.error
    } catch { /* 保留默认错误文案 */ }
    throw new ApiError(message, response.status)
  }
  return (await response.json()) as T
}

function write<T>(method: string, path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
}

function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  })
  const s = p.toString()
  return s ? `?${s}` : ''
}

// ---------- 系统 ----------
export const api = {
  health: () => request<{ status: string; service: string; mode: string }>('/api/health'),
  mode: () => request<AppMode>('/api/mode'),

  // ---------- AI ----------
  aiStatus: () => request<AiStatus>('/api/ai/status'),
  aiModels: () => request<{ models: { id: string; owned_by?: string }[] }>('/api/ai/models'),
  aiReview: (question: string) => write<{ markdown: string; citations?: unknown[] }>('POST', '/api/ai/review', { question }),
  aiInterpret: (docId: string) => write<Record<string, unknown>>('POST', '/api/ai/interpret', { doc_id: docId }),
  aiChat: (message: string, history: { role: string; content: string }[] = [], docIds: string[] = []) =>
    write<{ reply: string; documents?: Paper[] }>('POST', '/api/ai/chat', { message, history, doc_ids: docIds }),

  // ---------- 文献检索 / 文献库 ----------
  searchPapers: (params: {
    query_type: QueryType; query: string; page?: number; page_size?: number
    year_from?: number; year_to?: number; allow_ai_expand?: boolean
  }) => write<SearchResponse>('POST', '/api/papers/search', { page: 1, page_size: 20, ...params }),
  queryHints: (query: string) => write<{ keywords: string[]; explanation?: string }>('POST', '/api/papers/query-hints', { query }),
  importPapers: (papers: Record<string, unknown>[], downloadPdf = true) =>
    write<{ results: unknown[]; created: number; duplicates: number; errors: string[] }>('POST', '/api/papers/import', { papers, download_pdf: downloadPdf }),

  papers: (params: {
    q?: string; category?: string; sort?: string; page?: number; page_size?: number; starred?: number
  } = {}) => request<{ items: Paper[]; total: number; counts?: Record<string, number> }>(`/api/papers${qs(params)}`),
  paper: (id: string) => request<Paper>(`/api/papers/${encodeURIComponent(id)}`),
  updatePaper: (id: string, patch: Partial<Paper>) => write<{ document: Paper; warnings?: string[] }>('PUT', `/api/papers/${encodeURIComponent(id)}`, patch),
  analyzePaper: (id: string) => write<Paper>('POST', `/api/papers/${encodeURIComponent(id)}/analyze`, {}),
  reparsePaper: (id: string) => write<Paper>('POST', `/api/papers/${encodeURIComponent(id)}/reparse`, {}),
  starPapers: (ids: string[], starred: boolean) => write<{ updated: number }>('POST', '/api/papers/star', { ids, starred }),
  deletePapers: (ids: string[]) => write<{ deleted: number }>('POST', '/api/papers/batch-delete', { ids }),
  uploadPapers: (files: File[], keepDuplicate = false) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f))
    fd.append('keep_duplicate', String(keepDuplicate))
    return request<{ results: { filename: string; status: string; document?: Paper; reason?: string }[]; created: number; duplicates: number }>(
      '/api/papers/upload', { method: 'POST', body: fd },
    )
  },
  attachPaperPdf: (id: string, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<{ document: Paper; warnings?: string[] }>(`/api/papers/${encodeURIComponent(id)}/attach-pdf`, { method: 'POST', body: fd })
  },
  paperPdfUrl: (id: string, download = false) =>
    `${API_BASE}/api/papers/${encodeURIComponent(id)}/pdf?download=${download ? 1 : 0}`,

  // ---------- 分组 / 回收站 ----------
  folders: (kind: 'group' | 'collection') => request<{ items: { id: string; name: string; count: number }[] }>(`/api/library/folders${qs({ kind })}`),
  createFolder: (kind: 'group' | 'collection', name: string) => write<{ id: string; name: string }>('POST', '/api/library/folders', { kind, name }),
  folderPapers: (kind: string, id: string) => request<{ items: Paper[]; total: number }>(`/api/library/folders/${kind}/${encodeURIComponent(id)}/papers`),
  trash: () => request<{ items: Paper[]; total: number; keep_days: number }>('/api/library/trash'),
  restorePapers: (ids: string[]) => write<{ restored: number }>('POST', '/api/library/trash/restore', { ids }),
  emptyTrash: (all = true, ids: string[] = []) => write<{ purged: number }>('POST', '/api/library/trash/empty', all ? { all: true } : { ids }),

  // ---------- 分析 / 聚类 / 空白 ----------
  runCluster: (nrTopics = 8) => write<{ topics: Topic[] }>('POST', '/api/analysis/cluster', { nr_topics: nrTopics }),
  topics: () => request<Topic[]>('/api/analysis/topics'),
  graph: () => request<{ nodes: GraphNode[]; links: GraphLink[] }>('/api/graph'),
  trends: () => request<{ topic_id: string; label: string; values: { year: number; count: number }[] }[]>('/api/trends'),
  analyzeGaps: () => write<{ gaps: Gap[]; count: number }>('POST', '/api/gaps/analyze', {}),
  gaps: () => request<Gap[]>('/api/gaps'),
  verifyGap: (id: string, status: string, note = '') => request<Gap>(`/api/gaps/${encodeURIComponent(id)}/verify`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, note }) }),
  reviewPackage: () => write<{ markdown: string }>('POST', '/api/review/package', {}),

  // ---------- 统计 / 动态 ----------
  analytics: (days = 7) => request<Record<string, unknown>>(`/api/analytics/summary${qs({ days })}`),
  recordEvent: (kind: string, amount?: number) =>
    request<{ ok: boolean }>('/api/analytics/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Language': 'zh-CN' },
      body: JSON.stringify({ kind, ...(amount !== undefined ? { amount } : {}) }), keepalive: true,
    }),
  feed: (topic = 'all') => request<{ items: Record<string, unknown>[]; label?: string }>(`/api/feed${qs({ topic })}`),

  // ---------- 工作台：全文 / 跨文献 / 素材 / 卡片 / 素材包 ----------
  // 注意：以下 /api/workspace/* 与 /api/knowledge/* 在队长「最新远程 develop/v2.0」上尚不存在，
  // 仅存在于未推送的本地提交中。调用受 capabilities.ts 控制，未就绪时使用清晰的演示数据。
  workspacePdfInfo: (docId: string) => request<{ pages: number; title?: string; readable?: boolean }>(`/api/workspace/pdf/${encodeURIComponent(docId)}`),
  workspacePdfPage: (docId: string, page: number) => request<PdfPage>(`/api/workspace/pdf/${encodeURIComponent(docId)}/${page}`),
  workspaceSearchPdf: (docId: string, q: string) => request<{ page: number; text: string }[]>(`/api/workspace/pdf/${encodeURIComponent(docId)}/search${qs({ q })}`),
  workspaceAnalyze: (action: 'compare' | 'gaps' | 'organize', ids: string[]) =>
    write<{ items: AnalysisItem[] }>('POST', `/api/workspace/analyze/${action}`, { ids }),
  entries: (kind: EntryKind) => request<Entry[]>(`/api/workspace/entries/${kind}`),
  saveEntry: (kind: EntryKind, entry: Partial<Entry>) =>
    write<Entry>(entry.id ? 'PUT' : 'POST', `/api/workspace/entries/${kind}${entry.id ? `/${encodeURIComponent(entry.id)}` : ''}`, entry),
  deleteEntry: (kind: EntryKind, id: string) => request<{ deleted: boolean }>(`/api/workspace/entries/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  exportEntryUrl: (kind: EntryKind, id: string, fmt: 'md' | 'docx' | 'txt') =>
    `${API_BASE}/api/workspace/export/${kind}/${encodeURIComponent(id)}/${fmt}`,
  materials: () => request<Material[]>('/api/workspace/materials'),
  extractMaterials: (ids: string[]) => write<{ created: number; issues: number }>('POST', '/api/workspace/materials/extract', { ids }),
  correctMaterial: (id: string, title: string, body: string) =>
    request<Material>(`/api/workspace/materials/${encodeURIComponent(id)}/correct`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, body }) }),
  deleteMaterial: (id: string) => request<{ deleted: boolean }>(`/api/workspace/materials/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ---------- 成果汇总 ----------
  hubSync: () => write<Record<string, unknown>>('POST', '/api/knowledge/sync', {}),
  hubOverview: () => request<Record<string, unknown>>('/api/knowledge/overview'),
  hubResults: (params: { module?: string; status?: string; q?: string; limit?: number } = {}) =>
    request<{ items: HubResult[] }>(`/api/knowledge/results${qs(params)}`),
  patchHubResult: (id: string, patch: { verified?: boolean; note?: string; user_note?: string; pinned?: boolean }) =>
    request<HubResult>(`/api/knowledge/results/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
  hubToMaterial: (id: string) => write<{ created: boolean; material?: Material }>('POST', `/api/knowledge/results/${encodeURIComponent(id)}/to-material`, {}),
  hubToCard: (id: string) => write<{ created: boolean; card?: Entry }>('POST', `/api/knowledge/results/${encodeURIComponent(id)}/to-card`, {}),
}

export default api
