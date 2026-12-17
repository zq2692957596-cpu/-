import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, tokenStore } from '../services/api'
import { refreshCurrentUser } from '../utils/currentUser'

/** 本地账号登录 / 注册。默认部署可跳过，K04_REQUIRE_LOGIN=1 时写操作必须登录。 */
export default function Login() {
  const navigate = useNavigate()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      if (mode === 'register') {
        await api.register(username, password, displayName)
      }
      const result = await api.login(username, password)
      tokenStore.set(result.token)
      refreshCurrentUser()
      navigate('/')
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '登录失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return <div className="home">
    <div className="home-head">
      <h1 className="home-title">{mode === 'login' ? '登录 Light' : '创建账号'}</h1>
      <p className="small muted">
        {mode === 'login' ? '登录后可保存个人资料与使用受保护的科研操作。' : '账号仅保存在本机 SQLite 数据库，密码以 PBKDF2 加盐存储。'}
      </p>
    </div>
    <form className="panel" onSubmit={submit} style={{ maxWidth: 420, margin: '0 auto', padding: 24 }}>
      <label className="field">
        <span>账号</span>
        <input value={username} autoComplete="username" onChange={e => setUsername(e.target.value)}
          placeholder="3–32 个字符" />
      </label>
      {mode === 'register' && <label className="field">
        <span>昵称</span>
        <input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="可选" />
      </label>}
      <label className="field">
        <span>密码</span>
        <input type="password" value={password} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          onChange={e => setPassword(e.target.value)} placeholder="至少 8 位" />
      </label>
      {error && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}>
        <button type="button" className="ghost"
          onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>
          {mode === 'login' ? '没有账号？注册' : '已有账号？登录'}
        </button>
        <button type="submit" className="primary" disabled={busy}>{busy ? '请稍候…' : mode === 'login' ? '登录' : '注册并登录'}</button>
      </div>
    </form>
  </div>
}
