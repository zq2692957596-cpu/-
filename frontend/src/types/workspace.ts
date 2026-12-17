export type EntryKind = 'material' | 'card' | 'package'
export type AnalysisAction = 'compare' | 'gaps' | 'organize'
export type Source = { id: string; title: string; doi: string }
export type Evidence = { doc_id: string; title: string; locator: string; quote: string; page: number | null }
export type Finding = { title: string; summary: string; evidence: Evidence[]; status: string }
export type EntryInput = { title: string; body: string; doc_ids: string[]; item_ids: string[] }
export type Entry = EntryInput & {
  id: string; kind: EntryKind; sources: Source[]; items: Entry[]; updated_at: string
}
export type PdfPage = {
  page: number; text: string; warning: string; markdown: string
  blocks: { text: string; box: number[] }[]
  tables: (string | null)[][][]
}
