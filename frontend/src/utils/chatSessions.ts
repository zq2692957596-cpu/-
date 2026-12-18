import { useEffect, useState } from 'react'

/**
 * 聊天会话的本地存储层。
 *
 * 项目与文献走后端接口，但会话本身没有后端存储，因此会话记录放在浏览器本地：
 * 侧栏「项目」「最近」两块列表与聊天页共用同一份记录，移动归属只改归属字段，
 * 会话 ID、消息、链接与最后聊天时间都不变。
 *
 * 本地存储不可用时（隐私模式、存储配额满）自动降级为内存存储，功能仍可用，
 * 只是刷新后不保留；界面按 localOnly 标记提示复制链接仅当前浏览器有效。
 */

const STORAGE_KEY = 'k04-chat-sessions'
const LEGACY_KEY = 'k04-chat-sessions-v1'

export interface ChatSource {
  id: string
  label: string
  title: string
}

export interface SessionMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  failed?: boolean
  documents?: ChatSource[]
  createdAt: string
}

/** 会话状态：归属项目、置顶、归档与锁定都在这里，跨列表共用。 */
export interface ChatSession {
  id: string
  title: string
  /** 所属项目 id；为空表示不在任何项目里，仍可在「最近」打开。 */
  projectId: string
  pinned: boolean
  archived: boolean
  locked: boolean
  createdAt: string
  /** 最后聊天时间，最近列表按它倒序。 */
  lastChatAt: string
  messages: SessionMessage[]
}

type Listener = () => void

const listeners = new Set<Listener>()
let memoryOnly = false
let cache: ChatSession[] | null = null

function emit() { listeners.forEach(listener => listener()) }

function safeParse(raw: string | null): ChatSession[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(item => item && typeof item.id === 'string').map(item => ({
      id: item.id,
      title: String(item.title || '新对话'),
      projectId: String(item.projectId || ''),
      pinned: Boolean(item.pinned),
      archived: Boolean(item.archived),
      locked: Boolean(item.locked),
      createdAt: String(item.createdAt || ''),
      lastChatAt: String(item.lastChatAt || item.createdAt || ''),
      messages: Array.isArray(item.messages) ? item.messages : [],
    }))
  } catch { return [] }
}

function read(): ChatSession[] {
  if (cache) return cache
  try {
    cache = safeParse(localStorage.getItem(STORAGE_KEY))
  } catch {
    memoryOnly = true
    cache = []
  }
  return cache
}

function write(sessions: ChatSession[]): boolean {
  cache = sessions
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions))
    memoryOnly = false
    return true
  } catch {
    // 存储失败或不可用：保留内存数据并标记为仅本地内存
    memoryOnly = true
    return false
  }
}

/** 本地存储不可用时为真；此时复制链接只能提示仅当前浏览器有效。 */
export function isMemoryOnly(): boolean { return memoryOnly }

function commit(sessions: ChatSession[]): boolean {
  const ok = write(sessions)
  emit()
  return ok
}

function nowIso() { return new Date().toISOString() }

function newId() {
  const random = Math.random().toString(36).slice(2, 8)
  return `s_${Date.now().toString(36)}${random}`
}

/** 读取全部会话。 */
export function listSessions(): ChatSession[] { return read() }

/** 按 id 读取单个会话。 */
export function getSession(id: string): ChatSession | undefined {
  return read().find(session => session.id === id)
}

/**
 * 新建会话；传入 projectId 时自动归入该项目。
 * 返回新建的会话记录。
 */
export function createSession(projectId = '', title = '新对话'): ChatSession {
  const stamp = nowIso()
  const session: ChatSession = {
    id: newId(), title, projectId, pinned: false, archived: false, locked: false,
    createdAt: stamp, lastChatAt: stamp, messages: [],
  }
  commit([session, ...read()])
  return session
}

/**
 * 更新会话字段。未提供的字段保持原值。
 * 返回更新后的会话；会话不存在时返回 undefined。
 */
export function updateSession(id: string, patch: Partial<ChatSession>): ChatSession | undefined {
  const sessions = read()
  const index = sessions.findIndex(session => session.id === id)
  if (index < 0) return undefined
  const next = { ...sessions[index], ...patch, id: sessions[index].id }
  const updated = [...sessions]
  updated[index] = next
  commit(updated)
  return next
}

/**
 * 追加消息到指定会话。异步回复必须带着发起请求时的会话 id 写回，
 * 即使用户在等待期间切换到了别的会话，消息也不会串到别处。
 */
export function appendMessage(id: string, message: SessionMessage): boolean {
  const sessions = read()
  const index = sessions.findIndex(session => session.id === id)
  if (index < 0) return false
  const next: ChatSession = {
    ...sessions[index],
    messages: [...sessions[index].messages, message],
    lastChatAt: message.createdAt || nowIso(),
  }
  const updated = [...sessions]
  updated[index] = next
  return commit(updated)
}

/** 更新会话里的一条消息（例如把失败的那条标记出来）。 */
export function patchMessage(sessionId: string, messageId: string, patch: Partial<SessionMessage>): boolean {
  const sessions = read()
  const index = sessions.findIndex(session => session.id === sessionId)
  if (index < 0) return false
  const target = sessions[index]
  const messages = target.messages.map(message =>
    message.id === messageId ? { ...message, ...patch, id: message.id } : message)
  const updated = [...sessions]
  updated[index] = { ...target, messages }
  return commit(updated)
}

/** 用消息列表整体替换会话消息（用于重发、删除单条等场景）。 */
export function setMessages(id: string, messages: SessionMessage[]): boolean {
  const sessions = read()
  const index = sessions.findIndex(session => session.id === id)
  if (index < 0) return false
  const updated = [...sessions]
  updated[index] = { ...sessions[index], messages, lastChatAt: nowIso() }
  return commit(updated)
}

/** 删除会话。 */
export function deleteSession(id: string): boolean {
  const sessions = read()
  const next = sessions.filter(session => session.id !== id)
  if (next.length === sessions.length) return false
  return commit(next)
}

/** 把会话移入项目；projectId 为空表示从项目中移除。归属变化不改动 id、消息与时间。 */
export function moveSessionToProject(id: string, projectId: string): ChatSession | undefined {
  return updateSession(id, { projectId })
}

/** 生成消息 id。 */
export function newMessageId(): string {
  return `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

/**
 * 从路由路径里取出当前会话 id。
 * 应用用 HashRouter，location.pathname 就是 hash 里的真实路径。
 */
export function sessionIdFromPath(pathname: string): string {
  const match = /^\/chat\/([^/?#]+)/.exec(pathname || '')
  return match ? decodeURIComponent(match[1]) : ''
}

/**
 * 是否有实质内容（按消息内容判断，不看标题）。
 * 空白草稿：没有任何一条非空消息；标题叫「新对话」但只要发过消息就算真实对话，不能隐藏。
 */
export function hasContent(session: ChatSession): boolean {
  return session.messages.some(message => Boolean(message.content && message.content.trim()))
}

/** 取出归属某个项目的会话：只列有内容的，空白草稿保留数据但不出现在列表。 */
export function sessionsOfProject(projectId: string, sessions = read(), sort: ChatSort = 'updated'): ChatSession[] {
  return sortSessionsBy(
    sessions.filter(session => session.projectId === projectId && hasContent(session)), sort)
}

/** 「最近」列表的筛选口径：全部（不含归档）、置顶、归档。 */
export type RecentFilter = 'all' | 'pinned' | 'archived'

export function filterRecent(sessions: ChatSession[], filter: RecentFilter): ChatSession[] {
  const real = sessions.filter(session => hasContent(session))
  if (filter === 'pinned') return sortSessions(real.filter(session => session.pinned && !session.archived))
  if (filter === 'archived') return sortSessions(real.filter(session => session.archived))
  return sortSessions(real.filter(session => !session.archived))
}

/** 侧栏会话排序口径：最近更新（最后聊天时间）或创建时间，均为新在前。 */
export type ChatSort = 'updated' | 'created'

/**
 * 最近列表排序：置顶优先，其余按最后聊天时间倒序。
 */
export function sortSessions(sessions: ChatSession[]): ChatSession[] {
  return [...sessions].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return (b.lastChatAt || b.createdAt).localeCompare(a.lastChatAt || a.createdAt)
  })
}

/** 按指定字段排序会话（置顶优先）：updated 用最后聊天时间，created 用创建时间。 */
export function sortSessionsBy(sessions: ChatSession[], sort: ChatSort): ChatSession[] {
  return [...sessions].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const key = (s: ChatSession) => sort === 'created'
      ? (s.createdAt || '')
      : (s.lastChatAt || s.createdAt || '')
    return key(b).localeCompare(key(a))
  })
}

/** 会话在侧栏显示的短标题：过长时省略。 */
export function sessionLabel(session: ChatSession): string {
  const title = (session.title || '新对话').trim() || '新对话'
  return title.length > 40 ? `${title.slice(0, 40)}…` : title
}

/** 把会话消息转成可分享的纯文本。 */
export function sessionToText(session: ChatSession): string {
  const lines = [`# ${session.title || '新对话'}`, '']
  session.messages.forEach(message => {
    lines.push(message.role === 'user' ? `我：${message.content}` : `Light：${message.content}`)
    if (message.documents?.length) {
      lines.push(`来源：${message.documents.map(doc => `${doc.label} ${doc.title}`).join('；')}`)
    }
    lines.push('')
  })
  return lines.join('\n')
}

/** 订阅会话变化，供 React 组件刷新列表。 */
export function subscribeSessions(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 在组件里读取会话列表；任何写入都会触发重渲染。 */
export function useSessions(): ChatSession[] {
  const [sessions, setSessions] = useState<ChatSession[]>(() => listSessions())
  useEffect(() => subscribeSessions(() => setSessions(listSessions())), [])
  return sessions
}

/** 清空全部本地会话（仅供测试与个人资料页的「清除本地数据」使用）。 */
export function clearSessions(): void {
  try { localStorage.removeItem(LEGACY_KEY) } catch { /* 忽略存储异常 */ }
  commit([])
}
