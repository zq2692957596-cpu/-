# 版本管理与 GitHub 同步规则

本规则适用于本项目所有后续开发任务，必须严格遵守。

## 一、仓库与环境

- 远程仓库：`https://github.com/zq2692957596-cpu/-.git`（私有仓库，分支 `main`）。
- Git 可执行文件：`D:\Software\git\Git\cmd\git.exe`（系统 PATH 中无 git，需用完整路径）。
- GitHub CLI：`C:\Program Files\GitHub CLI\gh.exe`。
- 网络：本机访问 GitHub 需经环境变量 `HTTP_PROXY` / `HTTPS_PROXY` 指定的代理；代理端口会变化，每次从环境变量读取，不要写死端口。git 推送时用 `-c http.proxy=<当前代理>` 显式指定。
- Python 测试用 `py -m unittest discover -s tests -v`（`python` 是 WindowsApps 占位符，不可用；用 `py` 启动器）。

## 二、目录与版本约定

- 每个版本一个独立目录：`v1.0/`、`v1.1/` 等，目录内自包含代码、依赖、配置示例、文档、测试。
- 历史版本目录**只增不改**：发布新版本时新建目录，不修改任何已发布版本目录内的文件；需要修复时发布修订版本。
- Git 标签格式：`v<主版本>.<次版本>.<修订号>`，例如 `v1.0.0`。
- 版本信息统一登记在 `VERSIONS.md`；新增版本时在表格追加一行并更新状态。

## 三、每次功能修改后的提交流程（强制）

任何有效功能修改完成后，按顺序执行：

1. **先测试**：在项目根目录或其 `vX.Y/` 目录运行 `py -m unittest discover -s tests -v`，全部通过才可提交。测试失败则修复后重跑，不得跳过。
2. **再提交**：测试通过后执行 `git add -A` 与 `git commit`。
3. **提交信息必须说明修改内容**：格式 `type: 简明描述`，例如 `feat: 新增导出 PDF 功能`、`fix: 修复 DOI 去重边界情况`、`docs: 更新使用手册`。禁止空信息或无意义信息（如 `update`、`chore: sync` 除非确为同步）。
4. **推送**：commit 后立即 `git push origin main`。
5. **重大功能更新**（新版本发布或重要能力变更）打新标签并推送：`git tag vX.Y.Z && git push origin vX.Y.Z`，同时更新 `VERSIONS.md`。
6. **更新 VERSIONS.md**：每个版本的发布/修订都要在 `VERSIONS.md` 追加或更新记录，并随该版本一起提交。

## 四、失败与安全处理

- **推送失败时**：保留本地提交，**不得**删除提交、不得 `git push --force`、不得重写历史。明确报告失败原因（认证、网络、冲突等），待问题解决后重新推送。
- **禁止强制覆盖**：不得使用 `git push --force`、`git reset --hard` 回退已推送的提交、删除远程标签或重写历史。
- **敏感信息**：不得提交 `.env`、真实 API 密钥（OpenAI / 通义千问 / 其他）、用户密码、真实数据库文件（`.db`/`.sqlite`）、真实论文 PDF、私钥文件。只提交 `*.example` 示例文件且敏感字段留空或为占位符。提交前按此规则自查。
- **成功才报告成功**：只有 `git push` 实际返回成功后，才向用户报告上传完成；否则如实报告失败状态。

## 五、标准命令序列（参考）

```powershell
$git = 'D:\Software\git\Git\cmd\git.exe'
$p = 'D:\5、实习\专业实习\ui'
$proxy = $env:HTTPS_PROXY  # 从环境变量读取当前代理

# 1. 测试
Push-Location "$p\v1.0"; py -m unittest discover -s tests -v; Pop-Location
if ($LASTEXITCODE -ne 0) { throw '测试失败，停止提交' }

# 2. 提交（信息须说明修改内容）
& $git -C $p add -A
& $git -C $p commit -m "feat: 描述本次修改内容"

# 3. 推送（带当前代理）
& $git -C $p -c http.proxy=$proxy push origin main

# 4. 重大更新打标签
& $git -C $p tag v1.1.0
& $git -C $p -c http.proxy=$proxy push origin v1.1.0
```
