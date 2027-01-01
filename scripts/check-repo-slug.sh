#!/usr/bin/env bash
set -euo pipefail

# Guardrail script to verify repository slug consistency across release entry points.
# Extracts the canonical owner/repo slug from internal/version/version.go (DefaultUpdateRepo)
# so forks remain self-consistent without hardcoding a repository name here.

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

VERSION_GO="internal/version/version.go"
if [[ ! -f "$VERSION_GO" ]]; then
  echo "ERROR: Canonical version file not found: $VERSION_GO" >&2
  exit 1
fi

CANONICAL_SLUG="$(sed -nE 's/^[[:space:]]*DefaultUpdateRepo[[:space:]]*=[[:space:]]*"([^"]+)"/\1/p' "$VERSION_GO" | head -n 1)"
if [[ ! "$CANONICAL_SLUG" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
  echo "ERROR: Failed to extract valid DefaultUpdateRepo slug from $VERSION_GO (got: '${CANONICAL_SLUG}')" >&2
  exit 1
fi

CANONICAL_SLUG_LOWER="$(printf '%s' "$CANONICAL_SLUG" | tr '[:upper:]' '[:lower:]')"
EXPECTED_IMAGE="ghcr.io/${CANONICAL_SLUG_LOWER}:latest"

STATUS=0

check_pattern() {
  local file="$1"
  local description="$2"
  local expected_literal="$3"

  if [[ ! -f "$file" ]]; then
    echo "ERROR: Expected file not found: $file" >&2
    STATUS=1
    return
  fi

  if ! grep -Fq -- "$expected_literal" "$file"; then
    echo "ERROR: Repository slug mismatch in $file ($description): expected to find '$expected_literal' (canonical: '$CANONICAL_SLUG')" >&2
    STATUS=1
  fi
}

check_pattern "docker-compose.yml" "default GHCR image" "$EXPECTED_IMAGE"
check_pattern "docker-compose.cloudflare.yml" "default GHCR image" "$EXPECTED_IMAGE"
check_pattern ".env.cloudflare.example" "example GHCR image" "$EXPECTED_IMAGE"
check_pattern "Dockerfile" "ARG APP_UPDATE_REPO default" "ARG APP_UPDATE_REPO=\"${CANONICAL_SLUG}\""
check_pattern "Dockerfile" "UPDATE_REPO fallback" "UPDATE_REPO=\"\${APP_UPDATE_REPO:-${CANONICAL_SLUG}}\""
check_pattern "install.sh" "GITHUB_REPO default" "GITHUB_REPO=\"\${GITHUB_REPO:-${CANONICAL_SLUG}}\""
check_pattern "quick-install.sh" "GITHUB_REPO default" "GITHUB_REPO=\"\${GITHUB_REPO:-${CANONICAL_SLUG}}\""
check_pattern "scripts/release.sh" "resolve_github_repo fallback" "echo \"${CANONICAL_SLUG}\""

if [[ "$STATUS" -ne 0 ]]; then
  exit "$STATUS"
fi

echo "OK: Repository slug '${CANONICAL_SLUG}' is consistent across all release entry points."
