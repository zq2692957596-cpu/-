// 一级导航二 · 二级3：素材核验与导出（流程步骤八）
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { StageBar } from '@/components/common/StageBar'
import { StatusTag, StatusNotice } from '@/components/common/StatusTag'
import { useBackend } from '@/hooks/useBackend'
import { useResearchTask } from '@/hooks/useResearchTask'
import { api } from '@/services/api'
import { MOCK_MATERIALS } from '@/services/mock'
import type { Material } from '@/types'

export function Verify() {
  const { online } = useBackend()
  const { goStage } = useResearchTask()
  const [materials, setMaterials] = useState<Material[]>([])
  const [demo, setDemo] = useState(false)

  useEffect(() => {
    goStage('export')
    if (online) {
      api.materials().then((list) => { setMaterials(list || []); setDemo(false) }).catch(() => { setMaterials(MOCK_MATERIALS); setDemo(true) })
    } else { setMaterials(MOCK_MATERIALS); setDemo(true) }
  }, [online]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="page-head">
        <div><h2>素材核验与导出</h2><p>核对来源、原文证据与引用，完成素材包整理和导出；也可将重要内容保存为知识卡片。</p></div>
        <StatusTag feature="hub" />
      </div>
      <StageBar current="export" />
      <StatusNotice feature="hub" />

      <div className="paper">
        <strong>待核验素材清单</strong>
        <div className="table-scroll" style={{ marginTop: 10 }}>
          <table>
            <thead><tr><th>素材标题</th><th>来源类型</th><th>逐字核验</th><th>证据位置</th><th>操作</th></tr></thead>
            <tbody>
              {materials.map((m) => (
                <tr key={m.id}>
                  <td className="wrap">{m.title}</td>
                  <td>{m.source_type || '—'}</td>
                  <td><span className={`tag ${m.verified ? 'tag-real' : 'tag-pending'}`}>{m.verified ? '已核验' : '待核验'}</span></td>
                  <td>{(m.evidence || []).map((e) => (typeof e === 'object' && e.page) ? `第${e.page}页` : '').filter(Boolean).join('、') || '—'}</td>
                  <td>
                    <div className="row">
                      <a className="btn small" href={`/api/workspace/materials/export/md`} onClick={(e) => { if (demo) { e.preventDefault(); alert('演示模式：导出接口需后端支持。') } }}><Download size={13} /> 导出全部</a>
                      <Link className="btn small" to="/center/cards">存为知识卡片</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {materials.length === 0 && <div className="empty">暂无素材。请先在「综述素材整理」中生成素材。</div>}
      </div>

      <div className="quick-grid">
        <Link className="quick-card" to="/review/packages"><strong>查看素材包</strong><span className="small muted">版本、来源与核验状态</span></Link>
        <Link className="quick-card" to="/center/library"><strong>返回资料中心</strong><span className="small muted">查看历史文献与记录</span></Link>
      </div>
    </div>
  )
}
