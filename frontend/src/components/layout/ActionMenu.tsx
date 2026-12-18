import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight } from 'lucide-react'

/**
 * 通用操作菜单：桌面端贴近触发按钮弹出，靠边时自动换向，超高时可滚动；
 * 窄屏（≤760px）改为底部操作面板。
 *
 * 键盘：上下方向键在菜单项之间移动，Home/End 跳到首尾，Enter 执行，Esc 关闭；
 * 关闭后焦点回到触发按钮。
 */

export interface MenuItem {
  key: string
  label: string
  icon?: ReactNode
  /** 右上角快捷键提示，例如 P / R / A。 */
  hint?: string
  danger?: boolean
  disabled?: boolean
  /** 分组标题；同一标题的菜单项之间会插入分隔线。 */
  group?: string
  /** 有下一级时显示右侧箭头。 */
  more?: boolean
  /** 选中后不关闭菜单，用于切到二级选择器。 */
  keepOpen?: boolean
  onSelect?: () => void
}

interface MenuProps {
  /** 菜单项；与 children 二选一，children 优先。 */
  items?: MenuItem[]
  /** 自定义面板内容（例如二级选择器）。 */
  children?: ReactNode
  /** 触发元素；菜单关闭后焦点回到这里。 */
  trigger: ReactNode
  /** 触发器是否处于展开态，外部可据此加样式。 */
  open: boolean
  onClose: () => void
  /** 浮层额外类名。 */
  className?: string
  label?: string
  /** side：贴着触发器右侧展开；below：在触发器下方展开（侧栏筛选用）。 */
  placement?: 'side' | 'below'
}

const NARROW = 760

export default function ActionMenu({
  items = [], children, trigger, open, onClose, className, label = '操作菜单', placement = 'side',
}: MenuProps) {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const restoreRef = useRef(false)
  const [position, setPosition] = useState({ top: 0, left: 0 })
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth <= NARROW)

  // 靠边换向：侧向展开时空间不足翻到左侧，下方展开时按触发器左边缘对齐
  const place = useCallback(() => {
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return
    const rect = anchor.getBoundingClientRect()
    const width = panel.offsetWidth || 260
    const height = panel.offsetHeight || 320
    const margin = 8
    let left: number
    if (placement === 'below') {
      left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin))
    } else {
      const spaceRight = window.innerWidth - rect.right
      const flip = spaceRight < width + margin && rect.left > width + margin
      left = flip ? rect.left - width - margin : rect.right + margin
      left = Math.max(margin, Math.min(left, window.innerWidth - width - margin))
    }
    let top = placement === 'below' ? rect.bottom + margin : rect.top
    if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - height - margin)
    setPosition({ top, left })
  }, [placement])

  // 菜单内容变化（例如切到二级选择器）时重新定位，菜单项列表用于标识内容
  const contentKey = children ? 'custom' : items.map(item => item.key).join(',')

  /** 把焦点移进面板，让方向键、Home/End、Enter 真正可用。 */
  const focusPanel = useCallback(() => {
    const panel = panelRef.current
    if (!panel) return
    const first = panel.querySelector<HTMLButtonElement>('button[data-menu-item]:not([disabled])')
    ;(first ?? panel).focus()
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    place()
    focusPanel()
  }, [open, place, contentKey, focusPanel])

  useEffect(() => {
    if (!open) return
    const onResize = () => {
      setNarrow(window.innerWidth <= NARROW)
      place()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, place])

  /** 关闭：先记住焦点是否在面板里，关闭后再还给触发按钮。 */
  const close = useCallback(() => {
    restoreRef.current = Boolean(panelRef.current?.contains(document.activeElement))
    onClose()
  }, [onClose])

  useEffect(() => {
    if (open) return
    if (!restoreRef.current) return
    restoreRef.current = false
    const button = anchorRef.current?.querySelector('button') as HTMLButtonElement | null
    button?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return
      close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open, close])

  /** 方向键在面板内所有可用菜单项之间移动，自定义内容与菜单项走同一套逻辑。 */
  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const panel = panelRef.current
    if (!panel) return
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('button[data-menu-item]:not([disabled])'))
    if (!buttons.length) return
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const move = (target: HTMLButtonElement) => {
      event.preventDefault()
      target.focus()
      target.scrollIntoView({ block: 'nearest' })
    }
    if (event.key === 'ArrowDown') move(buttons[(current + 1 + buttons.length) % buttons.length])
    else if (event.key === 'ArrowUp') move(buttons[(current - 1 + buttons.length) % buttons.length])
    else if (event.key === 'Home') move(buttons[0])
    else if (event.key === 'End') move(buttons[buttons.length - 1])
    else if (event.key === 'Enter' || event.key === ' ') {
      // 自行触发点击，避免依赖浏览器对按键的默认激活行为
      const active = document.activeElement as HTMLButtonElement | null
      if (active && buttons.includes(active)) {
        event.preventDefault()
        active.click()
      }
    }
  }

  const panel = (
    <div
      ref={panelRef}
      className={`action-menu${narrow ? ' is-sheet' : ''}${className ? ` ${className}` : ''}`}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onMenuKeyDown}
      style={narrow ? undefined : { top: position.top, left: position.left }}
    >
      {children ?? items.map((item, index) => {
        const previous = items[index - 1]
        const showDivider = Boolean(item.group) && previous?.group !== item.group
        return <div key={item.key}>
          {showDivider && <div className="action-menu-sep" role="separator" />}
          {item.group && !previous?.group && <p className="action-menu-group">{item.group}</p>}
          <button
            type="button"
            role="menuitem"
            data-menu-item
            className={`action-menu-item${item.danger ? ' is-danger' : ''}`}
            disabled={item.disabled}
            aria-haspopup={item.more ? 'menu' : undefined}
            onClick={() => {
              if (item.disabled) return
              item.onSelect?.()
              if (!item.keepOpen) close()
            }}
          >
            {item.icon && <span className="action-menu-icon" aria-hidden>{item.icon}</span>}
            <span className="action-menu-label">{item.label}</span>
            {item.hint && <span className="action-menu-hint" aria-hidden>{item.hint}</span>}
            {item.more && <ChevronRight size={15} className="action-menu-more" aria-hidden />}
          </button>
        </div>
      })}
    </div>
  )

  return <>
    <span className="action-menu-anchor" ref={anchorRef}>{trigger}</span>
    {open && (narrow
      ? createPortal(<div className="action-sheet-mask" onClick={close}>
        <div onClick={event => event.stopPropagation()}>{panel}</div>
      </div>, document.body)
      : createPortal(panel, document.body))}
  </>
}

/** 勾选标记，用于「当前归属项目」这类状态展示。 */
export function MenuCheck() { return <Check size={15} aria-hidden /> }

/**
 * 自带展开状态的菜单按钮：触发器由 renderTrigger 按展开态定制，
 * 免去每个调用处都写一遍 open 状态。
 */
export function MenuButton({ items, children, renderTrigger, label, placement, className }: {
  items?: MenuItem[]
  children?: ReactNode
  renderTrigger: (state: { open: boolean; toggle: () => void }) => ReactNode
  label?: string
  placement?: 'side' | 'below'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return <ActionMenu
    open={open}
    onClose={() => setOpen(false)}
    items={items}
    children={children}
    trigger={renderTrigger({ open, toggle: () => setOpen(value => !value) })}
    label={label}
    placement={placement}
    className={className}
  />
}
