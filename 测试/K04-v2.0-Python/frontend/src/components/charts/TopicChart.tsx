import type { Topic } from '../../types'

const colors = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)']

export default function TopicChart({ topics, selected, onSelect }: {
  topics: Topic[]; selected: string | null; onSelect: (id: string) => void
}) {
  if (!topics.length) return <div className="empty">尚未运行主题聚类。</div>
  const max = Math.max(...topics.map(topic => topic.count))
  return <div>
    {topics.map((topic, index) => <button key={topic.id} onClick={() => onSelect(topic.id)}
      style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 10, borderLeft: selected === topic.id ? `4px solid ${colors[index % colors.length]}` : '4px solid transparent' }}>
      <div className="row"><strong>{topic.label}</strong><span className="spacer" /><span className="muted">{topic.count} 篇</span></div>
      <div style={{ background: 'var(--bg-sub)', height: 10, marginTop: 6 }}>
        <div style={{ width: `${(topic.count / max) * 100}%`, height: 10, background: colors[index % colors.length] }} />
      </div>
    </button>)}
    <div className="chart-note">图 2　主题文献数量。条形长度与实际文献数量成正比。</div>
  </div>
}
