import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import type { AiCitation, AiStatus, Paper } from '../types'

const TABS = [
  { id: 'materials', label: '综述素材整理' },
  { id: 'export', label: '素材导出' },
  { id: 'cards', label: '知识卡片' },
  { id: 'package', label: '阶段性素材包' },
] as const

type TabId = typeof TABS[number]['id']

export default function Knowledge() {
  const { topics, gaps, mode } = useData()
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') || 'materials'
  const tab: TabId = TABS.some(item => item.id === requested) ? requested as TabId : 'materials'
  const [papers, setPapers] = useState<Paper[]>([])
  const [query, setQuery] = useState('')
  const [topicFilter, setTopicFilter] = useState('')
  const [markdown, setMarkdown] = useState('')
  const [citations, setCitations] = useState<AiCitation[]>([])
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  const [question, setQuestion] = useState('可穿戴智能纺织品的水洗耐久性')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [source, setSource] = useState('')

  useEffect(() => {
    let alive = true
    api.papers({ page: 1, page_size: 200 })
      .then(result => { if (alive) setPapers(result.items) })
      .catch(() => { if (alive) setPapers([]) })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    api.aiStatus()
      .then(status => { if (alive) setAiStatus(status) })
      .catch(() => { if (alive) setAiStatus(null) })
    return () => { alive = false }
  }, [])

  const visible = useMemo(() => papers.filter(paper => {
    const text = [paper.title, paper.abstract, paper.journal, paper.doi, ...paper.keywords].join(' ').toLowerCase()
    return (!query.trim() || text.includes(query.trim().toLowerCase())) &&
      (!topicFilter || paper.topic_id === topicFilter)
  }), [papers, query, topicFilter])

  const selectTab = (id: TabId) => {
    setParams({ tab: id })
    setMarkdown(''); setCitations([]); setSource(''); setError('')
  }

  const download = (filename: string) => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = filename; link.click()
    URL.revokeObjectURL(url)
  }

  const localPackage = async () => {
    setBusy(true); setError('')
    try {
      const result = await api.review()
      setMarkdown(result.markdown); setCitations([]); setSource('本地规则素材包')
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '素材包生成失败')
    } finally { setBusy(false) }
  }

  const stagePackage = async () => {
    setBusy(true); setError('')
    try {
      const result = await api.aiReview(question)
      setMarkdown(result.markdown); setCitations(result.citations)
      setSource(`${result.model}，${result.prompt_tokens + result.completion_tokens} tokens`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '阶段性素材包生成失败')
    } finally { setBusy(false) }
  }

  const field = (paper: Paper, name: 'methods' | 'materials' | 'results') =>
    (name === 'methods' ? paper.methods : name === 'materials' ? paper.materials : paper.results) ||
    paper.ai_result?.fields?.[name] || '摘要未提供'

  return <div>
    <div className="eyebrow">Research / Knowledge</div>
    <div className="row"><h1>科研知识库</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
    <p className="muted small">把文献库中的题录、解析字段、主题与候选线索整理成可复用的研究素材；所有 AI 生成内容只走已配置的 DeepSeek，正式引用请以原始文献为准。</p>
    <div className="row" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
      {TABS.map(item => <button key={item.id}
        className={tab === item.id ? 'primary' : ''}
        aria-current={tab === item.id ? 'page' : undefined}
        onClick={() => selectTab(item.id)}>{item.label}</button>)}
    </div>

    {tab === 'materials' && <div className="workbench">
      <div>
        <div className="panel" style={{ marginBottom: 12 }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input placeholder="搜索标题、摘要、关键词、DOI" value={query} onChange={e => setQuery(e.target.value)} style={{ maxWidth: 320 }} />
            <select value={topicFilter} onChange={e => setTopicFilter(e.target.value)}>
              <option value="">全部主题</option>
              {topics.map(topic => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
            </select>
            <span className="small muted">{visible.length} / {papers.length} 篇</span>
          </div>
        </div>
        {visible.length ? visible.map(paper => <div className="panel" key={paper.id} style={{ marginBottom: 12 }}>
          <div className="row"><strong>{paper.title}</strong><span className="spacer" /><span className="badge">{paper.parse_status || '未解析'}</span></div>
          <p className="small muted">{paper.label || (paper.seq ? `P${String(paper.seq).padStart(3, '0')}` : '未编号')} · {paper.year || '年份未知'} · {paper.journal || '期刊未知'}{paper.doi ? ` · DOI ${paper.doi}` : ''}</p>
          <p className="small"><strong>摘要</strong>：{paper.abstract || '摘要未提供'}</p>
          <p className="small"><strong>材料</strong>：{field(paper, 'materials')}</p>
          <p className="small"><strong>方法</strong>：{field(paper, 'methods')}</p>
          <p className="small"><strong>结果</strong>：{field(paper, 'results')}</p>
          <div className="row"><Link className="small" to={`/papers/manage?doc=${paper.id}`}>打开原文与编辑</Link></div>
        </div>) : <div className="empty">没有匹配的素材。先调整筛选，或到文献导入添加文献。</div>}
      </div>
      <aside>
        <div className="panel">
          <h3>主题与线索</h3>
          <p className="small muted">当前共 {topics.length} 个主题、{gaps.length} 条候选线索。整理内容只来自已入库文献，不会补造结论。</p>
          {topics.map(topic => <p key={topic.id} className="small"><strong>{topic.label}</strong> · {topic.count} 篇</p>)}
          <Link className="small" to="/review">前往文献综述生成</Link>
        </div>
      </aside>
    </div>}

    {tab === 'export' && <div className="workbench">
      <div>
        <div className="panel">
          <h3>素材导出</h3>
          <p className="small muted">按本地规则把题录、主题与候选线索整理为 Markdown 素材包，不调用大模型、不生成结论。</p>
          <div className="row" style={{ marginBottom: 10 }}>
            <button className="primary" disabled={busy || papers.length === 0} onClick={() => void localPackage()}>
              {busy ? '整理中…' : '生成素材包'}
            </button>
            <button disabled={!markdown} onClick={() => void navigator.clipboard.writeText(markdown)}>复制</button>
            <button disabled={!markdown} onClick={() => download('K04_综述素材.md')}>下载 Markdown</button>
          </div>
          {error && <p className="small" style={{ color: 'var(--danger)' }}>{error}</p>}
          {source && <p className="chart-note">生成来源：{source}。AI 分析结果仅供科研参考，正式引用时请以原始文献为准。</p>}
          <textarea style={{ minHeight: 460, fontFamily: 'monospace' }} value={markdown}
            onChange={e => setMarkdown(e.target.value)} placeholder="尚未生成素材包。" />
        </div>
      </div>
      <aside><div className="panel">
        <h3>导出范围</h3>
        <p className="small">文献 {papers.length} 篇</p>
        <p className="small">主题 {topics.length} 个</p>
        <p className="small">候选线索 {gaps.length} 条</p>
        <p className="small muted">导出文件仅供人工写作参考；引用请回到原文核对。</p>
      </div></aside>
    </div>}

    {tab === 'cards' && <div>
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <input placeholder="筛选知识卡片" value={query} onChange={e => setQuery(e.target.value)} style={{ maxWidth: 320 }} />
          <select value={topicFilter} onChange={e => setTopicFilter(e.target.value)}>
            <option value="">全部主题</option>
            {topics.map(topic => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
          </select>
          <span className="small muted">{visible.length} 张卡片</span>
        </div>
      </div>
      {visible.length ? <div className="paper-cards">{visible.map(paper => <div className="paper-card" key={paper.id}>
        <div className="paper-card-main">
          <div className="row"><strong className="small">{paper.title}</strong><span className="spacer" /><span className="badge">{paper.ai_status || '未分析'}</span></div>
          <p className="small muted">{paper.year || '年份未知'} · {paper.journal || '期刊未知'}{paper.doi ? ` · DOI ${paper.doi}` : ''}</p>
          <p className="small">{paper.abstract || '摘要未提供'}</p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {topics.filter(topic => topic.id === paper.topic_id).map(topic => <span className="kw" key={topic.id}>{topic.label}</span>)}
            {paper.keywords.slice(0, 4).map(keyword => <span className="kw" key={keyword}>{keyword}</span>)}
          </div>
          <p className="small"><Link to={`/papers/manage?doc=${paper.id}`}>查看文献详情</Link></p>
        </div>
      </div>)}</div> : <div className="empty">还没有可生成的知识卡片。</div>}
    </div>}

    {tab === 'package' && <div className="workbench">
      <div>
        <div className="panel">
          <h3>阶段性素材包</h3>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input value={question} onChange={e => setQuestion(e.target.value)} placeholder="填写本阶段研究问题" style={{ maxWidth: 420 }} />
            <button className="primary" disabled={busy || papers.length === 0 || aiStatus?.configured !== true}
              title={aiStatus?.configured ? '由 DeepSeek 依据已导入文献生成阶段性初稿' : '请先配置 DeepSeek（DEEPSEEK_API_KEY）'}
              onClick={() => void stagePackage()}>{busy ? '生成中…' : '生成阶段性素材包'}</button>
            <button disabled={!markdown} onClick={() => void navigator.clipboard.writeText(markdown)}>复制</button>
            <button disabled={!markdown} onClick={() => download('K04_阶段性素材包.md')}>下载 Markdown</button>
          </div>
          <p className="muted small">
            {aiStatus?.configured
              ? `已接入 DeepSeek（${aiStatus.model_high || aiStatus.model}）。初稿中的 [n] 对应下方文献，AI 结果仅供科研参考，正式引用请以原始文献为准。`
              : `请先配置 DeepSeek：缺少 ${aiStatus?.missing.join('、') || 'DEEPSEEK_API_KEY'}。本地素材导出仍可使用。`}
          </p>
          {error && <p className="small" style={{ color: 'var(--danger)' }}>{error}</p>}
          {source && <p className="chart-note">生成来源：{source}。AI 分析结果仅供科研参考，正式引用时请以原始文献为准。</p>}
          <textarea style={{ minHeight: 460, fontFamily: 'monospace' }} value={markdown}
            onChange={e => setMarkdown(e.target.value)} placeholder="尚未生成阶段性素材包。" />
        </div>
      </div>
      <aside>
        <div className="panel">
          <h3>引用映射</h3>
          {citations.length ? citations.map(citation => <div className="doc-line" key={citation.index}>
            <span className="doc-year">[{citation.index}]</span>
            <div><strong className="small">{citation.title}</strong>
              <span className="source-line" style={{ display: 'block' }}>{citation.year ?? '年份待补'}{citation.doi ? `，DOI ${citation.doi}` : ''}</span>
              <Link className="small" to={`/papers/manage?doc=${citation.doc_id}`}>回查原文</Link>
            </div>
          </div>) : <p className="small muted">生成后显示本阶段初稿的编号来源。</p>}
        </div>
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>阶段边界</h3>
          <p className="small muted">阶段性素材包只覆盖当前文献库与候选线索；新增文献后请重新生成。</p>
        </div>
      </aside>
    </div>}
  </div>
}
