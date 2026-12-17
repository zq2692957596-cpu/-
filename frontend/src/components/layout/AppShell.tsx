import { useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { workflow } from './navigation'
import LibrarySearch from './LibrarySearch'
import Sidebar from './Sidebar'
import TopBar from './TopBar'
import { api } from '../../services/api'
import { useData } from '../../hooks/useData'

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760)
  const [librarySearchOpen, setLibrarySearchOpen] = useState(false)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const main = useRef<HTMLElement>(null)
  const armed = useRef(false)
  const wheelAdvanced = useRef(false)
  const touchAdvanced = useRef(false)
  const idleTimer = useRef<number | null>(null)
  const touchStartY = useRef<number | null>(null)
  const navigating = useRef(false)

  // 侧栏直接跳转、浏览器前进后退都从顶部开始，并重置换页手势状态
  useEffect(() => {
    main.current?.scrollTo(0, 0)
    window.scrollTo(0, 0)
    armed.current = false
    wheelAdvanced.current = false
    touchAdvanced.current = false
    navigating.current = false
    if (idleTimer.current !== null) {
      window.clearTimeout(idleTimer.current)
      idleTimer.current = null
    }
  }, [pathname])

  // 页面活跃时长：仅在标签页可见时累计，每 30 秒上报一次
  useEffect(() => {
    let pending = 0
    let since = document.visibilityState === 'visible' ? Date.now() : null
    const collect = () => {
      if (since !== null) {
        pending += (Date.now() - since) / 1000
        since = null
      }
    }
    const resume = () => {
      if (document.visibilityState === 'visible' && since === null) since = Date.now()
    }
    const flush = () => {
      collect()
      if (pending >= 5) {
        api.recordEvent('page_active', Math.round(pending)).catch(() => {})
        pending = 0
      }
      resume()
    }
    const timer = window.setInterval(flush, 30000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') resume()
      else flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  // 连续浏览：先滚到底，下一次独立手势继续向下才进下一页；一次手势最多一页
  useEffect(() => {
    const atBottom = () => {
      const el = main.current
      if (!el) return false
      const innerScroll = el.scrollHeight > el.clientHeight + 2
        && getComputedStyle(el).overflowY !== 'visible'
      const top = innerScroll ? el.scrollTop : window.scrollY
      const max = innerScroll
        ? el.scrollHeight - el.clientHeight
        : document.documentElement.scrollHeight - window.innerHeight
      // 内容不足一屏时页面已经到底，下一次向下滚动即可进入下一页
      if (max <= 2) return true
      return top >= max - 4
    }
    const goNext = () => {
      // HashRouter 下当前页写在 hash 里，pathname 恒为 "/"。
      // 文献解读/文献对比/研究空白等页面会带 ?doc=xxx 查询串，须剥离后按纯路径匹配 workflow，
      // 否则带参页面滚到底无法自动翻页。
      const raw = window.location.hash.replace(/^#/, '') || '/'
      const currentPath = raw.split('?')[0].split('#')[0] || '/'
      const index = workflow.findIndex(page => page.path === currentPath)
      const next = index >= 0 ? workflow[index + 1] : null
      if (!next || navigating.current) return
      navigating.current = true
      navigate(next.path)
    }
    const inControl = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest(
        'button, a, input, textarea, select, [role="button"], [role="menu"], [contenteditable="true"], [data-no-page-advance]'
      ))

    const finishWheelGesture = () => {
      idleTimer.current = null
      wheelAdvanced.current = false
      armed.current = atBottom()
    }
    const onWheel = (event: WheelEvent) => {
      if (inControl(event.target)) { armed.current = false; return }
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current)
      idleTimer.current = window.setTimeout(finishWheelGesture, 240)
      if (event.deltaY <= 0) {
        if (event.deltaY < 0) armed.current = false
        return
      }
      if (wheelAdvanced.current) { event.preventDefault(); return }
      if (!atBottom()) { armed.current = false; return }
      if (armed.current) {
        event.preventDefault()
        wheelAdvanced.current = true
        goNext()
      }
    }
    const onTouchStart = (event: TouchEvent) => {
      if (inControl(event.target)) { touchStartY.current = null; return }
      touchStartY.current = event.touches[0]?.clientY ?? null
      touchAdvanced.current = false
      if (idleTimer.current !== null) {
        window.clearTimeout(idleTimer.current)
        idleTimer.current = null
      }
    }
    const onTouchMove = (event: TouchEvent) => {
      const start = touchStartY.current
      const current = event.touches[0]?.clientY
      if (start === null || current === undefined) return
      const delta = start - current
      if (delta < 12) return
      if (delta < -12) { armed.current = false; return }
      if (touchAdvanced.current) { event.preventDefault(); return }
      if (!atBottom()) { armed.current = false; return }
      if (armed.current) {
        event.preventDefault()
        touchAdvanced.current = true
        armed.current = false
        goNext()
      }
    }
    const onTouchEnd = () => {
      if (touchStartY.current === null) return
      const advanced = touchAdvanced.current
      touchStartY.current = null
      touchAdvanced.current = false
      armed.current = !advanced && atBottom()
    }

    window.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    return () => {
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      if (idleTimer.current !== null) window.clearTimeout(idleTimer.current)
    }
  }, [navigate])

  const { error } = useData()
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.getItem('k04-theme') || 'a'
  }, [])

  return <div className={`shell${collapsed ? ' collapsed' : ''}`}>
    <Sidebar collapsed={collapsed} expand={() => setCollapsed(false)} collapse={() => setCollapsed(true)}
      onSearch={() => setLibrarySearchOpen(true)} />
    <TopBar collapsed={collapsed} expand={() => setCollapsed(false)} onSearch={() => setLibrarySearchOpen(true)} />
    <main className="main" ref={main}>
      {error && <div className="panel notice">后端连接失败：{error}</div>}
      <Outlet />
    </main>
    {librarySearchOpen && <LibrarySearch onClose={() => setLibrarySearchOpen(false)} />}
  </div>
}
