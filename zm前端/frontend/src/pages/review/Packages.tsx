// 一级导航二 · 二级2：素材包管理（已与「阶段性素材包」合并为同一入口）
// 素材包保留来源、版本、核验状态，支持编辑与导出。
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Plus } from 'lucide-react'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { MOCK_PACKAGES } from '@/services/mock'
import type { Entry } from '@/types'

export function Packages() {
  const { task, goStage } = useResearchTask()
  const { online } = useBackend()
  const [packages, setPackages] = useState<Entry[]>([])
  const [demo, setDemo] = useState(false)
  const [title, setTitle] = useState('')
  const [msg, setMsg] = useState('')

  const load = async () => {
    if (online) {
      try {
        const list = await api.entries('package')
        setPackages(list || []); setDemo(false); return
      } catch { /* 降级 */ }
    }
    setPackages(MOCK_PACKAGES); setDemo(true)
  }
  useEffect(() => { void load() }, [online]) // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    if (!title.trim()) return alert('请输入素材包标题')
    if (!online || demo) {
      setPackages((p) => [{ id: `demo-${Date.now()}`, kind: 'package', title, body: '（演示素材包）', doc_ids: task.selectedIds, version: 1, verify_status: '待核验' }, ...p])
      setMsg('演示模式：素材包仅在本次会话中创建，未写入后端。')
      setTitle(''); return
    }
    try {
      await api.saveEntry('package', { kind: 'package', title, body: '', doc_ids: task.selectedIds })
      await load(); setTitle(''); setMsg('素材包已保存到后端。')
    } catch (e) { setMsg(`保存失败：${e instanceof Error ? e.message : '未知错误'}`) }
  }

  const remove = async (id: string) => {
    if (!online || demo || id.startsWith('demo-')) {
      setPackages((p) => p.filter((x) => x.id !== id)); return
    }
    await api.deleteEntry('package', id); await load()
  }

  return (
    <div>
      <div className="page-head">
        <div><h2>素材包管理</h2><p>把不同主题、文献范围与章节的综述素材整理成阶段性素材包，保留来源、版本与核验状态，支持后续编辑与导出。资料中心的「阶段性素材包」已合并至此，避免重复入口。</p></div>
        <StatusTag feature="packages" />
      </div>
      <StageBar current="export" />
      <StatusNotice feature="packages" />
      {msg && <div className="notice">{msg}</div>}

      <div className="paper">
        <div className="row">
          <div className="field" style={{ flex: '1 1 320px' }}>
            <label>新建阶段性素材包</label>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：可穿戴传感水洗耐久性 · 素材包 v1" />
          </div>
          <button className="btn primary" onClick={() => void create()}><Plus size={15} /> 创建</button>
        </div>
      </div>

      <div className="table-scroll">
        <table>
          <thead><tr><th>标题</th><th>来源文献</th><th>版本</th><th>核验状态</th><th>更新时间</th><th>操作</th></tr></thead>
          <tbody>
            {packages.map((p) => (
              <tr key={p.id}>
                <td className="wrap"><strong>{p.title}</strong></td>
                <td>{(p.doc_ids || []).join('、') || '—'}</td>
                <td>v{p.version ?? '—'}</td>
                <td><span className={`tag ${p.verify_status === '已核验' ? 'tag-real' : 'tag-pending'}`}>{p.verify_status || '待核验'}</span></td>
                <td>{p.updated_at ? new Date(p.updated_at).toLocaleDateString('zh-CN') : '—'}</td>
                <td>
                  <div className="row">
                    <a className="btn small" href={api.exportEntryUrl('package', p.id, 'md')} onClick={(e) => { if (demo || p.id.startsWith('demo-')) { e.preventDefault(); alert('演示模式：导出接口需后端支持。') } }}><Download size={13} /> 导出</a>
                    <button className="btn small" onClick={() => void remove(p.id)}>删除</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {packages.length === 0 && <div className="empty">暂无素材包。可创建阶段性素材包，或从综述素材整理中加入。</div>}

      <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
        <Link className="btn" to="/review/materials">上一步：综述素材整理</Link>
        <Link className="btn primary" to="/review/verify" onClick={() => goStage('export')}>下一步：素材核验与导出</Link>
      </div>
    </div>
  )
}
