import { useEffect, useRef, useState } from 'react'
import { FolderPlus, Star, X } from 'lucide-react'

/**
 * 收藏成功提示（页面右上角悬浮轻提示条）。
 * 带【+ 新建收藏夹】按钮：点击后就地新建收藏夹并把所选文献放进去。
 */
export default function FavoriteToast({ count, open, onDismiss,
  onCreateCollection }: {
  count: number
  open: boolean
  onDismiss: () => void
  /** 新建收藏夹并加入所选文献 */
  onCreateCollection: (name: string) => Promise<void>
}) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) { setCreating(false); setName('') }
  }, [open])

  useEffect(() => {
    if (creating) inputRef.current?.focus()
  }, [creating])

  if (!open) return null

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true)
    try {
      await onCreateCollection(trimmed)
      onDismiss()
    } finally { setBusy(false) }
  }

  return <div className="import-toast" role="status" aria-live="polite">
    <span className="import-toast-icon" aria-hidden><Star size={16} /></span>
    <span className="import-toast-text">收藏成功，共 {count} 篇文献</span>
    {creating
      ? <span className="import-toast-inline">
        <input ref={inputRef} value={name} placeholder="收藏夹名称"
          onChange={event => setName(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') void submit()
            if (event.key === 'Escape') setCreating(false)
          }} />
        <button type="button" className="primary import-toast-primary" disabled={busy || !name.trim()}
          onClick={() => void submit()}>创建</button>
        <button type="button" className="import-toast-later" onClick={() => setCreating(false)}>取消</button>
      </span>
      : <span className="import-toast-actions">
        <button type="button" className="import-toast-later"
          onClick={() => setCreating(true)}><FolderPlus size={14} /> + 新建收藏夹</button>
        <button type="button" className="import-toast-close" aria-label="关闭提示"
          title="关闭提示" onClick={onDismiss}><X size={14} /></button>
      </span>}
  </div>
}
