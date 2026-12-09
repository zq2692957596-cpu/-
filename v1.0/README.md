# 纺织文献综述与研究空白发现智能体 1.0

版本 `1.0` 是自包含可运行包。代码位于 `src/`，文档位于 `docs/`，测试位于 `tests/`。

## 已实现能力

| 能力 | 说明 |
|---|---|
| 文献检索与筛选 | OpenAlex 题录检索、布尔组合、年份/类型/开放获取过滤、按相关度排序、去重与主题相关性筛查 |
| PDF 解析 | 正文与页码提取、表格提取、扫描页 OCR（可选）、单篇 ≤50MB/200 页、单次 ≤20 篇 |
| 主题聚类 | 摘要级 TF-IDF + KMeans，输出主题标签、代表文献与离群点；无 sklearn 时降级为关键词分组 |
| 单篇解读与多篇对比 | 结构化字段 + 原文证据定位；比较矩阵、共识/分歧/趋势总结 |
| 研究空白识别 | 候选问题卡、支持/反向证据、共识强度、优先级评分、人工核验闸门 |
| 综述生成 | 提纲、研究现状、主要方法、关键结论、趋势、研究不足；引用标记与参考文献 |
| 引用管理 | GB/T 7714、APA、BibTeX 三种格式，DOI 去重，缺失字段不编造 |
| 报告导出 | Markdown、Word（可选依赖）、CSV、Obsidian 笔记，导出不覆盖已有文件 |
| 权限与预算 | 管理员创建账号、Argon2id 哈希、登录限速、AI 授权闸门与预算预留 |

## 快速开始

```bash
# 1. 进入版本目录
cd v1.0

# 2. 创建虚拟环境
py -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate   # macOS/Linux

# 3. 安装依赖
py -m pip install -r requirements.txt

# 4. 复制配置并填写（至少设置 LLM_API_KEY 与 OPENALEX_MAILTO）
copy .env.example .env        # Windows
# cp .env.example .env        # macOS/Linux

# 5. 运行离线测试（无需网络与密钥）
py -m unittest discover -s tests -v

# 6. 启动界面
py -m streamlit run src/app.py
```

浏览器打开 `http://localhost:8501`。首次使用请用管理员账号登录（`ADMIN_USERNAME` / `ADMIN_PASSWORD` 来自 `.env`）。

**无密钥体验**：在 `.env` 中设置 `OPENALEX_MOCK=1` 与 `LLM_MOCK=1`，可用内置样例数据跑通全流程；界面会明确标注「模拟数据」与「模拟 AI 输出」，结果不可用于科研结论。

## 文档

- [技术文档](docs/技术文档.md)：架构、模块、数据流、数据库表、接口契约、安全与异常处理
- [使用手册](docs/使用手册.md)：安装配置、界面操作、核验流程、导出说明
- [测试与验收](docs/测试与验收.md)：测试方法、指标计算、与 PRD 验收项的对应关系

## 重要约束

- 不编造文献、引用与数值；缺失字段标记为“未提及/不适用/无法判断”。
- 首次向外部 AI 发送论文内容前必须取得用户授权；拒绝授权仍可使用本地功能。
- 每条研究空白候选默认“待人工核验”，导出文件保留核验状态。
- 未找到相关研究时只表述“当前纳入范围内未发现”，不宣称全球无人研究。
