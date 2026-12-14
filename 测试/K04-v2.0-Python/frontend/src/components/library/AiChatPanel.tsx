import { useEffect, useRef, useState } from 'react'
import { api } from '../../services/api'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

const SUGGESTIONS = [
  '这批文献主要用了哪些研究方法？',
  '有哪些关于水洗耐久性的结论？',
  '帮我找出还没有被回答的问题。',
]

export default function AiChatPanel({ docIds = [] }: { docIds?: string[] }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [configured, setConfigured] = useState<boolean | null>(null)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.aiStatus().then(status => setConfigured(status.configured)).catch(() => setConfigured(false))
  }, [])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [messages, busy])

  const send = async (text: string) => {
    const content = text.trim()
    if (!content || busy) return
    if (configured === false) {
      setError('请先配置 DeepSeek（DEEPSEEK_API_KEY）后再使用 AI 对话')
      return
    }
    setBusy(true); setError('')
    const history = messages.map(item => ({ role: item.role, content: item.content }))
    setMessages(prev => [...prev, { role: 'user', content }])
    setDraft('')
    try {
      const result = await api.aiChat(content, history, docIds)
      setMessages(prev => [...prev, { role: 'assistant', content: result.reply }])
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : 'AI 对话失败')
    } finally { setBusy(false) }
  }

  return <div className="panel chat">
    <div className="row" style={{ marginBottom: 8 }}>
      <h3 style={{ margin: 0, border: 0, padding: 0 }}>问问 Light</h3>
      <span className="spacer" />
      <span className={`status-dot ${configured ? 'ok' : 'warn'}`} />
      <span className="small muted">{configured === null ? '检查中' : configured ? 'DeepSeek 已连接' : '未配置'}</span>
    </div>
    <p className="small muted" style={{ marginTop: 0 }}>
      只依据库内文献回答，不编造论文与数据；涉及结论时请回原文核对。
    </p>
    <div className="chat-log" ref={logRef}>
      {messages.length === 0 && <div className="small muted">
        可以这样问：
        {SUGGESTIONS.map(text => <button key={text} className="chat-suggest" onClick={() => void send(text)}>{text}</button>)}
      </div>}
      {messages.map((message, index) => <div key={index} className={`chat-msg ${message.role}`}>
        {message.content}
      </div>)}
      {busy && <div className="chat-msg assistant muted">正在查阅文献…</div>}
    </div>
    {error && <p className="small" style={{ color: 'var(--madder)', margin: '6px 0 0' }}>{error}</p>}
    <div className="chat-input">
      <textarea placeholder={configured === false ? '请先配置 DeepSeek' : '就这批文献提问，Enter 发送，Shift+Enter 换行'}
        value={draft} style={{ minHeight: 64 }}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void send(draft)
          }
        }} />
      <button className="primary" disabled={busy || !draft.trim() || configured === false}
        onClick={() => void send(draft)}>
        {busy ? '思考中…' : '发送'}
      </button>
    </div>
  </div>
}
