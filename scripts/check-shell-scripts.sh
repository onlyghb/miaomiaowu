#!/usr/bin/env bash
set -euo pipefail

# Guardrail script to validate shell script syntax (sh -n / bash -n) and run ShellCheck.
# Usage:
#   scripts/check-shell-scripts.sh                                              # Check all Git-tracked shell scripts
#   scripts/check-shell-scripts.sh --staged [--stage-dir DIR] [--allow-missing-shellcheck]
#                                                                               # Check staged non-deleted shell scripts

MODE="tracked"
STAGE_DIR=""
ALLOW_MISSING_SHELLCHECK="false"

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
    --allow-missing-shellcheck)
      ALLOW_MISSING_SHELLCHECK="true"
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--staged] [--stage-dir DIR] [--allow-missing-shellcheck]"
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      echo "Usage: $0 [--staged] [--stage-dir DIR] [--allow-missing-shellcheck]" >&2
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

# Determine shell dialect ("sh" or "bash") for a candidate file, or return 1 if not a shell script.
detect_shell_dialect() {
  local rel_path="$1"
  local full_path="$ROOT_DIR/$rel_path"
  local first_line=""

  if [[ ! -f "$full_path" || -L "$full_path" ]]; then
    return 1
  fi

  IFS= read -r first_line < "$full_path" || true
  first_line="${first_line%$'\r'}"

  if [[ "$first_line" =~ ^#![[:space:]]*/bin/sh([[:space:]]|$) ]] || \
     [[ "$first_line" =~ ^#![[:space:]]*/usr/bin/env[[:space:]]+sh([[:space:]]|$) ]]; then
    echo "sh"
    return 0
  fi

  if [[ "$first_line" =~ ^#![[:space:]]*/bin/bash([[:space:]]|$) ]] || \
     [[ "$first_line" =~ ^#![[:space:]]*/usr/bin/env[[:space:]]+(-S[[:space:]]+)?bash([[:space:]]|$) ]]; then
    echo "bash"
    return 0
  fi

  if [[ "$rel_path" == *.sh ]]; then
    echo "bash"
    return 0
  fi

  return 1
}

SHELL_SCRIPTS=()
SHELL_DIALECTS=()

if [[ "$MODE" == "staged" ]]; then
  while IFS= read -r -d '' file; do
    mode="$(git ls-files -s -- "$file" | awk 'NR==1 {print $1}')"
    if [[ "$mode" != 100* ]]; then
      continue
    fi
    if dialect="$(detect_shell_dialect "$file")"; then
      SHELL_SCRIPTS+=("$file")
      SHELL_DIALECTS+=("$dialect")
    fi
  done < <(git diff --cached --name-only --no-renames -z --diff-filter=ACMT)
else
  while IFS= read -r -d '' file; do
    if dialect="$(detect_shell_dialect "$file")"; then
      SHELL_SCRIPTS+=("$file")
      SHELL_DIALECTS+=("$dialect")
    fi
  done < <(git ls-files -z)
fi

if [[ ${#SHELL_SCRIPTS[@]} -eq 0 ]]; then
  echo "OK: No shell scripts to check ($MODE mode)."
  exit 0
fi

STATUS=0

for i in "${!SHELL_SCRIPTS[@]}"; do
  script="${SHELL_SCRIPTS[$i]}"
  dialect="${SHELL_DIALECTS[$i]}"
  if [[ "$dialect" == "sh" ]]; then
    if ! (cd "$ROOT_DIR" && sh -n "$script"); then
      echo "ERROR: POSIX sh syntax check failed: $script" >&2
      STATUS=1
    fi
  else
    if ! (cd "$ROOT_DIR" && bash -n "$script"); then
      echo "ERROR: Bash syntax check failed: $script" >&2
      STATUS=1
    fi
  fi
done

if command -v shellcheck >/dev/null 2>&1; then
  SHELLCHECK_ENV=()
  if locale -a 2>/dev/null | grep -iqE '^c\.utf-?8$'; then
    SHELLCHECK_ENV=(env LC_ALL=C.UTF-8)
  fi
  if ! (cd "$ROOT_DIR" && "${SHELLCHECK_ENV[@]}" shellcheck "${SHELL_SCRIPTS[@]}"); then
    echo "ERROR: ShellCheck failed on shell script(s)." >&2
    STATUS=1
  fi
else
  if [[ "$ALLOW_MISSING_SHELLCHECK" == "true" ]]; then
    echo "WARN: shellcheck is not installed; skipping ShellCheck locally." >&2
    echo "      Install it to match CI: brew install shellcheck (macOS) or sudo apt-get install shellcheck (Debian/Ubuntu)." >&2
  else
    echo "ERROR: shellcheck is required but not installed." >&2
    echo "       Install it with: brew install shellcheck (macOS) or sudo apt-get install shellcheck (Debian/Ubuntu)." >&2
    STATUS=1
  fi
fi

if [[ "$STATUS" -ne 0 ]]; then
  exit "$STATUS"
fi

echo "OK: Checked ${#SHELL_SCRIPTS[@]} shell script(s) ($MODE mode)."
