// 主题系统（独立实现，机制与队长原项目一致但存储键隔离：zm-scheme / zm-mode）。
// 三套方案 blue / sage / graphite，每套支持 light / dark / auto；主题与明暗独立。
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type Scheme = 'blue' | 'sage' | 'graphite'
export type Choice = 'auto' | Scheme
export type Mode = 'light' | 'dark'

interface ThemeCtx {
  choice: Choice
  mode: Mode
  setChoice: (c: Choice) => void
  setMode: (m: Mode) => void
}
const Ctx = createContext<ThemeCtx>({ choice: 'auto', mode: 'light', setChoice: () => {}, setMode: () => {} })

function systemDark() { return window.matchMedia('(prefers-color-scheme: dark)').matches }
function resolveScheme(choice: Choice, dark: boolean): Scheme {
  if (choice === 'auto') return dark ? 'graphite' : 'blue'
  return choice
}
function resolveMode(choice: Choice, mode: Mode, dark: boolean): Mode {
  return choice === 'auto' ? (dark ? 'dark' : 'light') : mode
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<Choice>(() => (localStorage.getItem('zm-scheme') as Choice) || 'auto')
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem('zm-mode') as Mode) || 'light')

  useEffect(() => {
    const apply = () => {
      const dark = systemDark()
      const scheme = resolveScheme(choice, dark)
      const resolvedMode = resolveMode(choice, mode, dark)
      const root = document.documentElement
      root.dataset.theme = scheme
      root.dataset.mode = resolvedMode
      root.style.colorScheme = resolvedMode
    }
    apply()
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [choice, mode])

  const setChoice = (c: Choice) => { setChoiceState(c); localStorage.setItem('zm-scheme', c) }
  const setMode = (m: Mode) => { setModeState(m); localStorage.setItem('zm-mode', m) }

  return <Ctx.Provider value={{ choice, mode, setChoice, setMode }}>{children}</Ctx.Provider>
}

export function useTheme() { return useContext(Ctx) }
