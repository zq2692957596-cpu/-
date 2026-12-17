import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, tokenStore, type AuthUser } from '../services/api'
import { dashboard } from '../components/layout/navigation'
import { clearCurrentUser, refreshCurrentUser } from '../utils/currentUser'
import { importHintDisabled, setImportHintDisabled } from '../utils/importHint'

export default function Profile() {
  const navigate = useNavigate()
  const [user, setUser] = useState<AuthUser | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [hintOff, setHintOff] = useState(() => importHintDisabled())

  useEffect(() => {
    if (!tokenStore.get()) { navigate('/login'); return }
    api.me().then(result => { setUser(result); setDisplayName(result.display_name) })
      .catch(() => { tokenStore.clear(); navigate('/login') })
  }, [navigate])

  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage('')
    try {
      const updated = await api.updateProfile(displayName)
      setUser(updated); setMessage('已保存')
      refreshCurrentUser()
    } catch (exc) {
      setMessage(exc instanceof Error ? exc.message : '保存失败')
    } finally { setBusy(false) }
  }

  const logout = async () => {
    try { await api.logout() } catch { /* 本地令牌始终清除 */ }
    tokenStore.clear(); clearCurrentUser(); navigate('/login')
  }

  const toggleHint = (off: boolean) => {
    setImportHintDisabled(off)
    setHintOff(off)
    setMessage(off ? '已关闭导入成功引导提示' : '已恢复导入成功引导提示')
  }

  return <div>
    <div className="eyebrow">Account / Profile</div>
    <h1>个人资料</h1>
    <div className="grid-2">
      <div className="panel">
        {!user ? <p className="small muted">正在读取账号…</p> : <>
          <p className="small">账号：{user.username}</p>
          <form onSubmit={save}>
            <label className="field">
              <span>昵称</span>
              <input value={displayName} onChange={e => setDisplayName(e.target.value)} maxLength={40} />
            </label>
            {message && <p className="small muted" role="status">{message}</p>}
            <div className="row" style={{ marginTop: 12 }}>
              <button type="submit" className="primary" disabled={busy}>保存</button>
              <button type="button" className="ghost" onClick={() => void logout()}>退出登录</button>
            </div>
          </form>
        </>}
      </div>

      {/* 个人附属功能：数据看板从侧栏迁到这里，作为账号下的个人视角入口 */}
      <div className="panel">
        <h3>个人数据</h3>
        <p className="small muted">数据看板统计你自己的检索、导入与 AI 对话使用情况，属于个人附属功能，不占用主导航位置。</p>
        <Link className="btn-light" to={dashboard.path}>
          <dashboard.icon size={15} /> {dashboard.label}
        </Link>
      </div>

      {/* 导入引导提示偏好：可在个人资料里重置 */}
      <div className="panel">
        <h3>导入引导提示</h3>
        <p className="small muted">
          文献导入成功后，页面右上角会弹出引导提示，帮你直接进入分析。开启「不再提示」后该提示不再出现，可在此处恢复。
        </p>
        <label className="small">
          <input type="checkbox" checked={hintOff}
            onChange={event => toggleHint(event.target.checked)} /> 不再显示导入成功引导提示
        </label>
      </div>
    </div>
  </div>
}
