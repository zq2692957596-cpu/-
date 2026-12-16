import { useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FileUp, FolderSearch, FlaskConical, BookOpen, ArrowRight, AlertTriangle } from 'lucide-react'
import { LiteratureSearchPanel } from '@/components/search/LiteratureSearchPanel'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useData } from '@/hooks/useData'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { FLOW_STAGES } from '@/hooks/useResearchTask'

export function Home() {
  const navigate = useNavigate()
  const { task, hasActiveTask, reset } = useResearchTask()
  const { documents } = useData()
  const { online } = useBackend()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadMsg, setUploadMsg] = useState('')

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter((f) => f.name.toLowerCase().endsWith('.pdf'))
    if (!files.length) { setUploadMsg('请选择 PDF 文件'); return }
    setUploading(true); setUploadMsg('')
    try {
      const res = await api.uploadPapers(files)
      setUploadMsg(`处理完成：新建 ${res.created}，重复 ${res.duplicates}`)
      navigate('/analysis/corpus')
    } catch (err) {
      setUploadMsg(`上传失败：${err instanceof Error ? err.message : '未知错误'}${online ? '' : '（后端未连接）'}`)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const stageIdx = FLOW_STAGES.findIndex((s) => s.key === task.stage)
  const next = FLOW_STAGES[Math.min(stageIdx + 1, FLOW_STAGES.length - 1)]

  return (
    <div className="home">
      <section className="paper hero">
        <h1>今天想研究什么？</h1>
        <p>确定研究主题，直接检索文献或上传已有 PDF，立即进入分析流程。无需先进入文献库。</p>
      </section>

      <section className="paper">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 8 }}><FolderSearch size={17} /> 文献检索（新建研究任务）</strong>
          <button className="btn" onClick={() => fileRef.current?.click()} disabled={uploading}>
            <FileUp size={15} /> {uploading ? '上传中…' : '上传 PDF'}
          </button>
          <input ref={fileRef} type="file" accept=".pdf" multiple hidden onChange={(e) => void upload(e)} />
        </div>
        {uploadMsg && <div className="notice" style={{ marginBottom: 8 }}>{uploadMsg}</div>}
        <LiteratureSearchPanel mode="home" />
      </section>

      <section className="paper">
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div><h2 style={{ fontSize: 16 }}>当前研究任务</h2><p>中断后可从这里继续，文献与分析结果保持关联。</p></div>
        </div>
        {hasActiveTask ? (
          <div className="stack">
            <div className="result-card">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>{task.topic}</strong>
                <button className="btn small" onClick={reset}>结束任务</button>
              </div>
              <p className="small muted" style={{ margin: '8px 0' }}>
                当前阶段：{FLOW_STAGES.find((s) => s.key === task.stage)?.label || '—'} · 已纳入 {task.selectedIds.length} 篇文献 · 更新于 {task.updatedAt ? new Date(task.updatedAt).toLocaleString('zh-CN') : '—'}
              </p>
              <div className="row">
                <Link className="btn primary" to={next.path}>继续未完成的分析 <ArrowRight size={14} /></Link>
                <Link className="btn" to="/analysis/corpus">进入文献分析工作区</Link>
              </div>
            </div>
          </div>
        ) : (
          <div className="empty">
            还没有进行中的研究任务。上方检索或上传文献后将自动创建。
            <div style={{ marginTop: 10 }}><Link className="btn primary" to="/analysis/corpus">直接进入文献分析</Link></div>
          </div>
        )}
      </section>

      <section>
        <div className="quick-grid">
          <Link className="quick-card" to="/analysis/corpus"><FlaskConical size={18} /><strong>文献分析工作区</strong><span className="small muted">全文解析、聚类、比较、空白</span></Link>
          <Link className="quick-card" to="/review/materials"><BookOpen size={18} /><strong>综述素材整理</strong><span className="small muted">结构化素材与素材包（{documents.length} 篇文献）</span></Link>
          <Link className="quick-card" to="/center/library"><FolderSearch size={18} /><strong>历史文献库</strong><span className="small muted">按主题查看历史导入文献</span></Link>
        </div>
      </section>

      <p className="small muted" style={{ marginTop: 18, display: 'flex', gap: 6 }}>
        <AlertTriangle size={13} /> 重要结果均可回溯到原文页码与证据；AI 推测仅作为候选，需人工核验后方可作为研究结论。
      </p>
    </div>
  )
}
