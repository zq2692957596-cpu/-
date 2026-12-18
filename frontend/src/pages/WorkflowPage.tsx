import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import LiteratureImport from './LiteratureImport'
import LiteratureManage from './LiteratureManage'
import InterpretWorkspace from './InterpretWorkspace'
import { LiteratureAnalysis } from './ResearchWorkspace'
import Gaps from './Gaps'
import { setAnalysisScope } from '../utils/analysisScope'
import {
  InWorkflowContext, WORKFLOW_SECTIONS, analysisDocIdsFromParams, isWorkflowSectionKey,
  registerWorkflowScroller, setActiveWorkflowSection, workflowSectionFromPath,
} from '../utils/workflowNav'
import type { WorkflowSectionKey } from '../utils/workflowNav'

/**
 * 主工作流单页：文献导入 → 我的文献 → 文献解读 → 文献对比 → 研究空白分析。
 *
 * - 五个环节同时挂载、上下连续排列，向下滚进入下一环节，向上滚自然回到上一环节；
 * - 侧栏点击区块时只滚动定位并同步高亮，不重新加载页面，不触发重复请求；
 * - 手动滚动时按当前所在区块同步侧栏高亮，地址栏同步为 ?section=…（不触发路由重载）；
 * - 科研知识库不在此页面中，滚动不会误入。
 */

const SCROLL_OFFSET = 14
const SPY_LINE = 160

function anchorOf(key: WorkflowSectionKey): string {
  return WORKFLOW_SECTIONS.find(section => section.key === key)?.anchor || WORKFLOW_SECTIONS[0].anchor
}

/** 当前滚动容器：桌面端是 .main（overflow: auto），窄屏（≤760px）退回窗口滚动。 */
function scrollMetrics() {
  const main = document.querySelector<HTMLElement>('.main')
  if (main && getComputedStyle(main).overflowY !== 'visible') {
    return {
      main, top: main.scrollTop, client: main.clientHeight, total: main.scrollHeight,
      viewTop: main.getBoundingClientRect().top,
    }
  }
  const doc = document.documentElement
  return {
    main: null, top: window.scrollY, client: window.innerHeight,
    total: Math.max(doc.scrollHeight, document.body.scrollHeight), viewTop: 0,
  }
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export default function WorkflowPage() {
  const [params] = useSearchParams()
  const location = useLocation()
  const pageRef = useRef<HTMLDivElement>(null)
  /** 点击定位后的滚动锁：平滑滚动到达目标（或超时 / 用户滚轮接管）之前不被中间位置改写高亮 */
  const scrollLock = useRef<{ key: WorkflowSectionKey; target: number; until: number } | null>(null)
  /** 初始定位目标：异步内容把上方区块撑高时继续对齐，直到用户接管滚动 */
  const pendingTarget = useRef<WorkflowSectionKey | null>(null)
  const initialKeyRef = useRef<WorkflowSectionKey>('import')
  const seededRef = useRef(false)
  const firstRouteRef = useRef(true)

  // 首次进入：按 ?section= 或旧路径确定区块；入口带的 doc 参数写入本次分析范围（只写一次，之后各环节共享）
  if (!seededRef.current) {
    seededRef.current = true
    const fromQuery = params.get('section')
    const key: WorkflowSectionKey = isWorkflowSectionKey(fromQuery) ? fromQuery : workflowSectionFromPath(location.pathname)
    initialKeyRef.current = key
    pendingTarget.current = key
    // /papers/manage?doc=… 的 doc 表示要打开这篇的详情抽屉，不是本批分析范围
    const isManageDetail = location.pathname === '/papers/manage'
    const urlDocIds = isManageDetail ? [] : analysisDocIdsFromParams(params)
    if (urlDocIds.length) setAnalysisScope(urlDocIds)
  }

  /** 滚动到区块顶部，返回目标 scrollTop（未找到区块时返回 null） */
  const scrollToSection = useCallback((key: WorkflowSectionKey, smooth: boolean): number | null => {
    const el = document.getElementById(anchorOf(key))
    if (!el) return null
    const m = scrollMetrics()
    const delta = el.getBoundingClientRect().top - m.viewTop - SCROLL_OFFSET
    const max = Math.max(0, m.total - m.client)
    const target = Math.max(0, Math.min(max, m.top + delta))
    const behavior: ScrollBehavior = smooth && !prefersReducedMotion() ? 'smooth' : 'auto'
    if (m.main) m.main.scrollTo({ top: target, behavior })
    else window.scrollTo({ top: target, behavior })
    return target
  }, [])

  /** 点击定位：滚动期间锁定高亮；已经在该区块时不加锁，避免影响随后的手动滚动 */
  const jumpToSection = useCallback((key: WorkflowSectionKey, smooth: boolean) => {
    const before = scrollMetrics().top
    const target = scrollToSection(key, smooth)
    if (target === null) return
    scrollLock.current = Math.abs(target - before) > 2
      ? { key, target, until: performance.now() + 3000 }
      : null
  }, [scrollToSection])

  /** 地址栏与当前区块保持一致（保留路由历史状态，不触发 HashRouter 重载页面） */
  const writeUrlSection = useCallback((key: WorkflowSectionKey) => {
    try {
      const next = `#/workflow?section=${key}`
      if (window.location.hash === next) return
      window.history.replaceState(window.history.state, '', next)
    } catch { /* 地址栏同步失败不影响页内定位 */ }
  }, [])

  /** 手动滚动时同步高亮：取视口上方定位线之前最后一个区块；滚动到底时高亮最后一个区块 */
  const recomputeActive = useCallback(() => {
    if (pendingTarget.current) return
    if (scrollLock.current) return
    const sections = WORKFLOW_SECTIONS
      .map(section => ({ key: section.key, el: document.getElementById(section.anchor) }))
      .filter((item): item is { key: WorkflowSectionKey; el: HTMLElement } => Boolean(item.el))
    if (!sections.length) return
    const m = scrollMetrics()
    const max = m.total - m.client
    let next: WorkflowSectionKey = sections[0].key
    if (max > 4 && m.top >= max - 4) {
      next = sections[sections.length - 1].key
    } else {
      const line = m.viewTop + Math.min(SPY_LINE, m.client * 0.32)
      for (const item of sections) {
        if (item.el.getBoundingClientRect().top <= line) next = item.key
        else break
      }
    }
    setActiveWorkflowSection(next)
    writeUrlSection(next)
  }, [writeUrlSection])

  // 侧栏 / 页内入口点击定位：平滑滚到区块顶部并立即高亮，到达前不被中间滚动位置改写
  useEffect(() => registerWorkflowScroller(key => {
    pendingTarget.current = null
    setActiveWorkflowSection(key)
    writeUrlSection(key)
    jumpToSection(key, true)
  }), [jumpToSection, writeUrlSection])

  // 滚动监听（.main 与窗口都挂，兼容桌面与窄屏）；平滑滚动到达目标或用户滚轮 / 触摸接管后释放锁定
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('.main')
    let raf = 0
    const unlockIfArrived = () => {
      const lock = scrollLock.current
      if (!lock) return
      const top = scrollMetrics().top
      if (performance.now() >= lock.until || Math.abs(top - lock.target) <= 3) scrollLock.current = null
    }
    const onScroll = () => {
      if (raf) return
      raf = window.requestAnimationFrame(() => {
        raf = 0
        unlockIfArrived()
        recomputeActive()
      })
    }
    const releaseLock = () => { scrollLock.current = null }
    main?.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    window.addEventListener('wheel', releaseLock, { passive: true })
    window.addEventListener('touchstart', releaseLock, { passive: true })
    window.addEventListener('keydown', releaseLock)
    return () => {
      if (raf) window.cancelAnimationFrame(raf)
      main?.removeEventListener('scroll', onScroll)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('wheel', releaseLock)
      window.removeEventListener('touchstart', releaseLock)
      window.removeEventListener('keydown', releaseLock)
    }
  }, [recomputeActive])

  // 首次进入定位：地址栏规范为单页区块地址；上方异步内容撑高时继续对齐到目标区块，用户一滚动就交还控制
  useEffect(() => {
    const key = initialKeyRef.current
    pendingTarget.current = key
    const wrapper = pageRef.current
    setActiveWorkflowSection(key)
    writeUrlSection(key)
    let raf = 0
    let observer: ResizeObserver | null = null
    let timer = 0
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      if (pendingTarget.current === key) pendingTarget.current = null
      if (raf) { window.cancelAnimationFrame(raf); raf = 0 }
      observer?.disconnect(); observer = null
      window.clearTimeout(timer)
      window.removeEventListener('wheel', finish)
      window.removeEventListener('touchstart', finish)
    }
    const align = () => {
      if (!finished && pendingTarget.current === key) scrollToSection(key, false)
    }
    align()
    raf = window.requestAnimationFrame(align)
    timer = window.setTimeout(finish, 2400)
    window.addEventListener('wheel', finish, { passive: true })
    window.addEventListener('touchstart', finish, { passive: true })
    if (wrapper && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(align)
      observer.observe(wrapper)
    }
    return () => { finish() }
  }, [scrollToSection, writeUrlSection])

  // 单页保持挂载时，页内链接（如「我的文献」「文献导入」徽标）改变路由路径后定位到对应区块
  useEffect(() => {
    if (firstRouteRef.current) { firstRouteRef.current = false; return }
    const fromQuery = params.get('section')
    const key: WorkflowSectionKey = isWorkflowSectionKey(fromQuery) ? fromQuery : workflowSectionFromPath(location.pathname)
    pendingTarget.current = null
    setActiveWorkflowSection(key)
    writeUrlSection(key)
    jumpToSection(key, false)
  }, [location.key, location.pathname, params, jumpToSection, writeUrlSection])

  return <InWorkflowContext.Provider value={true}>
    <div className="wf-page" ref={pageRef}>
      <section id="wf-import" className="wf-section" data-section="import" aria-label="文献导入">
        <LiteratureImport />
      </section>
      <section id="wf-manage" className="wf-section" data-section="manage" aria-label="我的文献">
        <LiteratureManage />
      </section>
      <section id="wf-interpret" className="wf-section" data-section="interpret" aria-label="文献解读">
        <InterpretWorkspace />
      </section>
      <section id="wf-compare" className="wf-section" data-section="compare" aria-label="文献对比">
        <LiteratureAnalysis />
      </section>
      <section id="wf-gaps" className="wf-section" data-section="gaps" aria-label="研究空白分析">
        <Gaps />
      </section>
    </div>
  </InWorkflowContext.Provider>
}
