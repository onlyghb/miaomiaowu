<p align="center">
  <img src="miaomiaowu/public/images/logo-transparent-1024x1024.png" alt="Panda's House Logo" width="160" />
</p>

# Panda's House (`onlyghb/pandahouse`) — sing-box 1.14+ 代理节点与订阅管理平台

**Panda's House** 是一个轻量级、单二进制、面向 **sing-box 1.14+** 的代理节点与订阅管理平台。内置原生 `sing-box v1.14.12` 核心库进行严格 Schema 校验与订阅组装，搭配现代化的节点工作台、侧滑配置检查器、可视化模板工作室与全局 `Cmd+K` 命令面板。

---

## 架构概览

```text
React + Vite SPA (嵌入 Go 二进制)
        │  REST API / WebSocket
        ▼
Go 单二进制服务 (cmd/server)
  ├── internal/singbox   原生 sing-box v1.14.12 核心校验、规范化与 outbound/endpoint 装配
  ├── internal/handler   节点管理、可视化模板、订阅下发与短链、外部订阅同步、测速与备份
  └── internal/storage   纯 Go SQLite 持久化（全部运行数据集中于 /app/data）
```

- **单二进制零外部依赖**：前端资源经 `//go:embed` 编译进 Go 二进制，无需额外数据库或外部代理核心。
- **原生 sing-box 1.14 校验**：后端直接链接 `github.com/sagernet/sing-box v1.14.12`（启用 `with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared`），在节点导入、编辑、模板保存与订阅渲染时执行严格的 1.14 Schema 校验。
- **多架构容器镜像**：CI 自动发布 `linux/amd64` 与 `linux/arm64` 镜像至 `ghcr.io/onlyghb/pandahouse`。

---

## 支持的 sing-box 1.14+ 协议

| 类型 | 支持协议 | 说明 |
| --- | --- | --- |
| **Outbounds（出站节点）** | `vless`、`vmess`、`trojan`、`shadowsocks`、`hysteria2`、`hysteria`、`tuic`、`anytls`、`snell`、`socks`、`http` | 支持 VLESS REALITY / Vision / uTLS 指纹、Shadowsocks 2022、原生 `snell`，以及 `ws` / `grpc` / `http` / `httpupgrade` 传输层 |
| **Endpoints（端点）** | `wireguard`、`tailscale`、`openconnect`、`openvpn-client`、`openvpn-server` | 按 sing-box 1.14 规范作为顶层 `endpoints` 数组管理与下发，而非旧版 `outbounds` |

---

## 核心特性

- **现代节点工作台（`/nodes`）**：按协议与标签快速筛选、批量导入 sing-box JSON 或分享 URI、外部订阅定时同步、分享 URI 复制与二维码生成。
- **侧滑 sing-box 1.14 检查器**：点击节点即可在侧滑抽屉中以结构化表单或实时 JSON 视图编辑 `outbound` / `endpoint` 配置，支持 TLS、uTLS、REALITY 与传输层参数调整。
- **可视化模板工作室（`/templates`）**：面向 sing-box 1.14 架构的模板编辑器，提供出站分组（`selector` / `urltest`）、端点、路由与规则集、类型化 DNS 服务器及 `http_clients` 可视化编排，并实时校验零弃用字段。
- **全局命令面板（`Cmd+K` / `Ctrl+K`）**：随时唤起全局搜索，快速跳转页面、检索节点或触发常用操作。
- **以 sing-box 1.14+ 为主的多客户端订阅分发**：订阅默认与主打输出原生 sing-box 1.14+ 配置（支持自定义 `.json` 模板与内置规则），同时通过 `?t=auto` 按 User-Agent 自动识别或显式 `?t=` 参数兼容 **Clash / Mihomo**、**Shadowrocket**、**v2rayN / 通用 URI** 以及 Surge / Loon / Quantumult X / Stash 等常见客户端；配套独立用户短链、临时订阅、密码 + TOTP 两步验证 + Passkey（WebAuthn）、登录限流与暴力探测防护、Cloudflare Turnstile、SSRF 白名单、多渠道通知以及 WebDAV / S3 / Google Drive 自动备份。

---

## 界面预览

### 节点工作台（Node Workbench）
![Node Workbench](screenshots/node_workbench.png)

### 侧滑 sing-box 1.14 配置检查器（Slide-over Inspector）
![Slide-over sing-box 1.14 Inspector](screenshots/node_inspector.png)

### 可视化模板工作室（Visual Template Studio）
![Visual Template Studio](screenshots/template_studio.png)

### 全局命令面板（`Cmd+K` Command Palette）
![Command Palette](screenshots/command_palette.png)

---

## 快速开始（Docker）

镜像由 `.github/workflows/docker-ghcr.yml` 在发布 `v*` 版本标签或按需手动触发（`workflow_dispatch`）时构建并发布至 GitHub Container Registry，提供以下标签：

- `ghcr.io/onlyghb/pandahouse:latest`（最新多架构稳定构建）
- `ghcr.io/onlyghb/pandahouse:v<version>` / `ghcr.io/onlyghb/pandahouse:<version>`（`v*` 版本标签构建）
- `ghcr.io/onlyghb/pandahouse:main`（在 `main` 分支按需手动触发时的构建）
- `ghcr.io/onlyghb/pandahouse:sha-<commit>`（固定到具体提交）

### 方式 1：Docker Compose（推荐）

直接使用仓库根目录的 [`docker-compose.yml`](docker-compose.yml)：

```yaml
services:
  miaomiaowu:
    image: ${MMW_IMAGE:-ghcr.io/onlyghb/pandahouse:latest}
    container_name: miaomiaowu
    restart: unless-stopped
    user: root
    environment:
      - PORT=8080

    ports:
      - "8080:8080"

    volumes:
      - ./data:/app/data

    healthcheck:
      test: ["CMD-SHELL", "wget --no-verbose --tries=1 --spider \"http://localhost:$${PORT:-8080}/\""]
      interval: 30s
      timeout: 3s
      start_period: 5s
      retries: 3
```

启动与管理：

```bash
docker compose up -d
docker compose logs -f
```

更新镜像：

```bash
docker compose pull
docker compose up -d
```

### 方式 2：Docker CLI

```bash
docker run -d \
  --user root \
  --name miaomiaowu \
  --restart unless-stopped \
  -p 8080:8080 \
  -v "$(pwd)/data:/app/data" \
  ghcr.io/onlyghb/pandahouse:latest
```

启动后访问 `http://<服务器IP>:8080` 完成管理员账号初始化。

### 方式 3：Cloudflare Tunnel 零端口暴露部署

如需在不开放 VPS 任何入站端口的前提下通过自有域名访问面板与订阅链接，请使用 [`docker-compose.cloudflare.yml`](docker-compose.cloudflare.yml) 并参考 [Cloudflare Tunnel 部署指南](docs/cloudflare-tunnel.md)。

---

## 数据持久化

所有运行时持久化数据均保存在单一挂载卷中：

| 容器路径 | 说明 |
| --- | --- |
| `/app/data` | SQLite 数据库（`traffic.db`）、订阅文件（`subscribes/`）、自定义 sing-box 1.14 规则模板（`rule_templates/`）、系统日志（`logs/`）、自动备份加密密钥（`backup_secret.key`）及面板上传资源 |

> 迁移或备份时，请完整保留宿主机的 `./data` 目录，以确保数据库、订阅文件、规则模板与自动备份凭据密钥均可完整恢复。旧版本若存在根目录 `subscribes/` 或 `rule_templates/`，启动时会自动安全迁移至 `/app/data/` 且不覆盖已有文件。

---

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | HTTP 服务监听端口 |
| `HOST`（或 `BIND_HOST`） | 空 | 监听地址；显式设置后优先生效，不再受「仅本机访问」开关影响 |
| `FORCE_PUBLIC_ACCESS` | 空 | 设为 `1` 时强制恢复公网监听（仅非 Docker 环境生效，用于误开「仅本机访问」后的恢复） |
| `ALLOWED_ORIGINS`（或 `FRONTEND_ORIGIN`） | `*` | CORS 允许的来源列表，多个来源以逗号分隔 |
| `MMW_UPDATE_CHANNEL` | `stable` | 应用内更新通道：默认 `stable`（跟踪 `v*` 正式版），设为 `rolling` 可跟踪 `main` 滚动预发布 |
| `MMW_UPDATE_REPO` | `onlyghb/pandahouse` | 应用内检查更新使用的 GitHub 仓库 |
| `MMW_UPDATE_PROXY` | 空 | 应用内检查更新与下载发布包时使用的可选代理地址 |

---

## 非目标与不支持范围（Out of Scope / Non-Goals）

为保持架构聚焦与 sing-box 1.14+ 长期可维护性，本项目**明确不支持**以下特性：

- **旧版 Clash 模板与覆写体系**：节点存储与规则模板均以原生 sing-box 1.14+ Schema 为唯一事实来源，不再维护独立的 Clash YAML 模板编辑器、V2/V3 规则组生成器或 JS 覆写脚本（多客户端订阅按需从 sing-box 节点实时转换下发）。
- **已弃用的 sing-box 旧版 Schema**：不再兼容 sing-box 1.14 已移除或弃用的字段与写法（例如规则集 `download_detour`、将 WireGuard 作为 `outbound` 而非 `endpoint` 等）。
- **第三方服务器探针集成**：不再支持 Nezha、DStatus、Komari 等服务器监控探针数据源及流量聚合面板。

---

## 从源码构建

需要 **Go 1.26+** 与 **Node.js 20+**（使用 `npm`）：

```bash
# 1. 构建前端（产物输出至 internal/web/dist，供 Go 二进制嵌入）
cd miaomiaowu
npm ci
npm run build
cd ..

# 2. 使用必需的 sing-box 1.14 build tags 编译服务端
go build -tags "with_gvisor,with_quic,with_wireguard,with_utls,with_tailscale,with_clash_api,with_acme,with_dhcp,with_openconnect,with_openvpn,with_v2ray_api,with_cloudflared" -o mmw ./cmd/server
```

---

## 反馈与许可

- 问题反馈与功能建议：[GitHub Issues](https://github.com/onlyghb/pandahouse/issues)
- 开源协议：MIT License
- 免责声明：本程序仅供学习与合法网络管理使用，使用本程序请遵守当地法律法规。
