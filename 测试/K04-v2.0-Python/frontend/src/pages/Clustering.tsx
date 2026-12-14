import { useState } from 'react'
import { useData } from '../hooks/useData'
import TopicChart from '../components/charts/TopicChart'

export default function Clustering() {
  const { topics, documents, runCluster, loading, mode } = useData()
  const [selected, setSelected] = useState<string | null>(null)
  const [n, setN] = useState(8)
  const topic = topics.find(t => t.id === selected)
  const docs = topic ? documents.filter(doc => topic.representative_docs.includes(doc.id)) : []
  return <div className="workbench">
    <div>
      <div className="eyebrow">Analysis / Topic Clustering</div>
      <h1>文献主题聚类</h1>
      <div className="row" style={{ marginBottom: 16 }}>
        <span className="small">目标主题数</span>
        <input type="number" min={2} max={12} value={n} onChange={e => setN(Number(e.target.value))} style={{ width: 80 }} />
        <button className="primary" disabled={loading} onClick={() => void runCluster(n)}>运行主题聚类</button>
        {mode === '演示模式' && <span className="badge demo">演示数据</span>}
      </div>
      <p className="muted small">当前使用本地可复现的 TF-IDF + KMeans 聚类；BERTopic 算法接入后替换实现，主题数量不强求固定。</p>
      <TopicChart topics={topics} selected={selected} onSelect={setSelected} />
    </div>
    <aside>
      <div className="panel">
        <h3>主题详情</h3>
        {topic ? <>
          <h4>{topic.label}</h4>
          <p className="small">{topic.count} 篇文献</p>
          <div>{topic.keywords.map(kw => <span className="kw" key={kw}>{kw}</span>)}</div>
          <h4 style={{ marginTop: 14 }}>代表文献</h4>
          {docs.map(doc => <p key={doc.id} className="small">{doc.title}</p>)}
          {topic.outlier_docs.length > 0 && <p className="small muted">离群文献：{topic.outlier_docs.length} 篇</p>}
          <p className="small muted">趋势：{topic.trend.length ? topic.trend.map(t => `${t.year}年 ${t.count}篇`).join('；') : '无年份数据'}</p>
        </> : <p className="small muted">点击左侧主题查看文献数量、关键词、代表文献与趋势。</p>}
      </div>
    </aside>
  </div>
}
