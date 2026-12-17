import { useEffect, useState } from 'react'

/** 智能分组匹配规则：关键词、年份、期刊、作者、是否已分析。 */
export interface SmartRule {
  keywords: string[]
  year_from: number | null
  year_to: number | null
  journal: string
  author: string
  analyzed: 'any' | 'yes' | 'no'
}

export const emptySmartRule = (): SmartRule => ({
  keywords: [], year_from: null, year_to: null, journal: '', author: '', analyzed: 'any',
})

const fromRule = (rule?: Partial<SmartRule> | null): SmartRule => ({
  ...emptySmartRule(), ...(rule || {}),
})

/**
 * 智能分组规则编辑面板：填写名称与匹配规则后保存。
 * 规则里所有条件都为空时按手动分组保存。
 */
export default function SmartGroupForm({ name: initialName, rule: initialRule, busy, onCancel, onSubmit }: {
  name?: string
  rule?: Partial<SmartRule> | null
  busy?: boolean
  onCancel: () => void
  onSubmit: (name: string, rule: SmartRule) => void
}) {
  const [name, setName] = useState(initialName || '')
  const [keywords, setKeywords] = useState((initialRule?.keywords || []).join('，'))
  const [yearFrom, setYearFrom] = useState(initialRule?.year_from ? String(initialRule.year_from) : '')
  const [yearTo, setYearTo] = useState(initialRule?.year_to ? String(initialRule.year_to) : '')
  const [journal, setJournal] = useState(initialRule?.journal || '')
  const [author, setAuthor] = useState(initialRule?.author || '')
  const [analyzed, setAnalyzed] = useState<SmartRule['analyzed']>(initialRule?.analyzed || 'any')

  useEffect(() => {
    setName(initialName || '')
    setKeywords((initialRule?.keywords || []).join('，'))
    setYearFrom(initialRule?.year_from ? String(initialRule.year_from) : '')
    setYearTo(initialRule?.year_to ? String(initialRule.year_to) : '')
    setJournal(initialRule?.journal || '')
    setAuthor(initialRule?.author || '')
    setAnalyzed(initialRule?.analyzed || 'any')
  }, [initialName, initialRule])

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    const number = (value: string) => {
      const parsed = Number(value)
      return value.trim() && Number.isFinite(parsed) ? parsed : null
    }
    onSubmit(trimmed, {
      keywords: keywords.split(/[,，;；]/).map(item => item.trim()).filter(Boolean),
      year_from: number(yearFrom),
      year_to: number(yearTo),
      journal: journal.trim(),
      author: author.trim(),
      analyzed,
    })
  }

  return <div className="smart-form">
    <div className="field">
      <label>分组名称</label>
      <input value={name} placeholder="例如：2023 年后耐洗性文献"
        onChange={event => setName(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') submit() }} />
    </div>
    <div className="field">
      <label>关键词（逗号分隔，命中标题/摘要/关键词/作者即可）</label>
      <input value={keywords} placeholder="例如：耐洗性，应变传感器"
        onChange={event => setKeywords(event.target.value)} />
    </div>
    <div className="row">
      <label className="field" style={{ flex: 1, minWidth: 0 }}>
        <span>起始年</span>
        <input value={yearFrom} placeholder="不限" onChange={event => setYearFrom(event.target.value)} />
      </label>
      <label className="field" style={{ flex: 1, minWidth: 0 }}>
        <span>结束年</span>
        <input value={yearTo} placeholder="不限" onChange={event => setYearTo(event.target.value)} />
      </label>
    </div>
    <div className="row">
      <label className="field" style={{ flex: 1, minWidth: 0 }}>
        <span>期刊包含</span>
        <input value={journal} placeholder="不限" onChange={event => setJournal(event.target.value)} />
      </label>
      <label className="field" style={{ flex: 1, minWidth: 0 }}>
        <span>作者包含</span>
        <input value={author} placeholder="不限" onChange={event => setAuthor(event.target.value)} />
      </label>
    </div>
    <div className="field">
      <label>分析状态</label>
      <select value={analyzed} onChange={event => setAnalyzed(event.target.value as SmartRule['analyzed'])}>
        <option value="any">不限</option>
        <option value="yes">已分析</option>
        <option value="no">未分析</option>
      </select>
    </div>
    <p className="small muted" style={{ margin: 0 }}>
      智能分组由规则自动归入文献，不支持手动增删；所有条件留空则按手动分组保存。
    </p>
    <div className="row">
      <button type="button" className="primary" disabled={busy} onClick={submit}>
        {busy ? '保存中…' : '保存分组'}
      </button>
      <button type="button" onClick={onCancel}>取消</button>
    </div>
  </div>
}
