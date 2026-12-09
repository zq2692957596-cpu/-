# 纺织文献综述与研究空白发现智能体

本仓库存放「纺织文献综述与研究空白发现智能体」的**逐版本源代码、配置与文档**。

## 版本管理规则（重要）

1. 每个版本一个独立目录，例如 `v1.0/`、`v1.1/`、`v1.2/`。
2. 版本目录**自包含**：代码、依赖、配置示例、文档、测试都在同一目录内，可单独检出使用。
3. **历史版本只增不改**：发布 `v1.1` 时新建 `v1.1/`，不修改 `v1.0/` 中的任何文件。
4. 版本信息统一登记在 [VERSIONS.md](VERSIONS.md)，通过 Git 提交历史可追溯每个版本。
5. 首次提交为 `v1.0.0`；后续每个版本一次独立提交。

## 快速导航

| 内容 | 路径 |
|---|---|
| 版本清单与变更记录 | [VERSIONS.md](VERSIONS.md) |
| 最新版本（1.0） | [v1.0/README.md](v1.0/README.md) |
| 原始需求文档 | [纺织文献综述与研究空白发现智能体_初步PRD.md](纺织文献综述与研究空白发现智能体_初步PRD.md) |
| 上传到 GitHub 的辅助脚本 | [upload_to_github.sh](upload_to_github.sh) |

## 技术栈概览

Python 3.10+ · Streamlit · SQLite · OpenAlex API · scikit-learn · PyMuPDF/pdfplumber · OpenAI 兼容大模型 API（默认通义千问 Qwen Plus）。

## 许可证与数据

示例代码采用 MIT 许可证；不得在仓库中提交 `.env`、API 密钥、真实论文 PDF 或 SQLite 数据库文件。
