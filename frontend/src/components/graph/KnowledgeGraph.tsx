import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minus, Plus, RotateCcw } from 'lucide-react'
import type { GraphLink, GraphNode, Topic } from '../../types'

const W = 900, H = 560
const palette = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)']

export default function KnowledgeGraph({ nodes, links, topics, onSelect }: {
  nodes: GraphNode[]; links: GraphLink[]; topics: Topic[]; onSelect: (node: GraphNode | null) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null)
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 })
  const [hover, setHover] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [topicFilter, setTopicFilter] = useState('all')
  const [dragging, setDragging] = useState(false)

  const visible = useMemo(() => nodes.filter(node => topicFilter === 'all' || node.topic_id === topicFilter), [nodes, topicFilter])
  const ids = useMemo(() => new Set(visible.map(node => node.id)), [visible])

  useEffect(() => {
    if (!nodes.length) return
    const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y)
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
    const k = Math.max(0.3, Math.min(1.6, Math.min(W / Math.max(1, maxX - minX), H / Math.max(1, maxY - minY)) * 0.8))
    setTransform({ k, x: W / 2 - ((minX + maxX) / 2) * k, y: H / 2 - ((minY + maxY) / 2) * k })
  }, [nodes])

  const neighbors = useMemo(() => {
    const result = new Set<string>()
    if (!hover) return result
    links.forEach(link => {
      if (link.source === hover) result.add(link.target)
      if (link.target === hover) result.add(link.source)
    })
    return result
  }, [hover, links])

  const focus = (node: GraphNode) => {
    setSelected(node.id)
    onSelect(node)
    setTransform(t => ({ ...t, x: W / 2 - node.x * t.k, y: H / 2 - node.y * t.k }))
  }

  const down = (event: React.PointerEvent) => {
    drag.current = { x: event.clientX, y: event.clientY, tx: transform.x, ty: transform.y, moved: false }
    setDragging(true)
    ;(event.target as Element).setPointerCapture?.(event.pointerId)
  }
  const move = (event: React.PointerEvent) => {
    if (!drag.current) return
    const dx = event.clientX - drag.current.x, dy = event.clientY - drag.current.y
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.current.moved = true
    setTransform(t => ({ ...t, x: drag.current!.tx + dx, y: drag.current!.ty + dy }))
  }
  const up = () => { drag.current = null; setDragging(false) }

  const onWheel = (event: React.WheelEvent) => { event.stopPropagation() }

  return <div>
    <div className="row" style={{ marginBottom: 10 }}>
      <input style={{ maxWidth: 220 }} placeholder="搜索关键词并定位" value={query} onChange={e => setQuery(e.target.value)} />
      <select style={{ maxWidth: 180 }} value={topicFilter} onChange={e => setTopicFilter(e.target.value)}>
        <option value="all">全部主题</option>
        {topics.map(topic => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
      </select>
      <button onClick={() => {
        const found = nodes.find(n => n.label.includes(query) && (topicFilter === 'all' || n.topic_id === topicFilter))
        if (found) focus(found)
      }}>定位</button>
      <span className="muted small">双指滑动网页不会缩放图谱；缩放请使用右侧按钮。</span>
    </div>
    <div ref={wrapRef} className={`graph-wrap ${dragging ? 'dragging' : ''}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={onWheel}>
      <div className="graph-controls">
        <button title="放大" onClick={() => setTransform(t => ({ ...t, k: Math.min(3, t.k * 1.2) }))}><Plus size={15} /></button>
        <button title="缩小" onClick={() => setTransform(t => ({ ...t, k: Math.max(0.2, t.k / 1.2) }))}><Minus size={15} /></button>
        <button title="重置视图" onClick={() => {
          const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y)
          if (!nodes.length) return
          const k = 1
          setTransform({ k, x: W / 2 - ((Math.min(...xs) + Math.max(...xs)) / 2) * k, y: H / 2 - ((Math.min(...ys) + Math.max(...ys)) / 2) * k })
        }}><RotateCcw size={15} /></button>
        <button title="全屏" onClick={() => void wrapRef.current?.requestFullscreen()}><Maximize2 size={15} /></button>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: '100%' }}>
        <g transform={`translate(${transform.x},${transform.y}) scale(${transform.k})`}>
          {links.filter(link => ids.has(link.source) && ids.has(link.target)).map(link => {
            const source = nodes.find(n => n.id === link.source)!, target = nodes.find(n => n.id === link.target)!
            const active = !hover || link.source === hover || link.target === hover
            return <line key={`${link.source}-${link.target}`} x1={source.x} y1={source.y} x2={target.x} y2={target.y}
              stroke="var(--line)" strokeWidth={Math.min(4, 0.4 + link.weight * 0.3)} opacity={active ? 0.9 : 0.12} />
          })}
          {visible.map(node => {
            const active = !hover || node.id === hover || neighbors.has(node.id)
            const color = palette[Number(node.topic_id?.replace('t', '') || 1) % palette.length]
            return <g key={node.id} transform={`translate(${node.x},${node.y})`}
              onPointerEnter={() => setHover(node.id)} onPointerLeave={() => setHover(null)}
              onPointerUp={event => { event.stopPropagation(); if (!drag.current?.moved) focus(node) }}>
              <circle r={Math.max(5, Math.min(20, node.size * 0.9))} fill={color} opacity={active ? 0.85 : 0.15} />
              {node.size >= 4 && <text y={-Math.max(7, node.size * 0.9) - 3} textAnchor="middle" fontSize="11" fill="var(--text)" opacity={active ? 1 : 0.2}>{node.label}</text>}
            </g>
          })}
        </g>
      </svg>
    </div>
    <div className="chart-note">图 3　关键词共现网络（二维、可复现布局）。节点大小=出现频率，颜色=主题，连线粗细=共现强度。默认静态，无自动旋转或漂浮。</div>
  </div>
}
