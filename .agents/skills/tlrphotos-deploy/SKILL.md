---
name: tlrphotos-deploy
description: >
  TLRphotos 生产部署、重启与线上验证。当用户要求部署上线、发布前端构建、重启后端服务、
  检查线上健康状态或回滚时使用。覆盖前端 dist 发布、后端构建与 systemd 重启、健康检查与
  冒烟命令、常见故障排查，以及人机验证临时开关的部署注意事项。
---

# TLRphotos 部署与验证

## 0. 部署拓扑

- 前端：nginx 直接服务 `/opt/tlr-photos-ui/TLRphotos-UI/dist`，`npm run build` 即发布
- 后端：systemd 服务 `tlrphotos-backend`，工作目录 `backend/`，执行 `node --expose-gc dist/server.js`，仅监听 `127.0.0.1:3001`
- 反向代理：nginx 将 `/api/`、`/uploads/`、`/articles/` 转发到后端
- 域名：`tlrphotos.com` / `admin.tlrphotos.com`

## 1. 前端发布

```bash
cd /opt/tlr-photos-ui/TLRphotos-UI
npm run build
```

- 产物 `dist/` 由 nginx 立即服务，无需重启 nginx。
- 构建期环境变量来自 `.env.local`（已被 gitignore），修改后必须重新构建才生效。
- 验证：`curl -s https://tlrphotos.com/ | grep -o 'assets/index-[^"]*\.js'` 确认 bundle 已更新。

## 2. 后端发布

```bash
cd /opt/tlr-photos-ui/TLRphotos-UI/backend
npm run build
sudo systemctl restart tlrphotos-backend
systemctl is-active tlrphotos-backend
```

- 运行期环境变量位于 `backend/.env`，由 dotenv 在启动时加载，**修改后必须重启**。
- 运行时不安装前端工具链、不开放开发端口。
- 查看日志：`journalctl -u tlrphotos-backend -n 100 --no-pager`

## 3. 健康检查与冒烟

```bash
curl -s https://tlrphotos.com/api/health
curl -s https://tlrphotos.com/api/config/public
curl -s https://tlrphotos.com/api/photos?page=1&page_size=1
curl -s -o /dev/null -w '%{http_code}\n' https://tlrphotos.com/
```

按变更范围补充：

- 认证：`POST /api/auth/login`（错误密码应返回 `AUTH_FAILED`）
- 邮箱验证码：`POST /api/auth/email/code/send`
- 管理端：`POST /api/admin/login`
- 规则文件：`curl -sI https://tlrphotos.com/rule-files/upload-rules.pdf`

## 4. 人机验证开关（V4.16.2 起临时撤销）

- 后端关闭：`backend/.env` 中 `HUMAN_VERIFICATION_ENABLED=off` → 重启后端
- 前端关闭：根 `.env.local` 中 `VITE_HUMAN_VERIFICATION_ENABLED=false` → 重新 `npm run build`
- 恢复：后端改 `on`（或删除变量）并重启；前端删除 `.env.local`（或改 `true`）并重新构建
- 两端必须同步，否则会出现“前端隐藏挑战但后端强制校验”导致登录/上传被拦截
- 状态确认：`GET /api/config/public` 的 `human_verification_enabled` 字段

## 5. 回滚

- 代码回滚：`git revert <commit>` 或 `git checkout <上一个提交> -- <文件>`，重新构建并按上述流程发布（禁止 force push）
- 后端回滚：切回旧提交 → `npm run build` → 重启服务
- 前端回滚：切回旧提交 → `npm run build`
- 数据库：`backend/data/backups/` 下每日 `VACUUM INTO` 快照，恢复前先停服务并备份当前库

## 6. 常见故障

| 现象 | 排查 |
|---|---|
| 前端 404 / 旧页面 | `dist/` 是否构建、nginx root 是否指向 dist、浏览器缓存 |
| `/api` 502 | `systemctl status tlrphotos-backend`、端口 3001、后端日志 |
| 上传失败 | OSS 密钥、`/api/photos/upload` nginx 超时、后端并发闸门 |
| 图片 404 | `/uploads/` 代理、`UPLOADS_DIR`、文件权限 |
| 登录卡住 | 人机验证开关是否两端一致、Turnstile 网络可达性 |
