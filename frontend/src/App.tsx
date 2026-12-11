import { Route, Routes } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import Dashboard from './pages/Dashboard'
import Clustering from './pages/Clustering'
import Graph from './pages/Graph'
import Trends from './pages/Trends'
import Gaps from './pages/Gaps'
import Knowledge from './pages/Knowledge'
import Review from './pages/Review'
import LiteratureImport from './pages/LiteratureImport'
import LiteratureManage from './pages/LiteratureManage'
import DataBoard from './pages/DataBoard'
import Citations from './pages/Citations'
import Settings from './pages/Settings'
import Help from './pages/Help'

export default function App() {
  return <Routes>
    <Route element={<AppShell />}>
      <Route path="/" element={<Dashboard />} />
      <Route path="/papers" element={<LiteratureImport />} />
      <Route path="/papers/manage" element={<LiteratureManage />} />
      <Route path="/papers/dashboard" element={<DataBoard />} />
      <Route path="/clustering" element={<Clustering />} />
      <Route path="/graph" element={<Graph />} />
      <Route path="/trends" element={<Trends />} />
      <Route path="/gaps" element={<Gaps />} />
      <Route path="/knowledge" element={<Knowledge />} />
      <Route path="/review" element={<Review />} />
      <Route path="/citations" element={<Citations />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/help" element={<Help />} />
    </Route>
  </Routes>
}
