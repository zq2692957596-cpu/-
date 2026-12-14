#!/usr/bin/env bash
# 将本仓库推送到 GitHub。
# 用法：先在本地完成 git init / add / commit，再执行：
#   GITHUB_REPO_URL=https://github.com/<用户名>/<仓库名>.git bash upload_to_github.sh
# 需要本机已配置 GitHub 凭据（gh CLI 登录、凭据管理器或带 token 的 URL）。

set -euo pipefail

REPO_URL="${GITHUB_REPO_URL:-}"
if [ -z "$REPO_URL" ]; then
  echo "请先设置 GITHUB_REPO_URL，例如："
  echo '  export GITHUB_REPO_URL=https://github.com/yourname/textile-lit-agent.git'
  exit 1
fi

if ! git rev-parse --git-dir >/dev/null 2>&1; then
  git init -b main
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  git remote add origin "$REPO_URL"
else
  echo "origin 已存在：$(git remote get-url origin)"
fi

git add -A
if git diff --cached --quiet; then
  echo "没有待提交的变更。"
else
  git commit -m "chore: sync repository"
fi

git push -u origin main
echo "推送完成。如需打标签：git tag v1.0.0 && git push origin v1.0.0"
