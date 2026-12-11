import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import type { AnalyticsDay, AnalyticsSummary } from '../types'

const formatDuration = (seconds: number) => {
  if (seconds < 60) return `${Math.round(seconds)} 秒`
  const minutes = seconds / 60
  if (minutes < 60) return `${minutes.toFixed(1)} 分钟`
  return `${(minutes / 60).toFixed(1)} 小时`
}

const shortDay = (day: string) => day.slice(5)

/** 纵轴刻度：小数值保留一位小数，避免 2、2、1、1 这类重复标签。 */
const axisLabel = (value: number, max: number) =>
  max <= 5 ? String(Number(value.toFixed(1))) : String(Math.round(value))

function TrendChart({ trend }: { trend: AnalyticsDay[] }) {
  const width = 820
  const height = 260
  const pad = 44
  const max = Math.max(1, ...trend.map(item => Math.max(item.chats, item.documents)))
  const slot = (width - pad * 2) / Math.max(1, trend.length)
  const barWidth = Math.min(16, slot * 0.28)
  const y = (value: number) => height - pad - (value / max) * (height - pad * 2)
  const labelStep = Math.ceil(trend.length / 8)

  if (!trend.length) return <div className="empty">还没有可统计的日期。</div>

  return <div>
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', maxWidth: 860 }} role="img" aria-label="AI 对话与新增文献趋势">
      {[0, 0.25, 0.5, 0.75, 1].map(fraction => <g key={fraction}>
        <line x1={pad} x2={width - pad} y1={y(max * fraction)} y2={y(max * fraction)} stroke="var(--line)" />
        <text x={pad - 8} y={y(max * fraction) + 4} textAnchor="end" fontSize="11" fill="var(--text-soft)">{axisLabel(max * fraction, max)}</text>
      </g>)}
      {trend.map((item, index) => {
        const center = pad + slot * index + slot / 2
        return <g key={item.day}>
          <rect x={center - barWidth - 2} y={y(item.documents)} width={barWidth} height={Math.max(1, height - pad - y(item.documents))} fill="var(--lib-secondary)" opacity="0.9" />
          <rect x={center + 2} y={y(item.chats)} width={barWidth} height={Math.max(1, height - pad - y(item.chats))} fill="var(--lib-primary)" opacity="0.9" />
          {index % labelStep === 0 && <text x={center} y={height - pad + 18} textAnchor="middle" fontSize="10.5" fill="var(--text-soft)">{shortDay(item.day)}</text>}
        </g>
      })}
    </svg>
    <div className="row" style={{ marginTop: 8 }}>
      <span className="small"><span style={{ display: 'inline-block', width: 10, height: 3, background: 'var(--lib-secondary)', marginRight: 5 }} />新增文献</span>
      <span className="small"><span style={{ display: 'inline-block', width: 10, height: 3, background: 'var(--lib-primary)', marginRight: 5 }} />AI 对话</span>
    </div>
    <div className="chart-note">
      图 1　按自然日统计。纵轴：次数（篇/次）；横轴：日期。数据来自真实导入与对话事件，缺失日期补 0。
    </div>
  </div>
}

function ActiveChart({ trend }: { trend: AnalyticsDay[] }) {
  const width = 820
  const height = 160
  const pad = 40
  const max = Math.max(1, ...trend.map(item => item.active_seconds / 60))
  const step = (width - pad * 2) / Math.max(1, trend.length)
  const points = trend.map((item, index) => {
    const x = pad + step * index + step / 2
    const y = height - pad - (item.active_seconds / 60 / max) * (height - pad * 2)
    return `${x},${y}`
  }).join(' ')

  return <div>
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', maxWidth: 860 }} role="img" aria-label="页面活跃时长趋势">
      {[0, 0.5, 1].map(fraction => <g key={fraction}>
        <line x1={pad} x2={width - pad} y1={height - pad - fraction * (height - pad * 2)} y2={height - pad - fraction * (height - pad * 2)} stroke="var(--line)" />
        <text x={pad - 8} y={height - pad - fraction * (height - pad * 2) + 4} textAnchor="end" fontSize="11" fill="var(--text-soft)">{axisLabel(max * fraction, max)}</text>
      </g>)}
      <polyline points={points} fill="none" stroke="var(--lib-pink-deep)" strokeWidth="2" />
      {trend.map((item, index) => <circle key={item.day}
        cx={pad + step * index + step / 2}
        cy={height - pad - (item.active_seconds / 60 / max) * (height - pad * 2)}
        r="2.5" fill="var(--lib-pink)" stroke="var(--lib-pink-deep)" strokeWidth="1" />)}
    </svg>
    <div className="chart-note">图 2　页面活跃时长（分钟）。浏览器可见时才计时，每 30 秒上报一次。</div>
  </div>
}

export default function DataBoard() {
  const [days, setDays] = useState(7)
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setLoading(true); setError('')
    api.analytics(days)
      .then(setSummary)
      .catch(exc => setError(exc instanceof Error ? exc.message : '无法读取统计数据'))
      .finally(() => setLoading(false))
  }, [days])

  const metrics = summary?.metrics
  const totals = summary?.totals

  return <div>
    <div className="eyebrow">Research Space / Literature Library / Analytics</div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>数据看板</h1>
      <span className="spacer" />
      <div className="view-switch" role="group" aria-label="统计周期">
        <button className={days === 7 ? 'active' : ''} onClick={() => setDays(7)}>近 7 天</button>
        <button className={days === 30 ? 'active' : ''} onClick={() => setDays(30)}>近 30 天</button>
      </div>
      <Link className="badge" to="/papers">文献导入</Link>
      <Link className="badge" to="/papers/manage">文献管理</Link>
    </div>
    <p className="small muted" style={{ marginTop: 0 }}>
      统计近 {days} 天的真实使用数据：导入、上传、AI 分析、首次保存的研究空白、AI 对话与页面活跃时长。未产生的行为不补造数字。
    </p>

    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}
    {loading && !summary && <p className="muted">正在汇总…</p>}

    <div className="metric-grid">
      <div className="metric">
        <span className="metric-label">新增文献</span>
        <strong>{metrics?.documents_new ?? 0}</strong>
        <span className="small muted">近 {days} 天入库（含在线导入与 PDF 上传）</span>
      </div>
      <div className="metric">
        <span className="metric-label">导入次数</span>
        <strong>{metrics?.imports ?? 0}</strong>
        <span className="small muted">在线导入 {metrics?.uploads ? `· 上传 ${metrics.uploads}` : '与 PDF 上传分别计数'}</span>
      </div>
      <div className="metric">
        <span className="metric-label">AI 对话</span>
        <strong>{metrics?.ai_chats ?? 0}</strong>
        <span className="small muted">与文献库的问答次数</span>
      </div>
      <div className="metric">
        <span className="metric-label">页面活跃时长</span>
        <strong>{formatDuration(metrics?.active_seconds ?? 0)}</strong>
        <span className="small muted">浏览器可见时累计</span>
      </div>
      <div className="metric">
        <span className="metric-label">AI 分析</span>
        <strong>{metrics?.ai_analyses ?? 0}</strong>
        <span className="small muted">对单篇文献执行的分析次数</span>
      </div>
      <div className="metric">
        <span className="metric-label">首次保存的研究空白</span>
        <strong>{metrics?.gaps_saved ?? 0}</strong>
        <span className="small muted">新出现的候选线索条目</span>
      </div>
    </div>

    <section className="section">
      <div className="section-head">
        <h2>AI 对话与新增文献</h2>
        <span className="small muted">{summary?.start || '—'} 至 {summary?.end || '—'}</span>
      </div>
      {summary && <TrendChart trend={summary.trend} />}
    </section>

    <section className="section">
      <div className="section-head">
        <h2>活跃时长</h2>
        <span className="small muted">按日累计分钟数</span>
      </div>
      {summary && <ActiveChart trend={summary.trend} />}
    </section>

    <section className="section">
      <div className="section-head">
        <h2>文献库现状</h2>
        <span className="small muted">与统计周期无关的当前总量</span>
      </div>
      <div className="metric-grid">
        <div className="metric"><span className="metric-label">库内文献</span><strong>{totals?.documents ?? 0}</strong><span className="small muted">不含回收站</span></div>
        <div className="metric"><span className="metric-label">含 PDF 全文</span><strong>{totals?.documents_with_pdf ?? 0}</strong><span className="small muted">附件只在本地保存</span></div>
        <div className="metric"><span className="metric-label">已完成 AI 分析</span><strong>{totals?.documents_analyzed ?? 0}</strong><span className="small muted">来源可能是全文或摘要</span></div>
        <div className="metric"><span className="metric-label">回收站</span><strong>{totals?.documents_trashed ?? 0}</strong><span className="small muted">保留 30 天</span></div>
        <div className="metric"><span className="metric-label">已收藏</span><strong>{totals?.documents_starred ?? 0}</strong><span className="small muted">星标标记的文献</span></div>
        <div className="metric"><span className="metric-label">研究空白线索</span><strong>{totals?.gaps ?? 0}</strong><span className="small muted">待核验 {totals?.gaps_pending ?? 0}</span></div>
        <div className="metric"><span className="metric-label">分组 / 收藏夹</span><strong>{totals?.groups ?? 0} / {totals?.collections ?? 0}</strong><span className="small muted">用于组织文献</span></div>
      </div>
    </section>
  </div>
}
