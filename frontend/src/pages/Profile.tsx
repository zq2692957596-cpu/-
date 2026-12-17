import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, tokenStore, type AuthUser } from '../services/api'

export default function Profile() {
  const navigate = useNavigate()
  const [user, setUser] = useState<AuthUser | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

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
    } catch (exc) {
      setMessage(exc instanceof Error ? exc.message : '保存失败')
    } finally { setBusy(false) }
  }

  const logout = async () => {
    try { await api.logout() } catch { /* 本地令牌始终清除 */ }
    tokenStore.clear(); navigate('/login')
  }

  return <div>
    <div className="eyebrow">Account / Profile</div>
    <h1>个人资料</h1>
    <div className="panel" style={{ maxWidth: 480 }}>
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
  </div>
}
