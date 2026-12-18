import { Route, Routes } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import Dashboard from './pages/Dashboard'
import Clustering from './pages/Clustering'
import Graph from './pages/Graph'
import Trends from './pages/Trends'
import { LiteratureAnalysis, PdfAnalysis } from './pages/ResearchWorkspace'
import InterpretWorkspace from './pages/InterpretWorkspace'
import { KnowledgeEditor, MaterialExport } from './pages/KnowledgeLibrary'
import Gaps from './pages/Gaps'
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
      {/* 单条对话：从侧栏「项目」「最近」打开，历史从本地会话记录读取 */}
      <Route path="/chat/:sessionId" element={<Dashboard />} />
      <Route path="/papers" element={<LiteratureImport />} />
      <Route path="/papers/manage" element={<LiteratureManage />} />
      <Route path="/papers/dashboard" element={<DataBoard />} />
      <Route path="/clustering" element={<Clustering />} />
      <Route path="/graph" element={<Graph />} />
      <Route path="/trends" element={<Trends />} />
      <Route path="/analysis/interpret" element={<InterpretWorkspace />} />
      <Route path="/analysis/pdf" element={<PdfAnalysis />} />
      <Route path="/analysis/compare" element={<LiteratureAnalysis />} />
      <Route path="/gaps" element={<Gaps />} />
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
