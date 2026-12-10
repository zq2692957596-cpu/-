import { Route, Routes } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import Dashboard from './pages/Dashboard'
import Search from './pages/Search'
import Library from './pages/Library'
import Clustering from './pages/Clustering'
import Graph from './pages/Graph'
import Trends from './pages/Trends'
import Gaps from './pages/Gaps'
import Review from './pages/Review'
import Papers from './pages/Papers'
import PaperSearch from './pages/PaperSearch'
import Citations from './pages/Citations'
import Settings from './pages/Settings'
import Help from './pages/Help'

export default function App() {
  return <Routes>
    <Route element={<AppShell />}>
      <Route path="/" element={<Dashboard />} />
      <Route path="/search" element={<Search />} />
      <Route path="/library" element={<Library />} />
      <Route path="/clustering" element={<Clustering />} />
      <Route path="/graph" element={<Graph />} />
      <Route path="/trends" element={<Trends />} />
      <Route path="/gaps" element={<Gaps />} />
      <Route path="/review" element={<Review />} />
      <Route path="/citations" element={<Citations />} />
      <Route path="/papers" element={<Papers />} />
      <Route path="/papers/search" element={<PaperSearch />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/help" element={<Help />} />
    </Route>
  </Routes>
}
