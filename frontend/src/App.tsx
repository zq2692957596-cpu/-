import { Route, Routes } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import Dashboard from './pages/Dashboard'
import Clustering from './pages/Clustering'
import Graph from './pages/Graph'
import Trends from './pages/Trends'
import { PdfAnalysis } from './pages/ResearchWorkspace'
import WorkflowPage from './pages/WorkflowPage'
import {
  CardLibrary, MaterialExport, MaterialLibrary, PackageLibrary,
} from './pages/KnowledgeLibrary'
import Review from './pages/Review'
import DataBoard from './pages/DataBoard'
import Citations from './pages/Citations'
import Settings from './pages/Settings'
import Profile from './pages/Profile'
import Login from './pages/Login'
import Help from './pages/Help'
import FulltextBackfill from './pages/FulltextBackfill'

export default function App() {
  return <Routes>
    <Route element={<AppShell />}>
      <Route path="/" element={<Dashboard />} />
      {/* 单条对话：从侧栏「项目」「最近」打开，历史从本地会话记录读取 */}
      <Route path="/chat/:sessionId" element={<Dashboard />} />
      {/*
        主工作流单页：/workflow 与旧的五个入口路径都渲染同一个组件，
        切换路径时保持已挂载状态与已选文献、分析结果；区块位置由 ?section= 或路径决定。
      */}
      <Route path="/workflow" element={<WorkflowPage />} />
      <Route path="/papers" element={<WorkflowPage />} />
      <Route path="/papers/manage" element={<WorkflowPage />} />
      <Route path="/papers/dashboard" element={<DataBoard />} />
      <Route path="/clustering" element={<Clustering />} />
      <Route path="/graph" element={<Graph />} />
      <Route path="/trends" element={<Trends />} />
      <Route path="/analysis/interpret" element={<WorkflowPage />} />
      <Route path="/analysis/pdf" element={<PdfAnalysis />} />
      <Route path="/analysis/compare" element={<WorkflowPage />} />
      <Route path="/gaps" element={<WorkflowPage />} />
      {/* 科研知识库独立于主工作流：研究素材 / 专题汇编 / 知识卡片各自独立页面，只通过侧栏切换 */}
      <Route path="/knowledge/materials" element={<MaterialLibrary />} />
      <Route path="/knowledge/packages" element={<PackageLibrary />} />
      <Route path="/knowledge/cards" element={<CardLibrary />} />
      <Route path="/knowledge/export" element={<MaterialExport />} />
      <Route path="/review" element={<Review />} />
      <Route path="/citations" element={<Citations />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/login" element={<Login />} />
      <Route path="/help" element={<Help />} />
      <Route path="/fulltext/backfill" element={<FulltextBackfill />} />
    </Route>
  </Routes>
}
