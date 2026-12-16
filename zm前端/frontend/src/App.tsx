import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { Home } from '@/pages/Home'
import { Settings } from '@/pages/Settings'
import { Corpus } from '@/pages/analysis/Corpus'
import { Clustering } from '@/pages/analysis/Clustering'
import { Compare } from '@/pages/analysis/Compare'
import { Gaps } from '@/pages/analysis/Gaps'
import { Materials } from '@/pages/review/Materials'
import { Packages } from '@/pages/review/Packages'
import { Verify } from '@/pages/review/Verify'
import { Library } from '@/pages/center/Library'
import { Cards } from '@/pages/center/Cards'

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Home />} />
        {/* 一级导航一：文献分析 */}
        <Route path="/analysis/corpus" element={<Corpus />} />
        <Route path="/analysis/clustering" element={<Clustering />} />
        <Route path="/analysis/compare" element={<Compare />} />
        <Route path="/analysis/gaps" element={<Gaps />} />
        {/* 一级导航二：综述工作台 */}
        <Route path="/review/materials" element={<Materials />} />
        <Route path="/review/packages" element={<Packages />} />
        <Route path="/review/verify" element={<Verify />} />
        {/* 一级导航三：资料中心 */}
        <Route path="/center/library" element={<Library />} />
        <Route path="/center/cards" element={<Cards />} />
        {/* 独立：设置 */}
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
