import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  ArrowUpDown, BookOpenText, Download, FilePlus2, FileText, FileUp, FolderOpen, FolderPlus,
  Image as ImageIcon, LayoutGrid, LayoutList, Mic, Plus, RefreshCw, RotateCcw, Search, Sparkles,
  Star, StarOff, Trash2, Wand2, WandSparkles, X,
} from 'lucide-react'
import { api } from '../services/api'
import { AnalysisActionButton } from '../components/AnalysisActionButton'
import ChatPanel from '../components/chat/ChatPanel'
import type { ChatSuggestion } from '../components/chat/ChatPanel'
import { useChatThread } from '../components/chat/useChatThread'
import ImportSuccessToast, { type ImportBatch } from '../components/ImportSuccessToast'
import Pagination from '../components/Pagination'
import PaperEntry from '../components/PaperEntry'
import SmartGroupForm, { emptySmartRule } from '../components/SmartGroupForm'
import type { SmartRule } from '../components/SmartGroupForm'
import { isImeEnter } from '../utils/ime'
import {
  clearAnalysisReturn, mainScrollTop, readAnalysisReturn, restoreScrollWhenReady, saveAnalysisReturn,
} from '../utils/analysisReturn'
import { saveAnalysisScope } from '../utils/analysisScope'
import { InWorkflowContext, requestWorkflowSection } from '../utils/workflowNav'
import { admitSelection, assessDoc } from '../utils/eligibility'
import type { AiStatus, LibraryFolder, Paper, PaperSearchResponse, PaperSearchResult } from '../types'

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

/** 「导入文献」列表每页展示的篇数 */
const PAGE_SIZE = 10
/** 导入成功提示的合并窗口：窗口内的新导入累加进同一批次 */
const MERGE_WINDOW_MS = 3000

const SORT_OPTIONS: [string, string][] = [
  ['created_desc', '导入时间：新→旧'],
  ['created_asc', '导入时间：旧→新'],
  ['year_desc', '年份：新→旧'],
  ['year_asc', '年份：旧→新'],
]

const resultKey = (item: PaperSearchResult) =>
  item.doi || item.external_id || `${item.title}-${item.year ?? ''}`

/** 本地上传条目：文件名 + 处理状态 + 进度。 */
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

/**
 * 「导入文献」列表条目：本地 PDF、在线检索结果与库内文献统一在一处展示，
 * 用状态标签区分来源与处理结果。
 */
type ListRow =
  | { kind: 'search'; key: string; result: PaperSearchResult }
  | { kind: 'failed'; key: string; upload: UploadRow }
  | { kind: 'doc'; key: string; paper: Paper; marker: string }

type DrawerState =
  | { kind: 'doc'; paper: Paper }
  | { kind: 'search'; result: PaperSearchResult }
  | null

/** 「本次导入」的来源：收藏夹、分组、本地 PDF 或在线检索。 */
type BatchSource = 'favorite' | 'group' | 'upload' | 'search'

/** 「本次导入」条目：同一篇文献只保留一条。 */
interface BatchEntry {
  id: string
  title: string
  label: string
  source: BatchSource
}

const sourceLabel = (source: BatchSource) =>
  source === 'favorite' ? '收藏夹' : source === 'group' ? '分组'
    : source === 'upload' ? '本地上传' : '在线检索'

const statusLabel = (status: string) =>
  status === 'created' ? '新增' : status === 'attached' ? '补附件' : status === 'duplicate' ? '重复' : '失败'

/** 库内文献的附件状态标签：仅题录 / 未上传 / 已上传。 */
const pdfLabel = (paper: Paper) => {
  if (paper.pdf_path) return paper.parse_status === '未提取到文本' ? '未提取到文本' : '已上传'
  return paper.parse_status === '仅题录' ? '仅题录' : '未上传'
}

/** 库内文献的分析状态标签：未分析 / 已分析。 */
const aiLabel = (paper: Paper) => (paper.ai_status === '已完成' ? '已分析' : '未分析')

const metaLine = (authors: string[], year: number | null, journal: string, doi: string) =>
  [authors.slice(0, 3).join('；') || '作者未知', year ? String(year) : '年份未知',
    journal || '期刊未知', doi || '无 DOI'].join(' · ')

export default function LiteratureImport() {
  const inWorkflow = useContext(InWorkflowContext)
  const [params] = useSearchParams()
  const location = useLocation()
  const [queryType, setQueryType] = useState('natural')
  const [text, setText] = useState(params.get('q') || '')
  const [yearFrom, setYearFrom] = useState('')
  const [yearTo, setYearTo] = useState('')
  const [response, setResponse] = useState<PaperSearchResponse | null>(null)
  const [searched, setSearched] = useState(false)
  const [downloadPdf, setDownloadPdf] = useState(true)
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [hint, setHint] = useState('')
  const [lastQuery, setLastQuery] = useState<{ text: string; label: string } | null>(null)
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [library, setLibrary] = useState<Paper[]>([])
  const [groups, setGroups] = useState<LibraryFolder[]>([])
  const [collections, setCollections] = useState<LibraryFolder[]>([])
  const [page, setPage] = useState(1)
  const [view, setView] = useState<'list' | 'card'>('list')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showMeta, setShowMeta] = useState(true)
  const [sort, setSort] = useState('created_desc')
  const [targetGroup, setTargetGroup] = useState('')
  const [targetCollection, setTargetCollection] = useState('')
  const [newGroup, setNewGroup] = useState('')
  const [newCollection, setNewCollection] = useState('')
  const [creatingFolder, setCreatingFolder] = useState<'' | 'group' | 'collection'>('')
  const [smartDraft, setSmartDraft] = useState<{ id?: string; name: string; rule: SmartRule } | null>(null)
  const [detail, setDetail] = useState<DrawerState>(null)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [toolNote, setToolNote] = useState('')
  const [askAiOpen, setAskAiOpen] = useState(false)
  // 「问 AI」面板的消息状态：多轮追问，来源只显示对应回复引用到的文献
  const askAiThread = useChatThread()
  const [speaking, setSpeaking] = useState(false)
  const [batch, setBatch] = useState<ImportBatch | null>(null)
  // 工具栏「＋」菜单与两个导入面板：上传 PDF、收藏夹、分组导入
  const [menuOpen, setMenuOpen] = useState(false)
  const [favOpen, setFavOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [favPapers, setFavPapers] = useState<Paper[]>([])
  const [favPicked, setFavPicked] = useState<Set<string>>(new Set())
  const [groupId, setGroupId] = useState('')
  const [groupPapers, setGroupPapers] = useState<Paper[]>([])
  const [groupPicked, setGroupPicked] = useState<Set<string>>(new Set())
  // 「本次导入」：本次会话通过各入口选入的文献，同一篇只保留一条
  const [importBatch, setImportBatch] = useState<BatchEntry[]>([])
  const autoRan = useRef('')
  const inputRef = useRef<HTMLInputElement>(null)
  const imageRef = useRef<HTMLInputElement>(null)
  const recognition = useRef<any>(null)
  const plusRef = useRef<HTMLDivElement>(null)
  // 合并窗口：窗口内新导入累加数量并重置计时器，窗口结束才弹出提示
  const mergeTimer = useRef<number | null>(null)
  const pendingIds = useRef<string[]>([])

  /** 读取文献库全部条目：本地应用库量不大，按 100 条一页循环取全，交给前端统一分页。 */
  const fetchLibrary = useCallback(async () => {
    try {
      const collected: Paper[] = []
      let current = 1
      let totalItems = 0
      for (;;) {
        const result = await api.papers({ page: current, page_size: 100 })
        collected.push(...result.items)
        totalItems = result.total
        if (collected.length >= totalItems || result.items.length === 0 || current >= 50) break
        current += 1
      }
      setLibrary(collected)
      return collected
    } catch { /* 读取失败不阻塞页面 */ }
    return [] as Paper[]
  }, [])

  const fetchFolders = useCallback(async () => {
    try {
      const [groupList, collectionList] = await Promise.all([api.folders('group'), api.folders('collection')])
      setGroups(groupList.items)
      setCollections(collectionList.items)
    } catch { /* 分组读取失败不阻塞列表 */ }
  }, [])

  useEffect(() => {
    api.aiStatus().then(setAi).catch(() => setAi(null))
    void fetchLibrary()
    void fetchFolders()
  }, [fetchLibrary, fetchFolders])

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

  /** 记录一次导入成功：在合并窗口内累加，窗口结束才弹出引导提示。 */
  const recordImported = useCallback((docIds: string[]) => {
    if (!docIds.length) return
    pendingIds.current = [...pendingIds.current, ...docIds]
    if (mergeTimer.current !== null) window.clearTimeout(mergeTimer.current)
    mergeTimer.current = window.setTimeout(() => {
      const ids = pendingIds.current
      pendingIds.current = []
      mergeTimer.current = null
      if (ids.length) setBatch({ docIds: ids, count: ids.length })
    }, MERGE_WINDOW_MS)
  }, [])

  const runSearch = async (override?: { text: string; queryType: string }) => {
    const keyword = (override?.text ?? text).trim()
    if (!keyword) { setError('请先输入检索内容'); return }
    if (busy === 'search') return
    const type = override?.queryType ?? queryType
    if (!ENABLED_FIELDS.some(option => option.value === type)) {
      setError('该检索字段暂未接通，请选择可用字段')
      return
    }
    setBusy('search'); setError(''); setMessage(''); setSelected(new Set()); setPage(1)
    setLastQuery({ text: keyword, label: ENABLED_FIELDS.find(option => option.value === type)?.label || type })
    try {
      const payload = await api.searchPapers({
        query_type: type,
        query: keyword,
        page: 1,
        page_size: 20,
        year_from: yearFrom ? Number(yearFrom) : null,
        year_to: yearTo ? Number(yearTo) : null,
        allow_ai_expand: true,
      })
      setResponse(payload)
      // 外部检索结果只在用户执行检索后进入下方列表
      setSearched(true)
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

  // 问 AI：把当前输入带进面板，确认后即可发送，也可以直接点示例
  const openAskAi = () => {
    const keyword = text.trim()
    if (!keyword) { setToolNote('先写下检索内容，再交给 Light 帮你拆解'); return }
    setToolNote('')
    askAiThread.reset()
    setAskAiOpen(true)
  }

  /**
   * 把选中的文献并入「本次导入」：同一篇只保留一条，并同步勾选到下方列表。
   * 返回新增与跳过数量，用于完成提示。
   */
  const mergeBatch = (papers: Paper[], source: BatchSource) => {
    const known = new Set(importBatch.map(entry => entry.id))
    const fresh = papers.filter(paper => !known.has(paper.id))
    const skipped = papers.length - fresh.length
    if (fresh.length) {
      setImportBatch(prev => [...prev, ...fresh.map(paper => ({
        id: paper.id, title: paper.title, label: paper.label || '', source,
      }))])
      setSelected(prev => {
        const next = new Set(prev)
        fresh.forEach(paper => next.add(`d-${paper.id}`))
        return next
      })
    }
    return { added: fresh.length, skipped }
  }

  /** 收藏夹导入：读取已收藏文献，支持勾选一篇或多篇加入本次导入。 */
  const openFavorites = async () => {
    setMenuOpen(false)
    setFavOpen(true); setFavPicked(new Set()); setBusy('fav'); setError('')
    try {
      const result = await api.papers({ starred: true, page_size: 100, sort: 'created_desc' })
      setFavPapers(result.items || [])
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '读取收藏夹失败')
    } finally { setBusy('') }
  }

  /** 分组导入：先取分组列表，再按分组读取组内文献。 */
  const openGroups = async () => {
    setMenuOpen(false)
    setGroupOpen(true); setGroupPapers([]); setGroupPicked(new Set())
    await fetchFolders()
  }

  /** 切换分组：读取该组文献，支持整组导入或只勾选其中几篇。 */
  const chooseGroup = async (id: string) => {
    setGroupId(id); setGroupPicked(new Set()); setGroupPapers([])
    if (!id) return
    setBusy('group'); setError('')
    try {
      const result = await api.folderPapers('group', id)
      setGroupPapers(result.items || [])
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '读取分组文献失败')
    } finally { setBusy('') }
  }

  const importFavorites = () => {
    const picked = favPapers.filter(paper => favPicked.has(paper.id))
    if (!picked.length) return
    const { added, skipped } = mergeBatch(picked, 'favorite')
    setMessage(`本次导入新增 ${added} 篇，跳过 ${skipped} 篇（已在本次导入中）`)
    setFavOpen(false)
  }

  const importGroupPapers = (papers: Paper[]) => {
    if (!papers.length) return
    const { added, skipped } = mergeBatch(papers, 'group')
    setMessage(`本次导入新增 ${added} 篇，跳过 ${skipped} 篇（已在本次导入中）`)
    setGroupOpen(false)
  }

  // 「＋」菜单：点击外部、再次点击 ＋ 或按 Esc 关闭
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (plusRef.current && !plusRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { setMenuOpen(false); plusRef.current?.querySelector('button')?.focus() }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // 只展示与「拆解检索需求」相关的示例：类别 + 具体示例，点一次即发出完整提问
  const askAiSuggestions: ChatSuggestion[] = useMemo(() => {
    const topic = text.trim() || '（当前检索内容）'
    return [
      { label: '拆解需求', text: '这份需求对应哪些研究问题与关键词',
        prompt: `请帮我拆解下面这个检索需求：说明它对应哪些研究问题、应该用哪些检索字段与关键词。${topic}` },
      { label: '拟定检索式', text: '帮我写 3 组布尔检索式',
        prompt: `请为下面这个主题拟定 3 组布尔检索式（中文、英文各一组），并说明每组的适用场景。${topic}` },
      { label: '扩展关键词', text: '给我中英文关键词与同义词',
        prompt: `请为下面这个主题扩展中英文关键词与同义词，并标注适合哪些数据库。${topic}` },
      { label: '评估可行性', text: '这个主题的文献量够不够',
        prompt: `请评估下面这个主题的文献量与可行性，并给出扩大或缩小检索范围的具体建议。${topic}` },
    ]
  }, [text])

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

  /** 把检索命中的文献加入文献库。 */
  const importHits = async (hits: PaperSearchResult[]) => {
    if (!hits.length) return
    setBusy('import'); setError(''); setMessage('')
    try {
      const outcome = await api.importPapers(hits, downloadPdf)
      const created: string[] = []
      const failed: string[] = []
      const rows: UploadRow[] = (outcome.results || []).map((item: any, index: number) => {
        const docId = item.document?.id || item.duplicate_of?.id || ''
        if (item.status === 'created' && docId) created.push(docId)
        if (item.status === 'error') failed.push(item.message || '导入失败')
        return {
          key: `online-${docId || item.title || index}-${Date.now()}-${index}`,
          name: item.document?.title || item.title || hits[index]?.title || '未命名文献',
          phase: 'done' as const,
          status: item.status || 'error',
          message: item.status === 'duplicate'
            ? `与 ${item.duplicate_of?.label || item.duplicate_of?.id || '库内记录'} 重复（${item.duplicate_of?.reason || '同篇文献'}）`
            : item.status === 'attached'
              ? `已为 ${item.document?.label || '原记录'} 补充 PDF`
              : item.status === 'error' ? (item.message || '导入失败') : '题录已入库，可到我的文献补充信息',
          docId,
          hasPdf: Boolean(item.document?.pdf_path || item.document?.pdf_name),
        }
      })
      setUploads(prev => [...rows, ...prev])
      const duplicates = (outcome.duplicates as number) || 0
      setMessage(`导入完成：新增 ${created.length} 篇，重复 ${duplicates} 篇`)
      if (outcome.errors?.length) setError(outcome.errors.join('；'))
      if (failed.length) setError(failed.join('；'))
      // 在线导入的成功篇进入合并窗口，与本地上传共享同一批次提示
      recordImported(created)
      setSelected(new Set())
      setPage(1)
      const docs = await fetchLibrary()
      // 入库的文献也计入本次导入，与收藏夹、分组选入的文献去重合并
      mergeBatch(docs.filter(doc => created.includes(doc.id)), 'search')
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
    setPage(1)
    const created: string[] = []
    let attached = 0
    let duplicates = 0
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
        const docId = item.document?.id || item.duplicate_of?.id || ''
        if (status === 'created' && docId) created.push(docId)
        if (status === 'attached') attached += 1
        if (status === 'duplicate') duplicates += 1
        if (status === 'error') failures.push(`${row.name}：${item.message || '处理失败'}`)
        setUploads(prev => prev.map(current => (current.key === row.key
          ? {
            ...current,
            phase: 'done',
            status,
            message,
            docId,
            hasPdf: Boolean(item.document?.pdf_path || item.document?.pdf_name),
          } : current)))
      } catch (exc) {
        failures.push(`${row.name}：${exc instanceof Error ? exc.message : '上传失败'}`)
        setUploads(prev => prev.map(current => (current.key === row.key
          ? { ...current, phase: 'done', status: 'error', message: exc instanceof Error ? exc.message : '上传失败' }
          : current)))
      }
    }
    setMessage(`本次上传 ${rows.length} 篇：新增 ${created.length} 篇，补附件 ${attached} 篇，重复 ${duplicates} 篇`)
    if (failures.length) setError(failures.join('；'))
    if (rejected) setError((prev: string) => [prev, `已跳过 ${rejected} 个非 PDF 文件`].filter(Boolean).join('；'))
    // 本地上传的成功篇同样进入合并窗口
    recordImported(created)
    const docs = await fetchLibrary()
    // 新入库的文献计入本次导入，与其他入口选入的去重合并
    mergeBatch(docs.filter(doc => created.includes(doc.id)), 'upload')
    setBusy('')
  }

  const fieldLabel = ENABLED_FIELDS.find(option => option.value === queryType)?.label || '主题'

  // 上传与在线导入的处理结果：用于给库内文献打「新增 / 补附件 / 重复」标记
  const markerByDoc = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of uploads) {
      if (row.docId && row.status && row.status !== 'error') map.set(row.docId, statusLabel(row.status))
    }
    return map
  }, [uploads])

  const sortedLibrary = useMemo(() => {
    const copy = [...library]
    if (sort === 'year_desc') copy.sort((a, b) => (b.year || 0) - (a.year || 0))
    else if (sort === 'year_asc') copy.sort((a, b) => (a.year || 0) - (b.year || 0))
    else if (sort === 'created_asc') copy.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))
    else copy.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    return copy
  }, [library, sort])

  /** 统一列表：检索命中在前，失败上传次之，库内文献在后。 */
  const rows = useMemo<ListRow[]>(() => {
    const list: ListRow[] = []
    if (searched) {
      for (const hit of results) list.push({ kind: 'search', key: `s-${resultKey(hit)}`, result: hit })
    }
    for (const row of uploads) {
      if (row.phase === 'done' && row.status === 'error') list.push({ kind: 'failed', key: `f-${row.key}`, upload: row })
    }
    for (const paper of sortedLibrary) {
      list.push({ kind: 'doc', key: `d-${paper.id}`, paper, marker: markerByDoc.get(paper.id) || '' })
    }
    return list
  }, [searched, results, uploads, sortedLibrary, markerByDoc])

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const pageRows = useMemo(
    () => rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [rows, page])
  const allSelected = pageRows.length > 0 && pageRows.every(row => selected.has(row.key))
  const toggleAll = () => setSelected(prev => {
    const next = new Set(prev)
    const all = pageRows.every(row => next.has(row.key))
    pageRows.forEach(row => (all ? next.delete(row.key) : next.add(row.key)))
    return next
  })
  const toggleSelect = (key: string) => setSelected(prev => {
    const next = new Set(prev)
    next.has(key) ? next.delete(key) : next.add(key)
    return next
  })

  const selectedRows = rows.filter(row => selected.has(row.key))
  const selectedDocs = selectedRows.filter(row => row.kind === 'doc') as Extract<ListRow, { kind: 'doc' }>[]
  const selectedDocIds = selectedDocs.map(row => row.paper.id)
  // 对比 / 研究空白只带入「可分析」文献：待补全、题名待核验、重复 DOI 先排除并写明还差几篇
  const admitted = admitSelection(library, selectedDocIds, 2)
  const eligibleCount = admitted.eligibleIds.length
  const excludedCount = admitted.excluded.length
  const tooManyCompare = selectedDocIds.length > 10
  const compareTip = selectedDocIds.length === 0
    ? '勾选 2 至 10 篇可分析文献后生成对比'
    : tooManyCompare
      ? '一次最多对比 10 篇，请先减少勾选'
      : admitted.shortage > 0
        ? `已选 ${selectedDocIds.length} 篇，其中可分析 ${eligibleCount} 篇，还差 ${admitted.shortage} 篇（待补全或题名待核验的文献不能进入对比）`
        : '勾选 2 至 10 篇可分析文献后生成对比'
  const gapsTip = selectedDocIds.length === 0
    ? '勾选至少 2 篇可分析文献后自动提取研究空白'
    : admitted.shortage > 0
      ? `已选 ${selectedDocIds.length} 篇，其中可分析 ${eligibleCount} 篇，还差 ${admitted.shortage} 篇（待补全或题名待核验的文献不能进入研究空白）`
      : '勾选至少 2 篇可分析文献后自动提取研究空白'

  /**
   * 勾选即写入本次分析范围：解读、对比、研究空白三个模块共用这一批文献与顺序。
   * 只在用户改动勾选后写入（跳过挂载时的初始值），避免单页里其他环节的已选文献被空选择覆盖。
   */
  const selectedKey = selectedDocIds.join(',')
  const syncedKey = useRef<string | null>(null)
  useEffect(() => {
    // 挂载时的初始值不写入（含严格模式下重复执行的挂载 effect）
    if (syncedKey.current === null) { syncedKey.current = selectedKey; return }
    if (syncedKey.current === selectedKey) return
    syncedKey.current = selectedKey
    saveAnalysisScope(selectedDocIds)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey])

  /** 进入解读 / 对比前记下勾选、筛选与滚动位置，返回本页时恢复。 */
  const saveSnapshot = useCallback(() => {
    saveAnalysisReturn({
      source: 'import',
      path: `${location.pathname}${location.search}`,
      selected: [...selected],
      docIds: selectedDocIds,
      filters: { page, view, sort, showMeta },
      scrollTop: mainScrollTop(),
    })
  }, [location.pathname, location.search, selected, selectedDocIds, page, view, sort, showMeta])

  /** 从解读 / 对比返回本页：恢复原来的勾选、筛选、分页与滚动位置。 */
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    // 单页模式里本页始终挂载，勾选与筛选状态本就在，不需要用旧快照覆盖或改滚动位置
    if (inWorkflow) return
    const snapshot = readAnalysisReturn()
    if (!snapshot || snapshot.source !== 'import') return
    const filters = snapshot.filters || {}
    setSelected(new Set(snapshot.selected))
    if (typeof filters.page === 'number') setPage(filters.page)
    if (filters.view === 'list' || filters.view === 'card') setView(filters.view)
    if (typeof filters.sort === 'string') setSort(filters.sort)
    if (typeof filters.showMeta === 'boolean') setShowMeta(filters.showMeta)
    clearAnalysisReturn()
    restoreScrollWhenReady(snapshot.scrollTop)
  }, [])

  const sortLabel = SORT_OPTIONS.find(([value]) => value === sort)?.[1] || '排序'
  const cycleSort = () => {
    const index = SORT_OPTIONS.findIndex(([value]) => value === sort)
    setSort(SORT_OPTIONS[(index + 1) % SORT_OPTIONS.length][0])
    setPage(1)
  }

  const iconButton = (label: string, icon: ReactNode, onClick: () => void, className = '', disabled = false) =>
    <button type="button" className={`icon-btn${className ? ` ${className}` : ''}`}
      data-tip={label} aria-label={label} title={label} disabled={disabled} onClick={onClick}>{icon}</button>

  const setStars = async (ids: string[], starred: boolean) => {
    if (!ids.length) return
    setBusy('star'); setError('')
    try {
      const outcome = await api.starPapers(ids, starred)
      setMessage(starred ? `已收藏 ${outcome.updated} 篇` : `已取消收藏 ${outcome.updated} 篇`)
      await fetchLibrary()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '更新收藏失败')
    } finally { setBusy('') }
  }

  const removeDocs = async (ids: string[]) => {
    if (!ids.length) return
    setBusy('delete'); setError('')
    try {
      const outcome = ids.length === 1 ? await api.deletePaper(ids[0]) : await api.batchDeletePapers(ids)
      setMessage(`已将 ${outcome.deleted} 篇移入回收站，保留 30 天，可随时恢复`)
      setSelected(new Set())
      setDetail(null)
      await fetchLibrary()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '删除失败')
    } finally { setBusy('') }
  }

  const addSelectedTo = async (kind: 'group' | 'collection') => {
    const id = kind === 'group' ? targetGroup : targetCollection
    if (!id || !selectedDocIds.length) return
    setBusy('folder'); setError('')
    try {
      const outcome = await api.addFolderPapers(kind, id, selectedDocIds)
      setMessage(`已加入 ${outcome.added ?? 0} 篇`)
      await fetchFolders()
      await fetchLibrary()
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '加入失败')
    } finally { setBusy('') }
  }

  const createFolder = async (kind: 'group' | 'collection') => {
    const name = (kind === 'group' ? newGroup : newCollection).trim()
    if (!name) { setError('请输入名称'); return }
    setBusy('folder'); setError('')
    try {
      await api.createFolder(kind, name)
      if (kind === 'group') setNewGroup(''); else setNewCollection('')
      setCreatingFolder('')
      await fetchFolders()
      setMessage(`已创建${kind === 'group' ? '分组' : '收藏夹'}「${name}」`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '创建失败')
    } finally { setBusy('') }
  }

  const saveSmartGroup = async (name: string, rule: SmartRule) => {
    setBusy('folder'); setError('')
    try {
      if (smartDraft?.id) await api.renameFolder('group', smartDraft.id, name, rule)
      else await api.createFolder('group', name, rule)
      setSmartDraft(null)
      await fetchFolders()
      await fetchLibrary()
      setMessage(smartDraft?.id ? '已更新智能分组规则' : `已创建智能分组「${name}」`)
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : '保存智能分组失败')
    } finally { setBusy('') }
  }

  const retryUpload = (row: UploadRow) => {
    if (!row.file) return
    setUploads(prev => prev.filter(item => item.key !== row.key))
    void handleFiles([row.file], false)
  }

  const removeUploadRow = (row: UploadRow) => {
    setUploads(prev => prev.filter(item => item.key !== row.key))
    setSelected(prev => {
      const next = new Set(prev)
      next.delete(row.key)
      return next
    })
  }

  const rowActions = (row: ListRow) => {
    if (row.kind === 'failed') {
      return <>
        {iconButton('重新上传', <RotateCcw size={15} />, () => retryUpload(row.upload), '', busy === 'upload')}
        {iconButton('移除该条', <X size={15} />, () => removeUploadRow(row.upload), 'danger')}
      </>
    }
    if (row.kind === 'search') {
      return <>
        {iconButton('查看详情', <FileText size={15} />, () => setDetail({ kind: 'search', result: row.result }))}
        {iconButton('加入文献库', <FilePlus2 size={15} />, () => void importHits([row.result]), '', busy === 'import')}
      </>
    }
    const paper = row.paper
    const starred = Boolean(paper.starred)
    return <>
      {paper.pdf_path && <a className="icon-btn" data-tip="下载" aria-label="下载" title="下载"
        href={api.paperPdfUrl(paper.id, true)}><Download size={15} /></a>}
      {iconButton('查看详情', <FileText size={15} />, () => setDetail({ kind: 'doc', paper }))}
      {iconButton(starred ? '取消收藏' : '收藏',
        <Star size={15} strokeWidth={2} fill={starred ? 'var(--rose)' : 'none'} />,
        () => void setStars([paper.id], !starred), starred ? 'starred' : '', busy === 'star')}
      {iconButton('删除', <Trash2 size={15} />, () => void removeDocs([paper.id]), 'danger', busy === 'delete')}
    </>
  }

  const rowTags = (row: ListRow) => {
    if (row.kind === 'failed') {
      return <>
        <span className="badge">失败</span>
        <span className="small muted">{row.upload.message}</span>
      </>
    }
    if (row.kind === 'search') {
      return <>
        <span className="badge">仅题录</span>
        <span className="badge">未入库</span>
        {row.result.pdf_url && <span className="badge ok">PDF 可用</span>}
      </>
    }
    const paper = row.paper
    const info = assessDoc(paper)
    const tip = info.eligible
      ? '可进入文献对比、研究空白与主题图谱'
      : [...info.reasons, ...(info.next_actions.length ? [`下一步：${info.next_actions.join('；')}`] : [])].join('；')
    return <>
      {row.marker && <span className={`badge${row.marker === '重复' ? '' : ' ok'}`}>{row.marker}</span>}
      <span className="badge">{pdfLabel(paper)}</span>
      <span className={`badge${aiLabel(paper) === '已分析' ? ' ok' : ''}`}>{aiLabel(paper)}</span>
      <span className={`badge${info.eligible ? ' ok' : ''} eligibility-badge`} data-status={info.status} title={tip}>{info.label}</span>
    </>
  }

  const rowMeta = (row: ListRow) => {
    if (row.kind === 'failed') return row.upload.name
    if (row.kind === 'search') {
      return metaLine(row.result.authors || [], row.result.year ?? null, row.result.journal || '', row.result.doi || '')
    }
    const paper = row.paper
    return metaLine(paper.authors || [], paper.year ?? null, paper.journal || '', paper.doi || '')
  }

  const rowTitle = (row: ListRow) => {
    if (row.kind === 'failed') return row.upload.name
    if (row.kind === 'search') return row.result.title
    return row.paper.title
  }

  const rowLabel = (row: ListRow) => (row.kind === 'doc' ? (row.paper.label || '—') : '')

  return <div>
    <div className="row" style={{ marginBottom: 6 }}>
      <h1 style={{ margin: 0 }}>文献导入</h1>
      <span className="spacer" />
      <Link className="badge" to="/papers/manage" onClick={event => {
        if (!inWorkflow) return
        event.preventDefault()
        requestWorkflowSection('manage')
      }}>我的文献</Link>
    </div>

    {/* 检索卡片：第一行放字段、关键词与年份，第二行放工具与检索按钮；整张卡片可接收拖拽的 PDF */}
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
        <input className="search-field" aria-label="检索内容" value={text}
          placeholder={PLACEHOLDERS[queryType] || '输入检索内容'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !isImeEnter(event)) void runSearch() }} />
        <input className="year-field" aria-label="起始年" placeholder="起始年" value={yearFrom}
          onChange={event => setYearFrom(event.target.value)} />
        <input className="year-field" aria-label="结束年" placeholder="结束年" value={yearTo}
          onChange={event => setYearTo(event.target.value)} />
      </div>

      <div className="lib-search-tools">
        {/* 「＋」展开三个入口：上传 PDF、收藏夹、分组导入 */}
        <div className="lib-plus" ref={plusRef}>
          <button type="button" className="icon-btn" data-tip="添加文献" aria-label="添加文献"
            aria-haspopup="menu" aria-expanded={menuOpen}
            title="添加文献：上传 PDF、从收藏夹或分组导入"
            onClick={() => setMenuOpen(value => !value)}>
            <Plus size={16} strokeWidth={1.5} />
          </button>
          {menuOpen && <div className="lib-plus-menu" role="menu" aria-label="添加文献菜单"
            onKeyDown={event => { if (event.key === 'Escape') { setMenuOpen(false); plusRef.current?.querySelector('button')?.focus() } }}>
            <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); inputRef.current?.click() }}>
              <FileUp size={15} /> 上传 PDF
            </button>
            <button type="button" role="menuitem" onClick={() => void openFavorites()}>
              <Star size={15} /> 收藏夹
            </button>
            <button type="button" role="menuitem" onClick={() => void openGroups()}>
              <FolderOpen size={15} /> 分组导入
            </button>
          </div>}
        </div>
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
        <button type="button" className="icon-btn" data-tip="智能扩词" aria-label="智能扩词"
          title={ai?.configured === false ? '智能扩词（需先配置 DeepSeek）' : '智能扩词'}
          disabled={busy === 'hint' || ai?.configured === false}
          onClick={() => void suggest()}>
          {busy === 'hint' ? <RefreshCw size={15} className="spin" /> : <WandSparkles size={15} />}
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

    {favOpen && <div className="panel lib-picker">
      <div className="row" style={{ marginBottom: 8 }}>
        <strong>从收藏夹导入</strong>
        <span className="spacer" />
        <span className="small muted">收藏夹共 {favPapers.length} 篇，已选 {favPicked.size} 篇</span>
        <button type="button" className="btn-light" onClick={() => setFavOpen(false)}>关闭</button>
      </div>
      {favPapers.length === 0
        ? <p className="small muted">收藏夹里还没有文献：先在研究动态或我的文献页点星标收藏。</p>
        : <>
          <label className="small lib-picker-all">
            <input type="checkbox" checked={favPicked.size === favPapers.length}
              onChange={() => setFavPicked(favPicked.size === favPapers.length
                ? new Set() : new Set(favPapers.map(paper => paper.id)))} />
            全选
          </label>
          <div className="lib-picker-list">
            {favPapers.map(paper => <label className="lib-picker-row" key={paper.id}>
              <input type="checkbox" checked={favPicked.has(paper.id)}
                onChange={() => setFavPicked(prev => {
                  const next = new Set(prev)
                  next.has(paper.id) ? next.delete(paper.id) : next.add(paper.id)
                  return next
                })} />
              <span className="lib-picker-title" title={paper.title}>{paper.title}</span>
              <span className="small muted">{paper.label || '—'}</span>
            </label>)}
          </div>
          <button type="button" className="primary" disabled={!favPicked.size}
            onClick={importFavorites}>导入所选</button>
        </>}
    </div>}

    {groupOpen && <div className="panel lib-picker">
      <div className="row" style={{ marginBottom: 8 }}>
        <strong>从分组导入</strong>
        <span className="spacer" />
        <select aria-label="选择要导入的分组" value={groupId}
          onChange={event => void chooseGroup(event.target.value)}>
          <option value="">选择分组</option>
          {groups.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        <button type="button" className="btn-light" onClick={() => setGroupOpen(false)}>关闭</button>
      </div>
      {groups.length === 0
        ? <p className="small muted">还没有分组：先在下方「组织」区新建一个分组。</p>
        : !groupId
          ? <p className="small muted">选择一个分组后，可整组导入或只勾选其中几篇。</p>
          : groupPapers.length === 0
            ? <p className="small muted">这个分组里还没有文献。</p>
            : <>
              <div className="row" style={{ marginBottom: 6 }}>
                <button type="button" className="btn-light"
                  onClick={() => importGroupPapers(groupPapers)}>整组导入（{groupPapers.length} 篇）</button>
                <label className="small">
                  <input type="checkbox" checked={groupPicked.size === groupPapers.length}
                    onChange={() => setGroupPicked(groupPicked.size === groupPapers.length
                      ? new Set() : new Set(groupPapers.map(paper => paper.id)))} />
                  全选
                </label>
                <span className="small muted">该组共 {groupPapers.length} 篇，已选 {groupPicked.size} 篇</span>
              </div>
              <div className="lib-picker-list">
                {groupPapers.map(paper => <label className="lib-picker-row" key={paper.id}>
                  <input type="checkbox" checked={groupPicked.has(paper.id)}
                    onChange={() => setGroupPicked(prev => {
                      const next = new Set(prev)
                      next.has(paper.id) ? next.delete(paper.id) : next.add(paper.id)
                      return next
                    })} />
                  <span className="lib-picker-title" title={paper.title}>{paper.title}</span>
                  <span className="small muted">{paper.label || '—'}</span>
                </label>)}
              </div>
              <button type="button" className="primary" disabled={!groupPicked.size}
                onClick={() => importGroupPapers(groupPapers.filter(paper => groupPicked.has(paper.id)))}>
                导入所选
              </button>
            </>}
    </div>}

    {askAiOpen && <div className="panel lib-ask-ai">
      <div className="row" style={{ marginBottom: 8 }}>
        <strong>让 Light 帮你拆解这个检索需求</strong>
        <span className="spacer" />
        <button type="button" className="btn-light" onClick={() => setAskAiOpen(false)}>关闭</button>
      </div>
      <ChatPanel
        variant="inline"
        messages={askAiThread.messages}
        busy={askAiThread.busy}
        error={askAiThread.error}
        onSend={value => void askAiThread.send(value)}
        onRetry={askAiThread.retry}
        suggestions={askAiSuggestions}
        welcomeTitle="把检索需求交给 Light"
        welcomeDesc="只依据你写下的需求与文献库条目拆解，不编造文献与数据。"
        welcomeNote="回复里的 [序号] 对应下方来源文献，点击可跳到文献详情。"
        initialDraft={text.trim()}
        placeholder="补充你的检索需求，Enter 发送，Shift+Enter 换行"
      />
    </div>}

    {hint && <p className="small muted" style={{ margin: '-6px 0 12px' }}>{hint}</p>}
    {searched && results.length === 0 && <p className="small muted" style={{ margin: '-6px 0 12px' }}>
      未检索到匹配文献，请更换关键词或检索条件重试
    </p>}
    {message && <div className="panel" style={{ marginBottom: 10 }}>{message}</div>}
    {error && <div className="panel notice" style={{ marginBottom: 10 }}>{error}</div>}

    {smartDraft && <div className="panel smart-form-panel">
      <SmartGroupForm name={smartDraft.name} rule={smartDraft.rule} busy={busy === 'folder'}
        onCancel={() => setSmartDraft(null)} onSubmit={(name, rule) => void saveSmartGroup(name, rule)} />
    </div>}

    {/* 本次导入：各入口选入的文献，同一篇只出现一次 */}
    {importBatch.length > 0 && <div className="panel lib-batch">
      <div className="row" style={{ marginBottom: 6 }}>
        <strong>本次导入</strong>
        <span className="spacer" />
        <span className="small muted">共 {importBatch.length} 篇</span>
        <button type="button" className="btn-light" onClick={() => setImportBatch([])}>清空</button>
      </div>
      <div className="lib-batch-list">
        {importBatch.map(entry => <div className="lib-batch-row" key={entry.id}>
          <span className="small muted">{entry.label || '—'}</span>
          <span className="lib-batch-title" title={entry.title}>{entry.title}</span>
          <span className="small muted">{sourceLabel(entry.source)}</span>
        </div>)}
      </div>
    </div>}

    {/* 导入文献：本地 PDF、在线检索结果与库内文献统一在这里展示 */}
    <section className="lit-result-section">
      <div className="lit-section-head">
        <FileText size={16} />
        <h3>导入文献</h3>
        <span className="small muted">共 {rows.length} 篇</span>
        <span className="spacer" />
        {lastQuery && searched && <span className="small muted">本次检索：{lastQuery.text}（{lastQuery.label}）</span>}
        {response && <span className="small muted">来源：{response.provider}（共 {response.total} 条）</span>}
        <div className="view-switch" role="group" aria-label="视图切换">
          <button type="button" className={view === 'list' ? 'active' : ''}
            data-tip="列表视图" aria-label="列表视图" aria-pressed={view === 'list'}
            onClick={() => setView('list')}><LayoutList size={16} /></button>
          <button type="button" className={view === 'card' ? 'active' : ''}
            data-tip="卡片视图" aria-label="卡片视图" aria-pressed={view === 'card'}
            onClick={() => setView('card')}><LayoutGrid size={16} /></button>
        </div>
      </div>

      <div className="batchbar">
        <label className="small"><input type="checkbox" checked={allSelected} onChange={toggleAll} /> 全选当前页</label>
        <span className="small muted">已选 {selected.size} 篇
          {selectedDocIds.length > 0 && excludedCount > 0 ? `（其中库内可分析 ${eligibleCount} 篇）` : ''}</span>
        <div className="row-actions">
          {iconButton('清除选择', <X size={15} />, () => setSelected(new Set()), '', selected.size === 0)}
          {iconButton(showMeta ? '精简视图' : '题录视图', <BookOpenText size={15} />, () => setShowMeta(value => !value))}
          {iconButton(`排序：${sortLabel}`, <ArrowUpDown size={15} />, cycleSort)}
          {iconButton('智能分组', <Wand2 size={15} />, () => setSmartDraft({ name: '', rule: emptySmartRule() }))}
          <AnalysisActionButton action="interpret"
            docIds={selectedDocIds.length >= 1 && selectedDocIds.length <= 10 ? selectedDocIds : []}
            disabled={selectedDocIds.length === 0 || selectedDocIds.length > 10}
            disabledTip={selectedDocIds.length > 10
              ? '一次最多解读 10 篇，请先减少勾选'
              : '勾选 1 至 10 篇文献后可逐篇解读'}
            onBeforeNavigate={saveSnapshot} />
          <AnalysisActionButton action="compare"
            docIds={!tooManyCompare && admitted.shortage === 0 ? admitted.eligibleIds : []}
            disabled={tooManyCompare || admitted.shortage > 0}
            disabledTip={compareTip}
            onBeforeNavigate={saveSnapshot} />
          <AnalysisActionButton action="gaps"
            docIds={admitted.shortage === 0 ? admitted.eligibleIds : []}
            disabled={admitted.shortage > 0}
            disabledTip={gapsTip}
            onBeforeNavigate={saveSnapshot} />
          {iconButton('收藏所选', <Star size={15} fill="none" />, () => void setStars(selectedDocIds, true), '', !selectedDocIds.length || busy === 'star')}
          {iconButton('取消收藏', <StarOff size={15} />, () => void setStars(selectedDocIds, false), '', !selectedDocIds.length || busy === 'star')}
          {iconButton('删除所选', <Trash2 size={15} />, () => void removeDocs(selectedDocIds), 'danger', !selectedDocIds.length || busy === 'delete')}
        </div>
      </div>

      <div className="batch-groups">
        <span className="small muted">组织：</span>
        <select aria-label="选择分组" value={targetGroup} onChange={event => setTargetGroup(event.target.value)}>
          <option value="">选择分组</option>
          {groups.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        {iconButton('新建分组', <Plus size={15} />, () => setCreatingFolder('group'))}
        {iconButton('加入分组', <FolderPlus size={15} />, () => void addSelectedTo('group'), '', !targetGroup || !selectedDocIds.length || busy === 'folder')}
        <select aria-label="选择收藏夹" value={targetCollection} onChange={event => setTargetCollection(event.target.value)}>
          <option value="">选择收藏夹</option>
          {collections.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        {iconButton('新建收藏夹', <Plus size={15} />, () => setCreatingFolder('collection'))}
        {iconButton('加入收藏夹', <FolderPlus size={15} />, () => void addSelectedTo('collection'), '', !targetCollection || !selectedDocIds.length || busy === 'folder')}
      </div>

      {creatingFolder === 'group' && <div className="row" style={{ marginBottom: 8 }}>
        <input style={{ flex: 1, maxWidth: 260 }} placeholder="新分组名称" value={newGroup}
          onChange={event => setNewGroup(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void createFolder('group') }} />
        <button disabled={busy === 'folder'} onClick={() => void createFolder('group')}>创建</button>
        <button onClick={() => { setCreatingFolder(''); setNewGroup('') }}>取消</button>
      </div>}
      {creatingFolder === 'collection' && <div className="row" style={{ marginBottom: 8 }}>
        <input style={{ flex: 1, maxWidth: 260 }} placeholder="新收藏夹名称" value={newCollection}
          onChange={event => setNewCollection(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void createFolder('collection') }} />
        <button disabled={busy === 'folder'} onClick={() => void createFolder('collection')}>创建</button>
        <button onClick={() => { setCreatingFolder(''); setNewCollection('') }}>取消</button>
      </div>}

      {rows.length === 0 ? <div className="empty-library">
        <p className="empty-library-title">还没有文献</p>
        <p className="small muted empty-library-subtitle">用上方的检索框找文献，或点「+」上传本地 PDF；结果会统一进入这里。</p>
      </div> : view === 'list'
        ? <div className="paper-list">
          {pageRows.map(row => <PaperEntry key={row.key} id={row.key} label={rowLabel(row)}
            title={rowTitle(row)}
            meta={showMeta ? rowMeta(row) : undefined}
            tags={rowTags(row)}
            selected={selected.has(row.key)}
            tone={row.kind === 'failed' ? 'error' : 'normal'}
            onToggle={() => toggleSelect(row.key)}
            onOpen={row.kind === 'failed' ? undefined
              : row.kind === 'search'
                ? () => setDetail({ kind: 'search', result: row.result })
                : () => setDetail({ kind: 'doc', paper: row.paper })}
            actions={rowActions(row)} />)}
        </div>
        : <div className="paper-cards paper-grid">
          {pageRows.map(row => <div className={`paper-card${selected.has(row.key) ? ' selected' : ''}`} key={row.key}>
            <input type="checkbox" checked={selected.has(row.key)} onChange={() => toggleSelect(row.key)} />
            <div className="paper-card-main">
              <div className="paper-entry-title">
                {rowLabel(row) && <span className="paper-entry-label">{rowLabel(row)}</span>}
                <button className="link-title"
                  onClick={row.kind === 'failed' ? undefined
                    : row.kind === 'search'
                      ? () => setDetail({ kind: 'search', result: row.result })
                      : () => setDetail({ kind: 'doc', paper: row.paper })}>
                  {rowTitle(row)}
                </button>
              </div>
              {showMeta && <p className="small muted paper-entry-meta">{rowMeta(row)}</p>}
              <div className="paper-entry-tags">{rowTags(row)}</div>
            </div>
            <div className="row-actions paper-entry-actions">{rowActions(row)}</div>
          </div>)}
        </div>}

      <Pagination page={page} pageCount={pageCount} onChange={setPage} />
    </section>

    {/* 详情抽屉：文献与检索命中都从这里右侧滑出，不新开页面 */}
    {detail && <div className="drawer-mask" onClick={() => setDetail(null)} />}
    <aside className={`paper-drawer${detail ? ' open' : ''}`} aria-hidden={!detail}>
      <div className="panel paper-detail">
        <div className="row" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0, border: 0, padding: 0 }}>文献详情</h3>
          <span className="spacer" />
          <button type="button" className="icon-btn" aria-label="关闭详情" title="关闭详情"
            onClick={() => setDetail(null)}><X size={15} /></button>
        </div>
        {!detail ? <p className="small muted">点击标题或「查看详情」查看文献题录、状态与操作。</p> : detail.kind === 'search' ? <>
          <p className="small muted">外部检索结果 · 尚未入库</p>
          <p style={{ fontWeight: 600 }}>{detail.result.title}</p>
          <p className="small muted">{metaLine(detail.result.authors || [], detail.result.year ?? null,
            detail.result.journal || '', detail.result.doi || '')}</p>
          {detail.result.abstract && <p className="small">{detail.result.abstract}</p>}
          <div className="row" style={{ marginTop: 10 }}>
            <button type="button" className="primary" disabled={busy === 'import'}
              onClick={() => void importHits([detail.result])}>加入文献库</button>
            {detail.result.landing_url && <a href={detail.result.landing_url} target="_blank" rel="noreferrer">来源链接</a>}
          </div>
        </> : <>
          <p className="small muted">{detail.paper.label || '—'} · 来源 {detail.paper.source} · 导入于 {detail.paper.created_at || '—'}</p>
          <p style={{ fontWeight: 600 }}>{detail.paper.title}</p>
          <p className="small muted">{metaLine(detail.paper.authors || [], detail.paper.year ?? null,
            detail.paper.journal || '', detail.paper.doi || '')}</p>
          <div className="row" style={{ marginBottom: 10 }}>
            {iconButton(detail.paper.starred ? '取消收藏' : '收藏',
              <Star size={15} strokeWidth={2} fill={detail.paper.starred ? 'var(--rose)' : 'none'} />,
              () => void setStars([detail.paper.id], !detail.paper.starred),
              detail.paper.starred ? 'starred' : '', busy === 'star')}
            {detail.paper.pdf_path && <a className="icon-btn" data-tip="下载" aria-label="下载" title="下载"
              href={api.paperPdfUrl(detail.paper.id, true)}><Download size={15} /></a>}
            {detail.paper.pdf_path && <AnalysisActionButton action="interpret" docIds={[detail.paper.id]} />}
            <Link className="btn-light" to={`/papers/manage?doc=${detail.paper.id}`}>在「我的文献」中打开</Link>
          </div>
          <p className="small muted">
            附件：{detail.paper.pdf_name || (detail.paper.parse_status === '仅题录' ? '仅题录（未获取全文）' : '未上传')}
            {detail.paper.pdf_size ? `（${(detail.paper.pdf_size / 1024).toFixed(0)} KB）` : ''}
          </p>
          <p className="small muted">解析状态：{detail.paper.parse_status} · 分析状态：{aiLabel(detail.paper)}</p>
          {detail.paper.abstract && <p className="small" style={{ marginTop: 10 }}>{detail.paper.abstract}</p>}
        </>}
      </div>
    </aside>

    <ImportSuccessToast batch={batch} onDismiss={() => setBatch(null)} />
  </div>
}
