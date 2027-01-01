# syntax=docker/dockerfile:1

# Build stage for frontend
# 前端产物与目标架构无关,固定在构建机原生架构上跑,避免 arm64 下走 QEMU 模拟
FROM --platform=$BUILDPLATFORM node:20-slim AS frontend-builder

WORKDIR /app

# Copy frontend package files
COPY miaomiaowu/package*.json ./miaomiaowu/

# Install dependencies
WORKDIR /app/miaomiaowu
RUN --mount=type=cache,id=npm-cache,target=/root/.npm npm ci

# Copy frontend source
COPY miaomiaowu/ ./

# Build frontend (will output to ../internal/web/dist)
RUN npm run build

# Build stage for backend
# Go 原生交叉编译:在构建机架构上编译出 TARGETARCH 的二进制,无需 QEMU
FROM --platform=$BUILDPLATFORM golang:1.26-bookworm AS backend-builder

# Declare build arguments for multi-platform support and version metadata
ARG TARGETOS
ARG TARGETARCH
ARG APP_VERSION=""
ARG APP_COMMIT=""
ARG APP_BUILD_TIME=""
ARG APP_UPDATE_REPO="onlyghb/miaomiaowu"
ARG APP_UPDATE_CHANNEL=""

WORKDIR /app

# Install build dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    && rm -rf /var/lib/apt/lists/*

# Copy go mod files
COPY go.mod go.sum ./

# Download dependencies
RUN --mount=type=cache,id=go-mod,target=/go/pkg/mod go mod download

# Copy source code
COPY . .

# Copy built frontend from previous stage (vite outputs to /app/internal/web/dist)
COPY --from=frontend-builder /app/internal/web/dist ./internal/web/dist

# Build backend with optimizations
# SQLite 用的是纯 Go 实现 (modernc.org/sqlite),无需 CGO,和 Release 二进制保持一致
# Use TARGETOS and TARGETARCH for multi-platform builds
RUN --mount=type=cache,id=go-mod,target=/go/pkg/mod \
    --mount=type=cache,id=go-build-${TARGETOS}-${TARGETARCH},target=/root/.cache/go-build \
    set -e; \
    COMMIT="${APP_COMMIT:-$(git rev-parse HEAD 2>/dev/null || true)}"; \
    BUILD_TIME="${APP_BUILD_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"; \
    UPDATE_REPO="${APP_UPDATE_REPO:-onlyghb/miaomiaowu}"; \
    LDFLAGS="-s -w -X miaomiaowu/internal/version.BuildTime=${BUILD_TIME} -X miaomiaowu/internal/version.UpdateRepo=${UPDATE_REPO}"; \
    if [ -n "${APP_VERSION}" ]; then LDFLAGS="${LDFLAGS} -X miaomiaowu/internal/version.Version=${APP_VERSION}"; fi; \
    if [ -n "${COMMIT}" ]; then LDFLAGS="${LDFLAGS} -X miaomiaowu/internal/version.Commit=${COMMIT}"; fi; \
    if [ -n "${APP_UPDATE_CHANNEL}" ]; then LDFLAGS="${LDFLAGS} -X miaomiaowu/internal/version.UpdateChannel=${APP_UPDATE_CHANNEL}"; fi; \
    CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} go build \
        -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" \
        -trimpath \
        -ldflags="${LDFLAGS}" \
        -o /app/server \
        ./cmd/server

# Final stage - use Debian slim for better QEMU compatibility
FROM debian:bookworm-slim

WORKDIR /app

# Install ca-certificates for HTTPS requests and gosu for privilege dropping
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    tzdata \
    gosu \
    wget \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user
RUN groupadd -g 1000 appuser && \
    useradd -u 1000 -g appuser -m appuser

# Copy binary from builder
COPY --from=backend-builder /app/server /app/server

# Copy rule templates directory
COPY --from=backend-builder /app/rule_templates /app/rule_templates

# Copy entrypoint script
COPY docker-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Set proper ownership for app files
RUN chown -R appuser:appuser /app/server /app/rule_templates

# Volume for persistent data
VOLUME ["/app/data", "/app/subscribes"]

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://localhost:8080/ || exit 1

# Set entrypoint
ENTRYPOINT ["/entrypoint.sh"]

# Run the application
CMD ["/app/server"]
