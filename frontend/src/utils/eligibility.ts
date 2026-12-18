/**
 * 来源准入与分析资格（Spec A-4）——前端实现。
 *
 * 与后端 backend/eligibility.py 保持同一套规则：
 * 1. 题名可识别（不是「学校代码：10255」「Special Feature」这类题录字段或版式文字，
 *    也不是截断题名）；
 * 2. 有可追溯到原文的分析内容（精读报告有字段 + 原文证据，或 PDF 解析成功）。
 *
 * 分析页的来源选择、按钮可用篇数（还差几篇）、历史结果回显共用这里的判定；
 * 后端返回的文献已带 eligibility 字段，这里在缺失时按同一规则兜底计算。
 */
import type { Document, Eligibility, ExcludedDoc } from '../types'

const TITLE_FIELD = /^(学校代码|单位代码|院校代码|分类号|中图分类号|文献标识码|文章编号|密级|学号|收稿日期|修回日期|基金项目|作者简介|通信作者|通讯作者|DOI|ISSN|ISBN|UDC)\s*[:：]?\s*[0-9A-Za-z\-—./]*$/i
const TITLE_GENERIC = /^(special feature|research article|review article|original article|case report|short communication|brief communication|article|review|letter|editorial|foreword|preface|introduction|conclusion|contents|table of contents|abstract|highlights|keywords|references|acknowledgements?|acknowledgments?|研究论文|综述|研究简报|卷首语|编者按|目录|摘要|关键词|参考文献)$/i
const TITLE_SYMBOLS = /^[\s\p{N}\p{P}\p{S}]+$/u
const TITLE_TRUNCATED = /[：:，,、；;—\-/]\s*$/

export function titleProblem(title: string): string {
  const text = String(title || '').trim().replace(/\s+/g, ' ')
  if (!text) return '题名为空'
  if (text.length < 2) return '题名过短'
  if (TITLE_SYMBOLS.test(text)) return '题名只有编号或符号'
  if (TITLE_FIELD.test(text) || TITLE_GENERIC.test(text)) return '题名疑似题录字段或版式文字'
  if (TITLE_TRUNCATED.test(text)) return '题名疑似截断（以标点结尾）'
  return ''
}

/** 文献的可分析资格：优先后端附带的 eligibility，缺失时按同一规则兜底。 */
export function assessDoc(doc?: Document | null): Eligibility {
  if (doc?.eligibility) return doc.eligibility
  const detail = titleProblem(doc?.title || '')
  const titleOk = !detail
  const parseStatus = (doc?.parse_status || '').trim() || '未上传'
  const parsedOk = (parseStatus === '成功' || parseStatus === '部分成功') && Boolean(doc?.pdf_path)
  const eligible = titleOk && parsedOk
  const issues: string[] = []
  const reasons: string[] = []
  const actions: string[] = []
  if (!titleOk) {
    issues.push('title_unverified')
    reasons.push(`题名待核验：${detail}`)
    actions.push('核对原文后修正题名')
  }
  if (!parsedOk) {
    if (parseStatus === '失败' || parseStatus === '未提取到文本') {
      issues.push('parse_failed')
      reasons.push(`PDF 解析失败（${parseStatus}）`)
      actions.push('重新上传可检索文本的 PDF 并重新解析')
    } else if (parseStatus === '仅题录') {
      issues.push('bibliographic_only')
      reasons.push('仅题录，未获取全文')
      actions.push('上传 PDF 全文并完成解析或 AI 精读')
    } else {
      issues.push('parse_pending')
      reasons.push(parseStatus === '需复核' ? 'PDF 解析结果需复核（需复核）' : '尚未完成 PDF 解析或 AI 精读')
      actions.push('上传或解析 PDF 后再试')
    }
  }
  const status: Eligibility['status'] = eligible ? 'eligible' : titleOk ? 'incomplete' : 'title_unverified'
  return {
    status,
    eligible,
    label: eligible ? '可分析' : titleOk ? '待补全' : '题名待核验',
    title_ok: titleOk,
    title_detail: detail,
    report_ok: false,
    report_has_fields: false,
    report_traceable: false,
    parsed_ok: parsedOk,
    parse_status: parseStatus,
    source: parsedOk ? 'parsed' : '',
    issues,
    reasons,
    next_actions: actions,
  }
}

export function isEligible(doc?: Document | null): boolean {
  return Boolean(doc && assessDoc(doc).eligible)
}

/** 「作者 · 年份」一行：最多前两位作者，超出加「等」。 */
export function authorYear(doc?: Partial<Document> | null, fallback = ''): string {
  if (!doc) return fallback
  const authors = (doc.authors || []).filter(Boolean)
  const names = authors.slice(0, 2).join('、') + (authors.length > 2 ? ' 等' : '')
  const year = doc.year ? String(doc.year) : ''
  return [names, year].filter(Boolean).join(' · ')
}

export interface SelectionExclusion extends ExcludedDoc {
  doc?: Document
}

export interface AdmittedSelection {
  /** 可进入分析的文献 id（保持原选择顺序，按库内 ID 与 DOI 去重） */
  eligibleIds: string[]
  /** 待补全 / 题名待核验 / 重复 DOI / 已失效的文献 */
  excluded: SelectionExclusion[]
  shortage: number
  total: number
}

/**
 * 按资格筛选本次勾选的文献。
 * strictMissing=false 时，当前页面没有取到的 id 先按可选处理（由后端最终把关）。
 */
export function admitSelection(
  docs: Document[], ids: string[], minimum: number, strictMissing = true,
): AdmittedSelection {
  const byId = new Map(docs.map(doc => [doc.id, doc]))
  const eligibleIds: string[] = []
  const excluded: SelectionExclusion[] = []
  const seenIds = new Set<string>()
  const seenDois = new Map<string, string>()
  for (const id of ids) {
    if (!id || seenIds.has(id)) continue
    seenIds.add(id)
    const doc = byId.get(id)
    if (!doc) {
      if (!strictMissing) {
        eligibleIds.push(id)
        continue
      }
      excluded.push({
        doc_id: id, title: '原记录当前不可用（已从文献库移除）', status: 'missing',
        label: '已失效', issues: ['missing'], missing: true,
        reasons: ['文献已从文献库移除或不在当前库'], next_actions: ['从本批中移除该文献，或重新选择'],
      })
      continue
    }
    const info = assessDoc(doc)
    const doi = (doc.doi || '').trim().toLowerCase()
    if (doi && seenDois.has(doi)) {
      excluded.push({
        doc_id: id, title: doc.title, authors: doc.authors, year: doc.year, doi: doc.doi,
        author_year: authorYear(doc), eligible: false, status: 'duplicate', label: '重复文献',
        issues: [...info.issues, 'duplicate_doi'],
        reasons: [...info.reasons, `与已选文献 DOI 相同（${doc.doi}），已按 DOI 去重`],
        next_actions: [...info.next_actions], doc,
      })
      continue
    }
    if (doi) seenDois.set(doi, id)
    if (info.eligible) {
      eligibleIds.push(id)
    } else {
      excluded.push({
        doc_id: id, title: doc.title, authors: doc.authors, year: doc.year, doi: doc.doi,
        author_year: authorYear(doc), eligible: false, status: info.status, label: info.label,
        issues: [...info.issues], reasons: [...info.reasons], next_actions: [...info.next_actions], doc,
      })
    }
  }
  const shortage = Math.max(0, minimum - eligibleIds.length)
  return { eligibleIds, excluded, shortage, total: ids.length }
}

/** 把后端返回的 excluded 列表转成前端统一的排除项（旧结果没有时为空）。 */
export function excludedFromScope(scope: any): SelectionExclusion[] {
  const list = Array.isArray(scope?.excluded) ? scope.excluded : []
  return list.map((item: any): SelectionExclusion => ({
    doc_id: String(item.doc_id || ''),
    title: String(item.title || ''),
    authors: Array.isArray(item.authors) ? item.authors : [],
    year: item.year ?? null,
    doi: item.doi || '',
    author_year: item.author_year || authorYear({ authors: item.authors || [], year: item.year ?? null }),
    eligible: false,
    status: String(item.status || 'incomplete'),
    label: String(item.label || '待补全'),
    issues: Array.isArray(item.issues) ? item.issues : [],
    reasons: Array.isArray(item.reasons) ? item.reasons : [],
    next_actions: Array.isArray(item.next_actions) ? item.next_actions : [],
  }))
}

/** 一条排除提示：如「3 篇待补全：仅题录，未获取全文」。 */
export function exclusionSummary(excluded: SelectionExclusion[]): string {
  if (!excluded.length) return ''
  const first = excluded[0]
  const more = excluded.length > 1 ? ` 等 ${excluded.length} 篇` : ''
  return `${excluded.length} 篇未纳入分析（${first.title || first.doc_id}：${first.reasons?.[0] || first.label}${more}）`
}
