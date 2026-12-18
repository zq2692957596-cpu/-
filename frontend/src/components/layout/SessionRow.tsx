import { useState } from 'react'
import { Lock, Pin, X } from 'lucide-react'
import SessionMenu from './SessionMenu'
import { deleteSession, sessionLabel, updateSession } from '../../utils/chatSessions'
import type { ChatSession } from '../../utils/chatSessions'
import type { Project } from '../../types'

/**
 * 侧栏里的一条对话：项目内列表与「最近」列表共用。
 * 长标题省略、行尾「…」按钮始终可点，当前对话高亮，置顶与锁定都有标记。
 */
export default function SessionRow({ session, projects, current, onOpen, notify, refreshProjects }: {
  session: ChatSession
  projects: Project[]
  /** 是否是当前打开的对话。 */
  current: boolean
  onOpen: (session: ChatSession) => void
  notify: (message: string) => void
  refreshProjects: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(session.title)
  const [deleting, setDeleting] = useState(false)

  const startRename = () => {
    setTitle(session.title)
    setRenaming(true)
  }

  const saveRename = () => {
    const trimmed = title.trim()
    if (!trimmed) return
    updateSession(session.id, { title: trimmed })
    setRenaming(false)
    notify('已重命名对话。')
  }

  const confirmDelete = () => {
    deleteSession(session.id)
    setDeleting(false)
    notify(`已删除「${session.title}」，该对话无法恢复。`)
  }

  return <>
    <div className={`session-row${current ? ' is-current' : ''}${session.locked ? ' is-locked' : ''}`}>
      <button type="button" className="session-row-main"
        aria-current={current ? 'true' : undefined}
        title={session.title}
        onClick={() => onOpen(session)}>
        {session.pinned && <Pin size={12} className="session-pin" aria-label="已置顶" />}
        {session.locked && <Lock size={12} className="session-lock" aria-label="已锁定" />}
        <span className="session-title">{sessionLabel(session)}</span>
      </button>
      <SessionMenu session={session} projects={projects}
        handlers={{
          onRename: startRename,
          onDelete: () => setDeleting(true),
          notify,
          refreshProjects,
        }} />
    </div>

    {renaming && <div className="modal-mask" onClick={() => setRenaming(false)}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="重命名对话"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>重命名对话</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={() => setRenaming(false)}><X size={16} /></button>
        </div>
        <label className="field">
          <span>对话名称</span>
          <input value={title} maxLength={60} placeholder="给对话起个名字"
            onChange={event => setTitle(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') saveRename() }} />
        </label>
        <div className="modal-foot">
          <button type="button" onClick={() => setRenaming(false)}>取消</button>
          <button type="button" className="primary" disabled={!title.trim()}
            onClick={saveRename}>保存</button>
        </div>
      </div>
    </div>}

    {deleting && <div className="modal-mask" onClick={() => setDeleting(false)}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="删除对话"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>删除对话</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={() => setDeleting(false)}><X size={16} /></button>
        </div>
        <p className="confirm-text">确定删除「{session.title}」吗？</p>
        <p className="small muted">
          删除后这条对话与其中的消息会从本机移除，无法恢复；如果它属于某个项目，该项目本身不受影响。
        </p>
        <div className="modal-foot">
          <button type="button" onClick={() => setDeleting(false)}>取消</button>
          <button type="button" className="danger" onClick={confirmDelete}>删除</button>
        </div>
      </div>
    </div>}
  </>
}
