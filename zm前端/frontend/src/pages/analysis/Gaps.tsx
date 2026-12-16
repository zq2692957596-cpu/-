// 一级导航一 · 二级4：研究空白探索
// 关键约束：每个候选方向展示支持证据、反向证据、研究数量、研究类型、时间跨度、证据充分程度；
// AI 推测不得表述为已证实的研究空白。
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { useData } from '@/hooks/useData'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { MOCK_GAP_CANDIDATES } from '@/services/mock'
import type { GapCandidate } from '@/types'

function sufficiencyLabel(n: number): GapCandidate['evidenceSufficiency'] {
  return n >= 5 ? '较充分' : n >= 3 ? '一般' : '不足'
}

export function Gaps() {
  const { gaps: ruleGaps } = useData()
  const { task, goStage } = useResearchTask()
  const { online, aiConfigured } = useBackend()
  const [candidates, setCandidates] = useState<GapCandidate[]>([])
  const [demo, setDemo] = useState(false)
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)

  const run = async () => {
    setLoading(true); setNote(''); setDemo(false)
    if (online && aiConfigured === true && task.selectedIds.length >= 2) {
      try {
        const res = await api.workspaceAnalyze('gaps', task.selectedIds)
        const mapped: GapCandidate[] = (res.items || []).map((it, i) => ({
          id: `cand-${i}`,
          direction: it.title,
          status: '待核验',
          supportingEvidence: (it.evidence || []).map((e) => (typeof e === 'string' ? e : e.text)),
          counterEvidence: [],
          studyCount: task.selectedIds.length,
          studyTypes: ['待人工归纳'],
          yearSpan: '待人工归纳',
          evidenceSufficiency: sufficiencyLabel((it.evidence || []).length),
          sourceDocIds: task.selectedIds,
          sourceTitles: [],
        }))
        setCandidates(mapped); setLoading(false); goStage('gaps'); return
      } catch { /* 降级 */ }
    }
    setCandidates(MOCK_GAP_CANDIDATES)
    setDemo(true)
    setNote('AI 研究空白接口在队长尚未合并的后端中 / 或 AI 未配置，当前为演示候选方向，不代表真实研究空白。')
    setLoading(false); goStage('gaps')
  }

  return (
    <div>
      <div className="page-head">
        <div><h2>研究空白探索</h2><p>基于已有分析识别研究空白候选方向；每条均列出支持证据、反向证据、研究数量、类型、时间跨度与证据充分程度。</p></div>
        <div className="row"><StatusTag feature="gapsRule" /><StatusTag feature="gapsAi" /><button className="btn primary" onClick={() => void run()} disabled={loading}>{loading ? '探索中…' : '探索候选方向'}</button></div>
      </div>
      <StageBar current="gaps" />
      <div className="notice">
        ⚠ 以下均为「候选方向」，尚未证实。支持证据与反向证据需回到原文逐字核验；证据不足时不得表述为研究空白。
      </div>
      <StatusNotice feature="gapsAi" />
      {note && <div className="notice">{note}</div>}

      {candidates.map((c) => (
        <div key={c.id} className="paper">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>{c.direction}</strong>
            <span className="row"><span className="tag tag-pending">{c.status}</span>{demo && <span className="tag tag-demo">演示</span>}</span>
          </div>
          <div className="grid-3" style={{ margin: '10px 0' }}>
            <Meta label="研究数量" value={String(c.studyCount)} />
            <Meta label="研究类型" value={c.studyTypes.join('、') || '—'} />
            <Meta label="时间跨度" value={c.yearSpan || '—'} />
          </div>
          <div className="row"><span className="small muted">证据充分程度：</span><span className={`tag ${c.evidenceSufficiency === '较充分' ? 'tag-real' : c.evidenceSufficiency === '一般' ? 'tag-pending' : 'tag-demo'}`}>{c.evidenceSufficiency}</span></div>
          <div style={{ marginTop: 10 }}>
            <div className="small muted">支持证据</div>
            {c.supportingEvidence.length ? c.supportingEvidence.map((e, i) => <div key={i} className="evidence">{e}</div>) : <div className="small muted">暂无</div>}
          </div>
          <div style={{ marginTop: 10 }}>
            <div className="small muted">反向证据</div>
            {c.counterEvidence.length ? c.counterEvidence.map((e, i) => <div key={i} className="evidence" style={{ borderLeftColor: 'var(--warn)' }}>{e}</div>) : <div className="small muted">暂未发现（需在原文中进一步检索）</div>}
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>
            关联来源：{c.sourceTitles.length ? c.sourceTitles.join('；') : c.sourceDocIds.join('、') || '—'}
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn small" onClick={() => alert('核验操作需后端接口支持（/api/gaps/{id}/verify），当前仅前端标记演示。')}>人工核验</button>
            <Link className="btn small primary" to="/review/materials">整理为综述素材</Link>
          </div>
        </div>
      ))}

      {ruleGaps.length > 0 && !candidates.length && (
        <div className="paper">
          <strong>规则式候选线索（真实接口 GET /api/gaps）</strong>
          {ruleGaps.map((g) => (
            <div key={g.id} className="evidence">
              {g.question} <span className="loc">（{g.type || '规则式'} · {g.status || '待核验'} · 命中 {g.match_count ?? '—'}）</span>
            </div>
          ))}
        </div>
      )}
      {!loading && candidates.length === 0 && ruleGaps.length === 0 && <div className="empty">点击「探索候选方向」后显示研究空白候选。</div>}

      <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
        <Link className="btn" to="/analysis/compare">上一步：跨文献比较</Link>
        <Link className="btn primary" to="/review/materials" onClick={() => goStage('organize')}>下一步：综述素材整理</Link>
      </div>
    </div>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return <div><div className="small muted">{label}</div><div>{value}</div></div>
}
