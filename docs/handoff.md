# 项目交接摘要（V5.0.0-beta）

> 更新日期：2026-12-27
> 用途：接手任务时先读本文件，再读根目录 `AGENTS.md`、`docs/rules/开发部署工作流.md`。

## 1. 一句话状态

TLRphotos 平台在线运行正常，当前版本 **V5.0.0-beta**（小工具箱一期 / 二期 + 全站航空数据源升级全部上线）。
前端 `dist` 由 nginx 直接服务，后端 systemd 服务 `tlrphotos-backend` 正常；
**Cloudflare 人机验证处于临时撤销状态（恢复时间待定）**；规划看板（GitHub Issues）全部清零。

## 2. 最近完成的工作（倒序）

| 版本 | 内容 |
|---|---|
| **V5.0.0-beta** | 项目收尾 + 进入 V5 时代：README / handoff / context 文档同步；清理 4 个一次性 worktree；版本号升至 V5.0.0-beta（MAJOR 里程碑） |
| V4.19.0-beta | 小工具箱二期四工具（B 镜头视场 / C 曝光速算 / E 代码速查 / H 上传前自检）+ 全站数据源升级（D1 机场 IANA 时区、D2 注册号前缀→国家、D3 OPTD 活跃航司码表 939 行）；八卡单网格 A→F→D→G→B→C→E→H；上传页「上传前自检」链接 |
| V4.18.1-beta | wayfinder 规划入档（docs-only）：map #17 二期规划 6/6、map #24 数据源升级 3/3 子票关闭 |
| V4.18.0-beta | 小工具箱第一版：/tools 首页 + A 黄金时刻/太阳方位、F EXIF 查看器、D 注册号速查、G UTC↔本地时间换算；机场 1340 条补经纬度；Header / Footer / 移动端「我的」三处入口；新增依赖 suncalc |
| V4.17.17-beta | 仓库技能配置初始化（docs/agents 三件套 + AGENTS.md Agent skills） |
| V4.17.16-beta | 修复每日备份清理把主库备份删空（`backend/scripts/backup-db.ts` pruneBackups） |
| V4.17.0–15-beta | 第十六批审查重构：并发点赞 / view 计数、认证安全、输入校验、限流、前端竞态等（详见 `.ai/context.md` Changelog） |
| V4.16.4-beta | Trae → Codex 迁移（AGENTS.md、docs/ 目录重构） |

## 3. 生产环境现状

- 前端：`/opt/tlr-photos-ui/TLRphotos-UI/dist`（nginx root）；最近构建产物见服务器 `dist/assets/`（V4.19.0-beta：`ToolPage-*.js` 76.53 kB、`airportData-*.js` 132.88 kB、主包 `index-*.js` 286.32 kB）
- 后端：`tlrphotos-backend.service`，工作目录 `backend/`，`node --expose-gc dist/server.js`，端口 3001
- 数据库：`backend/data/database.db`，每日 03:30 `tlrphotos-backup.timer` 自动备份
- 人机验证：后端 `backend/.env` 的 `HUMAN_VERIFICATION_ENABLED=off`；前端根 `.env.local` 的 `VITE_HUMAN_VERIFICATION_ENABLED=false`
- 公开配置：`GET /api/config/public` 返回 `human_verification_enabled: false`
- 规则文件：`/rule-files/upload-rules.pdf`（2026-12 版，734,489 B）、`/rule-files/site-rules.pdf`
- 服务器 Node：systemd 固定 `fnm exec --using 24.22.1`
- 本机 git 直推 GitHub 常失败（约 17%+）：`git push-retry` 别名之外，必要时走 GitHub Git Data API 推送（用 `gh api` 建 blob/tree/commit + PATCH ref，再重建本地 commit 对象对齐 `origin/main`）

## 4. 小工具箱与数据源（V4.18–V4.19 成果）

- `/tools` 八张卡（单网格：桌面 2 列 × 4 行 / 移动端单列）：**A 黄金时刻/太阳方位 → F EXIF 查看器 → D 注册号速查 → G UTC↔本地时间换算 → B 镜头视场/拍摄距离换算 → C 曝光/快门速算 → E 代码速查 → H 上传前图片自检**；只有 D 需登录
- 新工具组件在 `src/features/tools/`：`lensFov.ts / LensFovTool.tsx`、`exposure.ts / ExposureTool.tsx`、`codeLookup.ts / CodeLookupTool.tsx`、`uploadCheck.ts / UploadCheckTool.tsx`；纯函数都有单测
- 数据：`src/shared/airportData.ts` 1340 条（8 元组，含 IANA 时区）；`src/shared/registrationPrefixData.ts`（marcaicart MIT，220 条 / 759 规则）；`src/features/tools/data/airlineCodes.ts`（OPTD 活跃 939 行）；`aircraftTypes.ts`（31 条机型展示名）
- 生成脚本：`scripts/data/build-tools-data.mjs`（读取临时目录的 OPTD CSV 与 marcaicart 包，不入 runtime；数据快照 2026-12-27）
- 许可署名：机场 OurAirports（Public Domain）；时区/航司 OpenTravelData + GeoNames（CC BY 4.0）；注册号前缀 marcaicart（MIT）
- 一次性留档分支（不合并 main）：`research/tools-data-sources`、`research/tools-phase2`、`research/tools-phase3`、`prototype/tools-ui`、`prototype/tools-phase2`
- 规划记录：GitHub wayfinder map #10（一期）、#17（二期）、#24（数据源升级）全部关闭；拆分与验收见 #14 / #21 / #25 的 Answer

## 5. 待办 / 后续事项

1. **恢复人机验证**（用户说时间待定）：后端改 `on` 并重启；前端 `.env.local` 改 `true` 或删除后重新构建。
2. V5 之后的小工具箱 P2（二期规划中明确暂缓）：机场表扩到 4,135 条、航司国家/呼号、FAA ACD 388 条机型展示名；更远期的 METAR 天气 / OpenSky 航班动态未立项。
3. V4.9.0 的高并发压测按用户指令暂缓，容量结论仍为估算（见 `docs/plans/高并发容量评估与应急预案.md`）。
4. 后续新增规则写入 `docs/rules/`，`AGENTS.md` 只保留索引与摘要（32 KiB 上限）。
5. 服务器 `backend/data/test-*.db` 残留清理（历史遗留，约 22 个，见开发部署工作流 9.4）。

## 6. 关键约定（易错）

- 版本变更必须同步四处：`package.json`、`package-lock.json`（两处）、`.ai/context.md` Changelog、
  `docs/rules/版本管理规则.md`（当前版本 + 历史表）。
- 提交信息：`[类型] 描述 | VX.Y.Z | YYYY-MM-DD HH:mm`；只 add 本次相关文件；禁止 force push。
- 改接口前读 `backend/docs/api.md`，改后必须同步。
- 原图只走 OSS 预签名，禁止落服务器磁盘；前端不在服务器跑 dev server。
- `.ai/context.md` 超过 160 KB，只读顶部最近 20–30 条。
- 禁止在生产服务器跑 `npm test`。

## 7. 迁移决策记录（V4.16.4，保留供追溯）

- 迁移范围：全部（项目配置 + 全局偏好/技能 + 会话摘要 + 文档目录重构）。
- Codex 使用方式：Codex 运行在用户**本地电脑**，通过 SSH / Remote-SSH 连接服务器上的仓库；
  全局配置（`~/.codex`、`~/.agents`）放本地，服务器不安装 Codex CLI（已卸载并验证）。
- Trae 专属能力：尽量全部找替代（Lark MCP、Chrome DevTools MCP、内置 `$imagegen`、Python Office 库、`gh` CLI 等），
  对照表见 `docs/codex/README.md`。
- 无法迁移：Trae 聊天历史、市场插件、平台内置工具；以本摘要与 `.ai/context.md` 替代。
