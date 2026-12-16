// 后端状态探测：启动时检查后端是否可达、AI 是否已配置。
// 结果用于 capabilities.ts 提升能力状态，避免把 demo 冒充 real。
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '@/services/api'

interface BackendState {
  online: boolean
  aiConfigured: boolean | null
  provider: string
  model: string
  checked: boolean
}

const BackendContext = createContext<BackendState>({ online: false, aiConfigured: null, provider: '', model: '', checked: false })

export function BackendProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<BackendState>({ online: false, aiConfigured: null, provider: '', model: '', checked: false })
  useEffect(() => {
    let alive = true
    Promise.allSettled([api.health(), api.aiStatus()]).then(([health, ai]) => {
      if (!alive) return
      const online = health.status === 'fulfilled'
      const aiOk = ai.status === 'fulfilled' ? ai.value : null
      setState({
        online,
        aiConfigured: aiOk ? Boolean(aiOk.configured) : null,
        provider: aiOk?.provider || '',
        model: aiOk?.model || '',
        checked: true,
      })
    })
    return () => { alive = false }
  }, [])
  return <BackendContext.Provider value={state}>{children}</BackendContext.Provider>
}

export function useBackend() { return useContext(BackendContext) }
