---
name: tlrphotos-release
description: >
  TLRphotos 版本发布与提交推送标准流程。当用户要求“发版、发布、提交、推送、更新版本号、
  写 Changelog”，或一次功能/修复已完成准备入库时使用。覆盖版本类型评估、四处版本号同步、
  Changelog 追加、前后端校验命令、提交信息格式、git add 白名单与 push 规范。
---

# TLRphotos 发布流程

严格按以下顺序执行，任何一步失败都停止并报告，禁止跳过校验直接推送。

## 1. 评估版本类型

依据 `docs/rules/版本管理规则.md`：

| 变更 | 类型 | 示例 |
|---|---|---|
| 新增功能 / 新增接口 / 数据库新增字段 | MINOR（次版本 +1） | 精品图机制 |
| Bug 修复 / 性能优化 / 重构 / 配置 / 文档 | PATCH（修订 +1） | 头像持久化修复 |
| 破坏性 API / 数据库 / 架构变更 | MAJOR（主版本 +1） | 认证体系重构 |

当前处于预发布期，版本号保留 `-beta` 后缀（如 `4.16.3-beta`）。

## 2. 同步四处版本号（缺一不可）

1. `package.json` → `"version"`
2. `package-lock.json` → 顶部两处 `"version"`（根对象与 `packages[""]`）
3. `.ai/context.md` → `## Changelog` 顶部追加两条：
   - `| YYYY-MM-DD HH:mm | [release] 版本号升级至 VX.Y.Z — 摘要 | 全项目 |`
   - `| YYYY-MM-DD HH:mm | [类型] 本次变更描述 (VX.Y.Z) | 关联文件 |`
4. `docs/rules/版本管理规则.md` → 「当前版本」（版本号、生效日期、版本来源）与「版本历史记录」表新增首行

时间使用 Asia/Shanghai，精确到分钟。

## 3. 提交前校验（全部通过才可继续）

```bash
# 前端（仓库根）
npm run lint
npm test
npm run build

# 后端
cd backend
npm run build
npm test
```

记录测试套件/用例数、构建产物文件名与 gzip 体积，写入 Changelog。

## 4. 暂存与提交

- 只 `git add` 本次相关文件；**禁止** `git add .` / `git add -A`。
- 禁止提交：`.env`、`.env.local`、`dist/`、`node_modules/`、`backend/data/*.db`、`uploads/`、`articles/`、`.ai/backups/`。
- 提交信息格式：

```
[类型] 简要描述 | VX.Y.Z | YYYY-MM-DD HH:mm
```

类型仅限：`feat` / `fix` / `refactor` / `config` / `docs` / `chore` / `release`。

## 5. 推送与反馈

```bash
git push origin main
```

- 禁止 `--force` / `--force-with-lease`。
- 推送失败重试 1 次；仍失败则保留本地提交并报告错误。
- 完成后向用户反馈：提交号、版本号、测试结果、构建产物。

## 6. 发版后部署（如涉及运行时代码）

使用 `tlrphotos-deploy` 技能：后端需 `npm run build && sudo systemctl restart tlrphotos-backend`；
前端 `npm run build` 即生效（nginx 直接服务 `dist/`）。
