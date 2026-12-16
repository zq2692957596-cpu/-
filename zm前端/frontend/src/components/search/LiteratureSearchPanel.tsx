// 公共检索面板：首页（新建研究任务）与文献分析工作区（补充检索）共用，
// 复用同一 useLiteratureSearch 服务与同一结果/选择逻辑，不重复开发两套检索系统。
import { useState, type FormEvent } from 'react'
import { Search, AlertTriangle } from 'lucide-react'
import { detectQueryType, useLiteratureSearch } from '@/hooks/useLiteratureSearch'
import { useResearchTask } from '@/hooks/useResearchTask'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import type { QueryType, SearchResult } from '@/types'

export function LiteratureSearchPanel({
  mode, onImported,
}: {
  mode: 'home' | 'workspace'
  onImported?: () => void
}) {
  const { task, startTask } = useResearchTask()
  const { online } = useBackend()
  const { results, loading, error, usedDemo, total, provider, note, search } = useLiteratureSearch()
  const [query, setQuery] = useState(mode === 'workspace' ? task.topic : '')
  const [type, setType] = useState<QueryType>('natural')
  const [checked, setChecked] = useState<Record<number, boolean>>({})

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const qt = type === 'natural' ? detectQueryType(query) : type
    setChecked({})
    void search(query, qt)
    if (mode === 'home' && query.trim()) startTask(query.trim(), qt)
  }

  const toggle = (i: number) => setChecked((c) => ({ ...c, [i]: !c[i] }))

  const importSelected = async () => {
    const picked = results.filter((_, i) => checked[i])
    if (!picked.length) return alert('请先勾选要纳入本次研究的文献')
    const toImport = picked.map((r: SearchResult) => ({
      title: r.title, doi: r.doi || '', authors: r.authors || [], year: r.year,
      journal: r.journal || '', abstract: r.abstract || '', source: r.source || provider,
      source_url: r.url || '',
    }))
    try {
      const res = await api.importPapers(toImport, online)
      alert(`导入完成：新建 ${res.created}，重复 ${res.duplicates}，错误 ${res.errors?.length || 0}${usedDemo ? '（演示检索结果，导入接口需后端真实数据）' : ''}`)
      onImported?.()
    } catch (e) {
      alert(`导入失败：${e instanceof Error ? e.message : '未知错误'}${usedDemo ? '（当前为演示数据，需后端支持）' : ''}`)
    }
  }

  return (
    <div className="paper">
      {mode === 'workspace' && (
        <div className="page-head" style={{ marginBottom: 10 }}>
          <div>
            <h2 style={{ fontSize: 16 }}>补充检索</h2>
            <p>当前主题：{task.topic || '尚未设定'}</p>
          </div>
        </div>
      )}
      <form onSubmit={submit} className="stack">
        <div className="row" style={{ gap: 8 }}>
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <input
              className="input" value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="输入研究主题、论文标题或 DOI，例如：织物基柔性应变传感器 水洗耐久性"
            />
          </div>
          <select className="select" style={{ width: 'auto', flex: '0 0 auto' }} value={type} onChange={(e) => setType(e.target.value as QueryType)}>
            <option value="natural">智能识别</option>
            <option value="title">标题</option>
            <option value="doi">DOI</option>
            <option value="keywords">关键词</option>
            <option value="author">作者</option>
          </select>
          <button className="btn primary" type="submit" disabled={loading}><Search size={15} /> {loading ? '检索中…' : '检索文献'}</button>
        </div>
      </form>

      {error && <div className="notice" style={{ marginTop: 10 }}><AlertTriangle size={14} /> {error}</div>}
      {usedDemo && <div className="notice" style={{ marginTop: 10 }}><AlertTriangle size={14} /> {note}</div>}

      {results.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <strong>{mode === 'home' ? '检索结果' : '本次补充检索'}</strong>
            <span className="small muted">共 {total} 条 · 来源 {provider || '—'}</span>
          </div>
          {note && !usedDemo && <p className="small muted">{note}</p>}
          <div className="stack">
            {results.map((r, i) => (
              <div key={i} className="result-card row" style={{ alignItems: 'flex-start', gap: 10 }}>
                <input type="checkbox" checked={!!checked[i]} onChange={() => toggle(i)} style={{ marginTop: 4 }} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h4>{r.title}</h4>
                  <div className="small muted">
                    {r.authors ? (Array.isArray(r.authors) ? r.authors.join('、') : r.authors) : '—'} · {r.year || '—'} · {r.journal || r.source || '—'} {r.doi ? `· ${r.doi}` : ''}
                  </div>
                  {r.abstract && <p className="small" style={{ margin: '6px 0 0' }}>{r.abstract}</p>}
                </div>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={() => void importSelected()}>纳入选中文献</button>
            <span className="small muted">题录信息、重复与主题相关性将在文献分析工作区进一步确认。</span>
          </div>
        </div>
      )}
    </div>
  )
}
