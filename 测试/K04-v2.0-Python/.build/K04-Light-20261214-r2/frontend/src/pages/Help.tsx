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
        <h3>研究空白</h3>
        <p className="small">从摘要中匹配 limitation、challenge、future work、research gap 及中文“尚未/局限”等表达，保留原始证据句、来源文献与 DOI。所有结果均为候选线索，需人工核验。</p>
      </div>
      <div className="panel">
        <h3>发表趋势</h3>
        <p className="small">按实际导入文献的发表年份统计，缺失年份记为 0，不生成虚构增长趋势。</p>
      </div>
      <div className="panel">
        <h3>引用核验</h3>
        <p className="small">当前仅预留接口，未实际调用 DOI 或 Crossref 服务；所有引用显示“待核验”，不会显示虚假核验成功。</p>
      </div>
    </div>
  </div>
}
