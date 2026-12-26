# AGENTS.md — TLRphotos 项目工作指南

本文件是 Codex 在本仓库工作的最高优先级指令。任何任务开始前先读本文件；
涉及接口、版本、发版时必须继续阅读指定的规则原文。

## 1. 项目概况

- 定位：航空 / 铁路 / 汽车摄影作品展示与管理平台（TLRphotos）
- 前端：React 19 + TypeScript + Vite + TailwindCSS，代码在仓库根目录 `src/`
- 后端：Node.js + Express + SQLite（`sqlite3` + `sqlite`），代码在 `backend/`
- 生产：nginx 直接服务 `dist/`（仓库根构建产物）；后端 systemd 服务 `tlrphotos-backend`，监听 `127.0.0.1:3001`
- 域名：主站 `tlrphotos.com`、管理端 `admin.tlrphotos.com`
- 图片：原图走阿里云 OSS 预签名直传，不落服务器磁盘；缩略图/预览图为 WebP

## 2. 目录导览

| 路径 | 说明 |
|---|---|
| `src/features/` | 用户端页面（首页、画廊、详情、上传、论坛、个人中心等） |
| `src/admin/` | 管理后台（审核、用户、封禁、申诉、新闻、站点内容等） |
| `src/shared/`、`src/api/` | 共享组件/上下文与接口封装 |
| `backend/src/routes/` | 全部 HTTP 路由（用户端 + 管理端） |
| `backend/src/services/` | 业务服务（认证、图片、OSS、清理、验证等） |
| `backend/docs/api.md` | **API 契约唯一事实来源**，改接口前必读、改后必须同步 |
| `docs/rules/` | 规则原文（强制项目规范、**开发部署工作流**、版本管理规则、提交格式） |
| `docs/specs/` | 需求规格（spec / plan / tasks / checklist） |
| `docs/plans/` | 方案、PRD、运维与应急文档 |
| `.ai/context.md` | 项目上下文与完整 Changelog（体积极大，只读顶部） |
| `public/rule-files/` | 传图规则 / 网站规则 PDF（构建后随 dist 发布） |

## 3. 强制红线（不可违反）

1. 彻底废弃 NocoBase：禁止引入任何低代码 / Headless CMS / GUI 数据库工具。
2. 禁止在服务器安装前端工具链、运行 Vite dev server 或开放前端开发端口；前端开发在本地完成。
3. 禁止猜测 API：写前端请求前必须先读 `backend/docs/api.md`；未定义则先改后端并同步文档。
4. 禁止引入额外安全组件（SafeLine / ModSecurity / 独立 WAF 容器）。
5. 禁止原图本地存储：原图必须走 OSS 预签名 URL。
6. 后端必须纯代码实现，`backend/` 目录代码是模型、路由、权限的唯一事实来源。
7. 安全：管理后台经 Cloudflare Zero Trust / Access 保护；缩略图存服务器独立数据盘。
8. 配置注入：所有环境变量走 `.env`，禁止硬编码敏感信息。
9. 禁止提交 `.env`、`*.key`、`*.db`、`node_modules/`、`dist/`、`uploads/`、`articles/`。

## 4. 常用命令

前端（仓库根）：

```bash
npm run dev      # 本地开发
npm run build    # tsc -b && vite build（产物 dist/）
npm test         # vitest（vitest.fe.config.ts）
npm run lint     # oxlint
```

后端（`backend/`）：

```bash
npm run dev              # ts-node-dev 热重载
npm run build            # tsc → dist/
npm test                 # vitest 全量
npm run test:unit        # 单元测试
npm run test:integration # 集成测试
npx ts-node scripts/backup-db.ts   # 手工数据库一致性备份（VACUUM INTO）
```

部署与验证：

```bash
npm run build                                        # 前端：构建即发布（nginx 服务 dist）
cd backend && npm run build                          # 后端构建
sudo systemctl restart tlrphotos-backend             # 重启后端
curl -s https://tlrphotos.com/api/health             # 健康检查
```

提交与推送（每次变更完成且校验通过后）：

```bash
git add <仅本次相关文件>
git commit -m "[类型] 简要描述 | VX.Y.Z | YYYY-MM-DD HH:mm"
git push origin main
```

## 5. 版本管理（每次变更必须执行）

完整规则见 `docs/rules/版本管理规则.md`，执行要点：

1. **评估版本**：新增功能 / 新增接口 / 数据库新增字段 → MINOR；Bug 修复、性能优化、重构、配置、文档 → PATCH；破坏性变更 → MAJOR；当前处于预发布期，版本号保留 `-beta`。
2. **同步 4 处**（缺一不可）：
   - `package.json` 的 `version`
   - `package-lock.json` 顶部两处 `version`
   - `.ai/context.md` 的 `## Changelog` 顶部（`[release]` + 本次变更条目）
   - `docs/rules/版本管理规则.md` 的「当前版本」与「版本历史记录」表
3. **提交前校验**：前端 `npm run lint && npm test && npm run build`；后端 `npm run build && npm test`。任一失败禁止推送。
4. **提交信息格式**：`[类型] 简要描述 | VX.Y.Z | YYYY-MM-DD HH:mm`，类型仅限 `feat` / `fix` / `refactor` / `config` / `docs` / `chore` / `release`。
5. 推送后向用户反馈结果；禁止 `--force`。

## 6. Context 同步协议

每次产生实际变更（代码、配置、文档、构建/部署）后，必须在 `.ai/context.md` 的
`## Changelog` 顶部追加一条：

```
| YYYY-MM-DD HH:mm | [类型] 简要描述（≤30字） | 关联文件/模块 |
```

- 时间使用 Asia/Shanghai，精确到分钟。
- `context.md` 已超过 160 KB，**不要全文读取**，只读顶部最近 20–30 条。
- 单次任务多处变更合并为一条记录。

## 7. 协作偏好（用户画像）

- 中文沟通；代码注释与文档使用中文。
- 优先最小改动，避免大范围重写与无关重构。
- UI：白底黑字、无暗色模式；主色深蓝 `blue-700`，辅色浅蓝/浅紫；**禁止** violet/purple。
- 管理后台不显示主站 Header；下载按钮需醒目。
- 功能开发完成后做全流程测试：模块功能正常、配色统一、无样式冲突与逻辑异常。

## 8. 当前运维状态（易踩坑）

- **Cloudflare Turnstile 已临时撤销**（V4.16.2，恢复时间待定）：
  - 后端 `backend/.env`：`HUMAN_VERIFICATION_ENABLED=off`（改回 `on` 并重启即恢复）
  - 前端 `.env.local`：`VITE_HUMAN_VERIFICATION_ENABLED=false`（构建期；删除或改 `true` 后需重新 `npm run build`）
  - 公开接口 `GET /api/config/public` 返回 `human_verification_enabled` 可确认当前状态
- 前后端开关必须同步切换，否则会出现“前端无挑战但后端强制校验”或反之。
- 生产数据库位于 `backend/data/database.db`；每日 03:30 由 `tlrphotos-backup.timer` 自动备份。
- 服务器 Node 运行时由 systemd 固定为 `fnm exec --using 24.22.1`，勿随意切换版本。

## 9. 开发与部署工作流（每次改动都走这条链）

**完整细则见 `docs/rules/开发部署工作流.md`**，此处只列主干：

```
本地写码 → 本地全量校验 → 本地构建 → 四处版本号 + Changelog
→ 提交推送 → 服务器 git pull --ff-only → 服务器构建 → 重启后端
→ 线上冒烟 → 反馈
```

### 9.1 生产服务器（已核实）

```bash
ssh -i C:/Users/Abel/.ssh/id_ed25519 ecs-user@47.242.194.32
```

- 仓库路径：`/opt/tlr-photos-ui/TLRphotos-UI`（**注意有一层嵌套**，不是 `/opt/tlr-photos-ui`）
- `nginx` root 指向 `.../TLRphotos-UI/dist`；`/api/`、`/uploads/`、`/articles/` 反代到 `127.0.0.1:3001`
- 后端服务 `tlrphotos-backend.service`（`User=ecs-user`，`WorkingDirectory=.../backend`）
- 备份 `tlrphotos-backup.timer` 每日 03:30

### 9.2 部署五步（服务器上执行）

```bash
cd /opt/tlr-photos-ui/TLRphotos-UI
git status --short                    # 必须干净
git pull --ff-only origin main        # 只允许快进，禁止 merge
npm run build                         # 前端：产物直接生效，无需重启 nginx
cd backend && npm run build && sudo systemctl restart tlrphotos-backend
curl -s https://tlrphotos.com/api/health   # 期望 success:true
```

只改前端就不重启后端；只改后端就不重建前端。依赖有变动才 `npm ci`。

### 9.3 环境变量生效规则（高频踩坑）

| 文件 | 生效方式 |
|---|---|
| 根 `.env.local`（`VITE_*`） | **必须重新 `npm run build`**，改环境变量不生效 |
| `backend/.env` | **必须重启 `tlrphotos-backend`** |

前后端开关必须成对切换（人机验证等），否则出现「前端无挑战但后端强制校验」。

### 9.4 服务器卫生红线（新增）

1. **禁止在生产服务器跑 `npm test`** —— 会生成 `backend/data/test-*.db` 残留。当前已存在 22 个残留（约 79 MB），属待清理项。
2. 禁止在服务器直接改代码；发现服务器有未提交改动，先查明来源。
3. 服务器只允许：`git pull --ff-only`、`npm ci`、`npm run build`、`systemctl restart`、只读排查命令。
4. 禁止 `git reset --hard` 后强推；回滚一律用 `git revert`。

### 9.5 已知网络问题

本机 DNS 存在抖动，`git push` 偶发 `Could not connect to github.com`（实测约 17% 失败率）。
项目已配置重试别名，优先使用：

```bash
git push-retry origin main
git fetch-retry origin
```

## 10. 文档地图与阅读顺序

1. 本文件 `AGENTS.md`
2. `backend/docs/api.md`（涉及接口时）
3. `docs/rules/强制性项目规范.md`（首次接触项目）
4. `docs/rules/开发部署工作流.md`（**做任何改动、部署、上线前必读**）
5. `docs/rules/版本管理规则.md`（发版时，读「当前版本」「版本更新流程」「版本历史记录」表头即可）
6. `docs/handoff.md`（接手历史任务时）
7. `docs/codex/README.md`（Codex 环境、MCP 替代能力、全局配置安装）


## Agent skills

### Issue tracker

GitHub Issues（本仓库的议题与规格都存在 GitHub 议题里，用 `gh` CLI 操作）。See `docs/agents/issue-tracker.md`.

### Triage labels

保留默认五角色分诊标签：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`.

### Domain docs

multi-context —— 多上下文布局：根目录 `GLOSSARY-MAP.md` 指向各子项目的 `GLOSSARY.md`（当前尚未创建）。See `docs/agents/domain.md`.
