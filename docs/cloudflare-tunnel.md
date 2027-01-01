# Panda's House — Docker Compose + Cloudflare Tunnel 零端口暴露部署

此配置通过 Cloudflare Tunnel 暴露 **Panda's House**（仓库 `onlyghb/pandahouse`，默认拉取 `ghcr.io/onlyghb/pandahouse:latest`，支持通过 `MMW_IMAGE` 覆盖镜像），无需在 VPS 上映射任何入站端口。访问路径为：

```text
浏览器 / sing-box 客户端 → https://mmw.example.com → Cloudflare Tunnel
                        → cloudflared → http://miaomiaowu:8080
```

`docker-compose.cloudflare.yml` 没有 `ports` 映射，也不使用宿主机网络。`expose: 8080` 只标记容器服务端口，不发布到 VPS。这里转发的是面板及 HTTP 订阅链接；代理节点的流量仍按节点本身的配置连接。

## 1. 准备 Cloudflare Tunnel

需要 Docker Engine、Docker Compose 插件、Cloudflare 账户和已接入 Cloudflare 的域名。

1. 在 Cloudflare 控制台进入 **Networking → Tunnels**，创建一个使用 `cloudflared` 的 Tunnel。旧版 Zero Trust 界面入口可能显示为 **Networks → Tunnels**。
2. 在安装连接器的说明中选择 Docker，取出命令里 `--token` 后面的值。Compose 会启动连接器，不需要额外运行控制台提供的 `docker run` 命令。
3. 为该 Tunnel 添加 **Published application** 路由（旧界面称 Public Hostname）。例如域名 `mmw.example.com`，**Service URL 填 `http://miaomiaowu:8080`**；如果界面拆分类型和地址，选择 HTTP，地址填 `miaomiaowu:8080`。

`miaomiaowu` 是 Compose 的服务名。这里的 `localhost` 会指向 cloudflared 容器，不能用 `http://localhost:8080`。

服务器需要允许 Tunnel 访问 Cloudflare 的出站 `7844` 端口（QUIC 使用 UDP，HTTP/2 使用 TCP），以及正常的 DNS 与镜像拉取。面板不需要开放 VPS 的入站 `8080`、`80` 或 `443` 端口。[Cloudflare 官方部署说明](https://developers.cloudflare.com/tunnel/get-started/)

## 2. 填写环境文件并启动

在 VPS 上克隆仓库或准备包含 `docker-compose.cloudflare.yml` 与 `.env.cloudflare.example` 的目录：

```bash
cp .env.cloudflare.example .env.cloudflare
chmod 600 .env.cloudflare
```

编辑 `.env.cloudflare`，填写真实 Tunnel token：

```dotenv
CLOUDFLARE_TUNNEL_TOKEN=这里替换为你的TunnelToken
```

此文件已加入 `.gitignore`，并从 Docker 构建上下文排除。Token 通过官方支持的 `TUNNEL_TOKEN` 环境变量传给 cloudflared。[Cloudflare 参数说明](https://developers.cloudflare.com/tunnel/reference/run-parameters/)

```bash
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml config --quiet
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml up -d
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml ps
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml logs --tail=100 cloudflared
```

启动后访问 `https://mmw.example.com`，按页面完成初次初始化。cloudflared 会在应用健康检查通过后启动。

**每次都显式指定 `-f docker-compose.cloudflare.yml`。** 默认的 `docker-compose.yml` 会映射宿主机端口；不要将它作为基础文件与此配置叠加。

节点分享二维码入口位于节点工作台（`/nodes`）操作栏中，可直接基于已保存的 sing-box 节点配置生成分享 URI 与二维码，供代理客户端扫码导入。

## 3. 数据与更新

运行数据集中存放在仓库根目录的 `data/` 下：

| 宿主机路径 | 容器路径 | 内容 |
| --- | --- | --- |
| `./data` | `/app/data` | SQLite 数据库（`traffic.db`）、订阅文件（`subscribes/`）、自定义 sing-box 1.14 规则模板（`rule_templates/`）、系统日志、备份密钥及应用数据 |

容器重建会保留该目录。若从默认 Compose 配置迁移，先停止旧服务并备份，再直接复用原来的 `./data` 目录即可。两份配置默认使用不同的 Compose 项目名，启动新配置不会自动停止旧配置。

更新应用与 Tunnel 镜像：

```bash
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml pull
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml up -d
```

备份时可先停应用，以便复制完整的 SQLite 数据文件：

```bash
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml stop miaomiaowu
tar -czf "../mmw-data-$(date +%Y%m%d-%H%M%S).tar.gz" data
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml start miaomiaowu
```

备份文件包含运行数据，应放到仓库外或你自己的备份存储中。

**容器部署建议通过镜像更新。** 应用内“系统更新”下载的二进制会存放在 `/app/data/server`，容器入口脚本会优先运行该文件。若希望完全由容器镜像版本控制，可在停止应用后移除或备份宿主机 `data/server`，再重启容器；数据库无需删除。

## 4. 覆盖默认镜像（`MMW_IMAGE`，可选）

仓库 `.github/workflows/docker-ghcr.yml` 会为 `onlyghb/pandahouse` 自动发布多架构镜像（`linux/amd64`、`linux/arm64`），支持 `:latest`、`:main` 与 `sha-<commit>` 标签。

如需固定版本标签或使用你自己的 GHCR 镜像，可在 `.env.cloudflare` 中设置 `MMW_IMAGE`（用户名和仓库名需小写）：

```dotenv
MMW_IMAGE=ghcr.io/onlyghb/pandahouse:main
# 或固定到具体提交：
# MMW_IMAGE=ghcr.io/onlyghb/pandahouse:sha-xxxxxxx
```

然后拉取并重启：

```bash
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml pull miaomiaowu
docker compose --env-file .env.cloudflare -f docker-compose.cloudflare.yml up -d
```

首次推送的自建 GHCR package 默认私有，可在 GitHub Packages 中设为 Public；若保持私有，需要在 VPS 上先登录 GHCR。

## 5. 排查访问问题

- Tunnel 未连接：检查 token 与 cloudflared 日志、出站网络，以及 Cloudflare 中连接器状态。
- Cloudflare 返回 502：检查应用健康状态，Service URL 应为 `http://miaomiaowu:8080`，不是 HTTPS 或 localhost。
- 开启 Cloudflare Access 后订阅客户端无法刷新：交互式网页登录会拦住普通订阅客户端。为订阅入口设计客户端可用的访问策略，或继续使用应用自身的认证与订阅 token。
- 镜像更新后版本未变化：检查 `data/server` 中是否留有应用内更新下载的旧二进制文件。
