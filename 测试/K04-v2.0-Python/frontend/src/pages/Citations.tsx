import { useData } from '../hooks/useData'

export default function Citations() {
  const { documents } = useData()
  return <div>
    <div className="eyebrow">Writing / Citation Verification</div>
    <h1>引用核验</h1>
    <p className="muted small">以下状态仅为占位。系统尚未调用 Crossref 或 DOI 来源核验服务，不会显示核验成功。</p>
    {documents.length ? <table>
      <thead><tr><th>引用</th><th>作者</th><th>年份</th><th>期刊</th><th>DOI</th><th>核验状态</th></tr></thead>
      <tbody>{documents.map((doc, index) => <tr key={doc.id}>
        <td>[{index + 1}] {doc.title}</td>
        <td>{doc.authors.join(', ') || '未提及'}</td>
        <td>{doc.year || '未提及'}</td>
        <td>{doc.journal || '未提及'}</td>
        <td>{doc.doi || '未提及'}</td>
        <td><span className="badge">待核验</span></td>
      </tr>)}</tbody>
    </table> : <div className="empty">暂无引用。请先导入文献。</div>}
    <div className="panel" style={{ marginTop: 16 }}>
      <h3>预留核验项</h3>
      <p className="small">DOI 有效性、作者一致性、标题一致性、发表年份、期刊信息、引用格式、引用来源、引用内容与原文一致性。</p>
      <p className="small muted">当前未实际调用来源核验服务；如需接入 Crossref，请提供接口配置。</p>
    </div>
  </div>
}
