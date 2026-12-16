// 一级导航一 · 二级2：主题聚类
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag } from '@/components/common/StatusTag'
import { useData } from '@/hooks/useData'
import { useResearchTask } from '@/hooks/useResearchTask'
import { api } from '@/services/api'
import { MOCK_TOPICS } from '@/services/mock'
import type { Topic } from '@/types'

export function Clustering() {
  const { topics: storeTopics, documents, refresh } = useData()
  const { goStage } = useResearchTask()
  const [topics, setTopics] = useState<Topic[]>(storeTopics)
  const [running, setRunning] = useState(false)
  const [note, setNote] = useState('')

  const run = async () => {
    setRunning(true); setNote('')
    try {
      const res = await api.runCluster(8)
      setTopics(res.topics || []); setNote('聚类完成，数据来自真实后端接口。')
      await refresh()
    } catch (e) {
      setTopics(MOCK_TOPICS)
      setNote(`聚类接口不可用（${e instanceof Error ? e.message : '未知错误'}），当前为演示数据，不代表真实分析结果。`)
    } finally { setRunning(false); goStage('cluster') }
  }

  const shown = topics.length ? topics : storeTopics

  return (
    <div>
      <div className="page-head">
        <div><h2>主题聚类</h2><p>根据纳入文献识别主题簇，展示关键词、研究主题分布及离群文献。</p></div>
        <div className="row"><StatusTag feature="clustering" /><button className="btn primary" onClick={() => void run()} disabled={running}>{running ? '聚类中…' : '运行聚类'}</button></div>
      </div>
      <StageBar current="cluster" />
      {note && <div className="notice">{note}</div>}
      {documents.length === 0 && <div className="notice">⚠ 文献库为空，请先检索/导入文献再运行聚类。</div>}

      <div className="auto-grid">
        {shown.map((t) => (
          <div key={t.id} className="paper" style={{ margin: 0 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}><strong>{t.label}</strong><span className="badge">{t.count} 篇</span></div>
            <p className="small muted">关键词：{(t.keywords || []).join('、') || '—'}</p>
            <div className="small">
              <div>代表文献：{(t.representative_docs || []).length} 篇</div>
              {(t.outlier_docs || []).length > 0 && <div style={{ color: 'var(--warn)' }}>离群文献：{t.outlier_docs?.join('、')}</div>}
            </div>
            {t.trend && t.trend.length > 0 && (
              <div style={{ marginTop: 8 }} className="small muted">年度分布：{t.trend.map((x) => `${x.year}:${x.count}`).join(' · ')}</div>
            )}
          </div>
        ))}
      </div>
      {shown.length === 0 && <div className="empty">暂无主题。运行聚类后显示主题簇、关键词与离群文献。</div>}

      <div className="row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
        <Link className="btn" to="/analysis/corpus">上一步：全文解析</Link>
        <Link className="btn primary" to="/analysis/compare" onClick={() => goStage('compare')}>下一步：跨文献比较</Link>
      </div>
    </div>
  )
}
