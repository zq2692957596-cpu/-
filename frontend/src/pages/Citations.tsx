import { useData } from '../hooks/useData'

/** 引用来源信息：只区分客观可判定情况，不声称来源已经过外部核验。 */
function doiState(doi: string): { label: string; tone: string } {
  if (doi && doi.trim()) return { label: 'DOI 已提供', tone: '' }
  return { label: 'DOI 缺失', tone: 'warn' }
}

export default function Citations() {
  const { documents } = useData()
  return <div>
    <div className="eyebrow">Writing / References</div>
    <h1>引用管理</h1>
    <p className="muted small">
      下表为题录中已有的来源信息，有 DOI 不等于引用正确；正式引用请以原始文献为准。
    </p>
    {documents.length ? <table>
      <thead><tr><th>引用</th><th>作者</th><th>年份</th><th>期刊</th><th>DOI</th><th>来源信息</th></tr></thead>
      <tbody>{documents.map((doc, index) => {
        const state = doiState(doc.doi || '')
        return <tr key={doc.id}>
          <td>[{index + 1}] {doc.title}</td>
          <td>{doc.authors.join(', ') || '未提及'}</td>
          <td>{doc.year || '未提及'}</td>
          <td>{doc.journal || '未提及'}</td>
          <td>{doc.doi || '缺失'}</td>
          <td><span className={`badge${state.tone ? ` ${state.tone}` : ''}`}>{state.label}</span>
            <span className="small muted" style={{ marginLeft: 6 }}>来源未验证</span></td>
        </tr>
      })}</tbody>
    </table> : <div className="empty">暂无引用。请先导入文献。</div>}
    <div className="panel" style={{ marginTop: 16 }}>
      <h3>来源信息说明</h3>
      <p className="small">
        DOI、作者、标题、年份、期刊与引用格式需对照原文确认；本页提供题录比对与原文证据定位。
      </p>
      <p className="small muted">以上为题录与证据定位信息，引用请以原始文献为准。</p>
    </div>
  </div>
}
