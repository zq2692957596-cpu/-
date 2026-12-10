import { useState } from 'react'
import { useData } from '../hooks/useData'
import type { Document } from '../types'

export default function Library() {
  const { documents } = useData()
  const [filter, setFilter] = useState('')
  const [detail, setDetail] = useState<Document | null>(null)
  const rows = documents.filter(doc => `${doc.title} ${doc.doi} ${doc.keywords.join(' ')}`.toLowerCase().includes(filter.toLowerCase()))
  const exportCsv = () => {
    const header = 'title,abstract,year,doi\n'
    const body = documents.map(doc => [doc.title, doc.abstract, doc.year || '', doc.doi]
      .map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n')
    const blob = new Blob(['\ufeff' + header + body], { type: 'text/csv;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob); link.download = '文献管理导出.csv'; link.click()
  }
  return <div className="workbench">
    <div>
      <div className="eyebrow">Research Space / Library</div>
      <h1>文献管理</h1>
      <div className="row" style={{ marginBottom: 14 }}>
        <input style={{ maxWidth: 320 }} placeholder="搜索题名、DOI、关键词" value={filter} onChange={e => setFilter(e.target.value)} />
        <button onClick={exportCsv}>导出 CSV</button>
      </div>
      {rows.length ? <table>
        <thead><tr><th>题名</th><th>年份</th><th>来源</th><th>字段状态</th><th></th></tr></thead>
        <tbody>{rows.map(doc => <tr key={doc.id}>
          <td>{doc.title}</td><td>{doc.year || '—'}</td><td>{doc.source}</td>
          <td>{doc.missing_fields.length ? <span className="badge">待补录：{doc.missing_fields.slice(0, 2).join('、')}</span> : <span className="badge ok">完整</span>}</td>
          <td><button onClick={() => setDetail(doc)}>详情</button></td>
        </tr>)}</tbody>
      </table> : <div className="empty">暂无文献。请在「智能文献检索」页导入 CSV/PDF。</div>}
    </div>
    <aside><div className="panel">
      <h3>文献详情与笔记</h3>
      {detail ? <>
        <h4>{detail.title}</h4>
        <p className="small">{detail.authors.join(', ') || '作者未提及'} · {detail.year || '年份未提及'}</p>
        <p className="small">{detail.abstract || '摘要未提及'}</p>
        <div>{detail.keywords.map(kw => <span className="kw" key={kw}>{kw}</span>)}</div>
        <textarea placeholder="研究笔记（本地演示，不上传）" />
      </> : <p className="small muted">选择一篇文献查看详情。</p>}
    </div></aside>
  </div>
}
