// 接口能力登记表 —— 独立前端「诚实标记」的核心。
//
// 背景（来自代码审查）：
//  - 队长「最新远程 develop/v2.0」提供：papers / library / analytics / feed / ai(chat,interpret,review,status)
//    / analysis(cluster,topics,compare-selected) / gaps / graph / trends / review/package。
//  - /api/workspace/*（全文逐页、跨文献比较、素材/卡片/素材包、导出）与 /api/knowledge/*（成果汇总）
//    只存在于队长尚未推送的本地提交中，远程基准上尚不存在。
//  - AI 相关接口需要后端配置 DEEPSEEK_API_KEY；未配置时后端返回 503。
//
// 因此每个「产品功能」在此登记其状态：
//  real    = 远程基准已有真实后端接口，前端直接调用；
//  pending = 接口依赖队长尚未合并的后端，页面展示「待后端对接」并使用演示数据；
//  demo    = 无后端或需密钥，纯演示。
// 状态可被后端探测结果覆盖（见 useBackendStatus）：若队长后续推送了接口，自动切换为 real。

import type { CapabilityInfo, CapabilityStatus } from '@/types'

export const CAPABILITIES: Record<string, CapabilityInfo> = {
  search: {
    status: 'real', label: '文献检索', endpoints: ['POST /api/papers/search'],
    note: 'OpenAlex→Crossref 公开检索，远程基准已提供，直接调用真实接口。',
  },
  upload: {
    status: 'real', label: 'PDF 上传', endpoints: ['POST /api/papers/upload'],
    note: '上传、去重、解析走队长文献库服务。',
  },
  library: {
    status: 'real', label: '历史文献库', endpoints: ['GET /api/papers', 'GET /api/library/folders', 'GET /api/library/trash'],
    note: '按主题/来源/时间查看历史文献。',
  },
  clustering: {
    status: 'real', label: '主题聚类', endpoints: ['POST /api/analysis/cluster', 'GET /api/analysis/topics'],
    note: 'TF-IDF + KMeans 本地近似算法；非 BERTopic。',
  },
  gapsRule: {
    status: 'real', label: '规则式研究空白', endpoints: ['POST /api/gaps/analyze', 'GET /api/gaps'],
    note: '句子模式匹配 + 命中计数，初始状态均为「待核验」。',
  },
  aiInterpret: {
    status: 'demo', label: 'AI 单篇解读', endpoints: ['POST /api/ai/interpret'],
    note: '接口在远程基准存在，但需后端配置 DeepSeek 密钥；未配置时用演示数据并明确标注。',
  },
  aiReview: {
    status: 'demo', label: 'AI 综述初稿', endpoints: ['POST /api/ai/review'],
    note: '需 DeepSeek 密钥；第一版本产品只做综述素材整理，不自动生成完整初稿。',
  },
  pdfWorkspace: {
    status: 'pending', label: '全文逐页解析', endpoints: ['/api/workspace/pdf/*'],
    note: '逐页文本/原文搜索接口在队长未推送的本地提交中，远程基准尚不存在；当前用演示数据。',
  },
  crossCompare: {
    status: 'pending', label: '跨文献比较', endpoints: ['/api/workspace/analyze/compare'],
    note: 'DeepSeek 跨文献比较在未推送本地提交中；远程基准只有 compare-selected（规则式）。当前用演示数据。',
  },
  gapsAi: {
    status: 'pending', label: 'AI 研究空白探索', endpoints: ['/api/workspace/analyze/gaps'],
    note: '带支持/反向证据的 AI 空白候选接口在未推送本地提交中；当前用演示数据并全部标注「候选·待核验」。',
  },
  materials: {
    status: 'pending', label: '综述素材整理', endpoints: ['/api/workspace/materials/*', '/api/workspace/analyze/organize'],
    note: '结构化素材与逐字质检在未推送本地提交中；当前用演示数据。',
  },
  packages: {
    status: 'pending', label: '素材包管理', endpoints: ['/api/workspace/entries/package', '/api/workspace/export/*'],
    note: '阶段性素材包 CRUD / 导出在未推送本地提交中；当前用演示数据。',
  },
  cards: {
    status: 'pending', label: '知识卡片', endpoints: ['/api/workspace/entries/card'],
    note: '知识卡片 CRUD 在未推送本地提交中；当前用演示数据。',
  },
  hub: {
    status: 'pending', label: '成果汇总', endpoints: ['/api/knowledge/*'],
    note: '成果版本/核验/转化在未推送本地提交中；当前用演示数据。',
  },
}

export function capabilityStatus(key: string, aiConfigured: boolean | null): CapabilityStatus {
  const base = CAPABILITIES[key]?.status || 'demo'
  // AI 类：若探测到后端密钥已配置，则由 demo 提升为 real（接口本身在远程基准存在）。
  if ((key === 'aiInterpret' || key === 'aiReview') && aiConfigured === true) return 'real'
  // pending 类：即使 AI 已配置，接口本身在远程基准缺失，仍需队长合并后才可用。
  return base
}

export const STATUS_META: Record<CapabilityStatus, { text: string; className: string; hint: string }> = {
  real: { text: '真实接口', className: 'tag-real', hint: '数据来自队长后端真实接口。' },
  pending: { text: '待后端对接', className: 'tag-pending', hint: '该接口需队长合并后端后启用；当前展示的是演示数据，不代表真实分析结果。' },
  demo: { text: '演示数据', className: 'tag-demo', hint: '当前为演示数据（未配置密钥或无后端），不代表真实分析结果。' },
}
