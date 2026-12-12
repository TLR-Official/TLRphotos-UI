# 项目交接摘要（Trae → Codex）

> 生成日期：2026-12-12
> 用途：替代无法导入 Codex 的 Trae 会话历史。接手任务时先读本文件，再读根目录 `AGENTS.md`。

## 1. 一句话状态

TLRphotos 平台在线运行正常，当前版本 **V4.16.4-beta**，前端 `dist` 由 nginx 直接服务，
后端 systemd 服务 `tlrphotos-backend` 正常；**Cloudflare 人机验证处于临时撤销状态（恢复时间待定）**；
本次已完成 Trae → Codex 的规则、文档、技能迁移。

## 2. 最近完成的工作（倒序）

| 版本 | 内容 |
|---|---|
| V4.16.4-beta | Trae → Codex 迁移：新增 `AGENTS.md`、`.agents/skills/`、`docs/codex/`；`.trae/rules|specs|documents` 迁至 `docs/`；更新全部路径引用 |
| V4.16.3-beta | 发布最新传图规则 PDF（`/rule-files/upload-rules.pdf`），修复后台误配的不可访问链接 |
| V4.16.2-beta | 临时撤销全站 Cloudflare Turnstile：后端 `HUMAN_VERIFICATION_ENABLED=off`，前端构建期开关关闭 |
| V4.16.1-beta | 头像上传持久化修复：增量更新资料、统一 `UPLOADS_DIR`、前端 `resolveAvatarUrl` |
| V4.16.0-beta | 精品图机制：审核端设置/取消、首页优先展示、无精品图回退热度最高 |
| V4.15.0-beta | 站长 Q1–Q16 落地：新闻统一署名、旧照片标签、站点内容后台、未过审 30 天清理、水印写回原图 |

## 3. 生产环境现状

- 前端：`/opt/tlr-photos-ui/TLRphotos-UI/dist`（nginx root），最近构建产物 `index-BheslB5z.js`
- 后端：`tlrphotos-backend.service`，工作目录 `backend/`，`node --expose-gc dist/server.js`，端口 3001
- 数据库：`backend/data/database.db`，每日 03:30 `tlrphotos-backup.timer` 自动备份
- 人机验证：后端 `backend/.env` 的 `HUMAN_VERIFICATION_ENABLED=off`；前端根 `.env.local` 的 `VITE_HUMAN_VERIFICATION_ENABLED=false`
- 公开配置：`GET /api/config/public` 返回 `human_verification_enabled: false`
- 规则文件：`/rule-files/upload-rules.pdf`（2026-12 版，734,489 B）、`/rule-files/site-rules.pdf`
- 服务器 Node：systemd 固定 `fnm exec --using 24.22.1`

## 4. 待办 / 后续事项

1. **恢复人机验证**（用户说时间待定）：后端改 `on` 并重启；前端删除 `.env.local` 或改 `true` 后重新构建。
2. Codex 落地验证：安装 Codex CLI、复制 `docs/codex/AGENTS.global.md` 与 `config.toml.example`、配置 Lark MCP。
3. V4.9.0 的高并发压测按用户指令暂缓，容量结论仍为估算（见 `docs/plans/高并发容量评估与应急预案.md`）。
4. 后续新增规则写入 `docs/rules/`，`AGENTS.md` 只保留索引与摘要（32 KiB 上限）。

## 5. 关键约定（易错）

- 版本变更必须同步四处：`package.json`、`package-lock.json`（两处）、`.ai/context.md` Changelog、
  `docs/rules/版本管理规则.md`（当前版本 + 历史表）。
- 提交信息：`[类型] 描述 | VX.Y.Z | YYYY-MM-DD HH:mm`；只 add 本次相关文件；禁止 force push。
- 改接口前读 `backend/docs/api.md`，改后必须同步。
- 原图只走 OSS 预签名，禁止落服务器磁盘；前端不在服务器跑 dev server。
- `.ai/context.md` 超过 160 KB，只读顶部最近 20–30 条。

## 6. 迁移决策记录

- 迁移范围：全部（项目配置 + 全局偏好/技能 + 会话摘要 + 文档目录重构）。
- Codex 使用方式：Codex 运行在用户**本地电脑**，通过 SSH / Remote-SSH 连接服务器上的仓库；
  全局配置（`~/.codex`、`~/.agents`）放本地，服务器不安装 Codex CLI（已卸载并验证）。
- Trae 专属能力：尽量全部找替代（Lark MCP、Chrome DevTools MCP、内置 `$imagegen`、Python Office 库、`gh` CLI 等），
  对照表见 `docs/codex/README.md`。
- 无法迁移：Trae 聊天历史、市场插件、平台内置工具；以本摘要与 `.ai/context.md` 替代。
