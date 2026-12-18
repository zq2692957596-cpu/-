import { useContext } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { analysisAction, analysisHref } from '../utils/analysisActions'
import type { AnalysisActionKey } from '../utils/analysisActions'
import { setAnalysisScope } from '../utils/analysisScope'
import { InWorkflowContext, requestWorkflowSection } from '../utils/workflowNav'

/** 三个分析入口按钮：只显示图标，悬停显示名称与将要执行的动作。
 *
 * 图标、文案、跳转目标都来自 utils/analysisActions 的同一份定义，
 * 点击时把勾选的文献带进目标页；目标页只带入文献，不自动运行分析，
 * 要等用户在目标页点「开始解读 / 开始对比 / 提取线索」才执行。
 *
 * 在主工作流单页中只滚动定位到对应环节并更新共享文献范围，不重新加载页面。
 */
export function AnalysisActionButton({ action, docIds = [], disabled = false,
  disabledTip = '', variant = '', onBeforeNavigate }: {
  action: AnalysisActionKey
  docIds?: string[]
  disabled?: boolean
  /** 不可点击时的原因，写在悬停提示里 */
  disabledTip?: string
  /** 附加样式：compact 为紧凑尺寸 */
  variant?: string
  /** 跳转前执行：来源页在这里保存勾选、筛选与滚动位置，返回时恢复 */
  onBeforeNavigate?: () => void
}) {
  const navigate = useNavigate()
  const inWorkflow = useContext(InWorkflowContext)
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
      if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault()
        if (inWorkflow) {
          if (docIds.length) setAnalysisScope(docIds)
          if (requestWorkflowSection(action)) return
        }
        onBeforeNavigate?.()
        navigate(analysisHref(action, docIds))
        return
      }
    }}>
    <Icon size={15} aria-hidden />
  </Link>
}
