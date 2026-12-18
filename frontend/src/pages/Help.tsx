export default function Help() {
  return <div>
    <div className="eyebrow">Project / Methods</div>
    <h1>使用帮助</h1>
    <div className="grid-2">
      <div className="panel">
        <h3>文献导入</h3>
        <p className="small">支持上传 PDF 与检索导入。导入后可查看题录、年份、DOI 与摘要，缺失字段会提示补全。</p>
      </div>
      <div className="panel">
        <h3>主题聚类</h3>
        <p className="small">设置目标主题数后运行；摘要不足的文献会在结果中提示。</p>
      </div>
      <div className="panel">
        <h3>知识图谱</h3>
        <p className="small">节点为文献或关键词，连线表示共现关系；共现越多，连线越粗。点击节点查看关联信息。</p>
      </div>
      <div className="panel">
        <h3>研究空白线索</h3>
        <p className="small">从摘要中识别局限与未来方向，保留原文证据句、来源文献与 DOI。结果为候选方向，证据不足时可能没有输出。</p>
      </div>
      <div className="panel">
        <h3>发表趋势</h3>
        <p className="small">按已导入文献的发表年份与主题统计；缺失年份以 0 显示。</p>
      </div>
      <div className="panel">
        <h3>原文证据定位</h3>
        <p className="small">报告会标注摘录的页码、来源文献与定位状态（已定位原文 / 可能匹配 / 未定位原文 / 原文不可用）。定位仅反映文本匹配。</p>
      </div>
      <div className="panel">
        <h3>引用管理</h3>
        <p className="small">显示题录中已填写的 DOI 与来源信息；正式引用请以原始文献为准。</p>
      </div>
    </div>
  </div>
}
