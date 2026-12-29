# AGENTS.md

Local development, git hooks, and CI verification guide for `miaomiaowu`.

## Required Toolchain

- **Go**: `1.26` (`go.mod` pins `go 1.26.0` / `toolchain go1.26.10`)
- **Node.js**: `20` (with npm)

## Git Hooks Setup

Install the repository-native git hooks once after cloning:

```bash
bash scripts/install-hooks.sh
```

This sets `git config core.hooksPath .githooks` and ensures `.githooks/*` are executable:

- `.githooks/pre-commit`: Checks staged files only before committing:
  - Runs `scripts/check-no-binaries.sh --staged` to block compiled binaries or oversized files.
  - Runs `gofmt -l` on staged `.go` files and `go vet` on affected Go packages (creating a temporary `internal/web/dist/.pre-commit-placeholder` if `internal/web/dist` is empty/missing so `//go:embed dist/*` in `internal/web/handler.go` succeeds, then cleaning it up on exit).
  - Runs `npx eslint` on staged `.ts`/`.tsx` files and `npx prettier --check` on staged files inside `miaomiaowu/`.
- `.githooks/post-commit`: Does **not** trigger releases automatically; prints a reminder to run `bash scripts/release.sh` manually if a commit message contains `[release]`.

## Important Build Order Requirement

`internal/web/handler.go` embeds `internal/web/dist` at compile time via `//go:embed dist/*`. Because `internal/web/dist` is excluded by `.gitignore`, **you must run the frontend build (`npm run build` in `miaomiaowu/`) before running `go vet`, `go test`, or `go build`** on a fresh checkout.

## Frontend Verification (`miaomiaowu/`)

The shared reusable workflow `.github/workflows/_verify.yml` (called by `.github/workflows/ci.yml`, `.github/workflows/build.yml`, and `.github/workflows/docker-ghcr.yml`) enforces all frontend and Go quality checks as blocking gates. Run these commands from the `miaomiaowu/` directory to match `.github/workflows/_verify.yml`:

```bash
cd miaomiaowu
npm ci
npm run lint
npm run format:check
npm run knip
npm run build
```

- Auto-format frontend files with `npm run format`.
- `npm run build` runs TypeScript compilation (`tsc -b`), bundles the Vite app into `../internal/web/dist`, and injects site config.

## Go Verification (repository root)

After `npm run build` has populated `internal/web/dist`, run these commands from the repository root:

```bash
# Verify module integrity
go mod verify

# Check Go formatting (must return empty output; auto-format with `gofmt -w .`)
gofmt -l .

# Run static analysis, tests, and build
go vet ./...
go test -race ./...
go build ./cmd/server
```

## Static Cross-Compilation (Release Parity)

To build static binaries matching `.github/workflows/build.yml` and `Dockerfile`:

```bash
# Linux amd64
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o build/mmw-linux-amd64 ./cmd/server

# Linux arm64
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o build/mmw-linux-arm64 ./cmd/server

# Windows amd64
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o build/mmw-windows-amd64.exe ./cmd/server
```

You can also run `bash build.sh` from the repository root to build the frontend and all three static binaries together (note that `build.sh` runs `npm install` only when `miaomiaowu/node_modules` is missing; run `npm ci` in `miaomiaowu/` when verifying exact lockfile parity).

## Manual Release Workflow & Release Channels

GitHub Releases are published exclusively by `.github/workflows/build.yml`:

- **Stable channel (`v*` tags)**: Pushing a `v*` tag publishes a non-prerelease GitHub Release marked as `latest` (`/releases/latest`) with `checksums.txt` and build provenance attestations.
- **Rolling channel (`main` branch)**: Pushes to `main` update the `latest-main` tag and publish a GitHub **prerelease** (`prerelease: true`, `make_latest: false`) so `/releases/latest` always remains on the latest verified `v*` release.
- **In-app updater channel selection**: Controlled by `MMW_UPDATE_CHANNEL` (`stable` by default, querying `/releases/latest`; set `MMW_UPDATE_CHANNEL=rolling` to opt into `/releases/tags/latest-main`). Both channels enforce mandatory `checksums.txt` SHA-256 verification.

To cut a new versioned release manually (after ensuring all verification checks pass on `main`):

```bash
# Default patch bump (or pass minor / major / explicit semver)
bash scripts/release.sh
# bash scripts/release.sh minor
```

`scripts/release.sh` validates the `<summary>更新日志</summary>` marker in `README.md`, bumps and syncs version files, updates the changelog, stages only the release files, creates a commit with `.githooks/pre-commit` active, tags `v<version>`, and pushes `main` and the tag so `.github/workflows/build.yml` builds and publishes the GitHub Release.

When modifying shell scripts (`scripts/release.sh`, `.githooks/*`, `install.sh`, `quick-install.sh`), also run shell syntax checks:

```bash
bash -n scripts/release.sh .githooks/post-commit install.sh quick-install.sh
```
