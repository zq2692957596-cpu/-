// 演示数据（MOCK）—— 与真实 API 代码完全分离，禁止当作真实分析结果展示。
// 用途：在队长后端接口尚未合并/未配置密钥时，演示完整研究流程的交互与数据流。
// 所有消费方必须同时渲染 <StatusTag /> 或醒目「演示数据」提示。

import type {
  AnalysisItem, Entry, Evidence, GapCandidate, Material, Paper, Topic,
} from '@/types'

export const MOCK_PAPERS: Paper[] = [
  {
    id: 'demo-p001', label: 'P001', title: '织物基柔性应变传感器在可穿戴监测中的应用进展',
    authors: ['张明', '李华'], year: 2023, journal: '纺织学报', doi: '10.1000/demo.001',
    abstract: '综述了织物基柔性应变传感器的材料体系、制备工艺与传感机理，指出水洗耐久性与长期稳定性仍是限制实际应用的关键问题。',
    source: 'OpenAlex', parse_status: '成功', ai_status: '已完成', created_at: '2026-11-02T10:00:00+08:00',
    methods: '浸涂法将石墨烯分散液涂覆于针织基底', materials: '涤纶针织物、石墨烯、PDMS',
    results: '应变范围 0–50%，灵敏度 GF≈12', topic_id: 'demo-t1', starred: 0,
  },
  {
    id: 'demo-p002', label: 'P002', title: '基于导电纱线的智能纺织品水洗耐久性研究',
    authors: ['王芳', '陈强'], year: 2024, journal: 'Advanced Textiles', doi: '10.1000/demo.002',
    abstract: '制备了银包覆导电纱线并考察 50 次标准水洗后电阻变化，提出交联剂处理可显著改善耐久性。',
    source: 'Crossref', parse_status: '成功', ai_status: '待分析', created_at: '2026-11-08T09:30:00+08:00',
    methods: '银包覆 + 交联剂后处理', materials: '锦纶纱线、银纳米颗粒、交联剂',
    results: '50 次水洗后电阻上升 28%', topic_id: 'demo-t1', starred: 1,
  },
  {
    id: 'demo-p003', label: 'P003', title: '水凝胶复合织物在柔性传感中的离群案例',
    authors: ['刘洋'], year: 2022, journal: 'Smart Materials', doi: '10.1000/demo.003',
    abstract: '探索了温敏水凝胶与织物复合用于温度-应变双模传感，方法与传统导电涂层差异较大。',
    source: 'OpenAlex', parse_status: '部分成功', ai_status: '未分析', created_at: '2026-11-11T14:20:00+08:00',
    topic_id: 'demo-t2', starred: 0,
  },
]

export const MOCK_TOPICS: Topic[] = [
  { id: 'demo-t1', label: '导电涂层与柔性应变传感', count: 2, keywords: ['石墨烯', '应变传感器', '可穿戴'], representative_docs: ['demo-p001'], outlier_docs: [], trend: [{ year: 2022, count: 1 }, { year: 2023, count: 5 }, { year: 2024, count: 8 }] },
  { id: 'demo-t2', label: '水凝胶复合与双模传感', count: 1, keywords: ['水凝胶', '温度传感'], representative_docs: ['demo-p003'], outlier_docs: ['demo-p003'], trend: [{ year: 2022, count: 1 }, { year: 2023, count: 2 }] },
]

const ev = (text: string, docId: string, page: number, kind: Evidence['kind'] = 'verbatim'): Evidence => ({
  text, docId, docTitle: MOCK_PAPERS.find((p) => p.id === docId)?.title, page, kind,
})

export const MOCK_INTERPRETATION = {
  question: '如何提升织物基应变传感器的水洗耐久性？',
  methods: '浸涂石墨烯分散液并采用 PDMS 封装（演示内容，非真实分析）。',
  findings: '交联处理与封装层可显著抑制水洗后的电阻漂移（演示内容）。',
  limitations: '样本的洗涤条件不统一，长期可靠性数据不足（演示内容）。',
  quotable: '水洗耐久性与长期稳定性仍是限制实际应用的关键问题。',
  evidence: [ev('水洗耐久性与长期稳定性仍是限制实际应用的关键问题。', 'demo-p001', 3)],
}

export const MOCK_COMPARE: AnalysisItem[] = [
  { title: '材料体系差异', summary: 'P001 用石墨烯浸涂，P002 用银包覆纱线，两者导电机制不同（演示）。', evidence: [ev('浸涂法将石墨烯分散液涂覆于针织基底', 'demo-p001', 2), ev('银包覆 + 交联剂后处理', 'demo-p002', 1)], status: '待核验' },
  { title: '实验条件对比', summary: 'P002 考察 50 次标准水洗，P001 未给出统一水洗条件（演示）。', evidence: [ev('50 次水洗后电阻上升 28%', 'demo-p002', 4)], status: '待核验' },
]

export const MOCK_GAP_CANDIDATES: GapCandidate[] = [
  {
    id: 'demo-gap-1', direction: '交联剂处理对石墨烯涂层织物水洗耐久性的影响',
    status: '待核验',
    supportingEvidence: ['P002 报告交联剂使 50 次水洗后电阻上升降至 28%（演示）。'],
    counterEvidence: ['P001 未使用交联剂但仍具较好初始灵敏度（演示）。'],
    studyCount: 2, studyTypes: ['实验研究'], yearSpan: '2023–2024',
    evidenceSufficiency: '一般', sourceDocIds: ['demo-p001', 'demo-p002'],
    sourceTitles: MOCK_PAPERS.filter((p) => p.id === 'demo-p001' || p.id === 'demo-p002').map((p) => p.title),
  },
  {
    id: 'demo-gap-2', direction: '温度-应变双模传感织物的标准化测试方法',
    status: '待核验',
    supportingEvidence: ['P003 提出双模传感但测试方法与主流不兼容（演示）。'],
    counterEvidence: [],
    studyCount: 1, studyTypes: ['探索性研究'], yearSpan: '2022',
    evidenceSufficiency: '不足', sourceDocIds: ['demo-p003'], sourceTitles: [MOCK_PAPERS[2].title],
  },
]

export const MOCK_MATERIALS: Material[] = [
  {
    id: 'demo-m1', title: '章节提纲：水洗耐久性的材料策略',
    body: '1. 导电涂层体系；2. 交联与封装处理；3. 水洗测试方法；4. 长期稳定性（演示内容）。',
    source_doc_id: 'demo-p001', doc_ids: ['demo-p001', 'demo-p002'], evidence: [ev('交联处理与封装层可显著抑制水洗后的电阻漂移（演示）。', 'demo-p002', 4)],
    source_type: 'metadata', verified: false, qc_status: 'pass', limitations: ['元数据来源，非 PDF 逐字证据'], created_at: '2026-11-12T10:00:00+08:00',
  },
  {
    id: 'demo-m2', title: '关键证据摘录：水洗后电阻变化',
    body: '银包覆导电纱线在 50 次标准水洗后电阻上升 28%（演示）。',
    source_doc_id: 'demo-p002', doc_ids: ['demo-p002'], evidence: [ev('50 次水洗后电阻上升 28%', 'demo-p002', 4)],
    source_type: 'metadata', verified: false, qc_status: 'pass', limitations: [], created_at: '2026-11-12T10:05:00+08:00',
  },
]

export const MOCK_CARDS: Entry[] = [
  { id: 'demo-c1', kind: 'card', title: '交联剂可改善导电纱线水洗耐久性', body: '来源：P002。备注：需核验原始实验条件（演示）。', doc_ids: ['demo-p002'], verify_status: '待核验', updated_at: '2026-11-12T11:00:00+08:00' },
  { id: 'demo-c2', kind: 'card', title: '应变范围与灵敏度是核心性能指标', body: '来源：P001，GF≈12，应变 0–50%（演示）。', doc_ids: ['demo-p001'], verify_status: '待核验', updated_at: '2026-11-13T09:00:00+08:00' },
]

export const MOCK_PACKAGES: Entry[] = [
  { id: 'demo-pkg-1', kind: 'package', title: '阶段性素材包：可穿戴传感水洗耐久性（v1）', body: '主题：柔性应变传感器；章节：材料策略、实验条件、研究不足。', doc_ids: ['demo-p001', 'demo-p002'], item_ids: ['demo-m1', 'demo-m2'], version: 1, verify_status: '待核验', updated_at: '2026-11-14T15:00:00+08:00' },
]

export const MOCK_SEARCH_RESULTS = [
  { title: '导电水凝胶织物应变传感器的制备与性能', doi: '10.1000/mock.101', year: 2025, authors: ['赵敏', '孙立'], journal: 'Journal of Mock Textiles', abstract: '演示检索结果：面向可穿戴监测的织物基传感器研究。', source: 'OpenAlex', url: 'https://example.invalid/mock/101' },
  { title: '水性聚氨酯封装提升织物传感器耐洗性', doi: '10.1000/mock.102', year: 2024, authors: ['周涛'], journal: 'Mock Materials', abstract: '演示检索结果：封装层对水洗耐久性的影响。', source: 'Crossref', url: 'https://example.invalid/mock/102' },
]

export const MOCK_PDF_PAGES = [
  { page: 1, text: '引言：可穿戴监测对柔性应变传感器提出高耐久、可水洗的要求。（演示全文，非真实 PDF 内容）', markdown: '# 引言\n\n可穿戴监测对柔性应变传感器提出高耐久、可水洗的要求。（演示）' },
  { page: 2, text: '实验：采用浸涂法将石墨烯分散液涂覆于针织基底，干燥后以 PDMS 封装。（演示）', markdown: '# 实验\n\n浸涂法…（演示）' },
  { page: 3, text: '结果与讨论：水洗耐久性与长期稳定性仍是限制实际应用的关键问题。（演示）', markdown: '# 结果与讨论\n\n…（演示）' },
]
