import { Link, useNavigate } from 'react-router-dom'
import { analysisAction, analysisHref, nextRunId } from '../utils/analysisActions'
import type { AnalysisActionKey } from '../utils/analysisActions'

/** 三个分析入口按钮：只显示图标，悬停显示名称与将要执行的动作。
 *
 * 图标、文案、跳转目标都来自 utils/analysisActions 的同一份定义，
 * 点击时额外带上唯一的 run 编号，目标页据此自动执行一次对应操作
 * （文献解读 → 开始精读；对比所选 → 生成对比；研究空白分析 → 提取研究空白）。
 */
export function AnalysisActionButton({ action, docIds = [], disabled = false,
  disabledTip = '', variant = '' }: {
  action: AnalysisActionKey
  docIds?: string[]
  disabled?: boolean
  /** 不可点击时的原因，写在悬停提示里 */
  disabledTip?: string
  /** 附加样式：compact 为紧凑尺寸 */
  variant?: string
}) {
  const navigate = useNavigate()
  const meta = analysisAction(action)
  const Icon = meta.icon
  const classes = `analysis-action${variant ? ` ${variant}` : ''}`
  const tip = `${meta.label} · ${disabled ? (disabledTip || meta.hint) : meta.hint}`

  if (disabled) {
    return <button type="button" className={classes} disabled aria-label={meta.label}
      data-tip={tip} title={tip}>
      <Icon size={15} aria-hidden />
    </button>
  }

  return <Link className={classes} to={analysisHref(action, docIds)} aria-label={meta.label}
    data-tip={tip} title={tip}
    onClick={event => {
      // 阻止默认跳转，改带 run 编号导航：目标页据此自动执行一次对应操作
      event.preventDefault()
      navigate(analysisHref(action, docIds, nextRunId()))
    }}>
    <Icon size={15} aria-hidden />
  </Link>
}
