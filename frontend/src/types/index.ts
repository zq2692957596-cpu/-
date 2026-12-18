/** 来源准入：单篇文献的可分析资格（后端 backend/eligibility.py 统一计算）。 */
export interface Eligibility {
  status: 'eligible' | 'title_unverified' | 'incomplete' | 'duplicate'
  eligible: boolean
  label: string
  title_ok: boolean
  title_detail: string
  report_ok: boolean
  report_has_fields: boolean
  report_traceable: boolean
  parsed_ok: boolean
  parse_status: string
  source: 'report' | 'parsed' | 'bibliographic' | ''
  issues: string[]
  reasons: string[]
  next_actions: string[]
  report_id?: string
}

/** 被分析结果排除的文献（待补全 / 题名待核验 / 重复 DOI / 已移除）。 */
export interface ExcludedDoc {
  doc_id: string
  title: string
  authors?: string[]
  year?: number | null
  doi?: string
  author_year?: string
  eligible?: boolean
  status: string
  label: string
  issues: string[]
  reasons: string[]
  next_actions: string[]
  /** 仅前端：文献库里找不到该 ID（已删除或不在当前库） */
  missing?: boolean
}

/** 分析结果实际使用的范围（只含合格文献）与被排除的文献。 */
export interface AnalysisScopeInfo {
  doc_ids: string[]
  requested?: string[]
  excluded?: ExcludedDoc[]
  limited?: boolean
  /** 全库范围（未限定勾选）时实际使用的合格文献 id */
  used_doc_ids?: string[]
}

export interface Document {
  id: string
  title: string
  abstract: string
  year: number | null
  doi: string
  authors: string[]
  journal: string
  keywords: string[]
  source: string
  topic_id: string | null
  missing_fields: string[]
  starred?: boolean
  pdf_name?: string
  pdf_path?: string
  parse_status?: string
  ai_status?: string
  fulltext_status?: string
  fulltext_reason?: string
  fulltext_cooldown_until?: string
  fulltext_source?: string
  fulltext_url?: string
  fulltext_attempts?: number
  eligibility?: Eligibility
}

export interface Topic {
  id: string
  label: string
  count: number
  keywords: string[]
  representative_docs: string[]
  outlier_docs: string[]
  trend: { year: number; count: number }[]
}

export interface Gap {
  id: string
  question: string
  type: string
  topic_id: string | null
  status: string
  evidence_sentence: string
  source_doc_id: string
  source_title: string
  doi: string
  match_count: number
  verification_note: string
  created_at?: string
  name?: string
  summary?: string
  progress?: string
  unresolved?: string
  support_evidence?: { doc_id: string; title: string; quote: string; locator: string; page: number }[]
  counter_evidence?: { doc_id: string; title: string; quote: string; locator: string; page: number }[]
  potential_direction?: string
  evidence_level?: '高' | '中' | '低'
  human_status?: string
  search_scope?: string
}

export interface GraphNode {
  id: string
  label: string
  size: number
  frequency: number
  topic_id: string | null
  x: number
  y: number
}

export interface GraphLink { source: string; target: string; weight: number }

export interface TrendSeries { topic_id: string; label: string; values: { year: number; count: number }[] }

export interface AiStatus {
  configured: boolean
  provider: string
  provider_key: string
  model: string
  model_high: string
  endpoint: string
  missing: string[]
  key_env: string
  model_env: string
  note: string
}

export interface AiModel {
  id: string
  owned_by: string
}

export interface AiCitation {
  index: number
  doc_id: string
  title: string
  year: number | null
  doi: string
}

export interface AiReviewResult {
  markdown: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  citations: AiCitation[]
  generated_at: string
}

export interface AiInterpretResult {
  doc_id: string
  fields: Record<string, string>
  model: string
  prompt_tokens: number
  completion_tokens: number
  generated_at: string
}

export interface FolderRef {
  id: string
  name: string
}

export interface PaperFolders {
  groups: FolderRef[]
  collections: FolderRef[]
}

export interface Paper extends Document {
  seq: number | null
  label?: string
  pdf_name: string
  pdf_path: string
  pdf_size: number
  pdf_sha1: string
  pdf_uploaded_at: string
  parse_status: string
  parse_message: string
  ai_status: string
  ai_result: Partial<AiInterpretResult> & { fields?: Record<string, string> }
  ai_analyzed_at: string
  published_at: string
  methods: string
  materials: string
  results: string
  created_at: string
  updated_at: string
  deleted_at: string
  source_url: string
  analysis_basis: string
  folders?: PaperFolders
}

export interface LibraryFolder {
  id: string
  name: string
  kind: 'group' | 'collection'
  created_at: string
  count: number
  /** 智能分组：带匹配规则，文献满足规则自动归入，不支持手动增删 */
  smart?: boolean
  rule?: Partial<SmartRuleFields>
}

/** 智能分组匹配规则字段 */
export interface SmartRuleFields {
  keywords: string[]
  year_from: number | null
  year_to: number | null
  journal: string
  author: string
  analyzed: 'any' | 'yes' | 'no'
}

export interface FolderListResponse {
  kind: string
  items: LibraryFolder[]
}

/** 项目：把聊天、文件与自定义指令集中保存的工作区。 */
export interface Project {
  id: string
  name: string
  /** default 默认记忆（可跨聊天共享）；project_only 仅限项目的记忆 */
  memory_mode: 'default' | 'project_only'
  /** 置顶项目排在列表前面 */
  pinned: boolean
  /** 项目简介 */
  description: string
  /** 侧栏项目图标名（默认 folder）与主题色（空串表示用默认色） */
  icon: string
  color: string
  created_at: string
}

export interface TrashPaper extends Paper {
  expires_at: string
  days_left: number
}

export interface TrashResponse {
  items: TrashPaper[]
  total: number
  keep_days: number
}

export interface AnalyticsDay {
  day: string
  documents: number
  imports: number
  chats: number
  active_seconds: number
}

export interface AnalyticsSummary {
  days: number
  start: string
  end: string
  metrics: {
    documents_new: number
    imports: number
    uploads: number
    ai_chats: number
    ai_analyses: number
    gaps_saved: number
    active_seconds: number
    active_minutes: number
  }
  totals: {
    documents: number
    documents_with_pdf: number
    documents_analyzed: number
    documents_starred: number
    documents_trashed: number
    gaps: number
    gaps_pending: number
    groups: number
    collections: number
  }
  trend: AnalyticsDay[]
}

export interface AiChatResult {
  reply: string
  model: string
  documents: { id: string; label: string; title: string }[]
}

export interface PaperList {
  items: Paper[]
  total: number
  page: number
  page_size: number
  counts: Record<string, number>
}

export interface PaperSearchResult {
  external_id: string
  title: string
  authors: string[]
  year: number | null
  published_at: string
  journal: string
  doi: string
  abstract: string
  keywords: string[]
  pdf_url: string
  landing_url: string
  open_access: boolean
  provider: string
}

export interface PaperSearchResponse {
  results: PaperSearchResult[]
  total: number
  provider: string
  note?: string
}

export interface FeedItem {
  key: string
  doi: string
  external_id: string
  title: string
  journal: string
  published_at: string
  year: number | null
  landing_url: string
  abstract: string
  authors: string[]
  keywords: string[]
  pdf_url: string
  open_access: boolean
  provider: string
  image_url: string
  image_source: string
  image_source_url: string
  image_license: string
  in_library: boolean
  doc_id: string
  starred: boolean
}

export interface FeedResponse {
  topic: string
  label: string
  updated_at: string
  total: number
  items: FeedItem[]
  refreshing: boolean
}

export interface FeedRefreshResult {
  updated: boolean
  added: number
  updated_at: string
  total: number
}

export interface FeedTakeawayResult {
  takeaway: string
  state: 'cached' | 'generated' | 'no_abstract' | 'ai_unconfigured' | 'ai_error' | 'not_found'
  message?: string
}

/** 批量补全文：候选文献、任务状态和实时事件。 */
export interface BackfillCandidate {
  id: string
  title: string
  doi: string
  year: number | null
  parse_status: string
  fulltext_status: string
  fulltext_reason: string
  fulltext_cooldown_until: string
  candidate: boolean
  reason: string
}

export interface BackfillStartResult {
  job_id: string
  total: number
  candidates: { id: string; title: string }[]
  skipped: { id: string; title: string; reason: string }[]
}

export interface BackfillJobEvent {
  type: 'start' | 'progress' | 'done'
  id?: string
  title?: string
  status?: 'success' | 'failed' | 'skipped'
  reason?: string
  source?: string
  url?: string
  pages?: number
  similarity?: number
  attempts?: number
  done?: number
  total?: number
  report?: string
  summary?: {
    total: number
    done: number
    succeeded: number
    failed: number
    skipped: number
  }
}

export interface BackfillJobStatus {
  job_id: string
  status: string
  total: number
  done: number
  succeeded: number
  failed: number
  skipped: number
  report: string
  events: BackfillJobEvent[]
}
