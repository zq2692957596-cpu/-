// 可复用文献选择器：受控 ids/setIds，带本地筛选，供比较/聚类/素材整理/研究空白共用。
import { useMemo, useState } from 'react'
import type { Paper } from '@/types'

export function PaperPicker({ papers, ids, onChange, limit = 20, title = '选择文献' }: {
  papers: Paper[]; ids: string[]; onChange: (ids: string[]) => void; limit?: number; title?: string
}) {
  const [q, setQ] = useState('')
  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return kw ? papers.filter((p) => (p.title || '').toLowerCase().includes(kw) || (p.doi || '').toLowerCase().includes(kw)) : papers
  }, [papers, q])

  const toggle = (id: string) => {
    if (ids.includes(id)) onChange(ids.filter((x) => x !== id))
    else if (ids.length < limit) onChange([...ids, id])
    else alert(`最多选择 ${limit} 篇文献`)
  }

  return (
    <div className="paper">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{title}</strong>
        <span className="small muted">已选 {ids.length} / {limit}</span>
      </div>
      <input className="input" placeholder="按标题或 DOI 筛选…" value={q} onChange={(e) => setQ(e.target.value)} style={{ margin: '10px 0' }} />
      <div style={{ maxHeight: 260, overflowY: 'auto' }}>
        {filtered.length === 0 && <div className="empty small">没有匹配文献</div>}
        {filtered.map((p) => (
          <label key={p.id} className="row" style={{ alignItems: 'flex-start', padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
            <input type="checkbox" checked={ids.includes(p.id)} onChange={() => toggle(p.id)} />
            <span style={{ minWidth: 0 }}>
              <span className="small muted">{p.label || p.id} · {p.year || '—'}</span>
              <br />{p.title}
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}
