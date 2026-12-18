import { useEffect, useRef, useState } from 'react'
import { CircleCheck, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { analysisHref } from '../utils/analysisActions'
import { saveAnalysisScope } from '../utils/analysisScope'
import { importHintDisabled, setImportHintDisabled } from '../utils/importHint'

/** 合并窗口：导入成功后等待这么久，期间的新导入会累加进同一批次 */
const MERGE_WINDOW_MS = 3000
/** 提示条自动消失时间 */
const AUTO_HIDE_MS = 30000

export interface ImportBatch {
  /** 本批次新增（成功入库）的文献 id，可直接送进分析页 */
  docIds: string[]
  /** 本批次新增篇数 */
  count: number
}

/**
 * 导入成功引导提示（页面右上角悬浮轻提示条）。
 *
 * 合并策略：每次导入成功不立即弹提示，先启动 3s 计时器；窗口内再有导入成功
 * 就重置计时器并累加新增数量；窗口内没有新导入才汇总弹出。提示条 30s 自动消失，
 * 鼠标悬浮时暂停倒计时。关闭后下一次导入重新开启新窗口。
 */
export default function ImportSuccessToast({ batch, onDismiss }: {
  batch: ImportBatch | null
  onDismiss: () => void
}) {
  const [visible, setVisible] = useState(false)
  const [paused, setPaused] = useState(false)
  const [hintOff, setHintOff] = useState(() => importHintDisabled())
  const timer = useRef<number | null>(null)
  const remain = useRef(AUTO_HIDE_MS)

  // 新批次到达：立即替换旧提示并重置倒计时
  useEffect(() => {
    if (!batch || batch.count <= 0) return
    if (hintOff) { onDismiss(); return }
    setVisible(true)
    remain.current = AUTO_HIDE_MS
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batch])

  // 自动消失倒计时：悬浮时暂停，离开后继续
  useEffect(() => {
    if (!visible) return
    if (paused) return
    const started = Date.now()
    timer.current = window.setTimeout(() => {
      setVisible(false)
      onDismiss()
    }, remain.current)
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
        remain.current = Math.max(0, remain.current - (Date.now() - started))
      }
    }
  }, [visible, paused, onDismiss])

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  if (!visible || !batch || batch.count <= 0) return null

  const close = () => {
    setVisible(false)
    onDismiss()
  }

  // 单篇走解读、多篇走对比；只带入文献，分析由用户在目标页发起
  const analyzeHref = batch.docIds.length === 1
    ? analysisHref('interpret', batch.docIds)
    : batch.docIds.length >= 2
      ? analysisHref('compare', batch.docIds)
      : ''
  const analyzeLabel = batch.docIds.length === 1 ? '去解读' : '去对比'

  return <div className="import-toast" role="status" aria-live="polite"
    onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
    <span className="import-toast-icon" aria-hidden><CircleCheck size={16} /></span>
    <span className="import-toast-text">导入成功，共 {batch.count} 篇文献</span>
    <span className="import-toast-actions">
      {analyzeHref && <Link className="primary import-toast-primary" to={analyzeHref}
        onClick={() => { saveAnalysisScope(batch.docIds); close() }}>{analyzeLabel}</Link>}
      <button type="button" className="import-toast-later" onClick={close}>稍后再说</button>
      <button type="button" className="import-toast-close" aria-label="关闭提示"
        title="关闭提示" onClick={close}><X size={14} /></button>
    </span>
    <button type="button" className="import-toast-never" onClick={() => {
      setImportHintDisabled(true)
      setHintOff(true)
      close()
    }}>不再提示</button>
  </div>
}
