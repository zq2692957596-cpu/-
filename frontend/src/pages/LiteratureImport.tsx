import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Image as ImageIcon, Mic, Plus, Search, Sparkles } from 'lucide-react'
import { api } from '../services/api'
import { AnalysisActionButton } from '../components/AnalysisActionButton'
import { isImeEnter } from '../utils/ime'
import type { AiStatus, PaperSearchResponse, PaperSearchResult } from '../types'

/** 检索字段：可用字段真正按该字段查询，不可用字段置灰并写明原因。 */
const FIELD_OPTIONS: { value: string; label: string; enabled: boolean; reason?: string }[] = [
  { value: 'natural', label: '主题', enabled: true },
  { value: 'title_abstract_keywords', label: '篇关摘', enabled: true },
  { value: 'keywords', label: '关键词', enabled: true },
  { value: 'title', label: '篇名', enabled: true },
  { value: 'author', label: '作者', enabled: true },
  { value: 'doi', label: 'DOI', enabled: true },
  { value: 'fulltext', label: '全文', enabled: false, reason: 'OpenAlex / Crossref 不提供全文检索' },
  { value: 'first_author', label: '第一作者', enabled: false, reason: '数据源只给完整作者列表，无法按第一作者检索' },
  { value: 'corresponding_author', label: '通讯作者', enabled: false, reason: '数据源未标注通讯作者' },
  { value: 'affiliation', label: '作者单位', enabled: false, reason: '数据源作者字段不含单位' },
  { value: 'fund', label: '基金', enabled: false, reason: '数据源不提供基金字段' },
  { value: 'subtitle', label: '小标题', enabled: false, reason: '数据源不提供小标题字段' },
  { value: 'references', label: '参考文献', enabled: false, reason: '数据源不提供参考文献检索' },
  { value: 'classify', label: '分类号', enabled: false, reason: '数据源不提供分类号' },
  { value: 'origin', label: '文献来源', enabled: false, reason: '数据源不提供文献来源字段' },
]

const ENABLED_FIELDS = FIELD_OPTIONS.filter(option => option.enabled)

const PLACEHOLDERS: Record<string, string> = {
  natural: '输入研究主题，例如：织物基柔性应变传感器的耐洗性',
  title_abstract_keywords: '在篇名、关键词和摘要中检索',
  keywords: '输入关键词，例如：柔性传感器',
  title: '输入论文标题',
  author: '输入作者姓名',
  doi: '输入 DOI，例如 10.1016/j.carbpol.2023.120xxx',
}

const resultKey = (item: PaperSearchResult) =>
  item.doi || item.external_id || `${item.title}-${item.year ?? ''}`

/** 在线导入结果：勾选文献加入文献库后的逐条处理结果。 */
interface ImportRow {
  key: string
  title: string
  status: string
  detail: string
  /** 入库后的文献 id：用于把结果直接送进分析页，免去再次勾选 */
  docId?: string
  /** 是否带 PDF 全文：只有这类文献能直接进入「文献解读」 */
  hasPdf?: boolean
}

/** 本地上传结果：逐个文件的处理状态与进度。 */
interface UploadRow {
  key: string
  name: string
  /** waiting 等待、uploading 上传解析中、done 已出结果 */
  phase: 'waiting' | 'uploading' | 'done'
  status: string
  message: string
  file?: File
  docId?: string
  hasPdf?: boolean
}

const statusTone = (status: string) =>
  status === 'created' ? 'ok' : status === 'attached' ? 'warn' : status === 'duplicate' ? 'warn' : 'err'

const statusLabel = (status: string) =>
  status === 'created' ? '已入库' : status === 'attached' ? '补附件' : status === 'duplicate' ? '重复' : '失败'

/** 结果分区底部的分析入口：解读 / 对比 / 研究空白，全部用纯图标按钮。 */
function AnalyzeBar({ ids, pdfReady }: { ids: string[]; pdfReady: string[] }) {
  if (!ids.length) return null
  return <div className="row lit-analyze-bar">
    <span className="small muted">直接分析本次的 {ids.length} 篇：</span>
    {ids.length === 1
      ? <AnalysisActionButton action="interpret" docIds={[pdfReady[0] || ids[0]]}
        disabled={!pdfReady.length} disabledTip="该文献暂无 PDF 全文，无法精读" variant="compact" />
      : <>
        <AnalysisActionButton action="compare" docIds={ids} variant="compact" />
        <AnalysisActionButton action="gaps" docIds={ids} variant="compact" />
      </>}
    <Link className="badge" to="/papers/manage">更多管理操作</Link>
  </div>
}

export default function LiteratureImport() {
  const [params] = useSearchParams()
  const [queryType, setQueryType] = useState('natural')
  const [text, setText] = useState(params.get('q') || '')
  const [yearFrom, setYearFrom] = useState('')
  const [yearTo, setYearTo] = useState('')
  const [response, setResponse] = useState<PaperSearchResponse | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [downloadPdf, setDownloadPdf] = useState(true)
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [hint, setHint] = useState('')
  const [lastQuery, setLastQuery] = useState<{ text: string; label: string } | null>(null)
  const [imported, setImported] = useState<ImportRow[]>([])
  const [onlineSummary, setOnlineSummary] = useState({ created: 0, attached: 0, duplicates: 0, errors: 0 })
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [uploadSummary, setUploadSummary] = useState({ created: 0, attached: 0, duplicates: 0, errors: 0 })
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [total, setTotal] = useState<number | null>(null)
  const [toolNote, setToolNote] = useState('')
  const [askAi, setAskAi] = useState<{ draft: string; reply: string; busy: boolean; sent: boolean } | null>(null)
  const [speaking, setSpeaking] = useState(false)
  const autoRan = useRef('')
  const inputRef = useRef<HTMLInputElement>(null)
  const imageRef = useRef<HTMLInputElement>(null)
  const recognition = useRef<any>(null)

  useEffect(() => {
    api.aiStatus().then(setAi).catch(() => setAi(null))
    api.papers({ page_size: 1 }).then(result => setTotal(result.total)).catch(() => setTotal(null))
  }, [])

  useEffect(() => {
    const initial = params.get('q')
    if (initial) {
      const requested = params.get('type') || ''
      const type = ENABLED_FIELDS.some(option => option.value === requested) ? requested : 'natural'
      setText(initial)
      setQueryType(type)
      // 首页提交带 run 编号：按首页填入的内容与检索方式自动检索一次（开发模式的双次执行靠编号去重）
      const run = params.get('run')
      if (run && autoRan.current !== run) {
        autoRan.current = run
        void runSearch({ text: initial, queryType: type })
      }
    }
  }, [params])

  const refreshTotal = () => {
    api.papers({ page_size: 1 }).then(result => setTotal(result.total)).catch(() => setTotal(null))
  }

  const runSearch = async (override?: { text: string; queryType: string }) => {
    const keyword = (override?.text ?? text).trim()
    if (!keyword) { setError('请先输入检索内容'); return }
    if (busy === 'search') return
    const type = override?.queryType ?? queryType
    if (!ENABLED_FIELDS.some(option => option.value === type)) {
      setError('该检索字段暂未接通，请选择可用字段')
      return
    }
    setBusy('search'); setError(''); setMessage(''); setSelected(new Set())
    setLastQuery({ text: keyword, label: ENABLED_FIELDS.find(option => option.value === type)?.label || type })
    try {
      const payload = await api.searchPapers({
        query_type: type,
        query: keyword,
        page: 1,
        page_size: 10,
        year_from: yearFrom ? Number(yearFrom) : null,
        year_to: yearTo ? Number(yearTo) : null,
        allow_ai_expand: true,
      })
      setResponse(payload)
    } catch (exc) {
      setResponse(null)
      setError(exc instanceof Error ? exc.message : '检索失败')
    } finally { setBusy('') }
  }

  const suggest = async () => {
    if (!text.trim()) { setError('先写下你的研究需求，再让模型整理关键词'); return }
    setBusy('hint'); setError(''); setHint('')
    try {
      const outcome = await api.queryHints(text.trim())
      setHint(`建议关键词：${outcome.keywords.join('、') || '未给出'}${outcome.explanation ? `；${outcome.explanation}` : ''}`)
      if (outcome.keywords.length) { setQueryType('keywords'); setText(outcome.keywords.join(' ')) }
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '关键词建议失败')
    } finally { setBusy('') }
  }

  // 问 AI：把当前输入带入对话，确认后才发送
  const openAskAi = () => {
    const keyword = text.trim()
    if (!keyword) { setToolNote('先写下检索内容，再交给 Light 帮你拆解'); return }
    setToolNote('')
    setAskAi({ draft: keyword, reply: '', busy: false, sent: false })
  }

  const sendAskAi = async () => {
    if (!askAi) return
    setAskAi({ ...askAi, busy: true })
    try {
      const result = await api.aiChat(askAi.draft)
      setAskAi({ draft: askAi.draft, reply: result.reply, busy: false, sent: true })
    } catch (exc) {
      setAskAi({ ...askAi, busy: false, sent: false })
      setToolNote(exc instanceof Error ? exc.message : 'AI 对话失败')
    }
  }

  // 语音：浏览器原生识别，转写后回填输入框，仍可编辑
  const startVoice = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRecognition) {
      setToolNote('当前浏览器不支持语音输入（Chrome / Edge 可用，还需要麦克风权限）')
      return
    }
    if (speaking) {
      recognition.current?.stop()
      setSpeaking(false)
      return
    }
    try {
      const instance = new SpeechRecognition()
      instance.lang = 'zh-CN'
      instance.interimResults = false
      instance.onresult = (event: any) => {
        const transcript = String(event.results?.[0]?.[0]?.transcript || '').trim()
        if (transcript) setText(prev => (prev ? `${prev} ${transcript}` : transcript))
        setToolNote(`语音转写已回填，可继续编辑：${transcript}`)
      }
      instance.onerror = () => setToolNote('语音识别失败，请检查麦克风权限后重试')
      instance.onend = () => setSpeaking(false)
      recognition.current = instance
      instance.start()
      setSpeaking(true)
      setToolNote('正在听写…')
    } catch {
      setToolNote('语音输入启动失败，请检查麦克风权限')
    }
  }

  // 图片：选择 JPG / JPEG / PNG；当前接入的模型只有文字能力，未接通识别
  const pickImage = () => imageRef.current?.click()

  const results = response?.results || []
  const selectedResults = results.filter(item => selected.has(resultKey(item)))
  // 在线导入结果里真正入库、可直接分析的文献（去重，最多 10 篇，与分析页上限一致）
  const onlineIds = [...new Set(imported.map(item => item.docId).filter((id): id is string => Boolean(id)))].slice(0, 10)
  const onlinePdfReady = [...new Set(imported
    .filter(item => item.docId && item.hasPdf && item.status !== 'error')
    .map(item => item.docId as string))].slice(0, 10)
  // 本地上传结果里真正入库、可直接分析的文献
  const uploadIds = [...new Set(uploads
    .filter(item => item.docId && item.status !== 'error')
    .map(item => item.docId as string))].slice(0, 10)
  const uploadPdfReady = [...new Set(uploads
    .filter(item => item.docId && item.hasPdf && item.status !== 'error')
    .map(item => item.docId as string))].slice(0, 10)

  const importSelected = async () => {
    if (!selectedResults.length) return
    setBusy('import'); setError(''); setMessage('')
    try {
      const outcome = await api.importPapers(selectedResults, downloadPdf)
      const rows: ImportRow[] = (outcome.results || []).map((item: any, index: number) => ({
        key: `${item.document?.id || item.title || index}-${Date.now()}-${index}`,
        title: item.document?.title || item.title || selectedResults[index]?.title || '未命名文献',
        docId: item.document?.id || item.duplicate_of?.id || '',
        hasPdf: Boolean(item.document?.pdf_path || item.document?.pdf_name),
        status: item.status || 'error',
        detail: item.status === 'duplicate'
          ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id || '库内记录'} 重复（${item.duplicate_of?.reason || '同篇文献'}）`
          : item.status === 'attached'
            ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
            : item.status === 'error' ? (item.message || '导入失败') : '题录已入库，可到文献管理补充信息',
      }))
      const created = (outcome.created as number) || 0
      const attached = (outcome.attached as number) || 0
      const duplicates = (outcome.duplicates as number) || 0
      setImported(prev => [...rows, ...prev])
      setOnlineSummary(prev => ({
        created: prev.created + created,
        attached: prev.attached + attached,
        duplicates: prev.duplicates + duplicates,
        errors: prev.errors + (outcome.errors?.length || 0),
      }))
      setMessage(`导入完成：新增 ${created} 篇，补附件 ${attached} 篇，重复 ${duplicates} 篇`)
      if (outcome.errors?.length) setError(outcome.errors.join('；'))
      setSelected(new Set())
      refreshTotal()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '导入失败')
    } finally { setBusy('') }
  }

  // 本地 PDF 上传：逐个文件上传解析，进度与状态实时回写到该文件的行上
  const handleFiles = async (files: File[], keepDuplicate = false, replaceKey = '') => {
    if (!files.length) return
    const pdfs = files.filter(file => file.name.toLowerCase().endsWith('.pdf'))
    const rejected = files.length - pdfs.length
    if (!pdfs.length) { setError('只支持 PDF 文件，未接收任何文件'); return }
    setBusy('upload'); setError(''); setMessage('')
    const rows: UploadRow[] = pdfs.map((file, index) => ({
      key: `upload-${Date.now()}-${index}`,
      name: file.name,
      phase: 'waiting',
      status: '',
      message: '',
      file,
    }))
    setUploads(prev => (replaceKey
      ? prev.map(item => (item.key === replaceKey ? rows[0] : item))
      : [...rows, ...prev]))
    const created = { value: 0 }
    const attached = { value: 0 }
    const duplicates = { value: 0 }
    const failures: string[] = []
    for (const row of rows) {
      setUploads(prev => prev.map(item => (item.key === row.key
        ? { ...item, phase: 'uploading', message: '上传解析中…' } : item)))
      try {
        const result = await api.uploadPapers([row.file as File], keepDuplicate)
        const item = (result.results || [])[0] || {}
        const status = item.status || 'error'
        const message = status === 'duplicate'
          ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id} 重复（${item.duplicate_of?.reason}）`
          : status === 'attached'
            ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
            : status === 'error' ? (item.message || '解析失败') : '已入库并完成解析'
        if (status === 'created') created.value += 1
        if (status === 'attached') attached.value += 1
        if (status === 'duplicate') duplicates.value += 1
        if (status === 'error') failures.push(`${row.name}：${item.message || '处理失败'}`)
        setUploads(prev => prev.map(current => (current.key === row.key
          ? {
            ...current,
            phase: 'done',
            status,
            message,
            docId: item.document?.id || item.duplicate_of?.id || '',
            hasPdf: Boolean(item.document?.pdf_path || item.document?.pdf_name),
          } : current)))
      } catch (exc) {
        failures.push(`${row.name}：${exc instanceof Error ? exc.message : '上传失败'}`)
        setUploads(prev => prev.map(current => (current.key === row.key
          ? { ...current, phase: 'done', status: 'error', message: exc instanceof Error ? exc.message : '上传失败' }
          : current)))
      }
    }
    setUploadSummary(prev => ({
      created: prev.created + created.value,
      attached: prev.attached + attached.value,
      duplicates: prev.duplicates + duplicates.value,
      errors: prev.errors + failures.length,
    }))
    setMessage(`本次上传 ${rows.length} 篇：新增 ${created.value} 篇，补附件 ${attached.value} 篇，重复 ${duplicates.value} 篇`)
    if (failures.length) setError(failures.join('；'))
    if (rejected) setError((prev: string) => [prev, `已跳过 ${rejected} 个非 PDF 文件`].filter(Boolean).join('；'))
    refreshTotal()
    setBusy('')
  }

  const fieldLabel = ENABLED_FIELDS.find(option => option.value === queryType)?.label || '主题'

  return <div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>文献导入</h1>
      <span className="spacer" />
      <span className="small muted">库内共 {total ?? '—'} 篇</span>
      <Link className="badge" to="/papers/manage">文献管理</Link>
    </div>

    <div className={`lib-search-card${dragOver ? ' over' : ''}`} role="search" aria-label="在线检索"
      onDragOver={event => { event.preventDefault(); setDragOver(true) }}
      onDragLeave={() => setDragOver(false)}
      onDrop={event => {
        event.preventDefault(); setDragOver(false)
        void handleFiles(Array.from(event.dataTransfer.files))
      }}>
      <div className="lib-search-top">
        <select className="search-type" aria-label="检索字段" value={queryType}
          onChange={event => setQueryType(event.target.value)}>
          {FIELD_OPTIONS.map(option => <option key={option.value} value={option.value}
            disabled={!option.enabled}
            title={option.enabled ? option.label : `${option.label}：${option.reason}`}>
            {option.label}{option.enabled ? '' : '（暂不支持）'}
          </option>)}
        </select>
        <div className="search-input-wrap">
          <input className="search-field" aria-label="检索内容" value={text}
            placeholder={PLACEHOLDERS[queryType] || '输入检索内容'}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !isImeEnter(event)) void runSearch() }} />
          <button type="button" className="search-plus" aria-label="上传本地 PDF（可多选）"
            title="上传本地 PDF（可多选）" onClick={() => inputRef.current?.click()}>
            <Plus size={14} strokeWidth={1.5} />
          </button>
        </div>
        <input className="year-field" aria-label="起始年" placeholder="起始年" value={yearFrom}
          onChange={event => setYearFrom(event.target.value)} />
        <input className="year-field" aria-label="结束年" placeholder="结束年" value={yearTo}
          onChange={event => setYearTo(event.target.value)} />
        <button className="btn-light" disabled={busy === 'hint' || ai?.configured === false}
          title={ai?.configured === false ? '请先配置 DeepSeek（DEEPSEEK_API_KEY）；不配置也可用原始输入直接检索' : '让 DeepSeek 把需求整理成中英文检索词'}
          onClick={() => void suggest()}>
          {busy === 'hint' ? '整理中…' : '智能扩词'}
        </button>
      </div>

      <div className="lib-search-tools">
        <button type="button" className="btn-light" onClick={openAskAi}
          disabled={ai?.configured === false}
          title={ai?.configured === false ? '请先配置 DeepSeek（DEEPSEEK_API_KEY）' : '把当前输入交给 Light，确认后发送'}>
          <Sparkles size={14} /> 问 AI
        </button>
        <button type="button" className="btn-light" onClick={startVoice}
          title="语音输入（需要浏览器支持与麦克风权限）">
          <Mic size={14} /> {speaking ? '停止听写' : '语音'}
        </button>
        <button type="button" className="btn-light" onClick={pickImage}
          title="图片识别未接通：当前只接入 DeepSeek 文字模型">
          <ImageIcon size={14} /> 图片
        </button>
        <input ref={imageRef} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" style={{ display: 'none' }}
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) setToolNote(`已选择图片「${file.name}」：图片识别未接通，当前接入的 DeepSeek 只有文字能力，尚未提供图像识别接口。`)
          }} />
        <span className="spacer" />
        <button type="button" className="primary search-submit" disabled={busy === 'search' || !text.trim()}
          aria-label="检索文献" title="检索文献" onClick={() => void runSearch()}>
          <Search size={15} /> {busy === 'search' ? '检索中…' : '检索文献'}
        </button>
      </div>
      {toolNote && <p className="small muted lib-tool-note">{toolNote}</p>}
      <input ref={inputRef} type="file" accept=".pdf" multiple style={{ display: 'none' }}
        onChange={event => {
          const files = Array.from(event.target.files || [])
          event.target.value = ''
          void handleFiles(files)
        }} />
    </div>

    {askAi && <div className="panel lib-ask-ai">
      <div className="row" style={{ marginBottom: 8 }}>
        <strong>让 Light 帮你拆解这个检索需求</strong>
        <span className="spacer" />
        <button type="button" className="btn-light" onClick={() => setAskAi(null)}>关闭</button>
      </div>
      <p className="small" style={{ margin: '0 0 8px' }}>将要发送：{askAi.draft}</p>
      <div className="row">
        <button type="button" className="primary" disabled={askAi.busy}
          onClick={() => void sendAskAi()}>{askAi.busy ? '发送中…' : '确认发送'}</button>
        {!askAi.sent && <button type="button" onClick={() => setAskAi(null)}>取消</button>}
      </div>
      {askAi.reply && <p className="small lib-ask-ai-reply" style={{ marginTop: 10, marginBottom: 0 }}>{askAi.reply}</p>}
    </div>}

    {hint && <p className="small muted" style={{ margin: '-6px 0 12px' }}>{hint}</p>}

    {message && <div className="panel" style={{ marginBottom: 10 }}>{message}</div>}
    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}

    <div className="lit-results">
      <section className="lit-result-section">
        <div className="lit-section-head">
          <h3>外部检索结果</h3>
          {lastQuery && <span className="small muted">本次检索：{lastQuery.text}（{lastQuery.label}）</span>}
          {response && <span className="small muted">来源：{response.provider}（共 {response.total} 条）{response.note ? ` · ${response.note}` : ''}</span>}
          <span className="spacer" />
          {imported.length > 0 && <span className="small muted">新增 {onlineSummary.created} · 补附件 {onlineSummary.attached} · 重复 {onlineSummary.duplicates} · 失败 {onlineSummary.errors}</span>}
        </div>

        {response && <div className="batchbar">
          <label className="small"><input type="checkbox" checked={downloadPdf} onChange={event => setDownloadPdf(event.target.checked)} /> 尝试下载开放获取 PDF</label>
          <span className="spacer" />
          <span className="small muted">已选 {selected.size} 篇</span>
          <button className="primary" disabled={!selected.size || busy === 'import'} onClick={() => void importSelected()}>
            {busy === 'import' ? '加入中…' : '加入'}
          </button>
        </div>}

        {results.length > 0 ? <div className="table-scroll">
          <table className="library-table">
            <thead><tr><th>选择</th><th>标题</th><th>作者</th><th>年份</th><th>期刊</th><th>DOI</th><th>全文</th><th>来源</th></tr></thead>
            <tbody>{results.map(item => {
              const key = resultKey(item)
              return <tr key={key}>
                <td><input type="checkbox" checked={selected.has(key)} onChange={() => setSelected(prev => {
                  const next = new Set(prev)
                  next.has(key) ? next.delete(key) : next.add(key)
                  return next
                })} /></td>
                <td style={{ maxWidth: 320 }}>
                  <strong>{item.title}</strong>
                  {item.abstract && <p className="small muted" style={{ margin: '4px 0 0' }}>{item.abstract.slice(0, 160)}…</p>}
                </td>
                <td>{item.authors.slice(0, 3).join('；') || '—'}</td>
                <td>{item.year || '—'}</td>
                <td>{item.journal || '—'}</td>
                <td>{item.doi || '—'}</td>
                <td>{item.pdf_url ? <span className="badge ok">PDF 可用</span> : <span className="badge">仅题录</span>}</td>
                <td>{item.landing_url ? <a href={item.landing_url} target="_blank" rel="noreferrer">来源链接</a> : '未知'}</td>
              </tr>
            })}</tbody>
          </table>
        </div> : <div className="empty">
          {response
            ? '未检索到匹配文献，请更换关键词或检索条件重试'
            : `输入检索内容后按「${fieldLabel}」检索真实文献，勾选结果即可加入文献库。`}
        </div>}

        {imported.length > 0 && <div className="lit-import-list">
          {imported.map(item => <div className="lit-import-row" key={item.key}>
            <span className={`status-dot ${statusTone(item.status)}`} />
            <span className="lit-import-title" title={item.title}>{item.title}</span>
            <span className="small muted">{statusLabel(item.status)} · {item.detail}</span>
            {item.docId && item.hasPdf && <AnalysisActionButton action="interpret" docIds={[item.docId]} variant="compact" />}
          </div>)}
        </div>}

        <AnalyzeBar ids={onlineIds} pdfReady={onlinePdfReady} />
      </section>

      <section className="lit-result-section">
        <div className="lit-section-head">
          <h3>本地上传结果</h3>
          <span className="spacer" />
          {uploads.length > 0 && <span className="small muted">新增 {uploadSummary.created} · 补附件 {uploadSummary.attached} · 重复 {uploadSummary.duplicates} · 失败 {uploadSummary.errors}</span>}
          {uploads.length > 0 && <button className="btn-light" onClick={() => {
            setUploads([]); setUploadSummary({ created: 0, attached: 0, duplicates: 0, errors: 0 })
          }}>清空记录</button>}
        </div>

        {uploads.length > 0 ? <div className="lit-import-list">
          {uploads.map(item => <div className="lit-import-row" key={item.key}>
            {item.phase === 'done'
              ? <span className={`status-dot ${statusTone(item.status)}`} />
              : <span className="status-dot" />}
            <span className="lit-import-title" title={item.name}>{item.name}</span>
            <span className="small muted">
              {item.phase === 'done' ? `${statusLabel(item.status)} · ${item.message}` : item.message || '等待上传'}
            </span>
            {item.phase === 'uploading' && <span className="lit-progress" aria-label="上传解析中" />}
            {item.phase === 'done' && item.status === 'duplicate' && item.file && <button className="btn-light"
              disabled={busy === 'upload'}
              onClick={() => void handleFiles([item.file as File], true, item.key)}>仍然保留</button>}
            {item.phase === 'done' && item.docId && item.hasPdf
              && <AnalysisActionButton action="interpret" docIds={[item.docId]} variant="compact" />}
          </div>)}
        </div> : <div className="empty">
          点击检索框左下角的「+」选择本地 PDF（支持多篇），也可直接把文件拖到检索区。
        </div>}

        <AnalyzeBar ids={uploadIds} pdfReady={uploadPdfReady} />
      </section>
    </div>
  </div>
}
