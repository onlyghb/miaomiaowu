#!/bin/bash
# 安装 repo-native git hooks (.githooks)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
HOOKS_DIR="$PROJECT_ROOT/.githooks"

if [ ! -d "$HOOKS_DIR" ]; then
  echo "❌ 未找到 $HOOKS_DIR 目录"
  exit 1
fi

chmod +x "$HOOKS_DIR"/*

for hook in pre-commit post-commit; do
  if [ ! -x "$HOOKS_DIR/$hook" ]; then
    echo "❌ Hook 不可执行或缺失: $HOOKS_DIR/$hook"
    exit 1
  fi
done

git -C "$PROJECT_ROOT" config core.hooksPath .githooks
echo "✅ Git hooks 安装完成 (core.hooksPath = .githooks)"
