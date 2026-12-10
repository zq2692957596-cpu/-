import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import type { Paper, PaperList } from '../types'

const CATEGORIES: [string, string][] = [
  ['all', '全部文献'],
  ['imported', '已导入'],
  ['pending_parse', '待解析'],
  ['parsed', '已解析'],
  ['pending_ai', '待 AI 分析'],
  ['analyzed', '已完成分析'],
  ['failed', '导入失败'],
]

const SORT_OPTIONS: [string, string][] = [
  ['year_desc', '年份：新→旧'],
  ['year_asc', '年份：旧→新'],
  ['created_desc', '导入时间：新→旧'],
  ['created_asc', '导入时间：旧→新'],
]

interface UploadRow {
  name: string
  status: string
  message: string
  file?: File
  duplicateOf?: string
}

const emptyEdit = (paper: Paper) => ({
  title: paper.title,
  authors: paper.authors.join('; '),
  year: paper.year ? String(paper.year) : '',
  doi: paper.doi,
  journal: paper.journal,
  keywords: paper.keywords.join('; '),
  published_at: paper.published_at,
  abstract: paper.abstract,
  methods: paper.methods,
  materials: paper.materials,
  results: paper.results,
})

const parseStatusTone = (status: string) =>
  status === '成功' || status === '部分成功' ? 'ok' : status === '失败' ? 'err' : 'warn'

export default function Papers() {
  const [data, setData] = useState<PaperList | null>(null)
  const [category, setCategory] = useState('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('year_desc')
  const [page, setPage] = useState(1)
  const [pageSize] = useState(20)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [detail, setDetail] = useState<Paper | null>(null)
  const [edit, setEdit] = useState<Record<string, string> | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string[]>([])
  const [confirmPdf, setConfirmPdf] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const result = await api.papers({ q, category, sort, page, page_size: pageSize })
      setData(result)
      setSelected(prev => new Set([...prev].filter(id => result.items.some(item => item.id === id))))
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '无法读取文献库')
    }
  }, [q, category, sort, page, pageSize])

  useEffect(() => { void load() }, [load])

  const openDetail = async (id: string) => {
    setError('')
    try {
      const paper = await api.paper(id)
      setDetail(paper)
      setEdit(emptyEdit(paper))
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '无法读取文献详情')
    }
  }

  const handleFiles = async (files: File[], keepDuplicate = false) => {
    if (!files.length) return
    setBusy('upload'); setError(''); setMessage('')
    setUploads(files.map(file => ({ name: file.name, status: '上传解析中', message: '' })))
    try {
      const result = await api.uploadPapers(files, keepDuplicate)
      const rows: UploadRow[] = (result.results || []).map((item: any, index: number) => ({
        name: item.filename || files[index]?.name || '未命名',
        status: item.status,
        message: item.status === 'duplicate'
          ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id} 重复（${item.duplicate_of?.reason}）`
          : item.status === 'error' ? item.message : '已入库并完成解析',
        file: files[index],
        duplicateOf: item.duplicate_of?.id,
      }))
      setUploads(rows)
      setMessage(`本次上传 ${files.length} 篇：新增 ${result.created} 篇，重复 ${result.duplicates} 篇`)
      if (result.errors?.length) setError(result.errors.join('；'))
      await load()
      if (!keepDuplicate) setPage(1)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '上传失败')
    } finally { setBusy('') }
  }

  const removeSelected = async () => {
    const ids = confirmDelete
    if (!ids.length) return
    setBusy('delete'); setError('')
    try {
      const outcome = ids.length === 1 ? await api.deletePaper(ids[0]) : await api.batchDeletePapers(ids)
      setMessage(`已删除 ${outcome.deleted} 篇文献，删除附件 ${outcome.files_removed} 个`)
      setSelected(new Set())
      setConfirmDelete([])
      if (detail && ids.includes(detail.id)) { setDetail(null); setEdit(null) }
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除失败')
    } finally { setBusy('') }
  }

  const analyzeSelected = async () => {
    const ids = [...selected]
    if (!ids.length) return
    setBusy('analyze'); setError(''); setMessage('')
    let done = 0
    const failures: string[] = []
    for (const id of ids) {
      try {
        const paper = await api.analyzePaper(id)
        if (detail?.id === id) { setDetail(paper); setEdit(emptyEdit(paper)) }
        done += 1
      } catch (exc) {
        failures.push(`${id}：${exc instanceof Error ? exc.message : '分析失败'}`)
      }
    }
    setMessage(`AI 分析完成 ${done}/${ids.length} 篇`)
    if (failures.length) setError(failures.join('；'))
    await load()
    setBusy('')
  }

  const saveDetail = async () => {
    if (!detail || !edit) return
    setBusy('save'); setError('')
    try {
      const outcome = await api.updatePaper(detail.id, {
        title: edit.title,
        authors: edit.authors,
        year: edit.year ? Number(edit.year) : null,
        doi: edit.doi,
        journal: edit.journal,
        keywords: edit.keywords,
        published_at: edit.published_at,
        abstract: edit.abstract,
        methods: edit.methods,
        materials: edit.materials,
        results: edit.results,
      })
      setDetail(outcome.document)
      setEdit(emptyEdit(outcome.document))
      setMessage('元数据已保存')
      if (outcome.warnings.length) setError(outcome.warnings.join('；'))
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '保存失败')
    } finally { setBusy('') }
  }

  const reparseDetail = async () => {
    if (!detail) return
    setBusy('reparse'); setError('')
    try {
      const paper = await api.reparsePaper(detail.id)
      setDetail(paper)
      setEdit(emptyEdit(paper))
      setMessage('已重新解析 PDF 并更新元数据')
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '重新解析失败')
    } finally { setBusy('') }
  }

  const deletePdf = async () => {
    if (!detail) return
    setBusy('pdf'); setError('')
    try {
      await api.deletePaperPdf(detail.id)
      setConfirmPdf(false)
      setMessage('PDF 附件已删除')
      const paper = await api.paper(detail.id)
      setDetail(paper); setEdit(emptyEdit(paper))
      await load()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除附件失败')
    } finally { setBusy('') }
  }

  const toggleSelect = (id: string) => setSelected(prev => {
    const next = new Set(prev)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  })

  const items = data?.items || []
  const allSelected = items.length > 0 && items.every(item => selected.has(item.id))
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(items.map(item => item.id)))
  const counts = data?.counts || {}
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1

  return <div>
    <div className="eyebrow">Research Space / Literature Library</div>
    <div className="row" style={{ marginBottom: 14 }}>
      <h1 style={{ margin: 0 }}>文献库</h1>
      <span className="spacer" />
      <input style={{ maxWidth: 280 }} placeholder="搜索标题、作者、DOI、关键词" value={q}
        onChange={event => { setQ(event.target.value); setPage(1) }} />
      <select style={{ maxWidth: 160 }} value={sort} onChange={event => setSort(event.target.value)}>
        {SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>

    {message && <div className="panel" style={{ marginBottom: 10 }}>{message}</div>}
    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}

    <div className="library-layout">
      <aside>
        <div className="group" style={{ fontSize: 11.5, color: 'var(--text-soft)', marginBottom: 6 }}>分类</div>
        <div className="library-cats">
          {CATEGORIES.map(([value, label]) => <button key={value}
            className={category === value ? 'active' : ''}
            onClick={() => { setCategory(value); setPage(1) }}>
            <span>{label}</span><span>{counts[value] ?? 0}</span>
          </button>)}
        </div>
      </aside>

      <section>
        <div className={`dropzone${dragOver ? ' over' : ''}`}
          onDragOver={event => { event.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={event => {
            event.preventDefault(); setDragOver(false)
            void handleFiles(Array.from(event.dataTransfer.files).filter(file => file.name.toLowerCase().endsWith('.pdf')))
          }}
          onClick={() => inputRef.current?.click()}>
          <p style={{ margin: 0 }}>把 PDF 拖到这里，或点击选择文件（支持多篇）</p>
          <p className="small" style={{ margin: '4px 0 0' }}>上传后自动解析标题、作者、年份、DOI、摘要与关键词；解析不到的字段可手动补录</p>
          <input ref={inputRef} type="file" accept=".pdf" multiple style={{ display: 'none' }}
            onChange={event => {
              const files = Array.from(event.target.files || [])
              event.target.value = ''
              void handleFiles(files)
            }} />
        </div>

        {uploads.length > 0 && <div className="upload-list">
          {uploads.map((row, index) => <div className="row" key={`${row.name}-${index}`}>
            <span className={`status-dot ${row.status === 'created' ? 'ok' : row.status === 'duplicate' ? 'warn' : 'err'}`} />
            <span className="small">{row.name}</span>
            <span className="small muted">{row.message}</span>
            {row.status === 'duplicate' && row.file && <button disabled={busy === 'upload'}
              onClick={() => void handleFiles([row.file as File], true)}>仍然保留</button>}
          </div>)}
        </div>}

        <div className="batchbar">
          <label className="small"><input type="checkbox" checked={allSelected} onChange={toggleAll} /> 全选</label>
          <span className="small muted">已选 {selected.size} 篇</span>
          <button disabled={selected.size === 0} onClick={() => setSelected(new Set())}>取消选择</button>
          <button disabled={selected.size === 0 || busy !== ''} onClick={() => void analyzeSelected()}>
            {busy === 'analyze' ? '分析中…' : '批量 AI 分析'}
          </button>
          <button disabled={selected.size === 0} onClick={() => setConfirmDelete([...selected])}>批量删除</button>
          <span className="spacer" />
          <span className="small muted">共 {data?.total ?? 0} 篇</span>
        </div>

        {confirmDelete.length > 0 && <div className="confirm-bar">
          <p style={{ margin: '0 0 8px' }}>将删除 {confirmDelete.length} 篇文献及其 PDF 附件，关联线索会标注“来源文献已删除”。此操作不可撤销。</p>
          <div className="row">
            <button className="primary" disabled={busy === 'delete'} onClick={() => void removeSelected()}>
              {busy === 'delete' ? '删除中…' : `确认删除 ${confirmDelete.length} 篇`}
            </button>
            <button onClick={() => setConfirmDelete([])}>取消</button>
          </div>
        </div>}

        {items.length === 0
          ? <div className="empty">文献库还没有记录。拖入 PDF 开始建立本地文献库，或到「在线文献检索」导入开放获取文献。</div>
          : <div style={{ overflowX: 'auto' }}>
            <table className="library-table">
              <thead><tr>
                <th><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                <th>编号</th><th>标题</th><th>作者</th><th>年份</th><th>期刊</th>
                <th>DOI</th><th>PDF</th><th>解析</th><th>AI 分析</th><th>操作</th>
              </tr></thead>
              <tbody>{items.map(paper => <tr key={paper.id}>
                <td><input type="checkbox" checked={selected.has(paper.id)} onChange={() => toggleSelect(paper.id)} /></td>
                <td>{paper.label || '—'}</td>
                <td style={{ maxWidth: 300 }}>
                  <button className="link-title" onClick={() => void openDetail(paper.id)}>{paper.title}</button>
                </td>
                <td>{paper.authors.length ? paper.authors.slice(0, 2).join('；') : '—'}</td>
                <td>{paper.year || '—'}</td>
                <td>{paper.journal || '—'}</td>
                <td>{paper.doi || '—'}</td>
                <td>{paper.pdf_path ? '已上传' : '未上传'}</td>
                <td><span className={`status-dot ${parseStatusTone(paper.parse_status)}`} />{paper.parse_status}</td>
                <td><span className={`status-dot ${paper.ai_status === '已完成' ? 'ok' : 'warn'}`} />{paper.ai_status}</td>
                <td>
                  <div className="row">
                    <button onClick={() => void openDetail(paper.id)}>查看</button>
                    <button onClick={() => setConfirmDelete([paper.id])}>删除</button>
                  </div>
                </td>
              </tr>)}</tbody>
            </table>
          </div>}

        <div className="pager">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</button>
          <span>第 {data?.page ?? 1} / {totalPages} 页</span>
          <button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</button>
        </div>
      </section>

      <aside className="library-detail">
        <div className="panel paper-detail">
          <h3>文献详情</h3>
          {!detail ? <p className="small muted">点击标题或「查看」打开详情；可编辑元数据、预览 PDF、执行 AI 分析。</p> : <>
            <p className="small muted">{detail.label || '—'} · 来源 {detail.source} · 导入于 {detail.created_at || '—'}</p>
            <div className="row" style={{ marginBottom: 10 }}>
              <button disabled={!detail.pdf_path} onClick={() => window.open(api.paperPdfUrl(detail.id), '_blank')}>预览 PDF</button>
              <a className="badge" href={api.paperPdfUrl(detail.id, true)}>下载原文</a>
              <button disabled={busy === 'reparse' || !detail.pdf_path} onClick={() => void reparseDetail()}>重新解析</button>
              <button disabled={busy === 'analyze'} onClick={() => void analyzeSelectedDetail()}>AI 分析</button>
            </div>
            {confirmPdf ? <div className="confirm-bar">
              <p style={{ margin: '0 0 8px' }}>删除 PDF 附件后，解析状态会回到「未上传」，元数据保留。</p>
              <div className="row">
                <button className="primary" disabled={busy === 'pdf'} onClick={() => void deletePdf()}>确认删除附件</button>
                <button onClick={() => setConfirmPdf(false)}>取消</button>
              </div>
            </div> : <p className="small" style={{ marginBottom: 8 }}>
              附件：{detail.pdf_name || '未上传'}{detail.pdf_size ? `（${(detail.pdf_size / 1024).toFixed(0)} KB）` : ''}
              {detail.pdf_uploaded_at ? ` · ${detail.pdf_uploaded_at}` : ''}
              {detail.pdf_path && <button style={{ marginLeft: 8 }} onClick={() => setConfirmPdf(true)}>删除附件</button>}
            </p>}

            {detail.pdf_path && <iframe className="paper-pdf" title="PDF 预览" src={api.paperPdfUrl(detail.id)} />}

            {edit && <div style={{ marginTop: 12 }}>
              {([
                ['title', '标题'], ['authors', '作者（用 ; 分隔）'], ['year', '年份'], ['doi', 'DOI'],
                ['journal', '期刊'], ['keywords', '关键词（用 ; 分隔）'], ['published_at', '发表日期'],
              ] as [string, string][]).map(([key, label]) => <div className="field" key={key}>
                <label>{label}</label>
                <input value={edit[key]} onChange={event => setEdit({ ...edit, [key]: event.target.value })} />
              </div>)}
              {([
                ['abstract', '摘要'], ['methods', '研究方法'], ['materials', '研究材料'], ['results', '主要结果'],
              ] as [string, string][]).map(([key, label]) => <div className="field" key={key}>
                <label>{label}</label>
                <textarea style={{ minHeight: key === 'abstract' ? 110 : 60 }} value={edit[key]}
                  onChange={event => setEdit({ ...edit, [key]: event.target.value })} />
              </div>)}
              <div className="row">
                <button className="primary" disabled={busy === 'save'} onClick={() => void saveDetail()}>
                  {busy === 'save' ? '保存中…' : '保存修改'}
                </button>
                <button onClick={() => setEdit(emptyEdit(detail))}>还原</button>
              </div>
              {detail.missing_fields.length > 0 && <p className="small" style={{ color: 'var(--madder)' }}>
                待补录：{detail.missing_fields.join('、')}
              </p>}
            </div>}

            <div style={{ marginTop: 14 }}>
              <h4 style={{ marginBottom: 6 }}>AI 分析</h4>
              <p className="small muted">状态：{detail.ai_status}{detail.ai_analyzed_at ? ` · ${detail.ai_analyzed_at}` : ''}</p>
              {detail.ai_result?.fields
                ? Object.entries(detail.ai_result.fields).map(([key, value]) => <p className="small" key={key}>
                  <strong>{key}</strong>：{value}
                </p>)
                : <p className="small muted">尚未分析。选中后可执行「批量 AI 分析」，或点上方「AI 分析」。</p>}
            </div>
          </>}
        </div>
      </aside>
    </div>
  </div>

  function analyzeSelectedDetail() {
    if (!detail) return
    setBusy('analyze'); setError('')
    api.analyzePaper(detail.id).then(paper => {
      setDetail(paper); setEdit(emptyEdit(paper)); setMessage('AI 分析完成'); void load()
    }).catch(exc => setError(exc instanceof Error ? exc.message : '分析失败'))
      .finally(() => setBusy(''))
  }
}
