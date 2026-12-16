// 一级导航一 · 二级1：文献集与全文解析
// 流程步骤二（筛选确认）+ 步骤三（全文解析与信息提取），重要信息关联原文页码。
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { LiteratureSearchPanel } from '@/components/search/LiteratureSearchPanel'
import { PaperPicker } from '@/components/common/PaperPicker'
import { useData } from '@/hooks/useData'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { MOCK_INTERPRETATION, MOCK_PDF_PAGES } from '@/services/mock'
import type { Paper } from '@/types'

export function Corpus() {
  const { documents } = useData()
  const { task, setSelected, goStage } = useResearchTask()
  const { online, aiConfigured } = useBackend()
  const [tab, setTab] = useState<'screen' | 'parse'>('screen')
  const [activeDoc, setActiveDoc] = useState<string>('')
  const [interpretation, setInterpretation] = useState<Record<string, unknown> | null>(null)
  const [msg, setMsg] = useState('')
  const [pageTexts, setPageTexts] = useState<{ page: number; text: string }[]>([])

  const papers: Paper[] = documents.length ? documents : []
  const selected = task.selectedIds

  const runInterpret = async () => {
    if (!activeDoc) return alert('请先选择一篇文献')
    setMsg('')
    if (aiConfigured === true && online) {
      try {
        const res = await api.aiInterpret(activeDoc)
        setInterpretation(res); setMsg('')
        return
      } catch { /* 降级演示 */ }
    }
    setInterpretation(MOCK_INTERPRETATION)
    setMsg('AI 解读为演示数据（接口待后端配置/合并），不代表真实分析结果。')
  }

  const loadPages = async () => {
    if (!activeDoc) return alert('请先选择一篇文献')
    if (online) {
      try {
        const info = await api.workspacePdfInfo(activeDoc)
        const pages = await Promise.all(
          Array.from({ length: Math.min(info.pages || 0, 10) }, (_, i) => api.workspacePdfPage(activeDoc, i + 1)),
        )
        setPageTexts(pages.map((p) => ({ page: p.page, text: p.text }))); setMsg('')
        return
      } catch { /* 降级演示 */ }
    }
    setPageTexts(MOCK_PDF_PAGES.map((p) => ({ page: p.page, text: p.text })))
    setMsg('全文逐页内容为演示数据（该接口在队长尚未合并的后端中），不代表真实 PDF。')
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>文献集与全文解析</h2>
          <p>筛选纳入本次研究的文献，提取研究目标、材料、方法、实验条件、性能指标、结论与局限，并关联原文页码。</p>
        </div>
        <StatusTag feature="pdfWorkspace" />
      </div>
      <StageBar current="screen" />

      {papers.length === 0 && (
        <div className="notice"><AlertTriangleIcon /> 文献库为空。可先在首页检索/上传，或到文献分析工作区补充检索。</div>
      )}

      <div className="row" style={{ marginBottom: 12 }}>
        <button className={`btn ${tab === 'screen' ? 'primary' : ''}`} onClick={() => { setTab('screen'); goStage('screen') }}>① 筛选与确认</button>
        <button className={`btn ${tab === 'parse' ? 'primary' : ''}`} onClick={() => { setTab('parse'); goStage('parse') }}>② 全文解析与提取</button>
      </div>

      {tab === 'screen' && (
        <>
          <LiteratureSearchPanel mode="workspace" onImported={() => {}} />
          <div style={{ marginTop: 14 }}>
            <PaperPicker papers={papers} ids={selected} onChange={(ids) => { setSelected(ids); if (ids.length) goStage('screen') }} title="纳入本次研究的文献" />
            <div className="row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
              <span className="small muted">已纳入 {selected.length} 篇 · 检索结果含题录、重复与主题相关性供人工判断</span>
              <Link className="btn primary" to="/analysis/clustering" onClick={() => goStage('cluster')}>下一步：主题聚类</Link>
            </div>
          </div>
        </>
      )}

      {tab === 'parse' && (
        <>
          <StatusNotice feature="pdfWorkspace" />
          <div className="paper">
            <div className="row">
              <div className="field" style={{ flex: '1 1 320px' }}>
                <label>选择要解析的文献</label>
                <select className="select" value={activeDoc} onChange={(e) => setActiveDoc(e.target.value)}>
                  <option value="">— 请选择 —</option>
                  {papers.map((p) => <option key={p.id} value={p.id}>{p.label || p.id} · {p.title}</option>)}
                </select>
              </div>
              <button className="btn" onClick={() => void loadPages()}>加载全文分页</button>
              <button className="btn primary" onClick={() => void runInterpret()}><StatusTag feature="aiInterpret" /> 单篇解读</button>
            </div>
            {msg && <div className="notice" style={{ marginTop: 10 }}>{msg}</div>}
          </div>

          {activeDoc && pageTexts.length > 0 && (
            <div className="paper">
              <strong>全文分页（可回溯原文位置）</strong>
              {pageTexts.map((p) => <div key={p.page} className="evidence"><span className="loc">第 {p.page} 页：</span>{p.text}</div>)}
            </div>
          )}

          {interpretation && (
            <div className="paper">
              <strong>结构化解读</strong>
              <div className="grid-2" style={{ marginTop: 10 }}>
                <Field label="研究目标" value={String(interpretation.question || '—')} />
                <Field label="材料与方法" value={String(interpretation.methods || '—')} />
                <Field label="主要发现 / 性能指标" value={String(interpretation.findings || '—')} />
                <Field label="研究局限" value={String(interpretation.limitations || '—')} />
              </div>
              <div className="evidence" style={{ marginTop: 10 }}><span className="loc">可引用原文：</span>{String(interpretation.quotable || '—')}</div>
              <div className="row" style={{ marginTop: 10 }}>
                <Link className="btn" to="/analysis/compare">加入跨文献比较</Link>
                <Link className="btn primary" to="/review/materials">整理为综述素材</Link>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return <div className="field"><label>{label}</label><div className="paper" style={{ margin: 0, padding: 10 }}>{value}</div></div>
}

function AlertTriangleIcon() {
  return <span aria-hidden>⚠</span>
}
