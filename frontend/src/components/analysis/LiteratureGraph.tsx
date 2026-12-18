import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react'
import { Download, Minus, Plus, RotateCcw } from 'lucide-react'
import { api } from '../../services/api'

/* ── 文献知识图谱：多文献主题关系网络 ───────────────────────────────
   颜色 = 主题簇（概念），方形 = 文献，圆形 = 概念，圆点大小 = 覆盖的本批文献数；
   共现或共享文献越多，布局越近、连线越粗。配色与字体全部沿用全站 CSS 变量，
   节点详情标出同义归并的原文术语、词频、页码、关联依据与来源文献。 */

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

export interface GraphTermForm {
  term: string
  count: number
}

export interface GraphDetail {
  doc_id: string
  count: number
  top_in_paper: boolean
  pages: number[]
  source: string
  /** 原文里实际出现过的中英文写法（同义归并依据） */
  terms?: GraphTermForm[]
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
  /** 关键词圆点半径：由覆盖的本批文献数决定 */
  size: number
  coverage?: number
  series: number
  cluster?: number
  cluster_label?: string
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

export interface GraphCluster {
  id: number
  label: string
  terms: string[]
  papers: string[]
  count: number
}

export interface GraphData {
  version: string
  papers: GraphPaper[]
  nodes: GraphNode[]
  edges: GraphEdge[]
  clusters?: GraphCluster[]
  top_keywords: { doc_id: string; keywords: { term: string; count: number }[] }[]
  settings: { top_n: number; min_cooccurrence: number; source_mode: string }
  notice: string
}

interface Positioned extends GraphNode { x: number; y: number }

const SERIES_VARS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6']
const TAU = Math.PI * 2
const PAPER_RADIUS = 24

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

type Palette = ReturnType<typeof readPalette>

/** 颜色只表达主题簇：文献统一用深色方形，概念按簇取色。 */
function clusterColor(cluster: number, palette: Palette) {
  const count = palette.series.length
  return palette.series[((cluster % count) + count) % count]
}

function colorOfNode(node: GraphNode, palette: Palette) {
  if (node.kind === 'paper') return palette.ink
  return clusterColor(node.cluster ?? node.series ?? 0, palette)
}

/** 节点半径：文献为固定大小方块，概念圆点由后端按覆盖文献数给出。 */
function radiusOf(node: GraphNode) {
  return node.kind === 'paper' ? PAPER_RADIUS : Math.max(7, node.size)
}

/**
 * 确定性力导向布局：文献节点锚定在外圈，关键词节点围绕所属文献分布，
 * 再按真实边做斥力与吸引迭代：共现文本单元越多、共享文献越多的概念彼此越近。
 * 不产生任何隐含关系。
 */
function layout(nodes: GraphNode[], edges: GraphEdge[]): Positioned[] {
  const visible: Positioned[] = nodes.map(node => ({ ...node, x: 0, y: 0 }))
  if (!visible.length) return visible
  const papers = visible.filter(node => node.kind === 'paper')
  const outer = Math.max(190, papers.length * 52)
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
  const keywordList = visible.filter(node => node.kind === 'keyword')
  const count = visible.length
  for (let step = 0; step < 170; step += 1) {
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
      let ideal = 122
      let strength = 0.018
      if (edge.type === 'cooccurrence') {
        // 共现的文本单元越多：理想距离越近、拉力越强
        ideal = Math.max(44, 130 - 12 * Math.sqrt(Math.max(1, edge.weight)))
        strength = Math.max(0.007, Math.min(0.02, 0.006 + edge.weight * 0.00045))
      }
      const force = Math.max(-5, Math.min(6, (distance - ideal) * strength))
      fx[i] += force * dx / distance; fy[i] += force * dy / distance
      fx[j] -= force * dx / distance; fy[j] -= force * dy / distance
    })
    // 共享文献越多（即便没有共现连线）概念之间也有额外拉力，布局更近
    for (let i = 0; i < keywordList.length; i += 1) {
      for (let j = i + 1; j < keywordList.length; j += 1) {
        const a = keywordList[i], b = keywordList[j]
        let shared = 0
        a.reports.forEach(id => { if (b.reports.includes(id)) shared += 1 })
        if (!shared) continue
        const ia = index.get(a.id), ib = index.get(b.id)
        if (ia === undefined || ib === undefined) continue
        const dx = b.x - a.x, dy = b.y - a.y
        const distance = Math.max(1, Math.hypot(dx, dy))
        const ideal = 150 / (1 + 0.55 * shared)
        const force = Math.max(-4, Math.min(4, (distance - ideal) * (0.0035 + 0.0022 * shared)))
        fx[ia] += force * dx / distance; fy[ia] += force * dy / distance
        fx[ib] -= force * dx / distance; fy[ib] -= force * dy / distance
      }
    }
    const cooling = 1 - step / 200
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

function edgeWidth(edge: GraphEdge) {
  return edge.type === 'belongs'
    ? Math.min(2.0, 0.7 + Math.log1p(edge.weight) * 0.16)
    : Math.min(3.4, 0.7 + Math.log1p(edge.weight) * 0.42)
}

/** 导出离线 HTML：内联 SVG 图谱 + 主题簇图例 + 关键词词频表，颜色沿用当前配色方案。 */
function buildExportHtml(graph: GraphData, palette: Palette, title: string) {
  const nodes = layout(graph.nodes, graph.edges)
  const byId = new Map(nodes.map(node => [node.id, node]))
  const xs = nodes.map(node => node.x), ys = nodes.map(node => node.y)
  const minX = Math.min(...xs) - 90, maxX = Math.max(...xs) + 90
  const minY = Math.min(...ys) - 70, maxY = Math.max(...ys) + 70
  const width = Math.max(640, maxX - minX), height = Math.max(420, maxY - minY)
  const colorOf = (node: GraphNode) => colorOfNode(node, palette)
  const edges = graph.edges.map(edge => {
    const a = byId.get(edge.source), b = byId.get(edge.target)
    if (!a || !b) return ''
    const stroke = edge.type === 'belongs' ? palette.ink : colorOf(a)
    const dash = edge.type === 'cooccurrence' ? ' stroke-dasharray="4 4"' : ''
    const opacity = edge.type === 'belongs' ? 0.24 : 0.42
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="${edgeWidth(edge).toFixed(2)}" opacity="${opacity}"${dash}/>`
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
  const clusters = graph.clusters || []
  const legend = clusters.map(cluster =>
    `<span><i style="background:${clusterColor(cluster.id, palette)};border-radius:50%"></i>${escapeHtml(cluster.label)}（${cluster.terms.length} 个概念）</span>`).join('')
  const rows = graph.top_keywords.map(row => {
    const paper = graph.papers.find(item => item.doc_id === row.doc_id)
    const lookup = new Map<string, GraphDetail>()
    graph.nodes.filter(node => node.kind === 'keyword').forEach(node => {
      node.details?.forEach(detail => lookup.set(`${node.label}|${detail.doc_id}`, detail))
    })
    return row.keywords.map(item => {
      const detail = lookup.get(`${item.term}|${row.doc_id}`)
      const node = graph.nodes.find(entry => entry.kind === 'keyword' && entry.label === item.term)
      const forms = (detail?.terms || []).map(form => `${form.term}（${form.count}）`).join('、')
      return `<tr><td>${escapeHtml(paper?.label || row.doc_id)}</td><td>${escapeHtml(item.term)}</td><td>${escapeHtml(node?.cluster_label || '—')}</td><td>${item.count}</td><td>${escapeHtml(forms || '—')}</td><td>${escapeHtml(paper?.source_label || '')}</td><td>${(detail?.pages || []).join('、') || '—'}</td></tr>`
    }).join('')
  }).join('')

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
body{margin:0;padding:24px;background:${palette.bg};color:${palette.ink};font:14px/1.6 ${palette.font}}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:24px 0 8px}
p.note{color:${palette.edge};font-size:12px;margin:0 0 16px}
svg{width:100%;height:auto;background:${palette.paper};border:1px solid ${palette.line};border-radius:12px}
.legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px;font-size:12px;color:${palette.ink}}
.legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}
.legend .rule{color:${palette.edge}}
table{width:100%;border-collapse:collapse;font-size:12.5px;background:${palette.paper}}
th,td{border-bottom:1px solid ${palette.line};padding:6px 8px;text-align:left}
</style></head><body>
<h1>${escapeHtml(title)}</h1>
<p class="note">${escapeHtml(graph.notice)} 图例：颜色 = 主题簇；方形 = 文献，圆形 = 概念；圆点大小 = 概念覆盖的本批文献数；共现或共享文献越多，布局越近、共现连线越粗；实线 = 文献归属，虚线 = 同一文本单元共现。</p>
<svg viewBox="${minX} ${minY} ${width} ${height}">${edges}${marks}</svg>
<div class="legend">${legend}<span><i style="background:${palette.ink}"></i>文献（方形）</span><span><i style="background:${palette.series[0]};border-radius:50%"></i>概念（圆形）</span><span class="rule">圆点越大 = 覆盖文献越多　共现越多连线越粗、距离越近　实线：归属　虚线：共现</span></div>
<h2>关键词词频</h2>
<table><thead><tr><th>文献</th><th>概念</th><th>主题簇</th><th>次数</th><th>原文术语</th><th>统计来源</th><th>关联页码</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`
}

function buildExportCsv(graph: GraphData) {
  const paperById = new Map(graph.papers.map(paper => [paper.doc_id, paper]))
  const lookup = new Map<string, GraphDetail>()
  graph.nodes.filter(node => node.kind === 'keyword').forEach(node => {
    node.details?.forEach(detail => lookup.set(`${node.label}|${detail.doc_id}`, detail))
  })
  const escape = (value: string) => `"${String(value ?? '').replace(/"/g, '""')}"`
  const lines = [['文献', '概念', '主题簇', '次数', '原文术语', '统计来源', '关联页码'].map(escape).join(',')]
  graph.top_keywords.forEach(row => {
    const paper = paperById.get(row.doc_id)
    row.keywords.forEach(item => {
      const detail = lookup.get(`${item.term}|${row.doc_id}`)
      const node = graph.nodes.find(entry => entry.kind === 'keyword' && entry.label === item.term)
      const forms = (detail?.terms || []).map(form => `${form.term}（${form.count}）`).join('、')
      lines.push([
        paper?.label || row.doc_id, item.term, node?.cluster_label || '', String(item.count),
        forms, paper?.source_label || '', (detail?.pages || []).join('、'),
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

  const clusters = useMemo<GraphCluster[]>(() => graph?.clusters || [], [graph])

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

  const colorOf = useCallback((node: GraphNode) => colorOfNode(node, palette), [palette])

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
    const scale = Math.max(0.16, Math.min(1.45, (width - 28) / Math.max(1, maxX - minX), (height - 28) / Math.max(1, maxY - minY)))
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
    const focusNode = focusId ? byId.get(focusId) || null : null
    const focusCluster = focusNode && focusNode.kind === 'keyword' ? focusNode.cluster : undefined
    const linked = new Set<string>()
    if (focusId) {
      linked.add(focusId)
      visibleEdges.forEach(edge => {
        if (edge.source === focusId) linked.add(edge.target)
        if (edge.target === focusId) linked.add(edge.source)
      })
      // 同一主题簇的概念一并高亮，便于看清簇的范围
      if (focusCluster !== undefined) {
        nodes.forEach(node => {
          if (node.kind === 'keyword' && node.cluster === focusCluster) linked.add(node.id)
        })
      }
    }

    visibleEdges.forEach(edge => {
      const a = byId.get(edge.source), b = byId.get(edge.target)
      if (!a || !b) return
      const [x, y] = point(a), [u, v] = point(b)
      const direct = Boolean(focusId) && (edge.source === focusId || edge.target === focusId)
      const sameClusterEdge = focusCluster !== undefined && edge.type === 'cooccurrence'
        && a.kind === 'keyword' && b.kind === 'keyword' && a.cluster === focusCluster && b.cluster === focusCluster
      const highlighted = direct || sameClusterEdge
      const baseAlpha = edge.type === 'belongs' ? 0.24 : 0.34
      context.globalAlpha = focusId ? (highlighted ? 0.86 : 0.06) : baseAlpha
      context.strokeStyle = edge.type === 'belongs' ? palette.ink : colorOf(a)
      const baseWidth = edgeWidth(edge)
      context.lineWidth = highlighted ? Math.max(2.4, baseWidth + 0.6) : baseWidth
      context.setLineDash(edge.type === 'cooccurrence' ? [4, 4] : [])
      context.beginPath(); context.moveTo(x, y); context.lineTo(u, v); context.stroke()
    })
    context.setLineDash([])

    const sorted = nodes.slice().sort((a, b) =>
      Number(a.id === focusId) - Number(b.id === focusId) || Number(a.kind === 'paper') - Number(b.kind === 'paper'))
    sorted.forEach(node => {
      const [x, y] = point(node)
      const r = Math.max(5, radiusOf(node) * scale)
      context.globalAlpha = focusId && !linked.has(node.id) ? 0.2 : 1
      context.fillStyle = colorOf(node)
      context.strokeStyle = node.id === focusId ? palette.ink : palette.paper
      context.lineWidth = node.id === focusId ? 2.8 : 1.5
      context.beginPath()
      if (node.kind === 'paper') context.roundRect(x - r, y - r, r * 2, r * 2, r * 0.25)
      else context.arc(x, y, r, 0, TAU)
      context.fill(); context.stroke()
      if (node.kind === 'paper') {
        context.font = `bold ${Math.max(11, Math.min(20, 14 * scale))}px ${palette.font}`
        context.textAlign = 'center'; context.textBaseline = 'middle'
        context.fillStyle = palette.paper
        context.fillText(node.label, x, y)
      }
    })

    // 关键词标签避让：尝试下/右/左/上及四角多个候选位置，避开节点与已放置标签
    const placed: number[][] = []
    const obstacles = nodes.map(node => {
      const [nx, ny] = point(node)
      const nr = Math.max(5, radiusOf(node) * scale)
      return [nx - nr - 2, ny - nr - 2, nr * 2 + 4, nr * 2 + 4]
    })
    const overlaps = (box: number[], list: number[][]) => list.some(other =>
      box[0] < other[0] + other[2] && box[0] + box[2] > other[0]
      && box[1] < other[1] + other[3] && box[1] + box[3] > other[1])
    const labels = nodes.filter(node => node.kind === 'keyword')
      .sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId)
        || (b.coverage ?? b.reports.length) - (a.coverage ?? a.reports.length)
        || b.count - a.count)
    labels.forEach(node => {
      const [x, y] = point(node)
      const r = Math.max(5, radiusOf(node) * scale)
      const size = Math.max(10, Math.min(15, 9.5 + r * 0.17))
      context.font = `${node.id === focusId ? 'bold ' : ''}${size}px ${palette.font}`
      const w = context.measureText(node.label).width + 7
      const h = size + 4
      const gap = 3
      const candidates = [
        [x - w / 2, y + r + gap],
        [x + r + gap, y - h / 2],
        [x - r - gap - w, y - h / 2],
        [x - w / 2, y - r - gap - h],
        [x + r * 0.72 + gap, y + r * 0.72 + gap],
        [x - r * 0.72 - gap - w, y + r * 0.72 + gap],
        [x + r * 0.72 + gap, y - r * 0.72 - gap - h],
        [x - r * 0.72 - gap - w, y - r * 0.72 - gap - h],
      ]
      const others = obstacles.filter((_, position) => nodes[position].id !== node.id)
      const chosen = candidates.find(box =>
        !overlaps(box, placed) && !overlaps(box, others))
      if (!chosen && node.id !== focusId) return
      const box = chosen || candidates[0]
      placed.push(box)
      context.globalAlpha = focusId && !linked.has(node.id) ? 0.25 : 0.94
      context.fillStyle = palette.paper
      context.fillRect(box[0], box[1], w, h)
      context.fillStyle = palette.ink
      context.textAlign = 'center'; context.textBaseline = 'top'
      context.fillText(node.label, box[0] + w / 2, box[1] + 2)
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
  const keywordNodes = (graph?.nodes || []).filter(node => node.kind === 'keyword')
  const selectedCluster = selectedNode && selectedNode.kind === 'keyword' && selectedNode.cluster !== undefined
    ? clusters.find(cluster => cluster.id === selectedNode.cluster) || null : null
  const relatedEdges = selectedNode && selectedNode.kind === 'keyword'
    ? visibleEdges.filter(edge => edge.type === 'cooccurrence'
      && (edge.source === selectedNode.id || edge.target === selectedNode.id))
    : []
  const clusterPeers = selectedNode && selectedNode.kind === 'keyword'
    ? keywordNodes.filter(node => node.id !== selectedNode.id && node.cluster === selectedNode.cluster)
      .sort((a, b) => (b.coverage ?? b.reports.length) - (a.coverage ?? a.reports.length) || b.count - a.count)
    : []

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
        onClick={() => { if (graph) download('knowledge-graph.html', buildExportHtml(graph, palette, title), 'text/html') }}>
        <Download size={15} /> HTML
      </button>
    </div>

    {error && <p role="alert" className="kg-error">{error}</p>}
    {loading && <p role="status" className="muted small">正在统计关键词…</p>}
    {!loading && !error && !graph && <p className="muted small">请选择文献后生成知识图谱。</p>}
    {(() => {
      // 后端按来源准入规则只让合格文献进入图谱；这里说明被排除的文献
      const excluded: any[] = Array.isArray((graph as any)?.scope?.excluded) ? (graph as any).scope.excluded : []
      if (!graph || !excluded.length) return null
      return <p role="status" className="small muted kg-excluded">
        已自动排除 {excluded.length} 篇待补全、题名待核验或重复的文献（
        {excluded.map((item: any) => item.title || item.doc_id).join('、')}），未带入图谱、词频与导出。
      </p>
    })()}

    {graph && <>
      <div className="kg-workspace">
        <div className="kg-stage" ref={stageRef}>
          <canvas ref={canvasRef} aria-label="可交互的主题关系图谱；也可使用上方节点选择器"
            onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} onPointerCancel={() => { dragRef.current = null }}
            onPointerLeave={() => { setHoverId('') }}
            onWheel={onWheel} />
          <div className="kg-hint">拖动节点 · 拖动空白处平移 · 滚轮缩放 · 点击高亮关联节点</div>
        </div>

        <aside className="kg-aside" aria-live="polite">
          {!selectedNode && <>
            <p className="kg-eyebrow">{title}</p>
            <h3>{graph.papers.length} 篇文献</h3>
            <p className="small muted">
              {keywordNodes.length} 个概念 · {clusters.length} 个主题簇 ·
              {' '}{graph.edges.filter(edge => edge.type === 'cooccurrence').length} 条共现连线
            </p>
            <p className="small muted">
              颜色区分主题簇，方形为文献、圆点为概念；圆点大小表示该概念覆盖的本批文献数；
              共现或共享文献越多，布局越近、连线越粗。点击节点可查看关联依据、原文术语与来源文献。
            </p>
            {clusters.length > 0 && <>
              <p className="kg-subtitle">主题簇（颜色图例）</p>
              {clusters.map(cluster => <p className="small kg-cluster-row" key={cluster.id}>
                <i className="kg-dot" style={{ background: clusterColor(cluster.id, palette) }} />
                <strong>{cluster.label}</strong>
                <span className="muted"> · {cluster.terms.length} 个概念 · 覆盖 {cluster.papers.length} 篇：{cluster.terms.slice(0, 6).join('、')}{cluster.terms.length > 6 ? ' 等' : ''}</span>
              </p>)}
            </>}
            <p className="kg-subtitle">本批文献与统计来源</p>
            {graph.papers.map(paper => <div className="kg-record" key={paper.doc_id}>
              <strong>{paper.label} · {paper.title}</strong>
              <p className="small muted">{paper.source_label} · {paper.keywords} 个高频概念</p>
            </div>)}
          </>}
          {selectedNode && selectedNode.kind === 'paper' && <>
            <p className="kg-eyebrow">文献节点（方形）</p>
            <h3>{selectedNode.title}</h3>
            <p className="small muted">{selectedNode.source}</p>
            <p className="kg-subtitle">本篇高频概念</p>
            {(graph.top_keywords.find(row => row.doc_id === selectedNode.reports[0])?.keywords || [])
              .map(item => {
                const node = keywordNodes.find(entry => entry.label === item.term)
                return <div className="kg-record" key={item.term}>
                  <strong><i className="kg-dot" style={{ background: node ? colorOf(node) : palette.edge }} />{item.term} · {item.count} 次{node?.cluster_label ? ` · ${node.cluster_label} 簇` : ''}</strong>
                </div>
              })}
          </>}
          {selectedNode && selectedNode.kind === 'keyword' && <>
            <p className="kg-eyebrow">
              <i className="kg-dot" style={{ background: colorOf(selectedNode) }} />
              概念节点 · {selectedNode.cluster_label || '主题簇'}
            </p>
            <h3>{selectedNode.label}</h3>
            <p className="small muted">
              覆盖本批 {selectedNode.coverage ?? selectedNode.reports.length} / {graph.papers.length} 篇文献 ·
              各来源合计 {selectedNode.count} 次
            </p>
            {selectedCluster && <p className="small muted">
              所属主题簇「{selectedCluster.label}」共 {selectedCluster.terms.length} 个概念：{selectedCluster.terms.join('、')}
            </p>}
            {selectedNode.kind === 'keyword' && <p className="kg-subtitle">覆盖文献与归属依据</p>}
            {(selectedNode.details || [])
              .filter(detail => !activePaper || detail.doc_id === activePaper)
              .map(detail => <div className="kg-record" key={detail.doc_id}>
                <strong>
                  {paperById.get(detail.doc_id)?.label || detail.doc_id} · {detail.count} 次
                  {detail.top_in_paper ? '（本篇高频）' : ''}
                </strong>
                <p className="small muted">{paperById.get(detail.doc_id)?.title}</p>
                <p className="small muted">统计来源：{detail.source}</p>
                <p className="small">{detail.pages.length ? `所在 PDF 页码：${detail.pages.join('、')}` : '暂无关联页码'}</p>
                <p className="small kg-forms">
                  原文术语：{(detail.terms && detail.terms.length)
                    ? detail.terms.map(form => `${form.term}（${form.count}）`).join('、')
                    : '无可回溯写法'}
                </p>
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
            <p className="kg-subtitle">关联依据（同一文本单元内共现）</p>
            {relatedEdges.length > 0
              ? relatedEdges.map(edge => {
                const otherId = edge.source === selectedNode.id ? edge.target : edge.source
                const other = graph.nodes.find(node => node.id === otherId)
                return <div className="kg-record" key={`${edge.source}-${edge.target}`}>
                  <strong>
                    <i className="kg-dot" style={{ background: other ? colorOf(other) : palette.edge }} />
                    {other?.label || '关联概念'} · 共现 {edge.weight} 个文本单元
                  </strong>
                  {(edge.per_report || []).map(item => <p className="small muted" key={item.doc_id}>
                    {paperById.get(item.doc_id)?.label || item.doc_id} · {paperById.get(item.doc_id)?.title || item.doc_id}：{item.blocks} 个文本单元
                  </p>)}
                </div>
              })
              : <p className="small muted">
                暂无达到阈值的共现连线；上方「覆盖文献与归属依据」中的出现次数、页码与原文术语即该概念的来源依据。
              </p>}
            {clusterPeers.length > 0 && <>
              <p className="kg-subtitle">同簇概念</p>
              <p className="small muted">{clusterPeers.map(node => `${node.label}（${node.coverage ?? node.reports.length} 篇）`).join('、')}</p>
            </>}
          </>}
        </aside>
      </div>

      <div className="kg-legend" aria-label="图谱图例">
        <div className="kg-legend-group">
          <span className="kg-legend-title">颜色 = 主题簇</span>
          {clusters.map(cluster => <span className="kg-legend-item" key={cluster.id}
            title={cluster.terms.join('、')}>
            <i style={{ background: clusterColor(cluster.id, palette) }} />{cluster.label}（{cluster.terms.length} 个概念）
          </span>)}
        </div>
        <div className="kg-legend-group">
          <span className="kg-legend-title">形状</span>
          <span className="kg-legend-item"><i className="is-paper" style={{ background: palette.ink }} />文献（方形）</span>
          <span className="kg-legend-item"><i className="is-concept" style={{ background: palette.series[0] }} />概念（圆形）</span>
          <span className="kg-legend-title">大小</span>
          <span>圆点越大 = 概念覆盖的本批文献数越多（覆盖 1 篇最小，5 篇及以上封顶）</span>
        </div>
        <div className="kg-legend-group">
          <span className="kg-legend-title">距离与线宽</span>
          <span>共现的文本单元越多、共享文献越多，布局越近、连线越粗</span>
          <span>实线 = 文献归属（线宽随出现次数）　虚线 = 同一文本单元共现（线宽随共现次数）</span>
        </div>
      </div>
    </>}

    {graph && <p className="kg-notice">
      {graph.notice} 每个概念最多保留 4 条较强共现边；图谱只依据本地文本统计，不展示领域影响指标。
    </p>}
  </div>
}
