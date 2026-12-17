import type { ReactNode } from 'react'

/**
 * 文献条目：左勾选框 + 标题（最多两行）+ 副信息行 + 状态标签 + 行尾图标操作。
 * 「我的文献」与「文献导入」的列表共用这一套结构，保证两个页面样式一致。
 */
export default function PaperEntry({
  id, label, title, meta, tags, selected, onToggle, onOpen, actions, tone = 'normal',
}: {
  id: string
  /** 编号，文献未入库时留空 */
  label?: string
  title: string
  /** 副信息行：作者 · 年份 · 期刊 · DOI */
  meta?: string
  /** 状态标签 */
  tags?: ReactNode
  selected: boolean
  onToggle: () => void
  onOpen?: () => void
  /** 行尾图标操作 */
  actions?: ReactNode
  /** error 用于失败条目整行标红 */
  tone?: 'normal' | 'error'
}) {
  return <div className={`paper-entry${selected ? ' selected' : ''}${tone === 'error' ? ' is-error' : ''}`}>
    <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`选择《${title}》`} />
    <div className="paper-entry-main">
      <div className="paper-entry-title">
        {label && <span className="paper-entry-label">{label}</span>}
        {onOpen
          ? <button type="button" className="link-title" onClick={onOpen}>{title}</button>
          : <span className="link-title as-text">{title}</span>}
      </div>
      {meta && <p className="small muted paper-entry-meta">{meta}</p>}
      {tags && <div className="paper-entry-tags">{tags}</div>}
    </div>
    {actions && <div className="row-actions paper-entry-actions">{actions}</div>}
  </div>
}
