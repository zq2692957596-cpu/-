import { FLOW_STAGES, useResearchTask, type StageKey } from '@/hooks/useResearchTask'

export function StageBar({ current }: { current: StageKey }) {
  const { task } = useResearchTask()
  const currentIdx = FLOW_STAGES.findIndex((s) => s.key === current)
  const taskIdx = FLOW_STAGES.findIndex((s) => s.key === task.stage)
  return (
    <div className="stagebar" aria-label="研究流程阶段">
      {FLOW_STAGES.map((s, i) => {
        const isCurrent = i === currentIdx
        const done = i < Math.max(currentIdx, taskIdx)
        return <span key={s.key} className={`stage ${isCurrent ? 'current' : done ? 'done' : ''}`}>{i + 1}. {s.label}</span>
      })}
    </div>
  )
}
