#!/bin/bash
# 手动发布脚本
# 用法：bash scripts/release.sh [patch|minor|major|<version>]
# 流程：校验 changelog 标记 -> bump version -> 更新 README changelog -> commit (含 pre-commit) -> tag -> push (由 GitHub Actions 创建 Release)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_ROOT"

resolve_github_repo() {
  if [ -n "${GITHUB_REPO:-}" ]; then
    echo "$GITHUB_REPO"
    return
  fi
  local remote_url
  remote_url="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$remote_url" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
    echo "${BASH_REMATCH[1]}"
    return
  fi
  echo "onlyghb/pandahouse"
}

GITHUB_REPO="$(resolve_github_repo)"
BUMP_TYPE="${1:-patch}"

# 检查 README.md 是否已有 changelog 插入标记；若尚未创建则在更新阶段自动追加
CHANGELOG_MARKER='<summary>更新日志</summary>'
INSERT_LINE="$(grep -n -m 1 -F "$CHANGELOG_MARKER" "$PROJECT_ROOT/README.md" | cut -d: -f1 || true)"

# 校验当前必须处于 main 分支，拒绝 detached HEAD 或非 main 分支
CURRENT_BRANCH="$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
if [ "$CURRENT_BRANCH" != "main" ]; then
  if [ -z "$CURRENT_BRANCH" ]; then
    echo "[ERROR] 当前处于 detached HEAD 状态，请切换到 main 分支后再执行发布" >&2
  else
    echo "[ERROR] 当前分支为 '${CURRENT_BRANCH}'，必须在 main 分支上执行发布" >&2
  fi
  exit 1
fi

# 校验 Git 暂存区是否干净，避免无关的已暂存改动被带入发布 commit
if ! git diff --cached --quiet; then
  echo "[ERROR] Git 暂存区已有未提交的改动，请先提交或取消暂存后再执行发布" >&2
  git diff --cached --name-status >&2 || true
  exit 1
fi

# 校验工作区已跟踪文件无未暂存修改，避免误将无关修改纳入 RELEASE_FILES
if ! git diff --quiet; then
  echo "[ERROR] Git 工作区存在未暂存的已跟踪文件修改，请先提交或还原后再执行发布" >&2
  git diff --name-status >&2 || true
  exit 1
fi

# 获取上一个 v* 版本 tag（忽略 latest-main 等非版本 tag）
PREV_TAG="$(git describe --tags --match 'v*' --abbrev=0 2>/dev/null || true)"

# 收集自上个 v* tag 以来的 commit messages（首次发布时收集截至 HEAD 的提交，排除版本号 commit 和 merge commit）
# 排除版本号 commit(v0.9.3)及其 revert(Revert "v0.9.3"):撤回一次发布再重发时,这两条都不该进 changelog
if [ -n "$PREV_TAG" ]; then
  COMMITS="$(git log "${PREV_TAG}..HEAD" --pretty=format:"- %s" --no-merges | grep -Ev '^- (v[0-9]|Revert "v[0-9])' || true)"
else
  echo "[INFO] 未找到历史 v* tag，将收集截至 HEAD 的提交生成首次发布 changelog"
  COMMITS="$(git log HEAD --pretty=format:"- %s" --no-merges | grep -Ev '^- (v[0-9]|Revert "v[0-9])' || true)"
fi
if [ -z "$COMMITS" ]; then
  echo "[SKIP] 没有新的 commit，跳过发布"
  exit 0
fi

echo "=== 变更内容 ==="
echo "$COMMITS"
echo ""

# 1. bump version
echo "[1/4] 升级版本号..."
cd "$PROJECT_ROOT/miaomiaowu"
npm version "$BUMP_TYPE" --no-git-tag-version --ignore-scripts
NEW_VERSION="$(node -p "require('./package.json').version")"
cd "$PROJECT_ROOT"

# 同步版本号到其他文件
bash scripts/sync-version.sh

echo "  -> 新版本: v${NEW_VERSION}"

# 2. 更新 README changelog
echo "[2/4] 更新 README changelog..."
TODAY="$(date +%Y-%m-%d)"

# 生成 changelog 条目到临时文件
TMPFILE="$(mktemp)"
cleanup() {
  rm -f "$TMPFILE" "$PROJECT_ROOT/README.md.tmp"
}
trap cleanup EXIT

{
  echo "### v${NEW_VERSION} (${TODAY})"
  echo "$COMMITS"
} > "$TMPFILE"

if [ -n "$INSERT_LINE" ]; then
  # 找到插入点（<summary>更新日志</summary> 后的空行），在其后插入
  INSERT_LINE="$((INSERT_LINE + 1))"

  # 用 head/tail 拼接
  {
    head -n "$INSERT_LINE" "$PROJECT_ROOT/README.md"
    cat "$TMPFILE"
    tail -n +"$((INSERT_LINE + 1))" "$PROJECT_ROOT/README.md"
  } > "$PROJECT_ROOT/README.md.tmp"
  mv "$PROJECT_ROOT/README.md.tmp" "$PROJECT_ROOT/README.md"
else
  {
    cat "$PROJECT_ROOT/README.md"
    echo ""
    echo "<details>"
    echo "${CHANGELOG_MARKER}"
    echo ""
    cat "$TMPFILE"
    echo "</details>"
  } > "$PROJECT_ROOT/README.md.tmp"
  mv "$PROJECT_ROOT/README.md.tmp" "$PROJECT_ROOT/README.md"
fi
rm -f "$TMPFILE"

echo "  -> README 已更新"

# 3. commit + tag（仅暂存版本与 changelog 相关文件，并运行 pre-commit 校验）
echo "[3/4] 创建 commit 和 tag..."
RELEASE_FILES=(
  "miaomiaowu/package.json"
  "internal/version/version.go"
  "install.sh"
  "quick-install.sh"
  "README.md"
)
if [ -f "$PROJECT_ROOT/miaomiaowu/package-lock.json" ]; then
  RELEASE_FILES+=("miaomiaowu/package-lock.json")
fi

git add -- "${RELEASE_FILES[@]}"
git commit -m "v${NEW_VERSION}"
git tag "v${NEW_VERSION}"

echo "  -> tag: v${NEW_VERSION}"

# 4. push（由 .github/workflows/build.yml 唯一负责创建 GitHub Release）
echo "[4/4] 推送到远程..."
git push origin main
git push origin "v${NEW_VERSION}"

echo ""
echo "=== 发布标签已推送! v${NEW_VERSION} ==="
echo "  Actions: https://github.com/${GITHUB_REPO}/actions"
echo "  Release (由 GitHub Actions 自动创建): https://github.com/${GITHUB_REPO}/releases/tag/v${NEW_VERSION}"
