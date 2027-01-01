#!/usr/bin/env bash
# Smoke test to verify Docker image startup, embedded rule_templates, and port-aware healthcheck.
# Usage:
#   bash test-docker-embed.sh                  # Build Dockerfile locally and run smoke tests
#   bash test-docker-embed.sh <image:tag>      # Run smoke tests against a prebuilt image

set -euo pipefail

IMAGE_TAG="${1:-}"
DEFAULT_IMAGE_TAG="pandahouse-test:latest"

if [[ -z "$IMAGE_TAG" ]]; then
  IMAGE_TAG="$DEFAULT_IMAGE_TAG"
  echo "Building Docker image ${IMAGE_TAG}..."
  docker build -t "$IMAGE_TAG" .
else
  echo "Using prebuilt Docker image ${IMAGE_TAG}..."
fi

CONTAINERS=()
cleanup() {
  for name in "${CONTAINERS[@]}"; do
    docker rm -f "$name" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

wait_for_healthcheck() {
  local container="$1"
  local expected_port="$2"
  local attempt=1
  local max_attempts=30

  while [[ "$attempt" -le "$max_attempts" ]]; do
    if docker exec "$container" sh -c 'wget --no-verbose --tries=1 --spider "http://localhost:${PORT:-8080}/"' >/dev/null 2>&1; then
      echo "OK: HTTP healthcheck succeeded on port ${expected_port} (attempt ${attempt}/${max_attempts})."
      return 0
    fi
    if ! docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null | grep -qx 'true'; then
      echo "ERROR: Container ${container} exited unexpectedly." >&2
      docker logs "$container" >&2 || true
      return 1
    fi
    sleep 1
    attempt=$((attempt + 1))
  done

  echo "ERROR: Timed out waiting for HTTP healthcheck on port ${expected_port} in ${container}." >&2
  docker logs "$container" >&2 || true
  return 1
}

DEFAULT_CONTAINER="pandahouse-smoke-default-$$"
CONTAINERS+=("$DEFAULT_CONTAINER")

echo ""
echo "Starting container ${DEFAULT_CONTAINER} on default PORT (8080)..."
docker run -d --name "$DEFAULT_CONTAINER" "$IMAGE_TAG" >/dev/null

wait_for_healthcheck "$DEFAULT_CONTAINER" "8080"

echo "Verifying /app/data/rule_templates files in ${DEFAULT_CONTAINER}..."
TEMPLATE_FILES="$(docker exec "$DEFAULT_CONTAINER" find /app/data/rule_templates -maxdepth 2 -type f \( -name '*.json' -o -name '*.yaml' \))"
if [[ -z "$TEMPLATE_FILES" ]]; then
  echo "ERROR: No *.json or *.yaml template files found in /app/data/rule_templates." >&2
  exit 1
fi
echo "$TEMPLATE_FILES"

docker rm -f "$DEFAULT_CONTAINER" >/dev/null 2>&1 || true

CUSTOM_PORT="18080"
CUSTOM_CONTAINER="pandahouse-smoke-custom-$$"
CONTAINERS+=("$CUSTOM_CONTAINER")

echo ""
echo "Starting container ${CUSTOM_CONTAINER} with custom PORT=${CUSTOM_PORT}..."
docker run -d --name "$CUSTOM_CONTAINER" -e "PORT=${CUSTOM_PORT}" "$IMAGE_TAG" >/dev/null

wait_for_healthcheck "$CUSTOM_CONTAINER" "$CUSTOM_PORT"

if docker exec "$CUSTOM_CONTAINER" wget --no-verbose --tries=1 --spider "http://localhost:8080/" >/dev/null 2>&1; then
  echo "ERROR: Expected server to listen on custom PORT=${CUSTOM_PORT}, not 8080." >&2
  exit 1
fi

echo ""
echo "Docker smoke tests completed successfully!"
