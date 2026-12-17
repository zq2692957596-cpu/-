import { Route, Routes } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import Dashboard from './pages/Dashboard'
import Clustering from './pages/Clustering'
import Graph from './pages/Graph'
import Trends from './pages/Trends'
import { LiteratureAnalysis, PdfAnalysis } from './pages/ResearchWorkspace'
import { KnowledgeEditor, MaterialExport } from './pages/KnowledgeLibrary'
import Review from './pages/Review'
import LiteratureImport from './pages/LiteratureImport'
import LiteratureManage from './pages/LiteratureManage'
import DataBoard from './pages/DataBoard'
import Citations from './pages/Citations'
import Settings from './pages/Settings'
import Profile from './pages/Profile'
import Login from './pages/Login'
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
      <Route path="/analysis/pdf" element={<PdfAnalysis />} />
      <Route path="/analysis/compare" element={<LiteratureAnalysis key="compare" action="compare" />} />
      <Route path="/gaps" element={<LiteratureAnalysis key="gaps" action="gaps" />} />
      <Route path="/knowledge/materials" element={<KnowledgeEditor key="material" kind="material" />} />
      <Route path="/knowledge/export" element={<MaterialExport />} />
      <Route path="/knowledge/cards" element={<KnowledgeEditor key="card" kind="card" />} />
      <Route path="/knowledge/packages" element={<KnowledgeEditor key="package" kind="package" />} />
      <Route path="/review" element={<Review />} />
      <Route path="/citations" element={<Citations />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/login" element={<Login />} />
      <Route path="/help" element={<Help />} />
    </Route>
  </Routes>
}
