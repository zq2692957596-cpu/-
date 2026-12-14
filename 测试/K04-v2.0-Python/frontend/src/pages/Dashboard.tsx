import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Columns2, Compass, ExternalLink, FileUp, FolderInput, Plus, RefreshCw, ScanSearch, Search, X } from 'lucide-react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import { isImeEnter } from '../utils/ime'
import type { FeedItem, FeedResponse } from '../types'

const DOI_PATTERN = /^\s*(?:doi:\s*)?10\.\d{4,9}\/\S+\s*$/i
const PAGE_SIZE = 6
const BACKGROUND_REFRESH_DELAY = 10000
const BACKGROUND_REFRESH_MAX = 3

/** 首页只有一个输入框：DOI 走精确检索，研究主题与论文标题都走综合检索。 */
const queryTypeOf = (text: string) => (DOI_PATTERN.test(text) ? 'doi' : 'natural')

const FEED_TOPICS: { id: string; label: string }[] = [
  { id: 'all', label: '全部主题' },
  { id: 'smart', label: '智能纺织' },
  { id: 'flexo', label: '柔性电子' },
  { id: 'functional', label: '功能纤维与织物' },
]

const QUICK_ENTRIES: { id: 'search' | 'compare' | 'gaps'; title: string; description: string; icon: typeof ScanSearch }[] = [
  { id: 'search', title: '文献检索', description: '检索论文，并将所需文献添加到文献库', icon: ScanSearch },
  { id: 'compare', title: '比较多篇文献', description: '打开文献库，勾选要比较的论文', icon: Columns2 },
  { id: 'gaps', title: '发现研究空白', description: '从已导入的文献中提取候选研究空白', icon: Compass },
]

interface UploadRow {
  name: string
  title: string
  status: 'created' | 'attached' | 'duplicate' | 'error'
  message: string
  documentId?: string
}

const toSearchResult = (item: FeedItem) => ({
  external_id: item.external_id, title: item.title, authors: item.authors, year: item.year,
  published_at: item.published_at, journal: item.journal, doi: item.doi, abstract: item.abstract,
  keywords: [], pdf_url: item.pdf_url, landing_url: item.landing_url,
  open_access: item.open_access, provider: item.provider,
})

const formatTime = (iso: string) => {
  if (!iso) return ''
  const moment = new Date(iso)
  if (Number.isNaN(moment.getTime())) return ''
  return moment.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function Dashboard() {
  const { documents, refresh } = useData()
  const [question, setQuestion] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [uploadSummary, setUploadSummary] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const plusRef = useRef<HTMLDivElement>(null)
  // 同一时刻只允许发起一次检索提交；上传失败的文件留在内存里，供「重试」再次提交
  const submittingRef = useRef(false)
  const retryFiles = useRef<File[]>([])
  const navigate = useNavigate()

  // ── 研究动态状态 ─────────────────────────────
  const [feedTopic, setFeedTopic] = useState('all')
  const [feed, setFeed] = useState<FeedResponse | null>(null)
  const [feedLoading, setFeedLoading] = useState(true)
  const [feedError, setFeedError] = useState('')
  const [page, setPage] = useState(1)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNote, setRefreshNote] = useState('')
  const [takeaways, setTakeaways] = useState<Record<string, { text: string; state: 'loading' | 'ready' | 'error' }>>({})
  const [addedKeys, setAddedKeys] = useState<Record<string, { status: 'working' | 'in' | 'error'; docId?: string }>>({})
  // 接口已返回图片但浏览器加载失败的条目：主题、翻页或数据更新后重置，允许重试
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({})
  // 点击图文摘要后查看大图；只在用户主动点击时出现
  const [lightbox, setLightbox] = useState<{ src: string; title: string; sourceUrl: string; source: string } | null>(null)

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

  // ＋ 菜单：点击外部、再次点击 ＋ 或按 Esc 关闭；菜单浮层不挤动布局
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (menuOpen && plusRef.current && !plusRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { setMenuOpen(false); plusRef.current?.querySelector('button')?.focus() }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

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

  // ── 研究动态：加载 / 后台更新 / 翻页 ─────────────
  const loadFeed = async (topic: string, showLoading: boolean) => {
    if (showLoading) { setFeedLoading(true); setFeedError('') }
    try {
      const payload = await api.feed(topic)
      setFeed(payload)
      setFeedError('')
    } catch (exc) {
      if (showLoading || !feed) setFeedError(exc instanceof Error ? exc.message : '研究动态加载失败')
    } finally {
      if (showLoading) setFeedLoading(false)
    }
  }

  useEffect(() => { setPage(1); void loadFeed(feedTopic, true) }, [feedTopic])

  // 切换主题、翻页或研究动态更新后清空图片失败态，让新条目重新尝试加载
  useEffect(() => { setFailedImages({}) }, [feedTopic, page, feed?.updated_at])

  // 缓存超过 24 小时：后端已开始后台检查更新，前端延时取回新结果（最多 3 轮）
  const pollRound = useRef(0)
  useEffect(() => {
    if (!feed?.refreshing) return
    if (pollRound.current >= BACKGROUND_REFRESH_MAX) return
    const timer = window.setTimeout(async () => {
      pollRound.current += 1
      const previousAt = feed.updated_at
      try {
        const payload = await api.feed(feedTopic)
        if (payload.updated_at !== previousAt) setFeed(payload)
        else setFeed(current => current && current.updated_at === previousAt ? payload : current)
      } catch { /* 后台检查失败不打扰页面，可手动刷新 */ }
    }, BACKGROUND_REFRESH_DELAY)
    return () => window.clearTimeout(timer)
  }, [feed, feedTopic])

  const totalPages = feed ? Math.max(1, Math.ceil(feed.items.length / PAGE_SIZE)) : 1
  const currentPage = Math.min(page, totalPages)
  const pageItems = feed ? feed.items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE) : []

  // 当前页条目的中文要点：并行向后端请求，后端负责生成与缓存
  useEffect(() => {
    if (!feed) return
    const missing = pageItems.filter(item => !takeaways[item.key])
    if (!missing.length) return
    setTakeaways(current => {
      const next = { ...current }
      missing.forEach(item => { next[item.key] = { text: '', state: 'loading' } })
      return next
    })
    missing.forEach(item => {
      api.feedTakeaway(feedTopic, item.key)
        .then(outcome => setTakeaways(current => ({
          ...current,
          [item.key]: { text: outcome.takeaway, state: outcome.takeaway ? 'ready' : 'error' },
        })))
        .catch(() => setTakeaways(current => ({ ...current, [item.key]: { text: '', state: 'error' } })))
    })
  }, [feed, page, feedTopic])  // eslint 需要的话由构建检查，不影响行为

  const switchTopic = (topic: string) => {
    if (topic === feedTopic) return
    setTakeaways({})
    setRefreshNote('')
    pollRound.current = 0
    setFeedTopic(topic)
  }

  const manualRefresh = async () => {
    if (refreshing || feedLoading) return
    setRefreshing(true)
    setRefreshNote('')
    pollRound.current = 0
    try {
      const result = await api.refreshFeed(feedTopic)
      const payload = await api.feed(feedTopic)
      setFeed(payload)
      setPage(1)
      setRefreshNote(result.updated ? `已更新，新增 ${result.added} 篇` : '已是最新')
    } catch (exc) {
      // 刷新失败：保留当前页卡片与上次成功更新时间
      setRefreshNote(exc instanceof Error ? exc.message : '刷新失败，请重试')
    } finally {
      setRefreshing(false)
    }
  }

  const addToLibrary = async (item: FeedItem) => {
    if (addedKeys[item.key]?.status === 'working' || item.in_library) return
    setAddedKeys(current => ({ ...current, [item.key]: { status: 'working' } }))
    try {
      const result = await api.importPapers([toSearchResult(item)], true)
      const outcome = (result.results || [])[0] || {}
      const docId = outcome.document?.id || outcome.duplicate_of?.id || ''
      setAddedKeys(current => ({ ...current, [item.key]: { status: 'in', docId } }))
      await refresh()
    } catch (exc) {
      setAddedKeys(current => ({
        ...current,
        [item.key]: { status: 'error' },
      }))
      setUploadError(`「${item.title.slice(0, 30)}…」入库失败：${exc instanceof Error ? exc.message : '请重试'}`)
    }
  }

  const openQuickEntry = (id: 'search' | 'compare' | 'gaps') => {
    if (id === 'search') {
      navigate('/papers?focus=search')
    } else if (id === 'compare') {
      navigate('/papers/manage?guide=compare')
    } else {
      navigate('/gaps')
    }
  }

  // 摘要以来源为准：优先原文摘要，其次 AI 中文要点；两者都没有时返回空串（极简题录卡片）
  const takeawayText = (item: FeedItem) => {
    const source = (item.abstract || '').trim()
    if (source) return source
    const entry = takeaways[item.key]
    if (entry?.state === 'ready' && entry.text) return entry.text
    return ''
  }

  return <div className="home">
    <div className="home-head">
      <span className="home-mark" aria-hidden />
      <h1 className="home-title">今天想研究什么？</h1>
    </div>

    <form className="home-ask" onSubmit={event => { event.preventDefault(); submitSearch() }}>
      <textarea rows={3} aria-label="研究主题、论文标题或 DOI"
        placeholder="输入研究主题、论文标题或 DOI，例如：织物基柔性应变传感器的耐洗性"
        value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={onKeyDown} />
      <div className="home-tools">
        <div className="home-plus" ref={plusRef}>
          <input ref={fileRef} type="file" accept=".pdf,application/pdf" multiple style={{ display: 'none' }}
            onChange={event => {
              const files = Array.from(event.target.files || [])
              event.target.value = ''
              setMenuOpen(false)
              void handleFiles(files)
            }} />
          <button type="button" className="home-plus-btn" aria-label="添加附件" aria-haspopup="menu"
            aria-expanded={menuOpen} title="添加附件"
            onClick={() => setMenuOpen(value => !value)}>
            <Plus size={16} />
          </button>
          {menuOpen && <div className="home-plus-menu" role="menu" aria-label="添加附件菜单"
            onKeyDown={event => { if (event.key === 'Escape') { setMenuOpen(false); plusRef.current?.querySelector('button')?.focus() } }}>
            <button type="button" role="menuitem" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <FileUp size={15} /> {uploading ? '正在导入…' : '添加文件'}
            </button>
            <button type="button" role="menuitem" disabled title="暂未开放">
              <FolderInput size={15} /> 选择项目工作
              <span className="small muted">暂未开放</span>
            </button>
          </div>}
        </div>
        <span className="spacer" />
        <button type="submit" className="home-search-btn" aria-label="检索文献" title="检索文献"
          disabled={!question.trim() || submitting}>
          <Search size={17} />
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

    <section className="home-feed" aria-label="纺织研究动态">
      <div className="feed-head">
        <h2>纺织研究动态</h2>
        <div className="feed-filter" role="group" aria-label="按主题筛选研究动态">
          {FEED_TOPICS.map(topic => <button key={topic.id} type="button"
            className={topic.id === feedTopic ? 'active' : ''}
            aria-pressed={topic.id === feedTopic}
            onClick={() => switchTopic(topic.id)}>{topic.label}</button>)}
        </div>
      </div>

      {feedError && <div className="panel notice" role="alert">
        <p className="small" style={{ margin: '0 0 8px' }}>研究动态加载失败：{feedError}</p>
        <button type="button" onClick={() => void loadFeed(feedTopic, true)}>重试</button>
      </div>}

      {!feedError && feedLoading && <div className="empty">正在加载研究动态…</div>}

      {!feedError && !feedLoading && feed && (feed.items.length === 0
        ? <div className="empty">近 90 天内没有检索到相关论文，可稍后点「刷新研究动态」再试。</div>
        : <>
          <div className="feed-grid">
            {pageItems.map(item => {
              const added = addedKeys[item.key]?.status === 'in' || item.in_library
              const working = addedKeys[item.key]?.status === 'working'
              const summary = takeawayText(item)
              // 三态：有图且未失败→显示图；图失败→收起图片区；无图→紧凑题录（不渲染图片区）
              const showImage = Boolean(item.image_url) && !failedImages[item.key]
              return <article className={`feed-card${showImage ? ' has-image' : ''}${summary ? '' : ' compact'}`} key={item.key}>
                {showImage && <div className="feed-figure">
                  <button type="button" className="feed-figure-btn" title="查看大图"
                    aria-label={`查看《${item.title}》图文摘要大图`}
                    onClick={() => setLightbox({
                      src: api.assetUrl(item.image_url),
                      title: item.title,
                      sourceUrl: item.image_source_url || item.landing_url || '',
                      source: item.image_source || '',
                    })}>
                    <img src={api.assetUrl(item.image_url)} alt={`《${item.title}》图文摘要`} loading="lazy"
                      onError={() => setFailedImages(current => ({ ...current, [item.key]: true }))} />
                  </button>
                  {item.image_source && <span className="feed-figure-source" title={item.image_license || undefined}>{item.image_source}</span>}
                </div>}
                <h3 className="feed-title" title={item.title}>{item.title}</h3>
                <p className="feed-meta">
                  {item.journal || '期刊未知'}
                  {item.published_at && ` · ${item.published_at}`}
                </p>
                {summary && <p className="feed-takeaway">{summary}</p>}
                <div className="feed-actions">
                  <a href={item.landing_url || undefined} target="_blank" rel="noreferrer"
                    aria-label={`查看原文：${item.title}`}>查看原文</a>
                  {showImage && item.image_source_url && <a href={item.image_source_url} target="_blank" rel="noreferrer"
                    title={item.image_license ? `${item.image_source || '图文摘要来源'} · ${item.image_license}` : (item.image_source || '图文摘要来源')}
                    aria-label={`图文摘要来源：${item.title}`}>摘要来源</a>}
                  {added
                    ? <Link className="feed-inlib" to={`/papers/manage?doc=${item.doc_id || addedKeys[item.key]?.docId || ''}`}
                        title="打开文献库记录">已在文献库</Link>
                    : <button type="button" className="feed-add" disabled={working}
                        onClick={() => void addToLibrary(item)}
                        title={item.doi ? `DOI：${item.doi}` : '按标题去重'}>
                        {working ? '入库中…' : '加入文献库'}
                      </button>}
                </div>
              </article>
            })}
          </div>

          <div className="feed-pager">
            <button type="button" aria-label="上一页" title="上一页"
              disabled={currentPage <= 1 || refreshing}
              onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>
            <button type="button" aria-label="刷新研究动态" title="刷新研究动态"
              className={refreshing ? 'spinning' : ''} disabled={refreshing}
              onClick={() => void manualRefresh()}><RefreshCw size={15} /></button>
            <button type="button" aria-label="下一页" title="下一页"
              disabled={currentPage >= totalPages || refreshing}
              onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button>
          </div>
          <p className="feed-status" role="status">
            {refreshNote && <span className="small">{refreshNote}</span>}
            {refreshNote && ' · '}
            {feed.updated_at && <span className="small muted">上次成功更新：{formatTime(feed.updated_at)}</span>}
            {feed.refreshing && <span className="small muted"> · 正在后台检查更新…</span>}
          </p>
          <p className="small muted feed-total">共 {feed.total} 篇 · 第 {currentPage} / {totalPages} 页</p>
        </>)}
    </section>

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

    {lightbox && <div className="feed-lightbox" role="dialog" aria-modal="true" aria-label={`《${lightbox.title}》图文摘要大图`}
      onClick={() => setLightbox(null)}
      onKeyDown={event => { if (event.key === 'Escape') setLightbox(null) }}>
      <div className="feed-lightbox-inner" onClick={event => event.stopPropagation()}>
        <div className="feed-lightbox-head">
          <span className="feed-lightbox-title" title={lightbox.title}>{lightbox.title}</span>
          <button type="button" aria-label="关闭大图" onClick={() => setLightbox(null)}><X size={18} /></button>
        </div>
        <img src={lightbox.src} alt={`《${lightbox.title}》图文摘要大图`} />
        <div className="feed-lightbox-foot">
          {lightbox.source && <span className="small muted">来源：{lightbox.source}</span>}
          {lightbox.sourceUrl && <a href={lightbox.sourceUrl} target="_blank" rel="noreferrer">
            访问原文 <ExternalLink size={13} />
          </a>}
        </div>
      </div>
    </div>}
  </div>
}
