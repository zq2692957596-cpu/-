// 一级导航三 · 二级2：知识卡片（辅助学习/知识沉淀，非核心流程前置条件）
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { useBackend } from '@/hooks/useBackend'
import { api } from '@/services/api'
import { MOCK_CARDS } from '@/services/mock'
import type { Entry } from '@/types'

export function Cards() {
  const { online } = useBackend()
  const [cards, setCards] = useState<Entry[]>([])
  const [demo, setDemo] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [msg, setMsg] = useState('')

  const load = async () => {
    if (online) {
      try { const list = await api.entries('card'); setCards(list || []); setDemo(false); return } catch { /* 降级 */ }
    }
    setCards(MOCK_CARDS); setDemo(true)
  }
  useEffect(() => { void load() }, [online]) // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    if (!title.trim()) return alert('请输入卡片标题')
    if (!online || demo) {
      setCards((c) => [{ id: `demo-${Date.now()}`, kind: 'card', title, body, verify_status: '待核验' }, ...c])
      setMsg('演示模式：卡片仅在本次会话中创建，未写入后端。')
    } else {
      await api.saveEntry('card', { kind: 'card', title, body })
      await load(); setMsg('卡片已保存到后端。')
    }
    setTitle(''); setBody('')
  }

  const remove = async (id: string) => {
    if (!online || demo || id.startsWith('demo-')) { setCards((c) => c.filter((x) => x.id !== id)); return }
    await api.deleteEntry('card', id); await load()
  }

  return (
    <div>
      <div className="page-head">
        <div><h2>知识卡片</h2><p>保存重要研究结论、关键材料与实验方法、专业知识点、个人笔记及历史分析中的有价值内容。属于辅助功能，不影响核心分析流程。</p></div>
        <StatusTag feature="cards" />
      </div>
      <StatusNotice feature="cards" />
      {msg && <div className="notice">{msg}</div>}

      <div className="paper">
        <div className="stack">
          <div className="field"><label>卡片标题</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：交联剂处理对水洗耐久性的影响" /></div>
          <div className="field"><label>内容 / 笔记</label><textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} placeholder="记录结论、来源文献、原文证据位置等" /></div>
          <div><button className="btn primary" onClick={() => void add()}><Plus size={15} /> 新建卡片</button></div>
        </div>
      </div>

      <div className="auto-grid">
        {cards.map((c) => (
          <div key={c.id} className="paper" style={{ margin: 0 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{c.title}</strong>
              <span className="tag tag-pending">{c.verify_status || '待核验'}</span>
            </div>
            <p className="small" style={{ margin: '8px 0' }}>{c.body || '（无内容）'}</p>
            {(c.doc_ids || []).length > 0 && <div className="small muted">关联文献：{c.doc_ids?.join('、')}</div>}
            <div className="row" style={{ marginTop: 8 }}><button className="btn small" onClick={() => void remove(c.id)}>删除</button></div>
          </div>
        ))}
      </div>
      {cards.length === 0 && <div className="empty">暂无知识卡片。可从分析结果或素材「存为知识卡片」，也可在此新建。</div>}
    </div>
  )
}
