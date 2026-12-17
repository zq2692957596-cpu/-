import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react'
import { Download, Minus, Plus, RotateCcw } from 'lucide-react'
import { api } from '../../services/api'

/* ── 文献知识图谱：多文献关键词网络 ───────────────────────────────
   移植自知识图谱独立应用的 Canvas 交互（筛选、选点、拖动、平移、
   缩放、重置、共现开关、点击看各篇词频与来源），配色与字体全部沿用
   全站 CSS 变量，随配色方案切换，不引入外部配色。 */

export interface GraphPaper {
  doc_id: string
  label: string
  title: string
  doi: string
  journal: string
  year: number | null
  source: string
  source_label: string
  unit_count: number
  keywords: number
}

export interface GraphDetail {
  doc_id: string
  count: number
  top_in_paper: boolean
  pages: number[]
  source: string
  items: { item_id: string | null; field: string; pages: number[]; refs: string[]; text: string }[]
}

export interface GraphNode {
  id: string
  kind: 'paper' | 'keyword'
  label: string
  title?: string
  doc_id?: string
  reports: string[]
  count: number
  size: number
  series: number
  shared: boolean
  source?: string
  details?: GraphDetail[]
}

export interface GraphEdge {
  source: string
  target: string
  type: 'belongs' | 'cooccurrence'
  weight: number
  reports: string[]
  per_report?: { doc_id: string; blocks: number }[]
}

export interface GraphData {
  version: string
  papers: GraphPaper[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  top_keywords: { doc_id: string; keywords: { term: string; count: number }[] }[]
  settings: { top_n: number; min_cooccurrence: number; source_mode: string }
  notice: string
}

interface Positioned extends GraphNode { x: number; y: number }

const SERIES_VARS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6']
const TAU = Math.PI * 2

/** 读取全站 CSS 变量，保证图谱配色跟随配色方案切换。 */
function usePalette() {
  const [palette, setPalette] = useState(() => readPalette())
  useEffect(() => {
    const read = () => setPalette(readPalette())
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    window.addEventListener('k04-theme-change', read)
    return () => { observer.disconnect(); window.removeEventListener('k04-theme-change', read) }
  }, [])
  return palette
}

function readPalette() {
  const style = getComputedStyle(document.documentElement)
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    series: SERIES_VARS.map((name, index) => read(name, ['#4a4e56', '#865b32', '#5b6069', '#826d53', '#b8a691', '#8c8fa8'][index])),
    shared: read('--indigo-deep', '#30343b'),
    edge: read('--text-soft', '#64676e'),
    line: read('--line', '#e5ded3'),
    ink: read('--text', '#2e3136'),
    bg: read('--bg', '#faf8f4'),
    paper: read('--paper', '#ffffff'),
    font: '"Microsoft YaHei","PingFang SC",system-ui,sans-serif',
  }
}

/** 节点半径：文献为方块，关键词为圆点。 */
function radiusOf(node: GraphNode) { return node.kind === 'paper' ? 27 : node.size + 1 }

/**
 * 确定性力导向布局：文献节点锚定在外圈，关键词节点围绕所属文献分布，
 * 再按真实边做斥力与吸引迭代。不产生任何隐含关系。
 */
function layout(nodes: GraphNode[], edges: GraphEdge[]): Positioned[] {
  const visible: Positioned[] = nodes.map(node => ({ ...node, x: 0, y: 0 }))
  if (!visible.length) return visible
  const papers = visible.filter(node => node.kind === 'paper')
  const outer = Math.max(180, papers.length * 47)
  const center = new Map<string, Positioned>()
  papers.forEach((paper, index) => {
    const angle = (TAU * index) / Math.max(1, papers.length) - Math.PI / 2
    paper.x = papers.length === 1 ? 0 : outer * Math.cos(angle)
    paper.y = papers.length === 1 ? 0 : outer * Math.sin(angle)
    center.set(paper.reports[0], paper)
  })
  const groups = new Map<string, Positioned[]>()
  visible.filter(node => node.kind === 'keyword').forEach(node => {
    const key = node.reports.join(',')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(node)
  })
  groups.forEach((list, key) => {
    const owners = key.split(',')
    let x = 0, y = 0
    owners.forEach(owner => {
      const anchor = center.get(owner)
      if (anchor) { x += anchor.x / owners.length; y += anchor.y / owners.length }
    })
    list.forEach((node, index) => {
      const angle = index * 2.399963
      const distance = 58 + 20 * Math.sqrt(index)
      node.x = x + Math.cos(angle) * distance
      node.y = y + Math.sin(angle) * distance
    })
  })

  const index = new Map(visible.map((node, position) => [node.id, position]))
  const count = visible.length
  for (let step = 0; step < 140; step += 1) {
    const fx = new Float64Array(count)
    const fy = new Float64Array(count)
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = visible[i], b = visible[j]
        let dx = a.x - b.x, dy = a.y - b.y
        if (Math.abs(dx) + Math.abs(dy) < 0.01) { dx = 0.2; dy = 0.1 }
        const distance = Math.max(1, Math.hypot(dx, dy))
        const gap = radiusOf(a) + radiusOf(b) + 18
        const force = Math.min(14, 2100 / (distance * distance) + Math.max(0, gap - distance) * 0.22)
        fx[i] += force * dx / distance; fy[i] += force * dy / distance
        fx[j] -= force * dx / distance; fy[j] -= force * dy / distance
      }
    }
    edges.forEach(edge => {
      const i = index.get(edge.source), j = index.get(edge.target)
      if (i === undefined || j === undefined) return
      const a = visible[i], b = visible[j]
      const dx = b.x - a.x, dy = b.y - a.y
      const distance = Math.max(1, Math.hypot(dx, dy))
      const ideal = edge.type === 'belongs' ? 125 : 100
      const force = Math.max(-5, Math.min(6, (distance - ideal) * (edge.type === 'belongs' ? 0.018 : 0.008)))
      fx[i] += force * dx / distance; fy[i] += force * dy / distance
      fx[j] -= force * dx / distance; fy[j] -= force * dy / distance
    })
    const cooling = 1 - step / 180
    visible.forEach((node, position) => {
      if (node.kind === 'paper') return
      node.x += Math.max(-12, Math.min(12, fx[position] - node.x * 0.002)) * cooling
      node.y += Math.max(-12, Math.min(12, fy[position] - node.y * 0.002)) * cooling
    })
  }
  return visible
}

function escapeHtml(value: string) {
  return String(value ?? '').replace(/[&<>"']/g, char => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] as string
  ))
}

/** 导出离线 HTML：内联 SVG 图谱 + 关键词词频表，颜色沿用当前配色方案。 */
function buildExportHtml(graph: GraphData, palette: ReturnType<typeof readPalette>) {
  const nodes = layout(graph.nodes, graph.edges)
  const byId = new Map(nodes.map(node => [node.id, node]))
  const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y)
  const minX = Math.min(...xs) - 90, maxX = Math.max(...xs) + 90
  const minY = Math.min(...ys) - 70, maxY = Math.max(...ys) + 70
  const width = Math.max(640, maxX - minX), height = Math.max(420, maxY - minY)
  const colorOf = (node: GraphNode) => (node.shared ? palette.shared : palette.series[node.series % palette.series.length])
  const edges = graph.edges.map(edge => {
    const a = byId.get(edge.source), b = byId.get(edge.target)
    if (!a || !b) return ''
    const stroke = edge.type === 'belongs' ? colorOf(a) : palette.edge
    const dash = edge.type === 'cooccurrence' ? ' stroke-dasharray="4 4"' : ''
    const widthValue = edge.type === 'belongs' ? 1.1 : 0.9
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="${widthValue}" opacity="0.45"${dash}/>`
  }).join('')
  const marks = nodes.map(node => {
    const color = colorOf(node)
    const r = radiusOf(node)
    const shape = node.kind === 'paper'
      ? `<rect x="${node.x - r}" y="${node.y - r}" width="${r * 2}" height="${r * 2}" rx="6" fill="${color}"/>`
      : `<circle cx="${node.x}" cy="${node.y}" r="${Math.max(5, r)}" fill="${color}"/>`
    const label = node.kind === 'paper'
      ? `<text x="${node.x}" y="${node.y}" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="14" font-weight="600">${escapeHtml(node.label)}</text>`
      : `<text x="${node.x}" y="${node.y + Math.max(5, r) + 12}" text-anchor="middle" fill="${palette.ink}" font-size="11">${escapeHtml(node.label)}</text>`
    return shape + label
  }).join('')
  const legend = graph.papers.map(paper => {
    const color = palette.series[graph.papers.indexOf(paper) % palette.series.length]
    return `<span><i style="background:${color}"></i>${escapeHtml(paper.label)} ${escapeHtml(paper.title.slice(0, 28))}</span>`
  }).join('')
  const rows = graph.top_keywords.map(row => {
    const paper = graph.papers.find(item => item.doc_id === row.doc_id)
    const lookup = new Map<string, GraphDetail>()
    graph.nodes.filter(node => node.kind === 'keyword').forEach(node => {
      node.details?.forEach(detail => lookup.set(`${node.label}|${detail.doc_id}`, detail))
    })
    return row.keywords.map(item => {
      const detail = lookup.get(`${item.term}|${row.doc_id}`)
      return `<tr><td>${escapeHtml(paper?.label || row.doc_id)}</td><td>${escapeHtml(item.term)}</td><td>${item.count}</td><td>${escapeHtml(paper?.source_label || '')}</td><td>${(detail?.pages || []).join('、') || '—'}</td></tr>`
    }).join('')
  }).join('')

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>多文献关键词知识图谱</title>
<style>
body{margin:0;padding:24px;background:${palette.bg};color:${palette.ink};font:14px/1.6 ${palette.font}}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px}
p.note{color:${palette.edge};font-size:12px;margin:0 0 16px}
svg{width:100%;height:auto;background:${palette.paper};border:1px solid ${palette.line};border-radius:12px}
.legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px;font-size:12px;color:${palette.ink}}
.legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}
table{width:100%;border-collapse:collapse;font-size:12.5px;background:${palette.paper}}
th,td{border-bottom:1px solid ${palette.line};padding:6px 8px;text-align:left}
</style></head><body>
<h1>多文献关键词知识图谱</h1>
<p class="note">${escapeHtml(graph.notice)} 节点大小按该词在单篇中的最高出现次数缩放；每个关键词最多保留 4 条较强共现边。</p>
<svg viewBox="${minX} ${minY} ${width} ${height}">${edges}${marks}</svg>
<div class="legend">${legend}<span><i style="background:${palette.shared};border-radius:50%"></i>共享关键词</span><span>实线：归属　虚线：共现</span></div>
<h2>关键词词频</h2>
<table><thead><tr><th>文献</th><th>关键词</th><th>次数</th><th>统计来源</th><th>关联页码</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`
}

function buildExportCsv(graph: GraphData) {
  const paperById = new Map(graph.papers.map(paper => [paper.doc_id, paper]))
  const lookup = new Map<string, GraphDetail>()
  graph.nodes.filter(node => node.kind === 'keyword').forEach(node => {
    node.details?.forEach(detail => lookup.set(`${node.label}|${detail.doc_id}`, detail))
  })
  const escape = (value: string) => `"${String(value ?? '').replace(/"/g, '""')}"`
  const lines = [['文献', '关键词', '次数', '统计来源', '关联页码'].map(escape).join(',')]
  graph.top_keywords.forEach(row => {
    const paper = paperById.get(row.doc_id)
    row.keywords.forEach(item => {
      const detail = lookup.get(`${item.term}|${row.doc_id}`)
      lines.push([
        paper?.label || row.doc_id, item.term, String(item.count),
        paper?.source_label || '', (detail?.pages || []).join('、'),
      ].map(escape).join(','))
    })
  })
  return `${lines.join('\r\n')}\r\n`
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function LiteratureGraphPanel({ docIds, title = '文献知识图谱' }: {
  docIds: string[]
  title?: string
}) {
  const [graph, setGraph] = useState<GraphData | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [activePaper, setActivePaper] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [showCooccurrence, setShowCooccurrence] = useState(true)
  const [hoverId, setHoverId] = useState('')

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const positionsRef = useRef<Positioned[]>([])
  const viewRef = useRef({ scale: 1, panX: 0, panY: 0 })
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number; node: Positioned | null; moved: boolean } | null>(null)
  const palette = usePalette()

  const requestKey = docIds.join(',')

  useEffect(() => {
    if (!docIds.length) { setGraph(null); setError(''); return }
    let active = true
    setLoading(true)
    setError('')
    api.knowledgeGraph(docIds).then(data => {
      if (!active) return
      setGraph(data)
      setActivePaper('')
      setSelectedId('')
    }).catch(err => { if (active) setError(err instanceof Error ? err.message : '知识图谱生成失败') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [requestKey])  // eslint-disable-line react-hooks/exhaustive-deps

  const visibleNodes = useMemo(() => {
    if (!graph) return []
    return graph.nodes.filter(node => !activePaper || node.reports.includes(activePaper))
  }, [graph, activePaper])

  const visibleEdges = useMemo(() => {
    if (!graph) return []
    const ids = new Set(visibleNodes.map(node => node.id))
    return graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)
      && (!activePaper || edge.reports.includes(activePaper))
      && (showCooccurrence || edge.type !== 'cooccurrence'))
  }, [graph, visibleNodes, activePaper, showCooccurrence])

  const colorOf = useCallback((node: GraphNode) => (
    node.shared ? palette.shared : palette.series[node.series % palette.series.length]
  ), [palette])

  // 首次拿到数据或筛选变化时重排并重置视图
  useEffect(() => {
    if (!visibleNodes.length) { positionsRef.current = []; return }
    positionsRef.current = layout(visibleNodes, visibleEdges)
    const nodes = positionsRef.current
    const minX = Math.min(...nodes.map(node => node.x - radiusOf(node) - 65))
    const maxX = Math.max(...nodes.map(node => node.x + radiusOf(node) + 65))
    const minY = Math.min(...nodes.map(node => node.y - radiusOf(node) - 40))
    const maxY = Math.max(...nodes.map(node => node.y + radiusOf(node) + 48))
    const canvas = canvasRef.current
    const width = canvas?.clientWidth || 900
    const height = canvas?.clientHeight || 520
    const scale = Math.max(0.16, Math.min(1.45, (width - 28) / Math.max(1, maxX - minX), (height - 92) / Math.max(1, maxY - minY)))
    viewRef.current = { scale, panX: -((minX + maxX) / 2) * scale, panY: -((minY + maxY) / 2) * scale }
    draw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleNodes, visibleEdges])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
      canvas.width = width * ratio
      canvas.height = height * ratio
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)

    const nodes = positionsRef.current
    const byId = new Map(nodes.map(node => [node.id, node]))
    const { scale, panX, panY } = viewRef.current
    const point = (node: Positioned): [number, number] => [
      width / 2 + panX + node.x * scale, height / 2 + panY + node.y * scale,
    ]
    const focusId = hoverId || selectedId
    const linked = new Set<string>()
    if (focusId) {
      linked.add(focusId)
      visibleEdges.forEach(edge => {
        if (edge.source === focusId) linked.add(edge.target)
        if (edge.target === focusId) linked.add(edge.source)
      })
    }

    visibleEdges.forEach(edge => {
      const a = byId.get(edge.source), b = byId.get(edge.target)
      if (!a || !b) return
      const [x, y] = point(a), [u, v] = point(b)
      const highlighted = Boolean(focusId) && (edge.source === focusId || edge.target === focusId)
      context.globalAlpha = focusId ? (highlighted ? 0.84 : 0.07) : (edge.type === 'belongs' ? 0.37 : 0.32)
      context.strokeStyle = edge.type === 'belongs' ? colorOf(a) : palette.edge
      context.lineWidth = highlighted ? 2.1 : Math.min(2.3, 0.6 + Math.log1p(edge.weight) * 0.24)
      context.setLineDash(edge.type === 'cooccurrence' ? [4, 4] : [])
      context.beginPath(); context.moveTo(x, y); context.lineTo(u, v); context.stroke()
    })
    context.setLineDash([])

    const sorted = nodes.slice().sort((a, b) =>
      Number(a.id === focusId) - Number(b.id === focusId) || Number(a.kind === 'paper') - Number(b.kind === 'paper'))
    sorted.forEach(node => {
      const [x, y] = point(node)
      const r = Math.max(5, radiusOf(node) * scale)
      context.globalAlpha = focusId && !linked.has(node.id) ? 0.22 : 1
      context.fillStyle = colorOf(node)
      context.strokeStyle = node.id === focusId ? palette.ink : palette.paper
      context.lineWidth = node.id === focusId ? 2.8 : 1.5
      context.beginPath()
      if (node.kind === 'paper') context.roundRect(x - r, y - r, r * 2, r * 2, r * 0.25)
      else context.arc(x, y, r, 0, TAU)
      context.fill(); context.stroke()
      if (node.kind === 'paper') {
        context.font = `bold ${Math.max(11, Math.min(21, 15 * scale))}px ${palette.font}`
        context.textAlign = 'center'; context.textBaseline = 'middle'
        context.fillStyle = palette.paper
        context.fillText(node.label, x, y)
      }
    })

    // 关键词标签做贪心避让，保证密集图谱仍然可读
    const placed: number[][] = []
    const labels = nodes.filter(node => node.kind === 'keyword')
      .sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId) || b.count - a.count)
    labels.forEach(node => {
      const [x, y] = point(node)
      const r = Math.max(5, radiusOf(node) * scale)
      const size = Math.max(10, Math.min(17, 10 + r * 0.19))
      context.font = `${node.id === focusId ? 'bold ' : ''}${size}px ${palette.font}`
      const w = context.measureText(node.label).width + 7
      const box = [x - w / 2, y + r + 2, w, size + 4]
      const collides = placed.some(other =>
        box[0] < other[0] + other[2] && box[0] + box[2] > other[0]
        && box[1] < other[1] + other[3] && box[1] + box[3] > other[1])
      if (node.id !== focusId && collides) return
      placed.push(box)
      context.globalAlpha = focusId && !linked.has(node.id) ? 0.25 : 0.94
      context.fillStyle = palette.paper
      context.fillRect(box[0], box[1], box[2], box[3])
      context.fillStyle = palette.ink
      context.textAlign = 'center'; context.textBaseline = 'top'
      context.fillText(node.label, x, box[1] + 2)
    })
    context.globalAlpha = 1
  }, [visibleEdges, hoverId, selectedId, colorOf, palette])

  useEffect(() => { draw() }, [draw])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const observer = new ResizeObserver(() => draw())
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [draw])

  const hitTest = (x: number, y: number): Positioned | null => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const width = canvas.clientWidth, height = canvas.clientHeight
    const { scale, panX, panY } = viewRef.current
    const nodes = positionsRef.current
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index]
      const px = width / 2 + panX + node.x * scale
      const py = height / 2 + panY + node.y * scale
      if (Math.hypot(x - px, y - py) <= Math.max(6, radiusOf(node) * scale) + 4) return node
    }
    return null
  }

  const localPoint = (event: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect()
    return [event.clientX - rect.left, event.clientY - rect.top]
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = localPoint(event)
    dragRef.current = { x, y, startX: x, startY: y, node: hitTest(x, y), moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const [x, y] = localPoint(event)
    if (dragRef.current) {
      const dx = x - dragRef.current.x, dy = y - dragRef.current.y
      if (Math.hypot(x - dragRef.current.startX, y - dragRef.current.startY) > 3) dragRef.current.moved = true
      if (dragRef.current.node) {
        dragRef.current.node.x += dx / viewRef.current.scale
        dragRef.current.node.y += dy / viewRef.current.scale
      } else {
        viewRef.current.panX += dx
        viewRef.current.panY += dy
      }
      dragRef.current.x = x
      dragRef.current.y = y
      draw()
      return
    }
    const node = hitTest(x, y)
    const next = node?.id || ''
    if (next !== hoverId) { setHoverId(next); draw() }
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    if (drag && !drag.moved) {
      const id = drag.node?.id || ''
      setSelectedId(current => (current === id ? '' : id))
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left, y = event.clientY - rect.top
    const canvas = canvasRef.current
    const width = canvas?.clientWidth || 900, height = canvas?.clientHeight || 520
    const view = viewRef.current
    const old = view.scale
    view.scale = Math.max(0.12, Math.min(3.5, old * (event.deltaY < 0 ? 1.13 : 1 / 1.13)))
    const ratio = view.scale / old
    view.panX = x - width / 2 - (x - width / 2 - view.panX) * ratio
    view.panY = y - height / 2 - (y - height / 2 - view.panY) * ratio
    draw()
  }

  const zoom = (factor: number) => {
    const canvas = canvasRef.current
    const width = canvas?.clientWidth || 900, height = canvas?.clientHeight || 520
    const view = viewRef.current
    const old = view.scale
    view.scale = Math.max(0.12, Math.min(3.5, old * factor))
    const ratio = view.scale / old
    view.panX = width / 2 - (width / 2 - view.panX) * ratio
    view.panY = height / 2 - (height / 2 - view.panY) * ratio
    draw()
  }

  const resetView = () => {
    setActivePaper('')
    setSelectedId('')
  }

  const selectedNode = graph?.nodes.find(node => node.id === selectedId) || null
  const paperById = new Map((graph?.papers || []).map(paper => [paper.doc_id, paper]))

  return <div className="kg-panel">
    <div className="kg-toolbar">
      <label>文献
        <select value={activePaper} onChange={event => { setActivePaper(event.target.value); setSelectedId('') }}>
          <option value="">全部文献</option>
          {(graph?.papers || []).map(paper =>
            <option key={paper.doc_id} value={paper.doc_id}>{paper.label} · {paper.title.slice(0, 26)}</option>)}
        </select>
      </label>
      <label>节点
        <select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
          <option value="">选择节点</option>
          {visibleNodes.slice().sort((a, b) => a.kind === b.kind
            ? a.label.localeCompare(b.label, 'zh-CN') : a.kind === 'paper' ? -1 : 1)
            .map(node => <option key={node.id} value={node.id}>{node.label}</option>)}
        </select>
      </label>
      <label className="kg-toggle">
        <input type="checkbox" checked={showCooccurrence}
          onChange={event => setShowCooccurrence(event.target.checked)} />显示共现连线
      </label>
      <span className="spacer" />
      <button type="button" className="icon-btn" title="缩小" aria-label="缩小" onClick={() => zoom(1 / 1.2)}>
        <Minus size={15} />
      </button>
      <button type="button" className="icon-btn" title="放大" aria-label="放大" onClick={() => zoom(1.2)}>
        <Plus size={15} />
      </button>
      <button type="button" className="icon-btn" title="重置视图" aria-label="重置视图" onClick={resetView}>
        <RotateCcw size={15} />
      </button>
      <button type="button" className="kg-export" title="导出图谱" aria-label="导出图谱"
        disabled={!graph}
        onClick={() => {
          if (!graph) return
          download('knowledge-graph.json', JSON.stringify(graph, null, 2), 'application/json')
        }}>
        <Download size={15} /> JSON
      </button>
      <button type="button" className="kg-export" title="导出词频表" aria-label="导出词频表"
        disabled={!graph}
        onClick={() => { if (graph) download('knowledge-graph.csv', buildExportCsv(graph), 'text/csv') }}>
        <Download size={15} /> CSV
      </button>
      <button type="button" className="kg-export" title="导出离线图谱页" aria-label="导出离线图谱页"
        disabled={!graph}
        onClick={() => { if (graph) download('knowledge-graph.html', buildExportHtml(graph, palette), 'text/html') }}>
        <Download size={15} /> HTML
      </button>
    </div>

    {error && <p role="alert" className="kg-error">{error}</p>}
    {loading && <p role="status" className="muted small">正在统计关键词…</p>}
    {!loading && !error && !graph && <p className="muted small">请选择文献后生成知识图谱。</p>}

    {graph && <div className="kg-workspace">
      <div className="kg-stage" ref={stageRef}>
        <canvas ref={canvasRef} aria-label="可交互的关键词图谱；也可使用上方节点选择器"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={onPointerUp} onPointerCancel={() => { dragRef.current = null }}
          onPointerLeave={() => { setHoverId('') }}
          onWheel={onWheel} />
        <div className="kg-hint">拖动节点 · 拖动空白处平移 · 滚轮缩放 · 点击查看详情</div>
        <div className="kg-legend">
          {graph.papers.map((paper, index) => <span key={paper.doc_id}>
            <i style={{ background: palette.series[index % palette.series.length] }} />{paper.label}
          </span>)}
          <span><i className="is-shared" style={{ background: palette.shared }} />共享关键词</span>
          <span>实线：归属　虚线：共现</span>
        </div>
      </div>

      <aside className="kg-aside" aria-live="polite">
        {!selectedNode && <>
          <p className="kg-eyebrow">{title}</p>
          <h3>{graph.papers.length} 篇文献</h3>
          <p className="small muted">
            {graph.nodes.filter(node => node.kind === 'keyword').length} 个关键词 ·
            {' '}{graph.edges.filter(edge => edge.type === 'cooccurrence').length} 条共现连线
          </p>
          <p className="small muted">不同颜色表示文献归属，深色表示在多篇文献中均出现的术语。点击节点可核查词频与页码。</p>
          {graph.papers.map(paper => <div className="kg-record" key={paper.doc_id}>
            <strong>{paper.label} · {paper.title}</strong>
            <p className="small muted">{paper.source_label} · {paper.keywords} 个高频词</p>
          </div>)}
        </>}
        {selectedNode && selectedNode.kind === 'paper' && <>
          <p className="kg-eyebrow">文献节点</p>
          <h3>{selectedNode.title}</h3>
          <p className="small muted">{selectedNode.source}</p>
          {(graph.top_keywords.find(row => row.doc_id === selectedNode.reports[0])?.keywords || [])
            .map(item => <div className="kg-record" key={item.term}>
              <strong>{item.term} · {item.count} 次</strong>
            </div>)}
        </>}
        {selectedNode && selectedNode.kind === 'keyword' && <>
          <p className="kg-eyebrow">关键词节点</p>
          <h3>{selectedNode.label}</h3>
          <p className="small muted">
            {selectedNode.reports.length} 篇文献出现 · 各来源合计 {selectedNode.count} 次
          </p>
          {(selectedNode.details || [])
            .filter(detail => !activePaper || detail.doc_id === activePaper)
            .map(detail => <div className="kg-record" key={detail.doc_id}>
              <strong>
                {paperById.get(detail.doc_id)?.label || detail.doc_id} · {detail.count} 次
                {detail.top_in_paper ? '（本篇高频）' : ''}
              </strong>
              <p className="small muted">{paperById.get(detail.doc_id)?.title}</p>
              <p className="small muted">{detail.source}</p>
              <p className="small">{detail.pages.length ? `所在 PDF 页码：${detail.pages.join('、')}` : '暂无关联页码'}</p>
              {detail.items.length > 0 && <>
                <p className="kg-subtitle">匹配的科研条目（AI 提取，待复核）</p>
                {detail.items.map((item, index) => <div className="kg-item" key={index}>
                  <strong>{item.field}{item.item_id ? ` · I${item.item_id}` : ''}</strong>
                  <p>{item.text}</p>
                  {item.pages.length > 0 && <p className="small muted">关联页码：{item.pages.join('、')}</p>}
                  {item.refs.length > 0 && <p className="small muted">证据：{item.refs.join('、')}</p>}
                </div>)}
              </>}
            </div>)}
          {visibleEdges.filter(edge => edge.type === 'cooccurrence'
            && (edge.source === selectedNode.id || edge.target === selectedNode.id)).length > 0 && <>
            <p className="kg-subtitle">共现关键词</p>
            {visibleEdges.filter(edge => edge.type === 'cooccurrence'
              && (edge.source === selectedNode.id || edge.target === selectedNode.id))
              .map(edge => {
                const other = graph.nodes.find(node =>
                  node.id === (edge.source === selectedNode.id ? edge.target : edge.source))
                return <p className="small muted" key={`${edge.source}-${edge.target}`}>
                  {other?.label} · {edge.weight} 个文本单元
                </p>
              })}
          </>}
        </>}
      </aside>
    </div>}

    {graph && <p className="kg-notice">
      {graph.notice} 节点大小按该词在单篇中的最高出现次数缩放；每个关键词最多保留 4 条较强共现边。
    </p>}
  </div>
}
