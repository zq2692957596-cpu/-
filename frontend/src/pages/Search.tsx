import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useData } from '../hooks/useData'
import type { Document } from '../types'

export default function Search() {
  const { documents, mode, loadDemo, importFiles, loading } = useData()
  const [params] = useSearchParams()
  const [query, setQuery] = useState(params.get('q') || '')
  const [yearFrom, setYearFrom] = useState('')
  const [doi, setDoi] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState('')
  const [detail, setDetail] = useState<Document | null>(null)

  const results = useMemo(() => documents.filter(doc => {
    const text = `${doc.title} ${doc.abstract} ${doc.keywords.join(' ')}`.toLowerCase()
    return (!query || text.includes(query.toLowerCase()))
      && (!yearFrom || (doc.year || 0) >= Number(yearFrom))
      && (!doi || doc.doi.toLowerCase().includes(doi.toLowerCase()))
  }), [documents, query, yearFrom, doi])

  return <div className="workbench">
    <div>
      <div className="eyebrow">Research Space / Literature Search</div>
      <h1>智能文献检索</h1>
      <div className="row" style={{ marginBottom: 16 }}>
        <input style={{ flex: 1 }} placeholder="自然语言研究问题或关键词" value={query} onChange={e => setQuery(e.target.value)} />
        <input style={{ width: 100 }} placeholder="起始年份" value={yearFrom} onChange={e => setYearFrom(e.target.value)} />
        <input style={{ width: 180 }} placeholder="DOI" value={doi} onChange={e => setDoi(e.target.value)} />
      </div>
      <div className="row" style={{ marginBottom: 16 }}>
        <button className="primary" onClick={() => setQuery(query)}>检索本地文献集</button>
        <button onClick={() => void loadDemo()}>加载演示数据</button>
        <label className="badge">导入 CSV / PDF：<input type="file" multiple accept=".csv,.pdf"
          onChange={async e => { if (e.target.files) { const errors = await importFiles(e.target.files); setMessage(errors.length ? errors.join('；') : '导入完成') } }} /></label>
      </div>
      {mode === '演示模式' && <div className="badge demo" style={{ marginBottom: 12 }}>演示数据 · 非真实检索结果</div>}
      {loading && <p className="muted">处理中…</p>}
      {message && <p className="muted">{message}</p>}
      {results.length ? <table>
        <thead><tr><th>加入集合</th><th>题名</th><th>年份</th><th>期刊</th><th>DOI</th><th>详情</th></tr></thead>
        <tbody>{results.map(doc => <tr key={doc.id}>
          <td><input type="checkbox" checked={selected.has(doc.id)} onChange={() => setSelected(prev => {
            const next = new Set(prev); next.has(doc.id) ? next.delete(doc.id) : next.add(doc.id); return next
          })} /></td>
          <td>{doc.title}</td><td>{doc.year || '—'}</td><td>{doc.journal || '—'}</td><td>{doc.doi || '—'}</td>
          <td><button onClick={() => setDetail(doc)}>查看</button></td>
        </tr>)}</tbody>
      </table> : <div className="empty">当前文献集中无匹配结果。可导入 CSV/PDF，或加载演示数据。</div>}
      <p className="small muted">已选 {selected.size} 篇加入分析集合。本页只用库内文献；真实在线检索请用「在线文献检索」（OpenAlex / Crossref），Semantic Scholar 未接入。</p>
    </div>
    <aside>
      <div className="panel">
        <h3>文献详情</h3>
        {detail ? <>
          <h4>{detail.title}</h4>
          <p className="small">作者：{detail.authors.join(', ') || '未提及'}　年份：{detail.year || '未提及'}</p>
          <p className="small">期刊：{detail.journal || '未提及'}　DOI：{detail.doi || '未提及'}</p>
          <p className="small">{detail.abstract || '无摘要'}</p>
          <div>{detail.keywords.map(kw => <span className="kw" key={kw}>{kw}</span>)}</div>
          {detail.missing_fields.length > 0 && <p className="small">缺失字段：{detail.missing_fields.join('、')}</p>}
        </> : <p className="small muted">点击列表中的「查看」显示摘要、关键词与缺失字段。</p>}
      </div>
    </aside>
  </div>
}
