import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Image as ImageIcon, Mic, Plus, Search, Sparkles } from 'lucide-react'
import { api } from '../services/api'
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

interface SessionItem {
  key: string
  title: string
  mode: 'upload' | 'online'
  status: string
  detail: string
  /** 入库后的文献 id：用于把本次导入结果直接送进分析页，免去再次勾选 */
  docId?: string
  /** 是否带 PDF 全文：只有这类文献能直接进入「文献解读」 */
  hasPdf?: boolean
}

/** 把文献 id 编码成 ?doc= 查询串，供解读 / 对比 / 研究空白页预选 */
const docQuery = (ids: string[]) => new URLSearchParams(ids.map(id => ['doc', id])).toString()

const statusTone = (status: string) =>
  status === 'created' ? 'ok' : status === 'attached' ? 'warn' : status === 'duplicate' ? 'warn' : 'err'

const statusLabel = (status: string) =>
  status === 'created' ? '已入库' : status === 'attached' ? '补附件' : status === 'duplicate' ? '重复' : '失败'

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
  const [session, setSession] = useState<SessionItem[]>([])
  const [summary, setSummary] = useState({ created: 0, attached: 0, duplicates: 0, errors: 0 })
  const [uploads, setUploads] = useState<{ name: string; status: string; message: string; file?: File }[]>([])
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
      if (!payload.results.length) setMessage(payload.note || '没有检索到真实结果，可换关键词或改用 DOI 精确检索')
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
  // 本次会话里真正入库、可直接分析的文献（去重，最多 10 篇，与分析页上限一致）
  const analysisIds = [...new Set(session.map(item => item.docId).filter((id): id is string => Boolean(id)))].slice(0, 10)
  const pdfReadyIds = [...new Set(session
    .filter(item => item.docId && item.hasPdf && item.status !== 'error')
    .map(item => item.docId as string))].slice(0, 10)

  const importSelected = async () => {
    if (!selectedResults.length) return
    setBusy('import'); setError(''); setMessage('')
    try {
      const outcome = await api.importPapers(selectedResults, downloadPdf)
      const rows: SessionItem[] = (outcome.results || []).map((item: any, index: number) => ({
        key: `${item.document?.id || item.title || index}-${Date.now()}-${index}`,
        title: item.document?.title || item.title || selectedResults[index]?.title || '未命名文献',
        mode: 'online',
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
      setSession(prev => [...rows, ...prev])
      setSummary(prev => ({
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

  const handleFiles = async (files: File[], keepDuplicate = false) => {
    if (!files.length) return
    setBusy('upload'); setError(''); setMessage('')
    setUploads(files.map(file => ({ name: file.name, status: '上传解析中', message: '' })))
    try {
      const result = await api.uploadPapers(files, keepDuplicate)
      const rows: { name: string; status: string; message: string; file?: File }[] =
        (result.results || []).map((item: any, index: number) => ({
        name: item.filename || files[index]?.name || '未命名',
        status: item.status,
        message: item.status === 'duplicate'
          ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id} 重复（${item.duplicate_of?.reason}）`
          : item.status === 'attached'
            ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
            : item.status === 'error' ? (item.message || '解析失败') : '已入库并完成解析',
        file: files[index],
      }))
      setUploads(rows)
      const items: SessionItem[] = rows.map((row, index) => ({
        key: `upload-${Date.now()}-${index}`,
        title: (result.results || [])[index]?.document?.title || row.name,
        mode: 'upload',
        docId: (result.results || [])[index]?.document?.id
          || (result.results || [])[index]?.duplicate_of?.id || '',
        hasPdf: Boolean((result.results || [])[index]?.document?.pdf_path
          || (result.results || [])[index]?.document?.pdf_name),
        status: row.status,
        detail: row.message,
      }))
      setSession(prev => [...items, ...prev])
      const created = (result.created as number) || 0
      const attached = (result.attached as number) || 0
      const duplicates = (result.duplicates as number) || 0
      setSummary(prev => ({
        created: prev.created + created,
        attached: prev.attached + attached,
        duplicates: prev.duplicates + duplicates,
        errors: prev.errors + (result.errors?.length || 0),
      }))
      setMessage(`本次上传 ${files.length} 篇：新增 ${created} 篇，补附件 ${attached} 篇，重复 ${duplicates} 篇`)
      if (result.errors?.length) setError(result.errors.join('；'))
      refreshTotal()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '上传失败')
    } finally { setBusy('') }
  }

  const fieldLabel = ENABLED_FIELDS.find(option => option.value === queryType)?.label || '主题'

  return <div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>文献导入</h1>
      <span className="spacer" />
      <span className="small muted">库内共 {total ?? '—'} 篇</span>
      <Link className="badge" to="/papers/manage">文献管理</Link>
    </div>

    <div className="lib-search lib-search-stack" role="search" aria-label="在线检索">
      <div className="lib-search-top">
        <select className="search-type" aria-label="检索字段" value={queryType}
          onChange={event => setQueryType(event.target.value)}>
          {FIELD_OPTIONS.map(option => <option key={option.value} value={option.value}
            disabled={!option.enabled}
            title={option.enabled ? option.label : `${option.label}：${option.reason}`}>
            {option.label}{option.enabled ? '' : '（暂不支持）'}
          </option>)}
        </select>
        <input className="search-field" aria-label="检索内容" value={text}
          placeholder={PLACEHOLDERS[queryType] || '输入检索内容'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !isImeEnter(event)) void runSearch() }} />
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

    <div className="lit-single">
      <div>
        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>检索结果</h3>
            {lastQuery && <span className="small muted">本次检索：{lastQuery.text}（{lastQuery.label}）</span>}
            {response && <span className="small muted">来源：{response.provider}（共 {response.total} 条）{response.note ? ` · ${response.note}` : ''}</span>}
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
          </div> : <div className="empty" style={{ marginTop: 10 }}>
            {response ? '该条件下没有真实检索结果。可换关键词，或改用 DOI 精确检索。' : `选择检索字段并输入内容，按「${fieldLabel}」检索真实文献后勾选导入。`}
          </div>}
        </section>

        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>本地 PDF 上传</h3>
          </div>
          <div className={`dropzone${dragOver ? ' over' : ''}`}
            role="button" tabIndex={0}
            aria-label="拖入 PDF 或点击选择文件（支持多篇）"
            onDragOver={event => { event.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={event => {
              event.preventDefault(); setDragOver(false)
              void handleFiles(Array.from(event.dataTransfer.files).filter(file => file.name.toLowerCase().endsWith('.pdf')))
            }}
            onClick={() => inputRef.current?.click()}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                inputRef.current?.click()
              }
            }}>
            <span className="dropzone-plus" aria-hidden><Plus size={28} strokeWidth={1.6} /></span>
            <p className="dropzone-lead">拖入 PDF 或点击选择文件（支持多篇）</p>
            <input ref={inputRef} type="file" accept=".pdf" multiple style={{ display: 'none' }}
              onChange={event => {
                const files = Array.from(event.target.files || [])
                event.target.value = ''
                void handleFiles(files)
              }} />
            {busy === 'upload' && <p className="small" style={{ margin: '8px 0 0' }}>正在解析…</p>}
          </div>

          {uploads.length > 0 && <div className="upload-list">
            {uploads.map((row, index) => <div className="row" key={`${row.name}-${index}`}>
              <span className={`status-dot ${statusTone(row.status)}`} />
              <span className="small">{row.name}</span>
              <span className="small muted">{row.message}</span>
              {row.status === 'duplicate' && row.file && <button disabled={busy === 'upload'}
                onClick={() => void handleFiles([row.file as File], true)}>仍然保留</button>}
            </div>)}
          </div>}
        </section>

        <section className="panel">
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0, border: 0, padding: 0 }}>本次导入</h3>
            <span className="spacer" />
            <span className="small muted">新增 {summary.created} · 补附件 {summary.attached} · 重复 {summary.duplicates} · 失败 {summary.errors}</span>
            {session.length > 0 && <button onClick={() => { setSession([]); setUploads([]); setSummary({ created: 0, attached: 0, duplicates: 0, errors: 0 }) }}>清空记录</button>}
            <Link className="badge" to="/papers/manage">去管理</Link>
          </div>
          {session.length === 0
            ? <div className="empty">本次会话还没有导入记录。上传 PDF 或在线导入后，这里会列出每篇的处理结果。</div>
            : <>
              <div className="session-list">
                {session.map(item => <div className="session-row" key={item.key}>
                  <span className={`status-dot ${statusTone(item.status)}`} />
                  <span className="session-title">{item.title}</span>
                  <span className="badge">{item.mode === 'upload' ? 'PDF 上传' : '在线导入'}</span>
                  <span className="small muted">{statusLabel(item.status)} · {item.detail}</span>
                  {item.docId && item.hasPdf && <Link className="small" to={`/analysis/pdf?doc=${encodeURIComponent(item.docId)}`}>解读</Link>}
                </div>)}
              </div>
              {analysisIds.length > 0 && <div className="row" style={{ marginTop: 10, flexWrap: 'wrap', gap: 6 }}>
                <span className="small muted">直接分析本次导入的 {analysisIds.length} 篇：</span>
                {pdfReadyIds.length === 1
                  ? <Link className="badge ok" to={`/analysis/pdf?doc=${encodeURIComponent(pdfReadyIds[0])}`}>精读这篇 PDF</Link>
                  : analysisIds.length >= 2 && <Link className="badge ok" to={`/analysis/compare?${docQuery(analysisIds)}`}>对比这些文献</Link>}
                {analysisIds.length >= 2 && <Link className="badge" to={`/gaps?${docQuery(analysisIds)}`}>找研究空白</Link>}
                <Link className="badge" to="/papers/manage">更多管理操作</Link>
              </div>}
            </>}
        </section>
      </div>
    </div>
  </div>
}
