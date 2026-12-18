import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../services/api'
import type { ChatMessage } from './ChatPanel'

/**
 * 内嵌问答面板的消息状态。
 *
 * 与首页会话不同：这些面板不写入本地会话记录，只在当前页面内保留，
 * 但发送、失败重试与来源标注的规则完全一致。
 *
 * scope：内嵌面板都服务于「就文献提问」，默认按文献问答处理；
 * 传 'auto' 时后端只在用户明确提到文献时才带文献库上下文。
 */
export function useChatThread(docIds: string[] = [], scope: 'auto' | 'library' = 'library') {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const messagesRef = useRef<ChatMessage[]>([])
  const busyRef = useRef(false)
  const docIdsRef = useRef<string[]>(docIds)
  const scopeRef = useRef<'auto' | 'library'>(scope)

  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => { busyRef.current = busy }, [busy])
  useEffect(() => { docIdsRef.current = docIds })
  useEffect(() => { scopeRef.current = scope })

  const send = useCallback(async (text: string) => {
    const content = text.trim()
    if (!content || busyRef.current) return
    // 只把成功过的消息作为上下文
    const history = messagesRef.current
      .filter(item => !item.failed)
      .map(item => ({ role: item.role, content: item.content }))
    const id = `m${Date.now()}${Math.random().toString(36).slice(2, 6)}`
    busyRef.current = true
    setBusy(true)
    setError('')
    const withUser: ChatMessage[] = [...messagesRef.current, { id, role: 'user', content }]
    messagesRef.current = withUser
    setMessages(withUser)
    try {
      const result = await api.aiChat(content, history, docIdsRef.current, scopeRef.current)
      const reply: ChatMessage = {
        id: `${id}-a`, role: 'assistant', content: result.reply, documents: result.documents || [],
      }
      messagesRef.current = [...messagesRef.current, reply]
      setMessages(messagesRef.current)
    } catch (exc) {
      messagesRef.current = messagesRef.current.map(item => (
        item.id === id ? { ...item, failed: true } : item))
      setMessages(messagesRef.current)
      setError(exc instanceof Error ? exc.message : 'AI 对话失败')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [])

  /** 失败后重试：去掉失败的那条，按剩余消息重新提问。 */
  const retry = useCallback((message: ChatMessage) => {
    const rest = messagesRef.current.filter(item => item.id !== message.id)
    messagesRef.current = rest
    setMessages(rest)
    void send(message.content)
  }, [send])

  /** 切换对象（例如换一篇文献）时清空当前问答。 */
  const reset = useCallback(() => {
    messagesRef.current = []
    busyRef.current = false
    setMessages([])
    setError('')
    setBusy(false)
  }, [])

  return { messages, busy, error, send, retry, reset }
}
