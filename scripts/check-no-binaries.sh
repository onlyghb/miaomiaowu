#!/usr/bin/env bash
set -euo pipefail

# Guardrail script to block compiled binaries (ELF, Mach-O, PE) and files > 5 MB.
# Usage:
#   scripts/check-no-binaries.sh           # Check all Git-tracked files
#   scripts/check-no-binaries.sh --staged  # Check staged (Added/Copied/Modified/Typechanged) files

MAX_SIZE_BYTES=$((5 * 1024 * 1024)) # 5 MiB
MODE="tracked"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --staged)
      MODE="staged"
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--staged]"
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      echo "Usage: $0 [--staged]" >&2
      exit 2
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

read_hex_bytes() {
  local file="$1"
  local offset="$2"
  local count="$3"

  if [[ "$MODE" == "staged" ]]; then
    { git cat-file -p ":$file" 2>/dev/null || true; } | od -An -tx1 -j"$offset" -N"$count" | tr -d ' \n\r\t'
  else
    od -An -tx1 -j"$offset" -N"$count" -- "$file" | tr -d ' \n\r\t'
  fi
}

get_file_size() {
  local file="$1"

  if [[ "$MODE" == "staged" ]]; then
    git cat-file -s ":$file"
  else
    wc -c < "$file" | tr -d ' \n\r\t'
  fi
}

detect_executable_type() {
  local file="$1"
  local size="$2"

  if (( size < 4 )); then
    return 1
  fi

  local magic
  magic="$(read_hex_bytes "$file" 0 4)"

  case "$magic" in
    7f454c46)
      echo "ELF executable"
      return 0
      ;;
    feedface|cefaedfe|feedfacf|cffaedfe|cafebabe|bebafeca|cafebabf|bfbafeca)
      echo "Mach-O executable"
      return 0
      ;;
    4d5a*)
      # Verify PE signature (PE\0\0) at offset stored in little-endian uint32 at 0x3C (60)
      if (( size >= 64 )); then
        local pe_ptr_hex
        pe_ptr_hex="$(read_hex_bytes "$file" 60 4)"
        if [[ ${#pe_ptr_hex} -eq 8 ]]; then
          local b0="${pe_ptr_hex:0:2}"
          local b1="${pe_ptr_hex:2:2}"
          local b2="${pe_ptr_hex:4:2}"
          local b3="${pe_ptr_hex:6:2}"
          local pe_offset=$(( (16#$b3 << 24) | (16#$b2 << 16) | (16#$b1 << 8) | 16#$b0 ))
          if (( pe_offset >= 0 && pe_offset + 4 <= size )); then
            local pe_sig
            pe_sig="$(read_hex_bytes "$file" "$pe_offset" 4)"
            if [[ "$pe_sig" == "50450000" ]]; then
              echo "PE/Windows executable"
              return 0
            fi
          fi
        fi
      fi
      ;;
  esac

  return 1
}

violations=0
checked=0

check_file() {
  local file="$1"

  if [[ "$MODE" == "staged" ]]; then
    local mode
    mode="$(git ls-files -s -- "$file" | awk 'NR==1 {print $1}')"
    # Only check regular files (skip symlinks 120000 and submodules 160000)
    if [[ "$mode" != 100* ]]; then
      return 0
    fi
  else
    if [[ ! -f "$file" || -L "$file" ]]; then
      return 0
    fi
  fi

  checked=$((checked + 1))

  local size
  size="$(get_file_size "$file")"

  if (( size > MAX_SIZE_BYTES )); then
    local size_mb
    size_mb="$(awk -v s="$size" 'BEGIN { printf "%.2f", s / 1048576 }')"
    echo "ERROR: File exceeds 5 MB limit (${size_mb} MB): $file" >&2
    violations=$((violations + 1))
  fi

  local exec_type
  if exec_type="$(detect_executable_type "$file" "$size")"; then
    echo "ERROR: Compiled binary detected ($exec_type): $file" >&2
    violations=$((violations + 1))
  fi
}

if [[ "$MODE" == "staged" ]]; then
  while IFS= read -r -d '' file; do
    check_file "$file"
  done < <(git diff --cached --name-only --no-renames -z --diff-filter=ACMT)
else
  while IFS= read -r -d '' file; do
    check_file "$file"
  done < <(git ls-files -z)
fi

if (( violations > 0 )); then
  echo "" >&2
  echo "Repository hygiene check failed with $violations violation(s)." >&2
  echo "Please remove compiled binaries or oversized files (> 5 MB) before committing." >&2
  exit 1
fi

echo "OK: Checked $checked file(s) ($MODE mode); no binaries or oversized files found."
