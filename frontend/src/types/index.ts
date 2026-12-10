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
