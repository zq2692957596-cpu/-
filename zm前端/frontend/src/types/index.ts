// 领域类型：与队长后端 API_DOCUMENTATION.md 的数据模型保持一致。
// 独立前端不复制后端逻辑，只声明消费数据所需的最小结构。

export type QueryType = 'title' | 'doi' | 'keywords' | 'author' | 'natural'

export interface Paper {
  id: string
  title: string
  abstract?: string
  year?: number | string
  doi?: string
  authors?: string[] | string
  journal?: string
  keywords?: string[] | string
  source?: string
  source_url?: string
  topic_id?: string
  label?: string
  seq?: number
  parse_status?: string
  parse_message?: string
  ai_status?: string
  ai_result?: Record<string, unknown>
  ai_analyzed_at?: string
  analysis_basis?: string
  methods?: string
  materials?: string
  results?: string
  published_at?: string
  created_at?: string
  updated_at?: string
  deleted_at?: string
  starred?: number | boolean
  missing_fields?: string[]
  folders?: { groups: { id: string; name: string }[]; collections: { id: string; name: string }[] }
  [key: string]: unknown
}

export interface SearchResult {
  id?: string
  title: string
  doi?: string
  year?: number | string
  authors?: string[] | string
  journal?: string
  abstract?: string
  source?: string
  url?: string
  pdf_url?: string
  relevance?: number
  [key: string]: unknown
}

export interface SearchResponse {
  results: SearchResult[]
  total: number
  provider?: string
  note?: string
}

export interface Topic {
  id: string
  label: string
  count: number
  keywords?: string[]
  representative_docs?: string[]
  outlier_docs?: string[]
  trend?: { year: number; count: number }[]
}

export interface Gap {
  id: string
  question: string
  type?: string
  topic_id?: string
  status?: string
  evidence_sentence?: string
  source_doc_id?: string
  source_title?: string
  doi?: string
  match_count?: number
  verification_note?: string
  created_at?: string
}

// 研究空白候选：在 Gap 基础上，为「证据充分程度 / 反向证据 / 时间跨度」等
// 产品要求字段提供前端视图模型。AI 推测一律标注为「候选」，不得表述为已证实。
export interface GapCandidate {
  id: string
  direction: string
  status: '待核验' | '已支持' | '存疑'
  supportingEvidence: string[]
  counterEvidence: string[]
  studyCount: number
  studyTypes: string[]
  yearSpan: string
  evidenceSufficiency: '不足' | '一般' | '较充分'
  sourceDocIds: string[]
  sourceTitles: string[]
  raw?: Gap
}

export interface GraphNode { id: string; label: string; size?: number; frequency?: number; topic_id?: string; x?: number; y?: number }
export interface GraphLink { source: string; target: string; weight?: number }

// 结构化证据摘录：所有分析结果都应可回溯到原文页码/位置。
export interface Evidence {
  text: string
  docId?: string
  docTitle?: string
  page?: number | string
  location?: string
  kind?: 'verbatim' | 'document' | 'statistic' | 'unverified'
}

// 单篇 AI 解读字段（POST /api/ai/interpret）
export interface Interpretation {
  doc_id: string
  question?: string
  methods?: string
  findings?: string
  limitations?: string
  quotable?: string
  evidence?: Evidence[]
  model?: string
}

// 跨文献比较 / AI 空白 / 整理的条目（/api/workspace/analyze/{action}）
export interface AnalysisItem {
  title: string
  summary: string
  evidence: Evidence[] | string[]
  status?: string
}

// 综述素材（ researches_materials 视图）
export interface Material {
  id: string
  title: string
  body: string
  source_doc_id?: string
  doc_ids?: string[]
  evidence?: Evidence[]
  source_type?: 'pdf' | 'metadata' | 'unavailable'
  verified?: boolean
  qc_status?: string
  limitations?: string[]
  origin?: string
  created_at?: string
  updated_at?: string
}

// 知识卡片 / 素材包（research_entries 视图）
export type EntryKind = 'material' | 'card' | 'package'
export interface Entry {
  id: string
  kind: EntryKind
  title: string
  body: string
  doc_ids?: string[]
  item_ids?: string[]
  version?: number | string
  verify_status?: string
  updated_at?: string
  [key: string]: unknown
}

// 成果汇总（/api/knowledge/results）
export interface HubResult {
  id: string
  title: string
  summary?: string
  source_module?: string
  result_type?: string
  evidence_kind?: string
  evidence_kind_label?: string
  staleness?: string
  verified?: boolean
  doc_count?: number
  [key: string]: unknown
}

// PDF 页解析（/api/workspace/pdf/{id}/{page}）
export interface PdfPage {
  page: number
  text: string
  blocks?: unknown[]
  tables?: unknown[]
  markdown?: string
  warning?: string
}

export interface AiStatus {
  configured: boolean
  provider?: string
  model?: string
  model_high?: string
  missing?: string[]
  note?: string
}

export interface AppMode { mode: string }

// 接口能力状态：用于诚实标记「真实 / 待后端 / 需密钥 / 演示」。
export type CapabilityStatus = 'real' | 'pending' | 'demo'
export interface CapabilityInfo {
  status: CapabilityStatus
  label: string
  note: string
  endpoints?: string[]
}
