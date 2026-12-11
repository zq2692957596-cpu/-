import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useData } from '../hooks/useData'

export default function Dashboard() {
  const { documents, topics, gaps, mode } = useData()
  const [question, setQuestion] = useState('')
  const navigate = useNavigate()

  const pending = gaps.filter(gap => gap.status === '待核验').length
  const verified = gaps.length - pending
  const incomplete = documents.filter(doc => doc.missing_fields.length > 0).length
  const maxCount = Math.max(1, ...topics.map(topic => topic.count))

  const startSearch = () => {
    const query = question.trim()
    navigate(query ? `/papers/manage?q=${encodeURIComponent(query)}` : '/papers/manage')
  }

  return <div>
    <section className="draft">
      <div>
        <p className="eyebrow">当前研究方向</p>
        <h1>可穿戴智能纺织品的水洗耐久性</h1>
        <p className="muted">文献主题、共现结构与尚未验证的问题汇总在这里。每条线索都指回原文，核验后才写入综述。</p>
        <form className="ask" onSubmit={event => { event.preventDefault(); startSearch() }}>
          <input aria-label="研究问题" placeholder="输入研究问题，例如：水洗 20 次后导电纱线的电阻漂移有多大"
            value={question} onChange={event => setQuestion(event.target.value)} />
          <button className="primary" type="submit">检索文献</button>
        </form>
      </div>
      <div className="draft-stats">
        <div className="stat">
          <span className="stat-label">已导入文献</span>
          <span className="stat-value">{documents.length}</span>
          <span className="threads" aria-hidden>{Array.from({ length: Math.min(documents.length, 12) }).map((_, index) => <i key={index} />)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">主题</span>
          <span className="stat-value">{topics.length}</span>
          <span className="threads" aria-hidden>{Array.from({ length: Math.min(topics.length, 6) }).map((_, index) => <i key={index} />)}</span>
        </div>
        <div className={`stat ${pending ? 'is-pending' : ''}`}>
          <span className="stat-label">待核验线索</span>
          <span className="stat-value">{pending}</span>
          <span className="threads" aria-hidden>{Array.from({ length: Math.min(pending, 12) }).map((_, index) => <i key={index} />)}</span>
        </div>
      </div>
    </section>

    <div className="workbench">
      <div>
        <section className="section">
          <div className="section-head">
            <h2>主题密度</h2>
            <span className="small muted">{topics.length} 个主题，按文献数排列</span>
            <span className="spacer" />
            <Link className="small" to="/clustering">查看聚类结果</Link>
          </div>
          {topics.length ? <div className="weave">
            {topics.slice(0, 6).map(topic => <Link key={topic.id} to="/clustering" className="weave-row"
              style={{ '--share': `${Math.max(8, (topic.count / maxCount) * 100)}%` } as CSSProperties}>
              <span className="weave-name">{topic.label}</span>
              <span className="weave-band" aria-hidden>
                {Array.from({ length: Math.min(topic.count, 12) }).map((_, index) =>
                  <i key={index} style={{ '--i': index } as CSSProperties} />)}
              </span>
              <span className="weave-count">{topic.count} 篇</span>
            </Link>)}
          </div>
          : <div className="empty">还没有主题。先在文献管理导入文献，再运行主题聚类。</div>}
        </section>

        <section className="section">
          <div className="section-head">
            <h2>待核验的研究空白</h2>
            <span className="small muted">{pending} 条等待人工核验</span>
            <span className="spacer" />
            <Link className="small" to="/gaps">查看全部 {gaps.length} 条</Link>
          </div>
          {gaps.length ? gaps.slice(0, 3).map(gap => {
            const quote = gap.evidence_sentence.trim()
            const echo = quote.length > 0 &&
              gap.question.replace(/[?？]\s*$/, '').trim() === quote.replace(/[。.;；]\s*$/, '').trim()
            return <article className="gap-line" key={gap.id}>
              <h3 className="gap-q">{gap.question}</h3>
              {quote && !echo && <p className="evidence">{quote}</p>}
              <p className="source-line">来源：{gap.source_title || '未标注'}，匹配 {gap.match_count} 处，<span className="status">{gap.status}</span></p>
            </article>
          })
            : <div className="empty">还没有候选线索。导入文献后运行研究空白分析，每条线索都会附上原文出处。</div>}
        </section>
      </div>

      <aside>
        <section className="section">
          <div className="section-head"><h2>核验进度</h2></div>
          {gaps.length ? <>
            <div className="meter" aria-hidden>
              <span className="meter-ok" style={{ width: `${(verified / gaps.length) * 100}%` }} />
            </div>
            <p className="small muted">已核验 {verified} 条，待核验 {pending} 条。当前为{mode}。</p>
          </> : <p className="small muted">尚无候选线索，核验进度为空。</p>}
        </section>

        <section className="section">
          <div className="section-head"><h2>文献完整性</h2></div>
          <p className="small">{documents.length
            ? `${incomplete} 篇缺少 DOI、年份或作者。引用前需要补全，否则核验无法定位原文。`
            : '文献库为空，先导入 PDF 或从 OpenAlex 检索。'}</p>
          <Link className="small" to="/papers/manage">打开文献库</Link>
        </section>

        <section className="section">
          <div className="section-head"><h2>最新导入</h2></div>
          {documents.length ? documents.slice(0, 5).map(doc => <div className="doc-line" key={doc.id}>
            <span className="doc-year">{doc.year ?? '待补'}</span>
            <Link className="doc-title" to={`/papers/manage?doc=${doc.id}`}>{doc.title}</Link>
          </div>) : <div className="empty">导入第一篇文献后会显示在这里。</div>}
        </section>
      </aside>
    </div>
  </div>
}
