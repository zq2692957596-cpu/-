import type { TrendSeries } from '../../types'

const colors = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)']

export default function TrendChart({ series }: { series: TrendSeries[] }) {
  const years = Array.from(new Set(series.flatMap(s => s.values.map(v => v.year)))).sort()
  const max = Math.max(1, ...series.flatMap(s => s.values.map(v => v.count)))
  const width = 760, height = 280, pad = 40
  const x = (year: number) => pad + (years.indexOf(year) / Math.max(1, years.length - 1)) * (width - pad * 2)
  const y = (value: number) => height - pad - (value / max) * (height - pad * 2)
  if (!years.length) return <div className="empty">无真实年份数据，无法绘制趋势图。</div>
  return <div>
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', maxWidth: 900 }}>
      {[0, .25, .5, .75, 1].map(fraction => <g key={fraction}>
        <line x1={pad} x2={width - pad} y1={y(max * fraction)} y2={y(max * fraction)} stroke="var(--line)" />
        <text x={pad - 8} y={y(max * fraction) + 4} textAnchor="end" fontSize="11" fill="var(--text-soft)">{Math.round(max * fraction)}</text>
      </g>)}
      {years.map(year => <text key={year} x={x(year)} y={height - pad + 18} textAnchor="middle" fontSize="11" fill="var(--text-soft)">{year}</text>)}
      {series.map((s, index) => <polyline key={s.topic_id}
        points={s.values.map(v => `${x(v.year)},${y(v.count)}`).join(' ')}
        fill="none" stroke={colors[index % colors.length]} strokeWidth="2" />)}
    </svg>
    <div className="row" style={{ marginTop: 8 }}>
      {series.map((s, index) => <span key={s.topic_id} className="small">
        <span style={{ display: 'inline-block', width: 12, height: 3, background: colors[index % colors.length], marginRight: 5 }} />{s.label}
      </span>)}
    </div>
    <div className="chart-note">图 1　按主题划分的年度文献数量。纵轴：文献数量（篇）；横轴：发表年份。缺失年份为 0，由实际导入数据统计。</div>
  </div>
}
