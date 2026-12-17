import { useEffect, useState } from 'react'
import { api, tokenStore, type AuthUser } from '../services/api'

/**
 * 当前账号：模块级缓存一次请求，避免侧栏与个人资料页各拉一次 /api/auth/me。
 * 未登录（没有令牌）或后端未启用鉴权时返回 null，前端按本地用户展示。
 */
let cached: AuthUser | null = null
let pending: Promise<AuthUser | null> | null = null
const listeners = new Set<() => void>()

function emit() { listeners.forEach(listener => listener()) }

export function fetchCurrentUser(): Promise<AuthUser | null> {
  if (!tokenStore.get()) return Promise.resolve(null)
  if (cached) return Promise.resolve(cached)
  if (!pending) {
    pending = api.me()
      .then(user => { cached = user; return user })
      .catch(() => { cached = null; return null })
      .finally(() => { pending = null })
  }
  return pending
}

/** 退出登录后清掉缓存，侧栏头像随即回到本地用户状态。 */
export function clearCurrentUser(): void {
  cached = null
  emit()
}

/** 登录或改昵称后重新拉一次账号，侧栏头像与姓名立即跟着更新。 */
export function refreshCurrentUser(): void {
  cached = null
  pending = null
  void fetchCurrentUser().then(() => emit())
}

/** 显示名：优先昵称，其次登录名，都没有时给出中性称呼。 */
export function displayNameOf(user: AuthUser | null): string {
  const name = (user?.display_name || user?.username || '').trim()
  return name || '本地用户'
}

/** 头像缩写：登录名为英文时取前两个字母并大写，否则取显示名前两个字。 */
export function initialsOf(user: AuthUser | null, name: string): string {
  const account = (user?.username || '').trim()
  if (/^[A-Za-z]/.test(account)) return account.slice(0, 2).toUpperCase()
  return name.slice(0, 2) || '研'
}

/** 侧栏等位置使用的账号 Hook：首次挂载时读取一次当前账号，登录信息变化时同步刷新。 */
export function useCurrentUser(): AuthUser | null {
  const [user, setUser] = useState<AuthUser | null>(cached)
  useEffect(() => {
    const sync = () => setUser(cached)
    listeners.add(sync)
    void fetchCurrentUser().then(sync)
    return () => { listeners.delete(sync) }
  }, [])
  return user
}
