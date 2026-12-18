import { useEffect, useState } from 'react'
import {
  Archive, ArchiveRestore, FolderInput, FolderPlus, FolderX, Link2, Lock, LockOpen,
  MoreHorizontal, Pencil, Pin, PinOff, Share2, Trash2,
} from 'lucide-react'
import ActionMenu, { MenuCheck } from './ActionMenu'
import type { MenuItem } from './ActionMenu'
import { api } from '../../services/api'
import type { Project } from '../../types'
import {
  isMemoryOnly, moveSessionToProject, sessionToText, updateSession,
} from '../../utils/chatSessions'
import type { ChatSession } from '../../utils/chatSessions'
import { projectDisplayName } from '../../utils/projects'

/**
 * 会话操作菜单：项目内列表与「最近」列表复用同一份菜单。
 * 三组分别是：
 * ① 置顶/取消置顶、重命名、分享文本、复制链接、锁定/解锁
 * ② 当前所属项目、移至项目、从项目中移除
 * ③ 归档/取消归档、删除
 *
 * 锁定后的会话可阅读、可解锁，但不能续聊、修改或删除。
 */

export interface SessionMenuHandlers {
  /** 打开重命名输入框。 */
  onRename: (session: ChatSession) => void
  /** 打开删除确认框。 */
  onDelete: (session: ChatSession) => void
  /** 提示信息（复制失败、仅当前浏览器有效等）。 */
  notify: (message: string) => void
  /** 项目列表变化后刷新，保证移动选择器看到真实项目。 */
  refreshProjects: () => void
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* 退回下面的兜底方案 */ }
  try {
    // 剪贴板接口不可用时退回 execCommand，保证「复制文本」仍可用
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '0'
    area.style.left = '-9999px'
    area.style.opacity = '0'
    document.body.append(area)
    area.focus()
    area.select()
    area.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch { return false }
}

export default function SessionMenu({ session, projects, handlers }: {
  session: ChatSession
  projects: Project[]
  handlers: SessionMenuHandlers
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'menu' | 'move'>('menu')
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { if (!open) setView('menu') }, [open])

  const owner = projects.find(project => project.id === session.projectId)
  const otherProjects = projects.filter(project => project.id !== session.projectId)

  const close = () => setOpen(false)

  const handleCopyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#/chat/${session.id}`
    const ok = await copyText(url)
    if (!ok) { handlers.notify('复制链接失败，请手动复制地址栏链接。'); return }
    handlers.notify(isMemoryOnly()
      ? '链接已复制。当前浏览器未启用本地存储，仅当前浏览器有效。'
      : '链接已复制。仅当前浏览器有效，其他设备看不到这条对话。')
  }

  const handleShareText = async () => {
    const ok = await copyText(sessionToText(session))
    if (!ok) { handlers.notify('分享文本不可用，请手动选中复制。'); return }
    handlers.notify('对话文本已复制，可直接粘贴分享。')
  }

  const items: MenuItem[] = [
    {
      key: 'pin', group: '会话', label: session.pinned ? '取消置顶' : '置顶', hint: 'P',
      icon: session.pinned ? <PinOff size={15} /> : <Pin size={15} />,
      onSelect: () => updateSession(session.id, { pinned: !session.pinned }),
    },
    {
      key: 'rename', label: '重命名', hint: 'R', icon: <Pencil size={15} />,
      disabled: session.locked,
      onSelect: () => handlers.onRename(session),
    },
    { key: 'share', label: '分享文本', icon: <Share2 size={15} />, onSelect: () => void handleShareText() },
    { key: 'link', label: '复制链接', icon: <Link2 size={15} />, onSelect: () => void handleCopyLink() },
    {
      key: 'lock', label: session.locked ? '解锁' : '锁定',
      icon: session.locked ? <LockOpen size={15} /> : <Lock size={15} />,
      onSelect: () => updateSession(session.id, { locked: !session.locked }),
    },
    {
      key: 'owner', group: '项目归属', label: owner ? ownerDisplay(owner) : '不在任何项目',
      disabled: true, icon: owner ? <MenuCheck /> : undefined,
    },
    {
      key: 'move', label: '移至项目', icon: <FolderInput size={15} />,
      more: true, keepOpen: true, onSelect: () => setView('move'),
    },
    {
      key: 'remove', label: '从项目中移除', disabled: !session.projectId,
      icon: <FolderX size={15} />,
      onSelect: () => {
        moveSessionToProject(session.id, '')
        handlers.notify('已从项目中移除，对话仍保留在「最近」。')
      },
    },
    {
      key: 'archive', group: '管理', label: session.archived ? '取消归档' : '归档', hint: 'A',
      icon: session.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />,
      disabled: session.locked,
      onSelect: () => updateSession(session.id, { archived: !session.archived }),
    },
    {
      key: 'delete', label: '删除', danger: true, disabled: session.locked,
      icon: <Trash2 size={15} />,
      onSelect: () => handlers.onDelete(session),
    },
  ]

  function ownerDisplay(project: Project) {
    return projectDisplayName(project, projects)
  }

  const createProjectAndMove = async () => {
    const trimmed = newName.trim()
    if (!trimmed) return
    setBusy(true); setError('')
    try {
      const project = await api.createProject(trimmed)
      moveSessionToProject(session.id, project.id)
      handlers.refreshProjects()
      handlers.notify(`已新建项目「${project.name}」并把对话移入。`)
      setCreating(false); setNewName(''); setView('menu')
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '新建项目失败')
    } finally { setBusy(false) }
  }

  /** 「移至项目」二级选择器：列出真实项目，标记当前归属。 */
  const moveView = (
    <div className="action-submenu" role="menu" aria-label="移至项目">
      <p className="action-menu-group">移至项目</p>
      {owner && <button type="button" role="menuitem" data-menu-item className="action-menu-item" disabled>
        <span className="action-menu-icon" aria-hidden><MenuCheck /></span>
        <span className="action-menu-label">{ownerDisplay(owner)}</span>
        <span className="action-menu-hint" aria-hidden>当前</span>
      </button>}
      {otherProjects.map(project => <button key={project.id} type="button" role="menuitem" data-menu-item
        className="action-menu-item"
        onClick={() => {
          moveSessionToProject(session.id, project.id)
          handlers.notify(`已移至「${ownerDisplay(project)}」。`)
          close()
        }}>
        <span className="action-menu-label">{ownerDisplay(project)}</span>
      </button>)}
      {otherProjects.length === 0 && !owner && <p className="action-submenu-note">还没有其他项目。</p>}
      <button type="button" role="menuitem" data-menu-item className="action-menu-item"
        onClick={() => { close(); setCreating(true); setError('') }}>
        <span className="action-menu-icon" aria-hidden><FolderPlus size={15} /></span>
        <span className="action-menu-label">新建项目并移入</span>
      </button>
      <button type="button" role="menuitem" data-menu-item className="action-menu-item is-back"
        onClick={() => setView('menu')}>
        <span className="action-menu-label">返回</span>
      </button>
    </div>
  )

  return <>
    <div className="session-menu-wrap" onClick={event => event.stopPropagation()}>
      <ActionMenu
        open={open}
        onClose={close}
        label="对话操作"
        items={view === 'menu' ? items : undefined}
        children={view === 'move' ? moveView : undefined}
        trigger={<button type="button" className="icon-btn session-more" data-tip="更多"
          aria-label={`${session.title} 的更多操作`} title="更多"
          aria-expanded={open}
          onClick={event => {
            event.stopPropagation()
            setOpen(value => !value)
          }}>
          <MoreHorizontal size={15} />
        </button>}
      />
    </div>

    {creating && <div className="modal-mask" onClick={() => setCreating(false)}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="新建项目并移入"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>新建项目并移入</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={() => setCreating(false)}>×</button>
        </div>
        <label className="field">
          <span>项目名称</span>
          <input value={newName} maxLength={60} placeholder="给这个项目起个名字"
            onChange={event => setNewName(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') void createProjectAndMove() }} />
        </label>
        <p className="small muted">新建后当前对话会移入该项目，对话内容与链接保持不变。</p>
        {error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <div className="modal-foot">
          <button type="button" onClick={() => setCreating(false)}>取消</button>
          <button type="button" className="primary" disabled={!newName.trim() || busy}
            onClick={() => void createProjectAndMove()}>
            {busy ? '创建中…' : '创建并移入'}
          </button>
        </div>
      </div>
    </div>}
  </>
}
