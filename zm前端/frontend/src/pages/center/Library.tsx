// 一级导航三 · 二级1：历史文献库
// 需求：按研究主题查看；查看不同主题下曾导入的文献；来源/导入时间/解析与分析状态；重新选择历史文献开展新研究。
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useData } from '@/hooks/useData'
import { useResearchTask } from '@/hooks/useResearchTask'
import { StatusTag } from '@/components/common/StatusTag'
import type { Paper } from '@/types'

export function Library() {
  const navigate = useNavigate()
  const { documents } = useData()
  const { startTask } = useResearchTask()
  const [topic, setTopic] = useState('all')
  const [q, setQ] = useState('')

  const topics = useMemo(() => {
    const m = new Map<string, string>()
    documents.forEach((p) => { if (p.topic_id) m.set(p.topic_id, p.topic_id) })
    return Array.from(m.keys())
  }, [documents])

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    return documents.filter((p) => {
      if (topic !== 'all' && p.topic_id !== topic) return false
      if (kw && !((p.title || '').toLowerCase().includes(kw) || (p.doi || '').toLowerCase().includes(kw))) return false
      return true
    })
  }, [documents, topic, q])

  const restart = (p: Paper) => {
    startTask(p.title, 'title', `restart-${p.id}`)
    navigate('/analysis/corpus')
  }

  return (
    <div>
      <div className="page-head">
        <div><h2>历史文献库</h2><p>查看历史操作中导入的所有文献（不限当前主题），按主题、来源、解析与分析状态筛选，并可重新选择开展新研究。</p></div>
        <StatusTag feature="library" />
      </div>

      <div className="paper">
        <div className="row">
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label>研究主题</label>
            <select className="select" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="all">全部主题</option>
              {topics.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label>标题 / DOI 搜索</label>
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="筛选历史文献" />
          </div>
        </div>
      </div>

      <div className="table-scroll">
        <table>
          <thead><tr><th>编号</th><th>标题</th><th>主题</th><th>来源</th><th>导入时间</th><th>解析状态</th><th>分析状态</th><th>操作</th></tr></thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td>{p.label || p.id}</td>
                <td className="wrap">{p.title}</td>
                <td>{p.topic_id || '—'}</td>
                <td>{p.source || '—'}</td>
                <td>{p.created_at ? new Date(p.created_at).toLocaleDateString('zh-CN') : '—'}</td>
                <td><span className={`tag ${p.parse_status === '成功' ? 'tag-real' : 'tag-pending'}`}>{p.parse_status || '未解析'}</span></td>
                <td><span className={`tag ${p.ai_status === '已完成' ? 'tag-real' : 'tag-demo'}`}>{p.ai_status || '未分析'}</span></td>
                <td><button className="btn small primary" onClick={() => restart(p)}>重新研究</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length === 0 && <div className="empty">暂无历史文献。可在首页检索/上传文献后入库。</div>}
    </div>
  )
}
