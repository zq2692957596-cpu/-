import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/**
 * 空状态：浅米色底上的线性插画（白大褂科研助手 + 论文卡片 + 文件夹 + 分组标签），
 * 配主标题、副标题与行动按钮。有数据时列表区域不渲染空状态。
 */
export default function EmptyLibrary({
  title, subtitle, action, children,
}: {
  title: string
  subtitle?: string
  /** 行动按钮：给出链接与文案 */
  action?: { to: string; label: string }
  children?: ReactNode
}) {
  return <div className="empty-library">
    <svg className="empty-art" viewBox="0 0 280 170" role="img" aria-label="科研助手整理文献的简约线性插画">
      <rect className="empty-art-bg" x="0" y="0" width="280" height="170" rx="18" />
      <path className="empty-art-line" d="M18 92h30l9 11h38a7 7 0 0 1 7 7v25a7 7 0 0 1-7 7H18a7 7 0 0 1-7-7v-36a7 7 0 0 1 7-7z" />
      <path className="empty-art-accent" d="M11 112h91" />
      <rect className="empty-art-line" x="96" y="20" width="66" height="88" rx="7" />
      <line className="empty-art-accent" x1="108" y1="40" x2="150" y2="40" />
      <line className="empty-art-accent" x1="108" y1="54" x2="150" y2="54" />
      <line className="empty-art-accent" x1="108" y1="68" x2="136" y2="68" />
      <path className="empty-art-line" d="M112 126h50l16 14-16 14h-50a7 7 0 0 1-7-7v-14a7 7 0 0 1 7-7z" />
      <circle className="empty-art-dot" cx="120" cy="140" r="3.5" />
      <circle className="empty-art-line" cx="216" cy="42" r="16" />
      <path className="empty-art-line" d="M186 152v-46a30 30 0 0 1 60 0v46z" />
      <path className="empty-art-accent" d="M204 106l12 18 12-18" />
      <path className="empty-art-accent" d="M216 124v28" />
      <path className="empty-art-accent" d="M192 132h10M230 132h-10" />
    </svg>
    <h3 className="empty-library-title">{title}</h3>
    {subtitle && <p className="small muted empty-library-subtitle">{subtitle}</p>}
    {action && <Link className="btn-primary empty-library-action" to={action.to}>{action.label}</Link>}
    {children}
  </div>
}
