import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, CornerDownLeft } from 'lucide-react'

/**
 * 通用分页组件：圆角页码按钮、页码过多时省略中间页、右侧跳页输入框与确认图标。
 * 全站各模块共用一套分页逻辑与样式，页码由父组件持有，切换页码后由父组件重新取数。
 */
export default function Pagination({ page, pageCount, onChange, strict = false }: {
  page: number
  pageCount: number
  onChange: (page: number) => void
  /** 严格模式：超出范围的页码不提交，留在当前页 */
  strict?: boolean
}) {
  const [jump, setJump] = useState('')

  useEffect(() => { setJump('') }, [page, pageCount])

  if (pageCount <= 1) return null

  const submit = () => {
    const target = Number(jump)
    if (!Number.isFinite(target) || target < 1) return
    if (strict && target > pageCount) return
    onChange(Math.min(pageCount, Math.max(1, Math.round(target))))
  }

  return <div className="pager">
    <button type="button" className="pager-arrow" disabled={page <= 1}
      aria-label="上一页" data-tip="上一页" title="上一页"
      onClick={() => onChange(page - 1)}><ChevronLeft size={16} /></button>
    {pageWindow(page, pageCount).map((item, index) => item === 'gap'
      ? <span className="pager-gap" key={`gap-${index}`}>…</span>
      : <button type="button" key={item}
        className={`pager-num${item === page ? ' active' : ''}`}
        aria-label={`第 ${item} 页`} aria-current={item === page ? 'page' : undefined}
        onClick={() => onChange(item)}>{item}</button>)}
    <button type="button" className="pager-arrow" disabled={page >= pageCount}
      aria-label="下一页" data-tip="下一页" title="下一页"
      onClick={() => onChange(page + 1)}><ChevronRight size={16} /></button>
    <span className="pager-jump">
      <input aria-label="跳转到指定页" placeholder="跳页" value={jump}
        onChange={event => setJump(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') submit() }} />
      <button type="button" aria-label="跳转到指定页" data-tip="跳转到指定页" title="跳转到指定页"
        onClick={submit}><CornerDownLeft size={15} /></button>
    </span>
  </div>
}

/** 页码窗口：首尾页常驻，中间只保留当前页附近，其余用省略号占位。 */
function pageWindow(page: number, pageCount: number): (number | 'gap')[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1)
  const items: (number | 'gap')[] = [1]
  const start = Math.max(2, page - 1)
  const end = Math.min(pageCount - 1, page + 1)
  if (start > 2) items.push('gap')
  for (let index = start; index <= end; index += 1) items.push(index)
  if (end < pageCount - 1) items.push('gap')
  items.push(pageCount)
  return items
}
