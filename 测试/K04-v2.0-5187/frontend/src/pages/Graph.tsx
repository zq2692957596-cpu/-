import { useState } from 'react'
import { useData } from '../hooks/useData'
import KnowledgeGraph from '../components/graph/KnowledgeGraph'
import type { GraphNode } from '../types'

export default function GraphPage() {
  const { nodes, links, topics, documents, mode } = useData()
  const [selected, setSelected] = useState<GraphNode | null>(null)
  const related = selected ? links.filter(l => l.source === selected.id || l.target === selected.id).slice(0, 8) : []
  return <div>
    <div className="eyebrow">Analysis / Knowledge Graph</div>
    <div className="row"><h1>知识图谱</h1>{mode === '演示模式' && <span className="badge demo">演示图谱</span>}</div>
    <p className="muted small">节点位置由关键词共现矩阵计算并保持静态；只允许整体拖动、按钮缩放、点击节点与悬停高亮。</p>
    <KnowledgeGraph nodes={nodes} links={links} topics={topics} onSelect={setSelected} />
    <div className="panel" style={{ marginTop: 16 }}>
      <h3>关键词详情</h3>
      {selected ? <>
        <p><strong>{selected.label}</strong>　出现频率 {selected.frequency}　所属主题 {topics.find(t => t.id === selected.topic_id)?.label || '未归类'}</p>
        <p className="small">关联关键词与强度：{related.map(l => `${l.source === selected.id ? l.target : l.source}（${l.weight}）`).join('、') || '无'}</p>
        <p className="small">共现文献：{documents.filter(doc => `${doc.title}${doc.abstract}`.includes(selected.label)).length} 篇</p>
      </> : <p className="small muted">点击节点查看频率、主题、关联关键词、共现文献数量与对应文献。</p>}
    </div>
  </div>
}
