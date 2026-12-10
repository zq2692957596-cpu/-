# anthropics/skills 接入说明

## 来源

- 仓库：https://github.com/anthropics/skills
- 提交：`c82f95bc9d46711013adb11f692bcd915f559ce0`（2026-12-04）
- 许可：各技能目录内 `LICENSE.txt` / 仓库 `THIRD_PARTY_NOTICES.md`

## 安装位置

CodeBuddy 从以下目录加载技能：

| 范围 | 目录 | 用途 |
|---|---|---|
| 项目级 | `.codebuddy/skills/<skill-name>/SKILL.md` | 当前仓库成员共享 |
| 用户级 | `~/.codebuddy/skills/<skill-name>/SKILL.md` | 本机所有项目 |

本次已同时安装到项目级与用户级目录。

## 已接入（14 个）

`academy-guide`、`algorithmic-art`、`brand-guidelines`、`canvas-design`、`claude-api`、`discernment-nudge`、`doc-coauthoring`、`frontend-design`、`internal-comms`、`mcp-builder`、`slack-gif-creator`、`theme-factory`、`web-artifacts-builder`、`webapp-testing`。

## 未重复安装（5 个）

`docx`、`pdf`、`pptx`、`xlsx`、`skill-creator` 已由 CodeBuddy 内置插件提供，避免同名技能冲突，故未复制；如需使用 Anthropic 版本，可删除内置同名技能后单独导入。

## 生效方式

官方文档《Skills》规定技能放在工作区 `.codebuddy/skills/`，设置页提供 Project Skills / User Skills 的统一管理。技能清单在 IDE 与扩展宿主启动时扫描生成，运行期间新增目录不会即时生效。

本机实测：14 个技能于 2026-12-10 14:19 复制完成，而当前 IDE 进程启动早于该时间，因此本会话内调用 `Skill("frontend-design")` 返回 `Can not find skill: "frontend-design"`。这说明是清单快照过期，不是目录或元数据问题（14 个 `SKILL.md` 的 `name` 均与目录名一致、`description` 均存在）。

生效步骤：

1. 命令面板执行 `Reload Window`（或重启 IDE / 新开工作台任务）。
2. 打开「设置 → 技能」，确认 Project Skills 与 User Skills 列表中出现上述 14 项。
3. 若仍未出现，用该页右上角「导入 Skill」按目录逐个导入 `~/.codebuddy/skills/<skill-name>`。

生效后可用 `/frontend-design`，或直接说“使用 frontend-design 技能设计页面”。

## 更新方式

```bash
git clone --depth 1 https://github.com/anthropics/skills.git /tmp/anthropics-skills
cp -r /tmp/anthropics-skills/skills/frontend-design .codebuddy/skills/
# 其余技能同理，按需复制
```

## 说明

- 技能中的脚本依赖（如 Python 包、Playwright）需按各 `SKILL.md` 说明另行安装。
- `canvas-design`、`claude-api` 等体积较大的技能包含参考资源，复制时保持目录完整。
- 本仓库通过 `.gitignore` 忽略 `.codebuddy/skills/`，避免将第三方 9MB 资源重复提交；需要团队共享时可移除该忽略项并提交。
