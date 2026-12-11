import { useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Columns2, Compass, FileUp, ScanSearch, Search } from 'lucide-react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import { isImeEnter } from '../utils/ime'

const SAMPLE_TOPIC = '织物基柔性应变传感器'
const DOI_PATTERN = /^\s*(?:doi:\s*)?10\.\d{4,9}\/\S+\s*$/i

/** 首页只有一个输入框：DOI 走精确检索，研究主题与论文标题都走综合检索。 */
const queryTypeOf = (text: string) => (DOI_PATTERN.test(text) ? 'doi' : 'natural')

interface UploadRow {
  name: string
  title: string
  status: 'created' | 'attached' | 'duplicate' | 'error'
  message: string
  documentId?: string
}

const QUICK_ENTRIES: { id: 'search' | 'compare' | 'gaps'; title: string; description: string; icon: typeof ScanSearch }[] = [
  { id: 'search', title: '检索智能纺织文献', description: `以「${SAMPLE_TOPIC}」为起点，可修改后再检索`, icon: ScanSearch },
  { id: 'compare', title: '比较多篇文献', description: '打开文献库，勾选要比较的论文', icon: Columns2 },
  { id: 'gaps', title: '发现研究空白', description: '从已导入的文献中提取候选研究空白', icon: Compass },
]

export default function Dashboard() {
  const { documents, refresh } = useData()
  const [question, setQuestion] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [uploadSummary, setUploadSummary] = useState('')
  const [uploadError, setUploadError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // 同一时刻只允许发起一次检索提交；上传失败的文件留在内存里，供「重试」再次提交
  const submittingRef = useRef(false)
  const retryFiles = useRef<File[]>([])
  const navigate = useNavigate()

  const submitSearch = () => {
    const query = question.trim()
    if (!query || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    // run 是本次提交的编号，结果页据此只自动检索一次
    navigate(`/papers?q=${encodeURIComponent(query)}&type=${queryTypeOf(query)}&run=${Date.now()}`)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || isImeEnter(event)) return
    event.preventDefault()
    submitSearch()
  }

  const handleFiles = async (files: File[]) => {
    if (!files.length || uploading) return
    const pdfs = files.filter(file => /\.pdf$/i.test(file.name))
    const skipped = files.filter(file => !pdfs.includes(file)).map(file => file.name)
    if (!pdfs.length) {
      retryFiles.current = []
      setUploadError(`只支持 PDF 文件，已跳过：${skipped.join('、')}`)
      return
    }
    retryFiles.current = pdfs
    setUploading(true)
    setUploadError('')
    try {
      const result = await api.uploadPapers(pdfs)
      const rows: UploadRow[] = (result.results || []).map((item: any) => ({
        name: item.filename || '',
        title: item.document?.title || item.title || item.filename || '未命名文献',
        status: item.status || 'error',
        message: item.status === 'duplicate'
          ? `与库内 ${item.duplicate_of?.label || item.duplicate_of?.id || '记录'} 重复（${item.duplicate_of?.reason || '同篇文献'}）`
          : item.status === 'attached'
            ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
            : item.status === 'error' ? (item.message || '解析失败') : '已入库并完成解析',
        documentId: item.document?.id || item.duplicate_of?.id,
      }))
      setUploads(rows)
      const count = (status: UploadRow['status']) => rows.filter(row => row.status === status).length
      setUploadSummary(
        `本次上传 ${rows.length} 篇：新增 ${count('created')} 篇，补附件 ${count('attached')} 篇，` +
        `重复 ${count('duplicate')} 篇，失败 ${count('error')} 篇`,
      )
      const problems = rows.filter(row => row.status === 'error').map(row => `${row.name}：${row.message}`)
      if (skipped.length) problems.push(`只支持 PDF，已跳过：${skipped.join('、')}`)
      retryFiles.current = pdfs.filter((_, index) => rows[index]?.status === 'error')
      if (problems.length) setUploadError(problems.join('；'))
      await refresh()
    } catch (exc) {
      setUploadError(exc instanceof Error ? exc.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const openQuickEntry = (id: 'search' | 'compare' | 'gaps') => {
    if (id === 'search') {
      setQuestion(SAMPLE_TOPIC)
      inputRef.current?.focus()
    } else if (id === 'compare') {
      navigate('/papers/manage?guide=compare')
    } else {
      navigate('/gaps')
    }
  }

  return <div className="home">
    <div className="home-head">
      <span className="home-mark" aria-hidden />
      <h1 className="home-title">今天想研究什么？</h1>
    </div>

    <form className="home-ask" onSubmit={event => { event.preventDefault(); submitSearch() }}>
      <textarea ref={inputRef} rows={3} aria-label="研究主题、论文标题或 DOI"
        placeholder="输入研究主题、论文标题或 DOI，例如：织物基柔性应变传感器的耐洗性"
        value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={onKeyDown} />
      <div className="home-tools">
        <input ref={fileRef} type="file" accept=".pdf,application/pdf" multiple style={{ display: 'none' }}
          onChange={event => {
            const files = Array.from(event.target.files || [])
            event.target.value = ''
            void handleFiles(files)
          }} />
        <button type="button" className="home-upload" disabled={uploading} onClick={() => fileRef.current?.click()}>
          <FileUp size={15} /> {uploading ? '上传中…' : '上传 PDF'}
        </button>
        <span className="spacer" />
        <span className="small muted home-hint">Enter 检索 · Shift + Enter 换行</span>
        <button className="primary" type="submit" disabled={!question.trim() || submitting}>
          <Search size={15} /> {submitting ? '检索中…' : '检索文献'}
        </button>
      </div>
    </form>

    {(uploadSummary || uploadError) && <div className="home-status">
      {uploadSummary && <div className="panel">
        <p className="small" style={{ margin: '0 0 4px' }}>{uploadSummary}</p>
        {uploads.map((row, index) => <div className="home-upload-row" key={`${row.name}-${index}`}>
          <span className={`status-dot ${row.status === 'error' ? 'err' : row.status === 'created' ? 'ok' : 'warn'}`} />
          <span className="home-upload-name" title={row.title}>{row.title}</span>
          <span className="small muted">{row.message}</span>
          {row.documentId && <Link className="small" to={`/papers/manage?doc=${row.documentId}`}>查看文献</Link>}
        </div>)}
      </div>}
      {uploadError && <div className="panel notice">
        <p className="small" style={{ margin: '0 0 6px' }}>{uploadError}</p>
        {retryFiles.current.length > 0 && <button type="button" disabled={uploading}
          onClick={() => void handleFiles(retryFiles.current)}>重试上传</button>}
      </div>}
    </div>}

    <div className="home-quick">
      {QUICK_ENTRIES.map((entry, index) => {
        const Icon = entry.icon
        return <button type="button" key={entry.id} style={{ '--i': index } as CSSProperties}
          onClick={() => openQuickEntry(entry.id)}>
          <Icon size={17} strokeWidth={1.75} />
          <strong>{entry.title}</strong>
          <span>{entry.description}</span>
        </button>
      })}
    </div>

    {documents.length === 0 && <p className="home-note">
      文献库还没有文献，比较多篇文献与发现研究空白需要先有文献。<Link to="/papers/manage">去文献库选择</Link>
    </p>}
  </div>
}
