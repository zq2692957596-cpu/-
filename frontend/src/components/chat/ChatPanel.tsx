import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUp, RotateCcw } from 'lucide-react'
import { isImeEnter } from '../../utils/ime'
import { renderMarkdown } from '../../utils/markdown'

/**
 * 全站共用的问答面板。
 *
 * 规则：
 * - 没有消息时在输入框上方列出快捷示例（类别 + 具体示例），一旦发出第一条消息，示例立即隐藏；
 * - 用户消息靠右、AI 回复靠左，AI 回复按 Markdown 渲染（标题/加粗/列表/表格）；
 * - 来源只挂在对应回复的下方，且只显示这条回复真正引用到的文献；
 * - 输入框固定在聊天区域底部，多行输入，Enter 发送、Shift+Enter 换行；
 * - 中文输入法选词时的回车不发送；发送中禁止重复提交，失败可重试；
 * - 贴底时跟随新回复，上滑阅读时保持当前位置；滚动聊天记录不会触发整站翻页。
 */

export interface ChatSource {
  id: string
  label: string
  title: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  failed?: boolean
  documents?: ChatSource[]
}

export interface ChatSuggestion {
  /** 类别：主题强调色 */
  label: string
  /** 具体示例：正文色，显示在按钮里 */
  text: string
  /** 实际填入输入框或发送的内容；缺省用 text */
  prompt?: string
}

export interface ChatPanelProps {
  messages: ChatMessage[]
  busy?: boolean
  error?: string
  onSend: (text: string) => void
  onRetry?: (message: ChatMessage) => void
  /** 空会话时展示在输入框上方的示例 */
  suggestions?: ChatSuggestion[]
  /**
   * 示例按钮的行为：
   * - fill：把示例填入输入框并聚焦，用户可编辑后再发送；
   * - send：点一次直接发出。
   */
  suggestionAction?: 'fill' | 'send'
  welcomeTitle?: string
  welcomeDesc?: string
  welcomeNote?: string
  placeholder?: string
  disabled?: boolean
  /** 输入框上方的附加内容（如上传结果） */
  aboveComposer?: ReactNode
  /** 输入框左侧的附加按钮（如「＋」附件菜单） */
  composerExtra?: ReactNode
  variant?: 'page' | 'inline'
  className?: string
  /** 面板挂载时写入输入框的初始草稿 */
  initialDraft?: string
}

/**
 * 只展示这条回复真正引用到的文献。
 *
 * 后端按 [序号] 编号给文献上下文，模型在正文里用 [序号] 标注来源，
 * 因此按正文里出现过的编号过滤；模型没有标注时退回这次纳入的全部来源。
 */
export function citedSources(message: ChatMessage): ChatSource[] {
  const documents = message.documents || []
  if (!documents.length) return []
  const marks = new Set<number>()
  const pattern = /\[(\d{1,2})\]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(message.content || '')) !== null) marks.add(Number(match[1]))
  if (!marks.size) return documents
  const picked = documents.filter((_, index) => marks.has(index + 1))
  return picked.length ? picked : documents
}

function ChatRow({ message, onRetry }: {
  message: ChatMessage
  onRetry?: (message: ChatMessage) => void
}) {
  const sources = citedSources(message)
  return <div className={`chat-row ${message.role}`}>
    <div className={`chat-msg ${message.role}${message.failed ? ' is-failed' : ''}`}>
      {message.role === 'assistant' ? renderMarkdown(message.content) : message.content}
    </div>
    {sources.length > 0 && <div className="chat-sources">
      <span className="small muted">来源：</span>
      {sources.map(doc => <Link className="chat-source" key={doc.id}
        to={`/papers/manage?doc=${encodeURIComponent(doc.id)}`} title={doc.title}>
        {doc.label} {doc.title}
      </Link>)}
    </div>}
    {message.failed && onRetry && <button type="button" className="chat-retry"
      onClick={() => onRetry(message)}>
      <RotateCcw size={13} aria-hidden /> 重试
    </button>}
  </div>
}

export default function ChatPanel(props: ChatPanelProps) {
  const {
    messages, busy = false, error = '', onSend, onRetry,
    suggestions = [], suggestionAction = 'send',
    welcomeTitle = '', welcomeDesc = '', welcomeNote = '',
    placeholder = '输入你的问题，Enter 发送，Shift+Enter 换行',
    disabled = false, aboveComposer, composerExtra, variant = 'page',
    className = '', initialDraft = '',
  } = props

  const [draft, setDraft] = useState(initialDraft)
  const logRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  // 用户是否还贴在底部：贴底才跟随新回复，上滑阅读时保持原位
  const stickRef = useRef(true)

  // 还没有任何消息时是欢迎引导；发出第一条后立即切成消息流
  const empty = messages.length === 0 && !busy
  const hasWelcome = Boolean(welcomeTitle || welcomeDesc || welcomeNote)

  /**
   * 点击示例：fill 模式把内容填入输入框并聚焦（用户可编辑后再发送），
   * send 模式直接发出。
   */
  const pickSuggestion = (item: ChatSuggestion) => {
    const content = (item.prompt ?? item.text).trim()
    if (!content || disabled || busy) return
    if (suggestionAction !== 'fill') {
      onSend(content)
      return
    }
    setDraft(content)
    // 等输入框拿到新内容后再聚焦，并把光标放到末尾
    window.requestAnimationFrame(() => {
      const el = areaRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    })
  }

  const submit = () => {
    const content = draft.trim()
    if (!content || busy || disabled) return
    setDraft('')
    onSend(content)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || isImeEnter(event)) return
    event.preventDefault()
    submit()
  }

  // 输入框随内容增高，超过上限后内部滚动
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [draft])

  // 新消息到达：贴底则滚到底，上滑阅读时保持位置
  useEffect(() => {
    const el = logRef.current
    if (!el || !stickRef.current) return
    el.scrollTop = el.scrollHeight
  }, [messages, busy])

  const onScroll = () => {
    const el = logRef.current
    if (!el) return
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
  }

  return <div className={`chat-panel${variant === 'inline' ? ' is-inline' : ''}${className ? ` ${className}` : ''}`}>
    {empty
      ? (hasWelcome
        ? <div className="chat-welcome">
          {welcomeTitle && <p className="chat-welcome-sub">{welcomeTitle}</p>}
          {welcomeDesc && <p className="chat-welcome-desc">{welcomeDesc}</p>}
          {welcomeNote && <p className="chat-welcome-note">{welcomeNote}</p>}
        </div>
        : null)
      : <div className="chat-log" ref={logRef} data-no-page-advance onScroll={onScroll}>
        {messages.map(message => <ChatRow key={message.id} message={message} onRetry={onRetry} />)}
        {busy && <div className="chat-msg assistant is-pending">正在查阅文献…</div>}
      </div>}

    {error && <p className="chat-error" role="alert">{error}</p>}
    {aboveComposer}

    {/* 快捷示例：放在输入框正上方，左对齐、每行一项；发出第一条消息后随欢迎引导一起隐藏 */}
    {empty && suggestions.length > 0 && <div className="chat-suggestions">
      {suggestions.map(item => <button key={`${item.label}-${item.text}`} type="button"
        className="chat-suggest" disabled={disabled || busy} title={item.prompt || item.text}
        onClick={() => pickSuggestion(item)}>
        <span className="chat-suggest-label">{item.label}</span>
        <span className="chat-suggest-text">{item.text}</span>
      </button>)}
    </div>}

    <form className="chat-composer" onSubmit={event => { event.preventDefault(); submit() }}>
      {composerExtra}
      <textarea ref={areaRef} rows={1} value={draft} disabled={disabled}
        aria-label="输入问题" placeholder={placeholder}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={onKeyDown} />
      <button type="submit" className="chat-send" aria-label="发送" title="发送"
        disabled={disabled || busy || !draft.trim()}>
        <ArrowUp size={16} />
      </button>
    </form>
  </div>
}
