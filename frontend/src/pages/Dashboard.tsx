import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useData } from '../hooks/useData'

export default function Dashboard() {
  const { documents, topics, gaps, mode } = useData()
  const [question, setQuestion] = useState('')
  const navigate = useNavigate()
  return <div>
    <div className="hero">
      <div className="eyebrow">K04 / Textile Research AI — Academic Editorial Workspace</div>
      <h1>让文献综述，更接近研究空白。</h1>
      <p className="muted">从分散的科研文献中理解知识结构，发现研究联系，探索尚待验证的研究方向。</p>
      <div className="row">
        <input style={{ maxWidth: 620 }} placeholder="输入研究问题，例如：可穿戴智能纺织品的水洗耐久性如何提升？"
          value={question} onChange={e => setQuestion(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') navigate(`/search?q=${encodeURIComponent(question)}`) }} />
        <button className="primary" onClick={() => navigate(`/search?q=${encodeURIComponent(question)}`)}>开始检索</button>
      </div>
    </div>
    <div className="workbench">
      <div>
        <section className="panel" style={{ marginBottom: 22 }}>
          <div className="eyebrow">Research Space</div>
          <h2>当前研究方向</h2>
          <p>可穿戴智能纺织品（Wearable Smart Textiles）。系统架构支持扩展至其他纺织研究领域。</p>
          <div className="row"><span className="badge">当前模式：{mode}</span><span className="badge">统一数据源</span></div>
        </section>
        <section style={{ marginBottom: 22 }}>
          <h2>研究主题概览</h2>
          {topics.length ? <div className="grid-2">{topics.slice(0, 4).map(topic => <div key={topic.id} className="panel">
            <h3>{topic.label}</h3><p className="muted small">{topic.count} 篇文献 · {topic.keywords.slice(0, 4).join(' / ')}</p>
          </div>)}</div> : <div className="empty">尚未生成主题。请导入文献后运行主题聚类。</div>}
        </section>
        <section>
          <h2>潜在研究空白摘要</h2>
          {gaps.length ? gaps.slice(0, 3).map(gap => <p key={gap.id}><strong>{gap.question}</strong><br /><span className="muted small">{gap.type} · 匹配 {gap.match_count} 次 · {gap.status}</span></p>)
            : <div className="empty">尚未生成候选研究线索。</div>}
          <Link to="/gaps">查看全部候选线索 →</Link>
        </section>
      </div>
      <aside>
        <div className="panel" style={{ marginBottom: 18 }}>
          <h3>最近研究活动</h3>
          <p className="small muted">{documents.length} 篇文献已导入；{topics.length} 个主题；{gaps.length} 条候选线索。</p>
        </div>
        <div className="panel" style={{ marginBottom: 18 }}>
          <h3>文献发表趋势摘要</h3>
          <p className="small muted">趋势由实际导入文献的年份统计生成，未导入时显示空状态。</p>
          <Link to="/trends" className="small">查看趋势图 →</Link>
        </div>
        <div className="panel">
          <h3>最新导入文献</h3>
          {documents.slice(0, 5).map(doc => <p key={doc.id} className="small"><Link to={`/library?doc=${doc.id}`}>{doc.title}</Link></p>)}
          {!documents.length && <p className="small muted">暂无文献。</p>}
        </div>
      </aside>
    </div>
  </div>
}
