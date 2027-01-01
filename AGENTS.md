# AGENTS.md

Local development, git hooks, and CI verification guide for **Panda's House** (`onlyghb/pandahouse`).

## Required Toolchain

- **Go**: `1.26` (`go.mod` pins `go 1.26.0` / `toolchain go1.26.10`)
- **golangci-lint**: `v2.16.0` (used by `.github/workflows/_verify.yml` and `.githooks/pre-commit`; install with `go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.16.0`)
- **Node.js**: `20` (with npm; `miaomiaowu/package-lock.json` is the sole supported frontend lockfile — do not commit `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, or `bun.lockb`)

## Git Hooks Setup

Install the repository-native git hooks once after cloning:

```bash
bash scripts/install-hooks.sh
```

This sets `git config core.hooksPath .githooks` and ensures `.githooks/*` are executable:

- `.githooks/pre-commit`: Checks exact staged index contents before committing (exporting the Git index into a temporary directory via `git checkout-index --all` and cleaning it up on exit so unstaged working-tree edits never leak into checks):
  - Runs `scripts/check-no-binaries.sh --staged` to block compiled binaries or oversized files (including typechanges replacing symlinks with regular files).
  - Enforces the single npm frontend lockfile rule (`miaomiaowu/package-lock.json` must be tracked; `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, and `bun.lockb` are rejected) before any early exit.
  - Runs `scripts/check-shell-scripts.sh --staged --stage-dir "$STAGE_DIR" --allow-missing-shellcheck` on staged non-deleted shell scripts (running `sh -n` or `bash -n` strictly, and `shellcheck` strictly when installed locally).
  - Runs `scripts/check-workflows.sh --staged --stage-dir "$STAGE_DIR" --allow-missing-actionlint` when `.github/workflows/*.yml` or `.github/workflows/*.yaml` files are staged (running `actionlint` with inline ShellCheck strictly when installed locally).
  - Runs `go mod verify` inside the staged snapshot whenever `go.mod` or `go.sum` is staged.
  - Runs `gofmt -l` on staged non-deleted `.go` files and `go vet` plus `golangci-lint run` (when `golangci-lint` is installed; otherwise prints install instructions) on affected existing Go packages inside the staged snapshot (creating a temporary `internal/web/dist/.pre-commit-placeholder` inside the snapshot directory without touching the working tree so `//go:embed dist/*` in `internal/web/handler.go` succeeds).
  - Reuses `miaomiaowu/node_modules` via symlink inside the staged snapshot and runs `npx eslint --no-warn-ignored --max-warnings=0` on staged non-deleted `.ts`/`.tsx`/`.js` files, `npx prettier --check --ignore-unknown` on staged non-deleted files inside `miaomiaowu/`, TypeScript project checks (`npx tsc --noEmit -p tsconfig.app.json` and `npx tsc --noEmit -p tsconfig.node.json`), and `npx knip` whenever frontend files are staged (including staged deletions).
- `.githooks/post-commit`: Does **not** trigger releases automatically; prints a reminder to run `bash scripts/release.sh` manually if a commit message contains `[release]`.

## Important Build Order Requirement

`internal/web/handler.go` embeds `internal/web/dist` at compile time via `//go:embed dist/*`. Because `internal/web/dist` is excluded by `.gitignore`, **you must run the frontend build (`npm run build` in `miaomiaowu/`) before running `go vet`, `go test`, or `go build`** on a fresh checkout.

## Frontend Verification (`miaomiaowu/`)

`npm` with `miaomiaowu/package-lock.json` is the sole supported frontend package manager and lockfile. Do not use or commit `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, or `bun.lockb`.

The shared reusable workflow `.github/workflows/_verify.yml` (called by `.github/workflows/ci.yml`, `.github/workflows/build.yml`, and `.github/workflows/docker-ghcr.yml`) enforces all frontend and Go quality checks as blocking gates. Run these commands from the `miaomiaowu/` directory to match `.github/workflows/_verify.yml`:

```bash
cd miaomiaowu
npm ci
npm run lint
npm run format:check
npm run knip
npm test
npm run build
```

- `npm run lint` runs `eslint . --max-warnings=0` and fails on any ESLint error or warning.
- Auto-format frontend files with `npm run format`.
- `npm test` runs `vitest run` for the frontend unit tests.
- `npm run build` runs TypeScript compilation (`tsc -b`), bundles the Vite app into `../internal/web/dist`, and injects site config.
- To verify repository hygiene, single-lockfile compliance, shell scripts, repository slug consistency, and GitHub Actions workflows locally (matching `.github/workflows/repo-hygiene.yml`), run from the repository root:

```bash
bash scripts/check-no-binaries.sh
git ls-files --error-unmatch miaomiaowu/package-lock.json >/dev/null && ! git ls-files | grep -Eq '(^|/)(pnpm-lock\.yaml|yarn\.lock|bun\.lock|bun\.lockb)$'
bash scripts/check-shell-scripts.sh
bash scripts/check-repo-slug.sh
bash scripts/check-workflows.sh
```

## Go Verification (repository root)

After `npm run build` has populated `internal/web/dist`, run these commands from the repository root:

```bash
# Verify module integrity
go mod verify

# Check Go formatting (must return empty output; auto-format with `gofmt -w .`)
gofmt -l .

# Run golangci-lint static analysis (uses .golangci.yml with all 12 pure-Go sing-box 1.14 build tags;
# enforces errcheck, govet, ineffassign, staticcheck, unused, rowserrcheck, sqlclosecheck,
# bodyclose, errorlint, scoped gosec, and nolintlint)
# Install pinned version if missing: go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.16.0
golangci-lint config verify
golangci-lint run ./...

# Run static analysis, tests, and build (with required sing-box 1.14 build tags)
go vet -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" ./...
go test -race -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" ./...
go build -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" ./cmd/server
```

## Static Cross-Compilation (Release Parity)

To build static binaries matching `.github/workflows/build.yml` and `Dockerfile`:

```bash
# Linux amd64
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" -trimpath -ldflags="-s -w" -o build/mmw-linux-amd64 ./cmd/server

# Linux arm64
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" -trimpath -ldflags="-s -w" -o build/mmw-linux-arm64 ./cmd/server

# Windows amd64
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" -trimpath -ldflags="-s -w" -o build/mmw-windows-amd64.exe ./cmd/server
```

You can also run `bash build.sh` (Linux/macOS) or `build.bat` (Windows) from the repository root to build the frontend and all three static binaries together with identical release flags (`CGO_ENABLED=0`, the 12 pure-Go sing-box 1.14 tags, `-trimpath`, `./cmd/server`). Note that both scripts run `npm install` only when `miaomiaowu/node_modules` is missing; run `npm ci` in `miaomiaowu/` when verifying exact lockfile parity.

## Docker Build & Smoke Test

`.github/workflows/ci.yml` runs a read-only `docker-validate` job on pull requests and pushes to `main` that builds `Dockerfile` for `linux/amd64` and executes `test-docker-embed.sh`. Run the same verification locally:

```bash
docker build -t pandahouse-test:latest .
bash test-docker-embed.sh pandahouse-test:latest
```

`test-docker-embed.sh` verifies container startup, `/app/data/rule_templates` template files (`*.json` / `*.yaml`), and HTTP healthchecks on both the default `PORT` (`8080`) and a custom `PORT` (`18080`). Passing no arguments builds `Dockerfile` locally before running the smoke tests.

## Manual Release Workflow & Release Channels

GitHub Releases are published exclusively by `.github/workflows/build.yml`:

- **Stable channel (`v*` tags)**: Pushing a stable semver tag (`^v[0-9]+\.[0-9]+\.[0-9]+(\+[0-9A-Za-z.-]+)?$`) publishes a non-prerelease GitHub Release marked as `latest` (`/releases/latest`) with `checksums.txt` and build provenance attestations. Prerelease `v*` tags (such as `v0.11.0-rc.1`) are published with `prerelease: true` and `make_latest: false`, matching `.github/workflows/docker-ghcr.yml`'s `flavor: latest=auto`.
- **Rolling channel (`main` branch)**: Pushes to `main` update the `latest-main` tag and publish a GitHub **prerelease** (`prerelease: true`, `make_latest: false`) so `/releases/latest` always remains on the latest verified `v*` release.
- **In-app updater channel selection**: Controlled by `MMW_UPDATE_CHANNEL` (`stable` by default, querying `/releases/latest`; set `MMW_UPDATE_CHANNEL=rolling` to opt into `/releases/tags/latest-main`). Both channels enforce mandatory `checksums.txt` SHA-256 verification.
- **Container images (`.github/workflows/docker-ghcr.yml`)**: Publishes multi-arch GHCR images with signed build provenance attestations (`actions/attest-build-provenance`, verifiable via `gh attestation verify`); `:latest` is updated only on stable semver `v*` tags, while manual `workflow_dispatch` runs on `main` publish only `:main` and `:sha-<short>`.

To cut a new versioned release manually (after ensuring all verification checks pass on `main`):

```bash
# Default patch bump (or pass minor / major / explicit semver)
bash scripts/release.sh
# bash scripts/release.sh minor
```

`scripts/release.sh` enforces that `HEAD` is on `main` (rejecting detached `HEAD` and feature branches) and that both the Git index and tracked working tree are clean (`git diff --cached --quiet` and `git diff --quiet`). It then validates the `<summary>更新日志</summary>` marker in `README.md`, bumps and syncs version files (including `DEFAULT_VERSION` in `install.sh` and `quick-install.sh`), updates the changelog, stages only the release files, creates a commit with `.githooks/pre-commit` active, tags `v<version>`, and pushes `main` and the tag so `.github/workflows/build.yml` builds and publishes the GitHub Release.

When modifying any tracked shell script (all `*.sh` files plus scripts with `#!/bin/sh`, `#!/bin/bash`, or `#!/usr/bin/env bash` shebangs such as `.githooks/*` and `docker-entrypoint.sh`) or any `.github/workflows/*.yml` file, run the unified guardrails (matching `.github/workflows/repo-hygiene.yml` and `.githooks/pre-commit`):

```bash
bash scripts/check-shell-scripts.sh
bash scripts/check-repo-slug.sh
bash scripts/check-workflows.sh
```

Install `shellcheck` and pinned `actionlint` (`v1.7.12`) locally if they are not already available:

```bash
# macOS
brew install shellcheck actionlint

# Debian / Ubuntu
sudo apt-get install shellcheck

# Pinned actionlint via Go (matches CI)
go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.12
```
