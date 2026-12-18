import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  BookOpen, Check, ChevronLeft, ChevronRight, ExternalLink, FileUp,
  FolderInput, Lock, Plus, RefreshCw, Search, Star, X,
} from 'lucide-react'
import { api } from '../services/api'
import { useData } from '../hooks/useData'
import ExploreIcon from '../components/home/ExploreIcon'
import ChatPanel from '../components/chat/ChatPanel'
import type { ChatSuggestion } from '../components/chat/ChatPanel'
import { isImeEnter } from '../utils/ime'
import {
  appendMessage, getSession, patchMessage, setMessages, updateSession, useSessions,
} from '../utils/chatSessions'
import type { FeedItem, FeedResponse } from '../types'

const DOI_PATTERN = /^\s*(?:doi:\s*)?10\.\d{4,9}\/\S+\s*$/i
const PAGE_SIZE = 6
const BACKGROUND_REFRESH_DELAY = 10000
const BACKGROUND_REFRESH_MAX = 3

/**
 * 首页空对话的快捷提问：每行一项，左对齐。
 * 左边是类别（主题强调色），右边是具体示例（正文色）；
 * 点击后示例进入输入框并聚焦，用户可继续编辑、补充原文再发送。
 */
const HOME_SUGGESTIONS: ChatSuggestion[] = [
  { label: '解释概念', text: '用生活例子讲讲什么是 API' },
  { label: '润色文字', text: '帮我把一段话改得更自然' },
  { label: '头脑风暴', text: '帮我想三个社团活动创意' },
  { label: '制定计划', text: '帮我安排一周的英语学习' },
]

/** 工作模式的检索类型：DOI 走精确检索，研究主题与论文标题都走综合检索。 */
const queryTypeOf = (text: string) => (DOI_PATTERN.test(text) ? 'doi' : 'natural')

interface UploadRow {
  name: string
  title: string
  status: 'created' | 'attached' | 'duplicate' | 'error'
  message: string
  documentId?: string
}

interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  failed?: boolean
  documents?: { id: string; label: string; title: string }[]
}

const toSearchResult = (item: FeedItem) => ({
  external_id: item.external_id, title: item.title, authors: item.authors, year: item.year,
  published_at: item.published_at, journal: item.journal, doi: item.doi, abstract: item.abstract,
  keywords: [], pdf_url: item.pdf_url, landing_url: item.landing_url,
  open_access: item.open_access, provider: item.provider,
})

/** 搜索命中范围：标题、期刊、DOI，以及摘要与作者里的关键词。 */
const matchesFeedQuery = (item: FeedItem, query: string) => {
  const keyword = query.trim().toLowerCase()
  if (!keyword) return true
  const haystack = [item.title, item.journal, item.doi, item.abstract, item.authors.join(' ')]
    .join(' ').toLowerCase()
  return haystack.includes(keyword)
}

/** 页码序列：页数少时全列，页数多时保留首页、当前页附近与末页，中间用省略号。 */
const buildPageTokens = (total: number, current: number): (number | '…')[] => {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)
  const pages = new Set<number>([1, total, current])
  if (current - 1 > 1) pages.add(current - 1)
  if (current + 1 < total) pages.add(current + 1)
  const sorted = [...pages].sort((a, b) => a - b)
  const tokens: (number | '…')[] = []
  sorted.forEach((value, index) => {
    if (index > 0 && value - sorted[index - 1] > 1) tokens.push('…')
    tokens.push(value)
  })
  return tokens
}

export default function Dashboard() {
  const { refresh } = useData()
  // 带 :sessionId 的路由是「某一条对话」：历史从本地会话记录读，回复按会话 id 写回
  const { sessionId = '' } = useParams()
  const sessions = useSessions()
  const activeSession = sessionId ? sessions.find(session => session.id === sessionId) : undefined
  const sessionMode = Boolean(sessionId)
  const sessionLocked = Boolean(activeSession?.locked)
  const [mode, setMode] = useState<'chat' | 'work'>('chat')
  const [question, setQuestion] = useState('')
  const [localMessages, setLocalMessages] = useState<ChatMessage[]>([])
  // 会话模式直接读本地会话记录；首页的临时对话仍用页面内状态
  const chatMessages: ChatMessage[] = sessionMode ? (activeSession?.messages ?? []) : localMessages
  const [chatBusy, setChatBusy] = useState(false)
  const [chatError, setChatError] = useState('')
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [uploadSummary, setUploadSummary] = useState('')
  const [uploadError, setUploadError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const plusRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  const feedTitleRef = useRef<HTMLHeadingElement>(null)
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
  const [addedKeys, setAddedKeys] = useState<Record<string, { status: 'working' | 'in' | 'error'; docId?: string }>>({})
  // 接口已返回图片但浏览器加载失败的条目：主题、翻页或数据更新后重置，允许重试
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({})
  // 点击图文摘要后查看大图；只在用户主动点击时出现
  const [lightbox, setLightbox] = useState<{ src: string; title: string; sourceUrl: string; source: string } | null>(null)
  // 动态搜索：展开状态、关键词、跳页输入与错误提示
  const [searchOpen, setSearchOpen] = useState(false)
  const [feedQuery, setFeedQuery] = useState('')
  const [jumpValue, setJumpValue] = useState('')
  const [jumpError, setJumpError] = useState('')
  // 详情面板：打开时记住滚动位置，关闭后回到原页码与位置
  const [detail, setDetail] = useState<FeedItem | null>(null)
  const detailScroll = useRef({ main: 0, win: 0 })

  useEffect(() => {
    api.aiStatus().then(status => setAiConfigured(status.configured)).catch(() => setAiConfigured(false))
  }, [])

  const submitSearch = () => {
    const query = question.trim()
    if (!query || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    // run 是本次提交的编号，结果页据此只自动检索一次
    navigate(`/papers?q=${encodeURIComponent(query)}&type=${queryTypeOf(query)}&run=${Date.now()}`)
  }

  /** 对话模式：调用现有 DeepSeek 对话接口；来源只显示后端实际纳入依据的文献。 */
  const sendChat = async (text: string, historyOverride?: ChatMessage[]) => {
    const content = text.trim()
    if (!content || chatBusy) return
    if (sessionLocked) {
      setChatError('这条对话已锁定，解锁后才能继续聊天。')
      return
    }
    if (aiConfigured === false) {
      setChatError('请先配置 DeepSeek（DEEPSEEK_API_KEY）后再使用 AI 对话')
      return
    }
    const historySource = historyOverride ?? chatMessages
    const history = historySource
      .filter(item => !item.failed)
      .map(item => ({ role: item.role, content: item.content }))
    const id = `m${Date.now()}`
    // 发起请求时就固定会话 id：等待期间即使切到别的对话，回复也写回原对话
    const targetSessionId = sessionId
    setChatBusy(true); setChatError('')
    if (targetSessionId) {
      appendMessage(targetSessionId, { id, role: 'user', content, createdAt: new Date().toISOString() })
      const current = getSession(targetSessionId)
      if (current && (!current.title || current.title === '新对话')) {
        updateSession(targetSessionId, { title: content.slice(0, 30) })
      }
    } else {
      setLocalMessages(prev => [...prev, { id, role: 'user', content }])
    }
    try {
      // 只把本次上传成功的文献交给后端；后端返回的 documents 才是真正被引用的来源
      const docIds = uploads.map(row => row.documentId).filter((value): value is string => Boolean(value))
      const result = await api.aiChat(content, history, docIds)
      if (targetSessionId) {
        appendMessage(targetSessionId, {
          id: `${id}-a`, role: 'assistant', content: result.reply,
          documents: result.documents || [], createdAt: new Date().toISOString(),
        })
      } else {
        setLocalMessages(prev => [...prev, {
          id: `${id}-a`, role: 'assistant', content: result.reply, documents: result.documents || [],
        }])
      }
    } catch (exc) {
      if (targetSessionId) patchMessage(targetSessionId, id, { failed: true })
      else setLocalMessages(prev => prev.map(item => (item.id === id ? { ...item, failed: true } : item)))
      setChatError(exc instanceof Error ? exc.message : 'AI 对话失败')
    } finally { setChatBusy(false) }
  }

  const retryChat = (message: ChatMessage) => {
    if (sessionId) {
      const rest = (getSession(sessionId)?.messages ?? []).filter(item => item.id !== message.id)
      setMessages(sessionId, rest)
      void sendChat(message.content, rest)
      return
    }
    setLocalMessages(prev => prev.filter(item => item.id !== message.id))
    void sendChat(message.content, chatMessages.filter(item => item.id !== message.id))
  }

  // 工作模式的检索框：Enter 检索、Shift+Enter 换行，中文输入法选词回车不触发检索
  const onWorkKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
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

  // 搜索词变化或清空时回到第 1 页
  useEffect(() => { setPage(1) }, [feedQuery])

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

  // 搜索作用于当前主题下已加载的全部动态，包含还没翻到的页
  const filteredItems = useMemo(
    () => (feed ? feed.items.filter(item => matchesFeedQuery(item, feedQuery)) : []),
    [feed, feedQuery],
  )
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = filteredItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const pageTokens = useMemo(() => buildPageTokens(totalPages, currentPage), [totalPages, currentPage])

  const scrollToFeed = () => {
    window.requestAnimationFrame(() => feedTitleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  const goToPage = (next: number) => {
    const target = Math.min(Math.max(1, next), totalPages)
    setPage(target)
    scrollToFeed()
  }

  const confirmJump = () => {
    const raw = jumpValue.trim()
    const value = Number(raw)
    if (!raw || !Number.isInteger(value) || value < 1 || value > totalPages) {
      setJumpError(`请输入整数页码，可用页码范围：1-${totalPages}`)
      return
    }
    setJumpError('')
    setJumpValue('')
    goToPage(value)
  }

  /** 跳页按钮可用性：页码为空或不在可用范围内时禁用 */
  const jumpValid = (() => {
    const raw = jumpValue.trim()
    if (!raw) return false
    const value = Number(raw)
    return Number.isInteger(value) && value >= 1 && value <= totalPages
  })()

  const openSearch = () => {
    setSearchOpen(true)
    window.setTimeout(() => searchInputRef.current?.focus(), 0)
  }

  const closeSearch = () => {
    setSearchOpen(false)
    setFeedQuery('')
    window.setTimeout(() => searchButtonRef.current?.focus(), 0)
  }

  // 详情面板：记录打开位置，关闭后恢复
  const openDetail = (item: FeedItem) => {
    const main = document.querySelector('.main')
    detailScroll.current = { main: main ? main.scrollTop : 0, win: window.scrollY }
    setDetail(item)
  }

  const closeDetail = () => {
    setDetail(null)
    window.requestAnimationFrame(() => {
      const main = document.querySelector('.main')
      if (main) main.scrollTop = detailScroll.current.main
      window.scrollTo(0, detailScroll.current.win)
    })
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

  /**
   * 星形收藏键：未入库的动态先复用既有导入逻辑入库，再打上收藏标记；
   * 已入库的直接切换收藏标记。取消收藏只解除标记，文献仍留在文献库。
   */
  const toggleFeedStar = async (item: FeedItem) => {
    if (addedKeys[item.key]?.status === 'working') return
    setAddedKeys(current => ({ ...current, [item.key]: { status: 'working' } }))
    try {
      let docId = item.doc_id
      if (!docId) {
        const result = await api.importPapers([toSearchResult(item)], true)
        const outcome = (result.results || [])[0] || {}
        docId = outcome.document?.id || outcome.duplicate_of?.id || ''
        if (!docId) throw new Error('入库失败，无法收藏')
      }
      const next = !item.starred
      await api.starPapers([docId], next)
      // 本地先更新星标，刷新后由接口返回的 starred 兜底
      setFeed(current => current ? {
        ...current,
        items: current.items.map(it => (it.key === item.key
          ? { ...it, starred: next, in_library: true, doc_id: docId } : it)),
      } : current)
      setAddedKeys(current => ({ ...current, [item.key]: { status: 'in', docId } }))
      await refresh()
    } catch (exc) {
      setAddedKeys(current => ({ ...current, [item.key]: { status: 'error' } }))
      setUploadError(`「${item.title.slice(0, 30)}…」收藏失败：${exc instanceof Error ? exc.message : '请重试'}`)
    }
  }

  const chatReady = aiConfigured !== false
  // 没有任何消息时渲染欢迎引导页；一旦产生消息就切回常规对话消息流
  const chatHasMessages = chatMessages.length > 0 || chatBusy

  // 「＋」附件入口：对话模式与工作模式共用同一个浮层菜单
  const attachmentMenu = (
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
  )

  // 工作模式的检索框：留在标题下方，与对话模式的输入框互不影响
  const workForm = (
    <form className="home-ask" onSubmit={event => { event.preventDefault(); submitSearch() }}>
      <textarea rows={3}
        aria-label="研究主题、论文标题或 DOI"
        placeholder="输入研究主题、论文标题或 DOI，例如：织物基柔性应变传感器的耐洗性"
        value={question}
        onChange={event => setQuestion(event.target.value)}
        onKeyDown={onWorkKeyDown} />
      <div className="home-tools">
        {attachmentMenu}
        <span className="spacer" />
        <button type="submit" className="home-search-btn" aria-label="检索文献" title="检索文献"
          disabled={!question.trim() || submitting}>
          <Search size={17} />
        </button>
      </div>
    </form>
  )

  // 顶部：对话模式把「问问 Light」主标题放在模式切换上方，工作模式保留「探索未知」
  const headBlock = (
    <div className="home-head">
      {sessionMode
        ? <h1 className="home-title home-chat-title is-session" title={activeSession?.title}>
          {sessionLocked && <Lock size={20} aria-hidden />}
          {activeSession?.title || '对话'}
        </h1>
        : mode === 'chat'
          ? <h1 className="home-title home-chat-title">问问 Light</h1>
          : <h1 className="home-title work-title"><ExploreIcon size={44} />探索未知</h1>}
      {!sessionMode && <div className="mode-switch" role="tablist" aria-label="首页模式">
        <button type="button" role="tab" aria-selected={mode === 'chat'}
          className={mode === 'chat' ? 'active' : ''} onClick={() => setMode('chat')}>对话</button>
        <button type="button" role="tab" aria-selected={mode === 'work'}
          className={mode === 'work' ? 'active' : ''} onClick={() => setMode('work')}>工作</button>
      </div>}
    </div>
  )

  // 上传结果：对话模式贴在输入条上方，工作模式留在提问框下方
  const uploadStatus = (uploadSummary || uploadError) ? <div className="home-status">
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
  </div> : null

  // 对话区：没有消息时是欢迎引导，有消息后是消息流；来源只跟在对应回复下方
  const chatRegion = (
    <section className={`home-chat-region${chatHasMessages ? '' : ' is-welcome'}`} aria-label="对话区">
      {sessionMode && !activeSession && <div className="panel notice" role="alert">
        <p className="small" style={{ margin: '0 0 6px' }}>找不到这条对话，它可能已被删除。</p>
        <Link to="/">回到首页</Link>
      </div>}
      {sessionLocked && <div className="panel notice" role="status">
        <p className="small" style={{ margin: 0 }}>
          这条对话已锁定：可以阅读，解锁后才能继续聊天、修改或删除。可在侧栏的对话菜单里解锁。
        </p>
      </div>}
      {sessionMode && !activeSession
        ? null
        : <ChatPanel
          messages={chatMessages}
          busy={chatBusy}
          error={chatError}
          onSend={text => void sendChat(text)}
          onRetry={retryChat}
          suggestions={HOME_SUGGESTIONS}
          suggestionAction="fill"
          placeholder={sessionLocked
            ? '这条对话已锁定，解锁后可继续聊天。'
            : chatReady ? '输入你的问题，或者点击上方示例提问。' : '请先配置 DeepSeek'}
          disabled={sessionLocked || !chatReady}
          aboveComposer={uploadStatus}
          composerExtra={attachmentMenu}
        />}
      {!chatReady && <p className="home-chat-note">
        请先配置 DeepSeek（DEEPSEEK_API_KEY）后使用对话；文献检索与文献库功能不受影响。
      </p>}
    </section>
  )

  return <div className={`home${mode === 'chat' ? ' is-chat' : ''}`}>
    {mode === 'chat'
      ? <div className="home-chat-screen">
          {headBlock}
          {chatRegion}
        </div>
      : <>{headBlock}{workForm}{uploadStatus}</>}

    {!sessionMode && <section className="home-feed" aria-label="纺织研究动态">
      <div className="feed-head">
        <h2 ref={feedTitleRef}>纺织研究动态</h2>
        <span className="spacer" />
        <div className="feed-head-actions">
          <button type="button" className="icon-btn" ref={searchButtonRef}
            data-tip="搜索研究动态" aria-label="搜索研究动态" title="搜索研究动态"
            aria-expanded={searchOpen} onClick={() => (searchOpen ? closeSearch() : openSearch())}>
            <Search size={16} />
          </button>
          <button type="button" className={`icon-btn${refreshing ? ' spinning' : ''}`}
            data-tip="刷新研究动态" aria-label="刷新研究动态" title="刷新研究动态"
            disabled={refreshing} onClick={() => void manualRefresh()}>
            <RefreshCw size={15} />
          </button>
          {refreshNote && <span className="feed-refresh-note" role="status">{refreshNote}</span>}
        </div>
      </div>

      {searchOpen && <div className="feed-search-row">
        <div className="feed-search-box">
          <Search size={15} />
          <input ref={searchInputRef} value={feedQuery} aria-label="搜索研究动态"
            placeholder="搜索标题、期刊、关键词或 DOI"
            onChange={event => { setFeedQuery(event.target.value); setJumpError('') }}
            onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeSearch() } }} />
          {feedQuery && <button type="button" data-tip="清空搜索" aria-label="清空搜索" title="清空搜索"
            onClick={() => setFeedQuery('')}><X size={14} /></button>}
        </div>
      </div>}

      {feedError && <div className="panel notice" role="alert">
        <p className="small" style={{ margin: '0 0 8px' }}>研究动态加载失败：{feedError}</p>
        <button type="button" onClick={() => void loadFeed(feedTopic, true)}>重试</button>
      </div>}

      {!feedError && feedLoading && <div className="empty">正在加载研究动态…</div>}

      {!feedError && !feedLoading && feed && (feed.items.length === 0
        ? <div className="empty">近 90 天内没有检索到相关论文，可稍后点「刷新研究动态」再试。</div>
        : filteredItems.length === 0
          ? <div className="empty">未找到匹配的研究动态</div>
          : <>
            <div className="feed-grid">
              {pageItems.map(item => {
                const working = addedKeys[item.key]?.status === 'working'
                const starred = Boolean(item.starred)
                // 紧凑题录：只保留标题与来源/时间，图文与摘要放在详情抽屉里
                return <article className="feed-card is-compact" key={item.key}>
                  <h3 className="feed-title" title={item.title}>{item.title}</h3>
                  <p className="feed-meta">
                    {item.journal || item.provider || '来源未知'}
                    {item.published_at && ` · ${item.published_at}`}
                  </p>
                  <div className="feed-actions">
                    <button type="button" className="icon-btn feed-action"
                      data-tip="查看详情" aria-label={`查看《${item.title}》详情`} title="查看详情"
                      onClick={() => openDetail(item)}><BookOpen size={15} /></button>
                    <button type="button" className={`icon-btn feed-action${starred ? ' is-starred' : ''}`}
                      disabled={working}
                      data-tip={working ? '正在收藏' : starred ? '取消收藏' : '收藏'}
                      aria-label={working ? '正在收藏' : starred ? `取消收藏《${item.title}》` : `收藏《${item.title}》`}
                      title={working ? '正在收藏' : starred ? '取消收藏（只解除收藏标记）' : '收藏这篇文献'}
                      onClick={() => void toggleFeedStar(item)}>
                      {working
                        ? <RefreshCw size={15} className="spinning" />
                        : <Star size={15} fill={starred ? 'var(--rose)' : 'none'} />}
                    </button>
                  </div>
                </article>
              })}
            </div>

            {totalPages > 1 && <div className="feed-pager">
              <button type="button" aria-label="上一页" title="上一页"
                disabled={currentPage <= 1}
                onClick={() => goToPage(currentPage - 1)}><ChevronLeft size={16} /></button>
              {pageTokens.map((token, index) => token === '…'
                ? <span className="pager-ellipsis" key={`gap-${index}`}>…</span>
                : <button type="button" key={token} className={`page${token === currentPage ? ' active' : ''}`}
                  aria-label={`第 ${token} 页`} aria-current={token === currentPage ? 'page' : undefined}
                  onClick={() => goToPage(token)}>{token}</button>)}
              <button type="button" aria-label="下一页" title="下一页"
                disabled={currentPage >= totalPages}
                onClick={() => goToPage(currentPage + 1)}><ChevronRight size={16} /></button>
              <span className="pager-jump">到第
                <input value={jumpValue} inputMode="numeric" aria-label="跳转到第几页"
                  onChange={event => { setJumpValue(event.target.value); setJumpError('') }}
                  onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); confirmJump() } }} />
                页
                <button type="button" className="feed-jump-go" data-tip="跳转到指定页"
                  aria-label="跳转到指定页" title="跳转到指定页" disabled={!jumpValid}
                  onClick={() => confirmJump()}>
                  <Check size={16} />
                </button>
              </span>
            </div>}
            {jumpError && <p className="feed-pager-error" role="alert">{jumpError}</p>}
          </>)}
    </section>}

    {detail && <div className="feed-detail-mask" role="dialog" aria-modal="true"
      aria-label={`《${detail.title}》文献详情`} onClick={closeDetail}>
      <aside className="feed-detail" onClick={event => event.stopPropagation()}>
        <div className="feed-detail-head">
          <strong>文献详情</strong>
          <button type="button" className="icon-btn" data-tip="关闭详情" aria-label="关闭详情"
            title="关闭详情" onClick={closeDetail}><X size={16} /></button>
        </div>
        {detail.image_url && !failedImages[detail.key] && <div className="feed-figure feed-figure-detail">
          <button type="button" className="feed-figure-btn" title="查看大图" aria-label="查看图文摘要大图"
            onClick={() => setLightbox({
              src: api.assetUrl(detail.image_url),
              title: detail.title,
              sourceUrl: detail.image_source_url || detail.landing_url || '',
              source: detail.image_source || '',
            })}>
            <img src={api.assetUrl(detail.image_url)} alt={`《${detail.title}》图文摘要`}
              onError={() => setFailedImages(current => ({ ...current, [detail.key]: true }))} />
          </button>
          {detail.image_source && <span className="feed-figure-source" title={detail.image_license || undefined}>{detail.image_source}</span>}
        </div>}
        <h3 className="feed-detail-title">{detail.title}</h3>
        {detail.authors.length > 0 && <p className="feed-authors">{detail.authors.join('；')}</p>}
        <dl className="feed-detail-fields">
          <div><dt>期刊</dt><dd>{detail.journal || '—'}</dd></div>
          <div><dt>发表日期</dt><dd>{detail.published_at || '—'}</dd></div>
          <div><dt>DOI</dt><dd>{detail.doi || '—'}</dd></div>
          <div><dt>关键词</dt><dd>{detail.keywords.length ? detail.keywords.join('；') : '—'}</dd></div>
        </dl>
        {detail.abstract && <>
          <h4 className="feed-detail-label">摘要</h4>
          <p className="feed-detail-abstract">{detail.abstract}</p>
        </>}
        <div className="feed-detail-links">
          {detail.landing_url && <a href={detail.landing_url} target="_blank" rel="noreferrer">
            打开原文 <ExternalLink size={13} />
          </a>}
          {detail.image_source_url && <a href={detail.image_source_url} target="_blank" rel="noreferrer">
            图文摘要来源 <ExternalLink size={13} />
          </a>}
          {!detail.landing_url && !detail.image_source_url && <span className="small muted">这条动态没有可用的原文链接。</span>}
        </div>
      </aside>
    </div>}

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
