export type EntryKind = 'material' | 'card' | 'package'
export type AnalysisAction = 'compare' | 'gaps' | 'organize'
export type Source = { id: string; title: string; doi: string }
export type Evidence = { doc_id: string; title: string; locator: string; quote: string; page: number | null }
export type Finding = { title: string; summary: string; evidence: Evidence[]; status: string }
/** 知识卡片的学习阶段：基础概念 → 工作原理 → 文献实例；空字符串为旧卡片的未分类状态 */
export type EntryStage = '' | 'concept' | 'principle' | 'example'
/** 从 AI 精读报告选取的一条摘录（key 用于重复加入时去重） */
export type MaterialExcerpt = {
  key: string; doc_id: string; doc_title: string; label: string; page?: number | null; text: string
}
export type EntryInput = {
  title: string; body: string; doc_ids: string[]; item_ids: string[]
  stage?: EntryStage; excerpts?: MaterialExcerpt[]
}
export type Entry = EntryInput & {
  id: string; kind: EntryKind; sources: Source[]; items: Entry[]; updated_at: string
  stage: EntryStage; excerpts: MaterialExcerpt[]
}
export type PdfPage = {
  page: number; text: string; warning: string; markdown: string
  blocks: { text: string; box: number[] }[]
  tables: (string | null)[][][]
}
