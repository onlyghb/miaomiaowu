# Panda's House — 推送自己的定制版本，并持续同步作者更新

推荐在 GitHub **Fork Panda's House 仓库（`onlyghb/pandahouse`）**，然后继续使用现有的本地 clone，不需要重新下载。Fork 让 GitHub 识别上游关系，方便比较和同步；普通独立仓库也能用 Git 的 `upstream` 合并。

建议让你自己的 `main` 保存定制版本；平时开发可从 `main` 新建功能分支，通过 PR 合并回来。上游更新通过 merge 引入，保留双方历史。[GitHub 官方 Fork 同步说明](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork)

## 1. 首次推送

先在 GitHub 打开作者仓库，点击 **Fork**，创建 `你的用户名/pandahouse`。下方命令假定你仍在现有 clone 中，当前 `origin` 指向作者，分支为 `main`。

```bash
# 原作者仓库改叫 upstream，自己的仓库叫 origin
git remote rename origin upstream
git remote add origin https://github.com/YOUR_GITHUB_NAME/pandahouse.git
git remote -v

# 提交本次定制；环境文件和运行数据无需加入 Git
git add .gitignore .dockerignore README.md \
  .env.cloudflare.example docker-compose.cloudflare.yml \
  docs/cloudflare-tunnel.md docs/fork-and-sync.md \
  miaomiaowu/src/routes/nodes.index.tsx \
  miaomiaowu/src/components/node-qr-code-dialog.tsx
git commit -m "Add node QR codes and Cloudflare Tunnel deployment"

# Fork 创建时可能比本地 clone 更新，先合并它的 main
git fetch origin
git merge origin/main
git push -u origin main
```

将 `YOUR_GITHUB_NAME` 替换成你的 GitHub 用户名。HTTPS 推送使用 GitHub 的令牌或凭据管理器认证，不是账户密码；若你已配置 SSH，也可以使用 `git@github.com:YOUR_GITHUB_NAME/pandahouse.git`。

如果 origin/main 的合并产生冲突，按下一节解决后再推送。以上设置只做一次：已有 `upstream` 时不要再次 rename；可以用 `git remote set-url origin ...` 修改自己的目标地址。

## 2. 后续手动同步（无需 GitHub Actions）

先提交当前工作，保持工作目录干净：

```bash
git switch main
git pull --ff-only origin main
git fetch upstream
git merge upstream/main
```

没有冲突时，两边提交都会保留。如果有冲突：

```bash
git status
# 编辑冲突文件，删除冲突标记，保留需要的上游和定制代码
git add <已解决的冲突文件>
git merge --continue
```

想取消本次未完成的合并，可以执行 `git merge --abort`。

合并完成后验证、推送：

```bash
cd miaomiaowu
npm ci
npm run build
cd ..
git push origin main
```

后端也有改动时，在具备项目要求的 Go 环境中运行相应 Go 测试或 Docker 构建。推送后按 [Tunnel 部署说明](cloudflare-tunnel.md) 更新 VPS。

不要用 `reset --hard upstream/main` 或强制覆盖同步来更新定制分支，它们可能丢弃自己的提交。GitHub 的 **Sync fork → Update branch** 也可以同步；发生冲突时仍需手工处理。[GitHub 同步说明](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork)

## 3. 镜像构建与上游同步是两件事

已有的 **Docker GHCR** Action（`.github/workflows/docker-ghcr.yml`）仅在推送 `v*` 标签或手动触发 `workflow_dispatch` 时构建并发布你自己的镜像，镜像名由 `${{ github.repository }}` 自动决定，无需修改作者用户名。

**Git 同步代码 → 验证合并 → 构建自己的镜像 → 更新 VPS**，这四步可以分开完成。不要通过应用内“系统更新”更新定制版本，原因见 [部署说明](cloudflare-tunnel.md)。
