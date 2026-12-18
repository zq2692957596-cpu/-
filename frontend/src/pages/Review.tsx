import { useEffect, useState } from 'react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import type { AiCitation, AiStatus } from '../types'

export default function Review() {
  const { topics, mode } = useData()
  const [markdown, setMarkdown] = useState('')
  const [busy, setBusy] = useState(false)
  const [outline, setOutline] = useState(0)
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  const [citations, setCitations] = useState<AiCitation[]>([])
  const [source, setSource] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api.aiStatus().then(status => { if (alive) setAiStatus(status) }).catch(() => { if (alive) setAiStatus(null) })
    return () => { alive = false }
  }, [])

  const generatePackage = async () => {
    setBusy(true); setError('')
    try {
      const result = await api.review()
      setMarkdown(result.markdown)
      setCitations([])
      setSource('本地规则素材包')
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '生成失败')
    } finally { setBusy(false) }
  }

  const generateReview = async () => {
    setBusy(true); setError('')
    try {
      const result = await api.aiReview('可穿戴智能纺织品的水洗耐久性')
      setMarkdown(result.markdown)
      setCitations(result.citations)
      setSource(`${result.model}，${result.prompt_tokens + result.completion_tokens} tokens`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '模型调用失败')
    } finally { setBusy(false) }
  }

  const aiReady = aiStatus?.configured === true
  const download = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob); link.download = 'K04_综述素材包.md'; link.click()
  }

  return <div className="workbench">
    <div>
      <div className="eyebrow">Writing / Review Package</div>
      <div className="row"><h1>文献综述生成</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className="primary" disabled={busy || !aiReady} onClick={generateReview}
          title={aiReady ? '由大模型依据已导入文献生成初稿' : '请先配置 DeepSeek（DEEPSEEK_API_KEY）'}>
          {busy ? '生成中…' : '生成综述初稿'}
        </button>
        <button disabled={busy} onClick={generatePackage}>生成素材包</button>
        <button disabled={!markdown} onClick={() => void navigator.clipboard.writeText(markdown)}>复制</button>
        <button disabled={!markdown} onClick={download}>下载 Markdown</button>
      </div>
      <p className="muted small">
        {aiReady
          ? `已接入 ${aiStatus?.provider}（模型 ${aiStatus?.model_high ? `${aiStatus.model_high}，默认 ${aiStatus.model}` : aiStatus?.model}）。初稿中的每条论断都带 [n] 编号，AI 结果仅供科研参考，正式引用请以原始文献为准。`
          : `请先配置 DeepSeek：缺少 ${aiStatus?.missing.join('、') || 'DEEPSEEK_API_KEY'}。请在仓库根目录 .env 填写后重启后端；文献聚类、素材包等本地功能不受影响。`}
      </p>
      {error && <div className="panel notice">{error}</div>}
      {source && <p className="chart-note">生成来源：{source}。AI 分析结果仅供科研参考，正式引用时请以原始文献为准。</p>}
      <textarea style={{ minHeight: 520, fontFamily: 'monospace' }} value={markdown} onChange={e => setMarkdown(e.target.value)}
        placeholder="尚未生成。请先导入文献并运行主题聚类，再生成综述。" />
    </div>
    <aside>
      <div className="panel">
        <h3>章节目录</h3>
        {topics.length ? topics.map((topic, index) => <button key={topic.id} style={{ display: 'block', width: '100%', marginBottom: 6, textAlign: 'left' }}
          onClick={() => setOutline(index)}>{index + 1}. {topic.label}</button>) : <p className="small muted">暂无主题。</p>}
        <button style={{ display: 'block', width: '100%', marginTop: 8 }} onClick={() => setOutline(topics.length)}>{topics.length + 1}. 候选研究线索</button>
        <button style={{ display: 'block', width: '100%', marginTop: 6 }} onClick={() => setOutline(topics.length + 1)}>{topics.length + 2}. 参考文献</button>
      </div>
      <div className="panel" style={{ marginTop: 16 }}>
        <h3>引用映射</h3>
        {citations.length ? <>
          <p className="small muted">正文中的 [n] 对应下列文献，可按编号回查原文。</p>
          {citations.map(citation => <div className="doc-line" key={citation.index}>
            <span className="doc-year">[{citation.index}]</span>
            <span className="doc-title">{citation.title}
              <span className="source-line" style={{ display: 'block' }}>
                {citation.year ?? '年份待补'}{citation.doi ? `，DOI ${citation.doi}` : '，缺少 DOI'}
              </span>
            </span>
          </div>)}
        </>
          : <p className="small muted">由大模型生成初稿后，这里列出每条编号对应的文献。</p>}
      </div>
      <div className="panel" style={{ marginTop: 16 }}>
        <h3>生成方式</h3>
        <p className="small muted">素材包是本地规则整理的原文材料，不含生成文本；综述初稿由大模型按给定文献写作，可能出现遗漏或错误，正式引用请以原始文献为准。</p>
        <p className="small muted">当前定位到大纲第 {outline + 1} 节。</p>
      </div>
    </aside>
  </div>
}
