import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { Document } from '../../types'

/**
 * 文献选择器：勾选本次分析要用的文献，最多 limit 篇。
 * 搜索词与勾选项由组件自己持有，折叠再展开不会丢。
 */
export function PaperPicker({ docs, ids, setIds, limit, showLegend = true }: {
  docs: Document[]; ids: string[]; setIds: (ids: string[]) => void; limit: number; showLegend?: boolean
}) {
  const [query, setQuery] = useState('')
  const matches = docs.filter(doc => [doc.title, doc.doi, ...doc.authors]
    .some(value => value?.toLowerCase().includes(query.trim().toLowerCase())))
  const removed = ids.filter(id => !docs.some(doc => doc.id === id))
  return <fieldset className="workspace-picker">
    {showLegend && <legend>来源文献 · 已选 {ids.length}/{limit}</legend>}
    {docs.length > 0 ? <>
      <input aria-label="筛选来源文献" placeholder="按标题、作者或 DOI 筛选" value={query}
        onChange={event => setQuery(event.target.value)} />
      <div className="workspace-checkboxes">
        {matches.map(doc => <label key={doc.id}>
          <input type="checkbox" checked={ids.includes(doc.id)} disabled={ids.length >= limit && !ids.includes(doc.id)}
            onChange={event => setIds(event.target.checked ? [...ids, doc.id] : ids.filter(id => id !== doc.id))} />
          {doc.title}
        </label>)}
        {!matches.length && <p>没有符合条件的文献。</p>}
      </div>
    </> : <Link to="/papers">前往文献导入</Link>}
    {removed.map(id => <label key={id}><input type="checkbox" checked onChange={() => setIds(ids.filter(value => value !== id))} />
      原记录当前不可用（已从文献库移除）
    </label>)}
  </fieldset>
}

/**
 * 来源文献折叠区：标题行显示「来源文献 · 已选 N/10」与展开箭头。
 * 默认收起（已有选择时），收起后仍保留主操作按钮；
 * 展开后搜索词与勾选项保持不变。
 */
export function SourceScope({ docs, ids, setIds, limit = 10, open, onToggle, actions, title = '来源文献' }: {
  docs: Document[]
  ids: string[]
  setIds: (ids: string[]) => void
  limit?: number
  open: boolean
  onToggle: (open: boolean) => void
  /** 折叠时也要露出来的主操作 */
  actions?: React.ReactNode
  title?: string
}) {
  return <div className="panel research-stack source-scope">
    <div className="row source-scope-head">
      <button type="button" className="source-scope-toggle" aria-expanded={open}
        aria-label={open ? `收起${title}` : `展开${title}`} title={open ? `收起${title}` : `展开${title}`}
        onClick={() => onToggle(!open)}>
        <span>{title} · 已选 {ids.length}/{limit}</span>
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>
      <span className="spacer" />
      {actions}
    </div>
    <div className="source-scope-body" hidden={!open}>
      <PaperPicker docs={docs} ids={ids} setIds={setIds} limit={limit} showLegend={false} />
    </div>
  </div>
}
