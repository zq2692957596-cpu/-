import { useData } from '../hooks/useData'
import TrendChart from '../components/charts/TrendChart'

export default function Trends() {
  const { trends, mode } = useData()
  return <div>
    <div className="eyebrow">Analysis / Publication Trends</div>
    <div className="row"><h1>文献发表趋势</h1>{mode === '演示模式' && <span className="badge demo">演示数据</span>}</div>
    <div className="panel">
      <TrendChart series={trends} />
      <p className="small muted">数据来自实际导入文献的发表年份与主题归属。缺失年份以 0 显示，不人为补造增长趋势。</p>
    </div>
  </div>
}
