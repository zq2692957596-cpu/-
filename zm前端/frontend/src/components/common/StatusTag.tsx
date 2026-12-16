import { AlertTriangle, CheckCircle2, FlaskConical } from 'lucide-react'
import { CAPABILITIES, STATUS_META } from '@/services/capabilities'
import { useBackend } from '@/hooks/useBackend'
import { capabilityStatus } from '@/services/capabilities'
import type { CapabilityStatus } from '@/types'

export function StatusTag({ feature, status }: { feature: string; status?: CapabilityStatus }) {
  const { aiConfigured } = useBackend()
  const resolved = status || capabilityStatus(feature, aiConfigured)
  const meta = STATUS_META[resolved]
  const Icon = resolved === 'real' ? CheckCircle2 : resolved === 'pending' ? FlaskConical : AlertTriangle
  const info = CAPABILITIES[feature]
  return (
    <span className={`tag ${meta.className}`} title={`${meta.hint}${info ? ' ' + info.note : ''}`}>
      <Icon size={12} /> {meta.text}
    </span>
  )
}

export function StatusNotice({ feature, children }: { feature: string; children?: React.ReactNode }) {
  const { aiConfigured } = useBackend()
  const resolved = capabilityStatus(feature, aiConfigured)
  if (resolved === 'real') return null
  const info = CAPABILITIES[feature]
  return (
    <div className="notice">
      <AlertTriangle size={15} style={{ flex: '0 0 auto', marginTop: 2 }} />
      <div>
        <strong>{resolved === 'pending' ? '该接口待队长后端合并后启用' : '当前为演示数据'}</strong>
        <div className="small">{info?.note || STATUS_META[resolved].hint} 以下内容为演示数据，不代表真实分析结果。</div>
        {children}
      </div>
    </div>
  )
}
