export default function Help() {
  return <div>
    <div className="eyebrow">Project / Methods</div>
    <h1>帮助与分析方法说明</h1>
    <div className="grid-2">
      <div className="panel">
        <h3>文献导入</h3>
        <p className="small">支持 CSV 与 PDF。CSV 识别 title、abstract、year、doi、authors、journal、keywords 字段；PDF 使用 PyMuPDF/pdfplumber 提取正文并尝试识别题名、年份与 DOI。缺失字段会明确提示。</p>
      </div>
      <div className="panel">
        <h3>主题聚类</h3>
        <p className="small">当前使用 TF-IDF 字符 n-gram + KMeans，随机种子固定，结果可复现。主题数量为目标值而非强制值；摘要不足时给出提示。</p>
      </div>
      <div className="panel">
        <h3>知识图谱</h3>
        <p className="small">关键词来自用户关键词与摘要提取；共现矩阵基于同一篇文献内关键词共同出现次数；二维坐标由 MDS 依据距离矩阵计算，初始化后停止运动。</p>
      </div>
      <div className="panel">
        <h3>研究空白线索</h3>
        <p className="small">从摘要中匹配 limitation、challenge、future work、research gap 及中文“尚未/局限”等表达，保留原始证据句、来源文献与 DOI。所有结果均为候选研究方向，不是已证实结论；证据不足时可返回 0 条。</p>
      </div>
      <div className="panel">
        <h3>发表趋势</h3>
        <p className="small">按实际导入文献的发表年份统计，缺失年份记为 0，不生成虚构增长趋势。</p>
      </div>
      <div className="panel">
        <h3>原文证据定位</h3>
        <p className="small">报告生成后自动把摘录与解析文本做本地匹配，标注页码、来源文献与定位状态（已定位原文 / 可能匹配 / 未定位原文 / 原文不可用）。定位只反映文本匹配，不代表结论正确。</p>
      </div>
      <div className="panel">
        <h3>引用管理</h3>
        <p className="small">只区分 DOI 已提供与缺失，不声称来源已通过外部核验；系统未调用 DOI / Crossref 服务，正式引用请以原始文献为准。</p>
      </div>
    </div>
  </div>
}
