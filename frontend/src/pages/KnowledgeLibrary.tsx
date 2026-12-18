import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../services/api'
import type { Entry, EntryInput, EntryKind } from '../types/workspace'
import { PaperPicker } from '../components/analysis/SourceScope'
import { useLibraryDocuments } from './ResearchWorkspace'

const labels = { material: '综述素材整理', card: '知识卡片', package: '阶段性素材包' }
const empty: EntryInput = { title: '', body: '', doc_ids: [], item_ids: [] }
const entryKey = (entry: Entry) => `${entry.kind}:${entry.id}`

type Overview = {
  entries: Record<string, number>; materials: number; cards: number; packages: number
  documents: number; gaps: number; reports: number
}

/** 科研知识库总览：只统计真实记录，不补造数字。 */
function KnowledgeOverview({ revision, onSynced }: { revision: number; onSynced?: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.knowledgeOverview().then(setOverview).catch(err => setError(err.message))
  }, [revision])

  async function sync() {
    setBusy(true)
    setStatus('')
    setError('')
    try {
      const result = await api.knowledgeSync()
      setStatus(`已同步 ${result.created} 条精读结果为综述素材`)
      setOverview(await api.knowledgeOverview())
      onSynced?.()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <div className="panel research-stack">
    <h2>知识库总览</h2>
    {overview && <p className="small muted">
      研究素材 {overview.materials} · 知识卡片 {overview.cards} · 专题汇编 {overview.packages}
      {' '}· 文献 {overview.documents} · 候选空白 {overview.gaps} · AI 精读报告 {overview.reports}
    </p>}
    {!overview && !error && <p className="small muted">正在统计知识库…</p>}
    <div className="row">
      <button disabled={busy} onClick={() => void sync()}>{busy ? '同步中…' : '同步 AI 精读结果为素材'}</button>
      <Link to="/knowledge/export">导出素材与专题</Link>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function DownloadLinks({ entry }: { entry: Entry }) {
  return <div className="row">
    <a href={api.exportEntry(entry.kind, entry.id, 'docx')} download>下载 Word</a>
    <a href={api.exportEntry(entry.kind, entry.id, 'md')} download>下载 Markdown</a>
  </div>
}

export function MaterialExport() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    Promise.all([api.entries('material'), api.entries('package')]).then(items => setEntries(items.flat()))
      .catch(error => setError(error.message)).finally(() => setLoading(false))
  }, [])
  const entry = entries.find(item => entryKey(item) === selected)
  return <section className="research-page">
    <h1>素材导出</h1>
    <div className="panel research-stack">
      <label>选择已保存的素材或素材包
        <select value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">请选择</option>
          {entries.map(item => <option key={entryKey(item)} value={entryKey(item)}>{item.title}</option>)}
        </select>
      </label>
      {loading && <p role="status">正在读取已保存的素材…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !entries.length && <Link to="/knowledge/materials">前往综述素材整理</Link>}
      {entry && <>
        <h2>{entry.title}</h2>
        <pre>{entry.body}</pre>
        <DownloadLinks entry={entry} />
      </>}
    </div>
  </section>
}

export function KnowledgeEditor({ kind }: { kind: EntryKind }) {
  const { docs, issue } = useLibraryDocuments()
  const location = useLocation()
  const [form, setForm] = useState<EntryInput>(() => ({ ...empty, ...(location.state ?? {}) }))
  const [entries, setEntries] = useState<Entry[]>([])
  const [choices, setChoices] = useState<Entry[]>([])
  const [editing, setEditing] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    Promise.all([
      api.entries(kind),
      kind === 'package' ? Promise.all([api.entries('material'), api.entries('card')]) : Promise.resolve([]),
    ]).then(([saved, available]) => { setEntries(saved); setChoices(available.flat()) })
      .catch(error => setError(error.message))
  }, [kind])

  const entry = entries.find(item => item.id === editing)
  const packages = [...choices, ...(entry?.items ?? []).filter(item => !choices.some(choice => entryKey(item) === entryKey(choice)))]

  function open(item?: Entry) {
    setEditing(item?.id ?? '')
    setForm(item ? { title: item.title, body: item.body, doc_ids: item.doc_ids, item_ids: item.item_ids } : empty)
    setStatus('')
    setError('')
  }

  async function run(operation: () => Promise<void>) {
    setBusy(true)
    setStatus('')
    setError('')
    try { await operation() } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const item = await api.saveEntry(kind, form, editing || undefined)
      setEntries(list => [item, ...list.filter(value => value.id !== item.id)])
      open(item)
      setRevision(value => value + 1)
      setStatus('已保存')
    })
  }

  function remove() {
    if (!entry || !window.confirm(`删除「${entry.title}」？`)) return
    void run(async () => {
      await api.deleteEntry(kind, entry.id)
      setEntries(list => list.filter(item => item.id !== entry.id))
      open()
      setRevision(value => value + 1)
      setStatus('已删除')
    })
  }

  function organize() {
    void run(async () => {
      const { items } = await api.workspaceAnalysis('organize', form.doc_ids)
      if (!items.length) {
        setStatus('本次没有生成附有原文依据的素材。')
        return
      }
      const content = items.map(item => [
        item.title, item.summary,
        ...item.evidence.map(evidence => `${evidence.title} · ${evidence.locator}\n${evidence.quote}`),
      ].join('\n')).join('\n\n')
      setForm(value => ({ ...value, body: [value.body, content].filter(Boolean).join('\n\n') }))
      setStatus('已追加 AI 整理内容，请核验后保存。')
    })
  }

  function extract() {
    void run(async () => {
      const item = await api.extractMaterials(form.doc_ids, form.title.trim())
      setEntries(list => [item, ...list.filter(value => value.id !== item.id)])
      open(item)
      setRevision(value => value + 1)
      setStatus('已从所选文献抽取并保存综述素材，请核验内容。')
    })
  }

  return <section className="research-page">
    <h1>{labels[kind]}</h1>
    <KnowledgeOverview revision={revision} onSynced={() => {
      api.entries(kind).then(setEntries).catch(() => undefined)
    }} />
    <div className="knowledge-grid">
      <aside className="panel research-stack">
        <div className="row"><h2>已保存</h2><button disabled={busy} onClick={() => open()}>新建</button></div>
        {entries.map(item => <button key={item.id} aria-pressed={editing === item.id} disabled={busy}
          onClick={() => open(item)}>{item.title}</button>)}
        {!entries.length && <p>暂无记录。</p>}
      </aside>
      <form className="panel research-stack" onSubmit={save}>
        <fieldset className="research-stack workspace-form" disabled={busy}>
          <label>标题
            <input required maxLength={250} value={form.title}
              onChange={event => setForm(value => ({ ...value, title: event.target.value }))} />
          </label>
          <label>{kind === 'package' ? '阶段说明' : '内容'}
            <textarea aria-label={kind === 'package' ? '阶段说明' : '内容'} value={form.body} maxLength={50000}
              onChange={event => setForm(value => ({ ...value, body: event.target.value }))} />
          </label>
          {kind === 'package' ? <fieldset className="workspace-picker">
            <legend>加入素材或知识卡片</legend>
            {packages.map(item => <label key={entryKey(item)}>
              <input type="checkbox" checked={form.item_ids.includes(entryKey(item))}
                onChange={event => setForm(value => ({ ...value, item_ids: event.target.checked
                  ? [...value.item_ids, entryKey(item)] : value.item_ids.filter(key => key !== entryKey(item)) }))} />
              {item.kind === 'card' ? '知识卡片' : '综述素材'} · {item.title}
            </label>)}
            {!packages.length && <Link to="/knowledge/materials">先保存一条综述素材</Link>}
          </fieldset> : <PaperPicker docs={docs} ids={form.doc_ids} limit={kind === 'material' ? 20 : 100}
            setIds={doc_ids => setForm(value => ({ ...value, doc_ids }))} />}
          <div className="row">
            <button className="primary" type="submit" disabled={!form.title.trim() || (kind === 'package' && !form.item_ids.length)}>保存</button>
            {kind === 'material' && <button type="button" disabled={!form.doc_ids.length} onClick={extract}>从文献抽取素材</button>}
            {kind === 'material' && <button type="button" disabled={!form.doc_ids.length} onClick={organize}>用 DeepSeek 整理</button>}
            {entry && <button type="button" onClick={remove}>删除</button>}
          </div>
        </fieldset>
        {busy && <p role="status">正在处理…</p>}
        {(error || issue) && <p role="alert">{error || issue}</p>}
        {status && <p role="status">{status}</p>}
        {entry?.sources.map(source => <Link key={source.id}
          to={`/papers/manage?doc=${encodeURIComponent(source.id)}`}>{source.title}</Link>)}
        {entry?.items.map(item => <details key={entryKey(item)}>
          <summary>{item.title}</summary><pre>{item.body}</pre>
          {item.sources.map(source => <Link key={source.id}
            to={`/papers/manage?doc=${encodeURIComponent(source.id)}`}>{source.title}</Link>)}
        </details>)}
        {entry && <DownloadLinks entry={entry} />}
      </form>
    </div>
  </section>
}
