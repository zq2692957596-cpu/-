import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { isImeEnter } from '../../utils/ime'

/** 库内搜索浮层：按标题、作者、DOI 或关键词检索已入库文献，回车进入我的文献。 */
export default function LibrarySearch({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()

  useEffect(() => { input.current?.focus() }, [])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const onPointerDown = (event: MouseEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [onClose])

  const submit = () => {
    const keyword = query.trim()
    if (!keyword) return
    navigate(`/papers/manage?q=${encodeURIComponent(keyword)}`)
    onClose()
  }

  return <div className="search-overlay" role="dialog" aria-modal="true" aria-label="库内文献搜索">
    <div className="search-panel" ref={panel}>
      <div className="search-panel-row">
        <Search size={16} aria-hidden />
        <input ref={input} value={query} aria-label="库内文献搜索"
          placeholder="在文献库中搜索：标题、作者、DOI、关键词"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !isImeEnter(event)) { event.preventDefault(); submit() }
          }} />
        <button type="button" className="btn-light" disabled={!query.trim()} onClick={submit}>搜索</button>
      </div>
      <p className="small muted">回车进入「文献库 → 我的文献」并带上搜索词；Esc 或点击外部关闭。</p>
    </div>
  </div>
}
