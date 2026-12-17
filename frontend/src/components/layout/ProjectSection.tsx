import { useCallback, useEffect, useState } from 'react'
import { Check, ChevronDown, Folder, Lightbulb, Plus, X } from 'lucide-react'
import { api } from '../../services/api'
import type { Project } from '../../types'

/**
 * 侧栏「项目」模块：项目用于把聊天、文件与自定义指令集中保存。
 * 收起态只有「项目 + 下拉箭头 + 新建」这一行，展开后列出已有项目供切换。
 * 「+」打开创建项目弹窗，可选择记忆模式。
 */

const MEMORY_OPTIONS: { value: Project['memory_mode']; label: string; description: string }[] = [
  {
    value: 'default',
    label: '默认记忆',
    description: '此项目可访问其他聊天中的记忆，其他聊天也可访问此项目的记忆。',
  },
  {
    value: 'project_only',
    label: '仅限项目的记忆',
    description: '此项目只能访问自己的记忆，其记忆不会向外部聊天公开。此类项目无法使用云端工作。',
  },
]

/** 当前选中的项目记在本地，刷新后仍停留在同一项目 */
const ACTIVE_KEY = 'k04-active-project'

export default function ProjectSection() {
  const [projects, setProjects] = useState<Project[]>([])
  const [expanded, setExpanded] = useState(false)
  const [active, setActive] = useState(() => localStorage.getItem(ACTIVE_KEY) || '')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [mode, setMode] = useState<Project['memory_mode']>('default')
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const result = await api.projects()
      setProjects(result.items)
    } catch { /* 项目读取失败不阻塞导航 */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const select = (id: string) => {
    setActive(id)
    localStorage.setItem(ACTIVE_KEY, id)
    setExpanded(false)
  }

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true); setError('')
    try {
      const project = await api.createProject(trimmed, mode)
      await load()
      setActive(project.id)
      localStorage.setItem(ACTIVE_KEY, project.id)
      setCreating(false); setName(''); setMode('default'); setMenuOpen(false)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '创建项目失败')
    } finally { setBusy(false) }
  }

  const closeDialog = () => {
    setCreating(false); setName(''); setMode('default'); setMenuOpen(false); setError('')
  }

  const modeLabel = MEMORY_OPTIONS.find(option => option.value === mode)?.label || '默认记忆'
  const activeName = projects.find(project => project.id === active)?.name

  return <>
    <div className="projects">
      <div className="projects-head">
        <button type="button" className="projects-toggle" aria-expanded={expanded}
          aria-label="项目" title="项目"
          onClick={() => setExpanded(value => !value)}>
          <span className="label">项目</span>
          <ChevronDown size={15} className={expanded ? 'expanded' : ''} />
        </button>
        <button type="button" className="icon-btn projects-add" data-tip="新建项目"
          aria-label="新建项目" title="新建项目" onClick={() => { setCreating(true); setError('') }}>
          <Plus size={15} />
        </button>
      </div>

      {expanded && <div className="projects-list">
        {projects.length === 0
          ? <p className="small muted projects-empty">还没有项目。点「+」新建一个，把聊天与文献集中保存。</p>
          : projects.map(project => <button type="button" key={project.id}
            className={`project-row${active === project.id ? ' active' : ''}`}
            aria-current={active === project.id ? 'true' : undefined}
            onClick={() => select(project.id)}>
            <Folder size={13} aria-hidden />
            <span className="label">{project.name}</span>
            {project.memory_mode === 'project_only' && <span className="kw">独立记忆</span>}
          </button>)}
      </div>}
      {!expanded && activeName && <p className="small muted projects-current">当前项目：{activeName}</p>}
    </div>

    {/* 创建项目弹窗 */}
    {creating && <div className="modal-mask" onClick={closeDialog}>
      <div className="modal-card project-dialog" role="dialog" aria-modal="true" aria-label="创建项目"
        onClick={event => event.stopPropagation()}>
        <div className="modal-head">
          <h3>创建项目</h3>
          <button type="button" className="icon-btn" data-tip="关闭" aria-label="关闭" title="关闭"
            onClick={closeDialog}><X size={16} /></button>
        </div>

        <label className="field">
          <span>项目名称</span>
          <span className="project-name-input">
            <Folder size={16} aria-hidden />
            <input value={name} placeholder="哥本哈根之旅" maxLength={60}
              onChange={event => setName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') void submit() }} />
          </span>
        </label>

        <div className="project-tip">
          <Lightbulb size={17} aria-hidden />
          <p>项目功能可将聊天、文件和自定义指令集中保存。可将其用于持续进行的工作，或仅用于保持内容整洁有序。</p>
        </div>

        {error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}

        <div className="modal-foot">
          <div className="memory-select">
            <button type="button" className="memory-button" aria-expanded={menuOpen}
              aria-haspopup="listbox" onClick={() => setMenuOpen(value => !value)}>
              <span>{modeLabel}</span><ChevronDown size={15} className={menuOpen ? 'expanded' : ''} />
            </button>
            {menuOpen && <div className="memory-menu" role="listbox">
              {MEMORY_OPTIONS.map(option => <button type="button" key={option.value} role="option"
                className={`memory-option${mode === option.value ? ' active' : ''}`}
                aria-selected={mode === option.value}
                onClick={() => { setMode(option.value); setMenuOpen(false) }}>
                <span className="memory-option-text">
                  <strong>{option.label}</strong>
                  <span className="small muted">{option.description}</span>
                </span>
                {mode === option.value && <Check size={15} aria-hidden />}
              </button>)}
            </div>}
          </div>
          <button type="button" className="primary" disabled={!name.trim() || busy}
            onClick={() => void submit()}>
            {busy ? '创建中…' : '创建项目'}
          </button>
        </div>
      </div>
    </div>}
  </>
}
