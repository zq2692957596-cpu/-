import type { AnalysisAction, Entry, EntryInput, EntryKind, Finding, MaterialExcerpt, PdfPage } from '../types/workspace'
import type { AiChatResult, AiInterpretResult, AiModel, AiReviewResult, AiStatus, AnalyticsSummary, Document, FeedRefreshResult, FeedResponse, FeedTakeawayResult, FolderListResponse, Gap, GraphLink, GraphNode, LibraryFolder, Paper, PaperList, PaperSearchResponse, PaperSearchResult, Project, SmartRuleFields, Topic, TrashResponse, TrendSeries, BackfillCandidate, BackfillStartResult, BackfillJobStatus } from '../types'

// 开发模式仍请求独立的 5174 后端；单端口打包后走同源 5187，避免写死端口
const BASE = import.meta.env.VITE_API_BASE || (import.meta.env.DEV ? 'http://localhost:5174' : '')

/** SSE 需要在 fetch 之外拼接同一 API 基址，暴露给页面使用。 */
export const apiBase = () => BASE

const TOKEN_KEY = 'k04-token'

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY) || '',
  set: (token: string) => token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = tokenStore.get()
  const headers = new Headers(init?.headers)
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`)
  let response: Response
  try {
    response = await fetch(`${BASE}${path}`, { ...init, headers })
  } catch {
    // fetch 只在网络中断或后端未启动时抛错，原样抛出会是浏览器自带的英文提示
    throw new Error('无法连接后端服务，请确认服务已启动后重试')
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    throw new Error(detail.detail || detail.error || `请求失败 ${response.status}`)
  }
  return response.json()
}

export type AuthUser = { id: string; username: string; display_name: string }

const workspace = '/api/workspace'
function write(method: string, value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) }
}

export const api = {
  // ---- 账号鉴权 ----
  authConfig: () => request<{ require_login: boolean }>('/api/auth/config'),
  register: (username: string, password: string, display_name = '') =>
    request<AuthUser>('/api/auth/register', write('POST', { username, password, display_name })),
  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', write('POST', { username, password })),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<AuthUser>('/api/auth/me'),
  updateProfile: (display_name: string) =>
    request<AuthUser>('/api/auth/profile', write('PATCH', { display_name })),

  workspacePdf: (id: string) => request<{ pages: number; title: string; readable: number }>(`${workspace}/pdf/${encodeURIComponent(id)}`),
  workspaceSearchPdf: (id: string, query: string) =>
    request<{ page: number; text: string }[]>(`${workspace}/pdf/${encodeURIComponent(id)}/search?q=${encodeURIComponent(query)}`),
  workspacePage: (id: string, page: number) => request<PdfPage>(`${workspace}/pdf/${encodeURIComponent(id)}/${page}`),
  workspaceAnalysis: (action: AnalysisAction, ids: string[]) =>
    request<{ items: Finding[] }>(`${workspace}/analyze/${action}`, write('POST', { ids })),
  entries: (kind: EntryKind) => request<Entry[]>(`${workspace}/entries/${kind}`),
  saveEntry: (kind: EntryKind, entry: EntryInput, id?: string) =>
    request<Entry>(`${workspace}/entries/${kind}${id ? '/' + encodeURIComponent(id) : ''}`,
      write(id ? 'PUT' : 'POST', entry)),
  deleteEntry: (kind: EntryKind, id: string) =>
    request<{ deleted: boolean; packages_updated?: string[] }>(`${workspace}/entries/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  exportEntry: (kind: EntryKind, id: string, format: 'md' | 'docx') =>
    `${BASE}${workspace}/export/${kind}/${encodeURIComponent(id)}/${format}`,
  extractMaterials: (ids: string[], title = '') =>
    request<Entry>(`${workspace}/materials/extract`, write('POST', { ids, title })),
  correctMaterial: (id: string, entry: EntryInput) =>
    request<Entry>(`${workspace}/materials/${encodeURIComponent(id)}`, write('PATCH', entry)),
  deleteMaterial: (id: string) =>
    request<{ deleted: boolean }>(`${workspace}/materials/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ---- 科研知识库 ----
  knowledgeOverview: () => request<{
    entries: Record<string, number>; materials: number; cards: number; packages: number
    documents: number; gaps: number; reports: number
  }>('/api/knowledge/overview'),
  knowledgeResults: (docId = '') =>
    request<{ entries: Entry[]; reports: any[] }>(`/api/knowledge/results${docId ? `?doc_id=${encodeURIComponent(docId)}` : ''}`),
  knowledgeSync: () => request<{ created: number; entry: Entry; added: number; skipped: number; duplicated: boolean }>(
    '/api/knowledge/sync', { method: 'POST' }),
  knowledgeToMaterial: (entry: EntryInput) =>
    request<Entry>('/api/knowledge/to-material', write('POST', entry)),
  knowledgeToCard: (entry: EntryInput) =>
    request<Entry>('/api/knowledge/to-card', write('POST', entry)),
  knowledgeExcerpts: (docId = '') =>
    request<{ items: MaterialExcerpt[] }>(`/api/knowledge/excerpts${docId ? `?doc_id=${encodeURIComponent(docId)}` : ''}`),
  knowledgeMaterialFromExcerpts: (payload: { keys: string[]; title?: string; target_id?: string }) =>
    request<{ entry: Entry; added: number; skipped: number; duplicated: boolean; created: boolean }>(
      '/api/knowledge/materials/excerpts', write('POST', payload)),

  health: () => request<any>('/api/health'),
  mode: () => request<{ mode: string }>('/api/mode'),
  documents: () => request<Document[]>('/api/documents'),
  topics: () => request<Topic[]>('/api/analysis/topics'),
  gaps: () => request<Gap[]>('/api/gaps'),
  graph: () => request<{ nodes: GraphNode[]; links: GraphLink[] }>('/api/graph'),
  trends: () => request<TrendSeries[]>('/api/trends'),
  loadDemo: () => request<any>('/api/demo/load', { method: 'POST' }),
  cluster: (nr_topics = 8, doc_ids: string[] = []) => request<any>('/api/analysis/cluster', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nr_topics, doc_ids }),
  }),
  analysisParse: (docId: string) =>
    request<any>('/api/analysis/pdf/parse', write('POST', { doc_id: docId })),
  analysisInterpret: (docId: string, authorized: boolean, refresh = false, focus = '') =>
    request<any>('/api/analysis/interpret', write('POST', {
      doc_id: docId, authorized, refresh, focus,
    })),
  analysisReport: (docId: string) => request<any>(`/api/analysis/reports/${encodeURIComponent(docId)}`),
  analysisBudget: () => request<any>('/api/analysis/budget'),
  compareReports: (docIds: string[], dimension = 'research') =>
    request<any>('/api/analysis/compare-reports', write('POST', { doc_ids: docIds, dimension })),
  verifyEvidence: (reportId: string) =>
    request<any>('/api/analysis/evidence/verify', write('POST', { report_id: reportId })),
  reviewEvidence: (reportId: string, index: number, status: string, note = '') =>
    request<any>('/api/analysis/evidence/manual', write('POST', {
      report_id: reportId, index, status, note,
    })),
  knowledgeGraph: (docIds: string[], topN = 15, minCooccurrence = 2) =>
    request<any>('/api/analysis/knowledge-graph', write('POST', {
      doc_ids: docIds, top_n: topN, min_cooccurrence: minCooccurrence, source_mode: 'auto',
    })),
  analyzeGaps: (docIds: string[] = []) =>
    request<any>('/api/gaps/analyze', write('POST', { doc_ids: docIds })),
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

  // ---- 文献库 ----
  papers: (params: { q?: string; category?: string; sort?: string; page?: number; page_size?: number; starred?: boolean } = {}) => {
    const query = new URLSearchParams()
    if (params.q) query.set('q', params.q)
    if (params.starred) query.set('starred', '1')
    query.set('category', params.category || 'all')
    query.set('sort', params.sort || 'created_desc')
    query.set('page', String(params.page || 1))
    query.set('page_size', String(params.page_size || 20))
    return request<PaperList>(`/api/papers?${query.toString()}`)
  },
  paper: (id: string) => request<Paper>(`/api/papers/${id}`),
  paperPdfUrl: (id: string, download = false) => `${BASE}/api/papers/${id}/pdf${download ? '?download=1' : ''}`,
  // 同源资源（如图文摘要代理接口）由后端返回根相对路径，需拼上 API 基址后再交给浏览器加载
  assetUrl: (path: string) => /^(?:https?:|data:|blob:)/i.test(path)
    ? path
    : `${BASE}${path.startsWith('/') ? '' : '/'}${path}`,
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

  // ---- 合法开放源批量补全文 ----
  backfillCandidates: () => request<BackfillCandidate[]>('/api/fulltext/backfill/candidates'),
  startBackfill: (ids: string[], cooldownHours?: number, useInstitutionalProxy = false) =>
    request<BackfillStartResult>('/api/fulltext/backfill/start', write('POST', {
      ids, cooldown_hours: cooldownHours, use_institutional_proxy: useInstitutionalProxy,
    })),
  backfillStatus: (jobId: string) =>
    request<BackfillJobStatus>(`/api/fulltext/backfill/${encodeURIComponent(jobId)}`),
  backfillReportText: async (jobId: string) => {
    const token = tokenStore.get()
    const response = await fetch(
      `${BASE}/api/fulltext/backfill/${encodeURIComponent(jobId)}/report`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    if (!response.ok) throw new Error(`请求失败 ${response.status}`)
    return response.text()
  },
  updatePaper: (id: string, body: Record<string, unknown>) => request<{ document: Paper; warnings: string[] }>(`/api/papers/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }),
  deletePaper: (id: string) => request<any>(`/api/papers/${id}`, { method: 'DELETE' }),
  starPapers: (ids: string[], starred: boolean) => request<{ updated: number; starred: boolean }>('/api/papers/star', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, starred }),
  }),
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

  // ---- 分组 / 收藏夹 / 回收站 ----
  folders: (kind: 'group' | 'collection') => request<FolderListResponse>(`/api/library/folders?kind=${kind}`),
  // ---- 项目 ----
  projects: () => request<{ items: Project[] }>('/api/projects'),
  createProject: (name: string, memoryMode: 'default' | 'project_only' = 'default', description = '',
    icon = 'folder', color = '') =>
    request<Project>('/api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, memory_mode: memoryMode, description, icon, color }),
    }),
  updateProject: (id: string, patch: { name?: string; description?: string; pinned?: boolean; icon?: string; color?: string }) =>
    request<Project>(`/api/projects/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) => request<{ deleted: number }>(`/api/projects/${id}`, { method: 'DELETE' }),
  createFolder: (kind: 'group' | 'collection', name: string, rule?: Partial<SmartRuleFields> | null) =>
    request<LibraryFolder>('/api/library/folders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, name, rule: rule || {} }),
    }),
  renameFolder: (kind: 'group' | 'collection', id: string, name: string, rule?: Partial<SmartRuleFields> | null) =>
    request<LibraryFolder>(`/api/library/folders/${kind}/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, rule: rule || {} }),
    }),
  deleteFolder: (kind: 'group' | 'collection', id: string) => request<any>(`/api/library/folders/${kind}/${id}`, { method: 'DELETE' }),
  folderPapers: (kind: 'group' | 'collection', id: string, sort = 'created_desc') => request<{ items: Paper[]; total: number }>(`/api/library/folders/${kind}/${id}/papers?sort=${encodeURIComponent(sort)}`),
  addFolderPapers: (kind: 'group' | 'collection', id: string, ids: string[]) => request<any>(`/api/library/folders/${kind}/${id}/papers`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  }),
  removeFolderPapers: (kind: 'group' | 'collection', id: string, ids: string[]) => request<any>(`/api/library/folders/${kind}/${id}/papers/remove`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  }),
  trash: () => request<TrashResponse>('/api/library/trash'),
  restoreTrash: (ids: string[]) => request<{ restored: number; documents: Paper[] }>('/api/library/trash/restore', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  }),
  emptyTrash: (all = false, ids: string[] = []) => request<any>('/api/library/trash/empty', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ all, ids }),
  }),
  purgeExpiredTrash: () => request<any>('/api/library/trash/purge-expired', { method: 'POST' }),

  // ---- 数据看板 ----
  analytics: (days: number) => request<AnalyticsSummary>(`/api/analytics/summary?days=${days}`),
  recordEvent: (kind: string, amount = 1, docId = '') => request<{ ok: boolean }>('/api/analytics/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, amount, doc_id: docId }), keepalive: true,
  }),

  // ---- 首页纺织研究动态 ----
  feed: (topic: string) => request<FeedResponse>(`/api/feed?topic=${encodeURIComponent(topic)}`),
  refreshFeed: (topic: string) => request<FeedRefreshResult>('/api/feed/refresh', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic }),
  }),
  feedTakeaway: (topic: string, key: string) =>
    request<FeedTakeawayResult>(`/api/feed/takeaway?topic=${encodeURIComponent(topic)}&key=${encodeURIComponent(key)}`),

  // ---- AI 对话 ----
  aiChat: (message: string, history: { role: string; content: string }[] = [], docIds: string[] = [],
    scope: 'auto' | 'library' = 'auto') =>
    request<AiChatResult>('/api/ai/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, history, doc_ids: docIds, scope }),
    }),
}
