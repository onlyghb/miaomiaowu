#!/usr/bin/env bash
set -euo pipefail

# Guardrail script to lint GitHub Actions workflow files with actionlint (including inline ShellCheck).
# Usage:
#   scripts/check-workflows.sh                                                    # Check all Git-tracked workflow files
#   scripts/check-workflows.sh --staged [--stage-dir DIR] [--allow-missing-actionlint]
#                                                                                 # Check staged non-deleted workflow files

ACTIONLINT_VERSION="v1.7.12"
MODE="tracked"
STAGE_DIR=""
ALLOW_MISSING_ACTIONLINT="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --staged)
      MODE="staged"
      shift
      ;;
    --stage-dir)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Error: --stage-dir requires a directory path" >&2
        exit 2
      fi
      STAGE_DIR="$2"
      shift 2
      ;;
    --allow-missing-actionlint)
      ALLOW_MISSING_ACTIONLINT="true"
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--staged] [--stage-dir DIR] [--allow-missing-actionlint]"
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      echo "Usage: $0 [--staged] [--stage-dir DIR] [--allow-missing-actionlint]" >&2
      exit 2
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

TEMP_STAGE_DIR=""
trap 'if [[ -n "$TEMP_STAGE_DIR" && -d "$TEMP_STAGE_DIR" ]]; then rm -rf "$TEMP_STAGE_DIR"; fi' EXIT

ROOT_DIR="$REPO_ROOT"
if [[ "$MODE" == "staged" ]]; then
  if [[ -n "$STAGE_DIR" ]]; then
    ROOT_DIR="$STAGE_DIR"
  else
    TEMP_STAGE_DIR="$(mktemp -d)"
    git checkout-index --all --prefix="$TEMP_STAGE_DIR/"
    ROOT_DIR="$TEMP_STAGE_DIR"
  fi
fi

is_workflow_file() {
  local rel_path="$1"
  local full_path="$ROOT_DIR/$rel_path"

  if [[ ! -f "$full_path" || -L "$full_path" ]]; then
    return 1
  fi

  case "$rel_path" in
    .github/workflows/*.yml|.github/workflows/*.yaml)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

WORKFLOW_FILES=()

if [[ "$MODE" == "staged" ]]; then
  while IFS= read -r -d '' file; do
    mode="$(git ls-files -s -- "$file" | awk 'NR==1 {print $1}')"
    if [[ "$mode" != 100* ]]; then
      continue
    fi
    if is_workflow_file "$file"; then
      WORKFLOW_FILES+=("$file")
    fi
  done < <(git diff --cached --name-only --no-renames -z --diff-filter=ACMT)
else
  while IFS= read -r -d '' file; do
    if is_workflow_file "$file"; then
      WORKFLOW_FILES+=("$file")
    fi
  done < <(git ls-files -z -- '.github/workflows')
fi

if [[ ${#WORKFLOW_FILES[@]} -eq 0 ]]; then
  echo "OK: No GitHub Actions workflow files to check ($MODE mode)."
  exit 0
fi

if command -v actionlint >/dev/null 2>&1; then
  ACTIONLINT_ENV=()
  if locale -a 2>/dev/null | grep -iqE '^c\.utf-?8$'; then
    ACTIONLINT_ENV=(env LC_ALL=C.UTF-8)
  fi
  if ! (cd "$ROOT_DIR" && "${ACTIONLINT_ENV[@]}" actionlint "${WORKFLOW_FILES[@]}"); then
    echo "ERROR: actionlint failed on GitHub Actions workflow file(s)." >&2
    exit 1
  fi
else
  if [[ "$ALLOW_MISSING_ACTIONLINT" == "true" ]]; then
    echo "WARN: actionlint is not installed; skipping GitHub Actions workflow lint locally." >&2
    echo "      Install pinned ${ACTIONLINT_VERSION} to match CI: go install github.com/rhysd/actionlint/cmd/actionlint@${ACTIONLINT_VERSION} (or brew install actionlint)." >&2
    exit 0
  else
    echo "ERROR: actionlint is required but not installed." >&2
    echo "       Install pinned ${ACTIONLINT_VERSION}: go install github.com/rhysd/actionlint/cmd/actionlint@${ACTIONLINT_VERSION} (or brew install actionlint)." >&2
    exit 1
  fi
fi

echo "OK: Checked ${#WORKFLOW_FILES[@]} GitHub Actions workflow file(s) ($MODE mode)."
