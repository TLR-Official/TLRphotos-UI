# TLRphotos - 航空摄影工作室

航空 / 铁路 / 汽车摄影作品展示与管理平台（[tlrphotos.com](https://tlrphotos.com)）。

> **当前版本：V5.0.0-beta**（预发布期；版本规则见 [docs/rules/版本管理规则.md](docs/rules/版本管理规则.md)）

## 技术栈

- **前端**：React 19 + TypeScript + Vite + Tailwind CSS v4（`src/`）
- **后端**：Node.js + Express + SQLite（`backend/`，监听 127.0.0.1:3001）
- **存储**：原图走阿里云 OSS 预签名直传（不落服务器磁盘）；缩略图 / 预览图为 WebP，存服务器独立数据盘
- **部署**：nginx 直接服务仓库根 `dist/`；后端为 systemd 服务 `tlrphotos-backend`
- **管理后台**：`admin.tlrphotos.com`（Cloudflare Zero Trust / Access 保护）

## 功能一览

- **作品集**：画廊、照片详情（EXIF）、热门推荐、审核流程
- **上传**（桌面 / 移动）：航空分区填飞机注册号 → 自动识别机型 / 航司（有登录时走 adsbdb，90 天缓存；未登录也会按注册号前缀本地推断注册地）；拍摄地点支持机场代码识别
- **小工具箱 `/tools`**（8 个，匿名可浏览）：A 黄金时刻 / 太阳方位 · F 照片 EXIF 查看器 · D 注册号速查 · G UTC ↔ 本地时间换算 · B 镜头视场 / 拍摄距离换算 · C 曝光 / 快门速算 · E 代码速查 · H 上传前图片自检
- **社区**：论坛（嵌套评论）、新闻 / 专栏（Markdown + LaTeX 渲染）、评论点赞
- **管理后台**：审核、用户、封禁、申诉、新闻、站点内容、备份等

## 目录结构

```
TLRphotos-UI/
├── src/                     # 前端：features / shared / api / admin / utils
├── backend/                 # 后端：src/routes · services · docs/api.md · tests
├── docs/                    # 规则（rules/）、方案（plans/）、规格（specs/）、agents/、handoff.md
├── public/                  # 静态资源（含 rule-files/ 传图规则 PDF）
├── scripts/data/            # 构建期数据生成脚本（build-tools-data.mjs → 时区 / 前缀 / 航司码表）
├── .ai/context.md           # 项目上下文 + 完整 Changelog（超 160 KB，只读顶部）
├── AGENTS.md                # 仓库工作指南（最高优先级，先读）
├── package.json · vite.config.ts · tsconfig*.json · vitest.fe.config.ts
└── dist/                    # 构建产物（不入库）
```

## 开发

```bash
# 前端（仓库根）
npm install
npm run dev          # 本地开发（Vite）
npm run build        # tsc -b && vite build → dist/
npm test             # vitest（vitest.fe.config.ts）
npm run lint         # oxlint

# 后端
cd backend
npm run dev          # ts-node-dev 热重载
npm run build        # tsc → dist/
npm test             # vitest 全量
```

## 文档地图（阅读顺序）

1. [AGENTS.md](AGENTS.md) —— 工作指南与红线
2. [docs/rules/开发部署工作流.md](docs/rules/开发部署工作流.md) —— 改动 / 部署 / 上线前必读
3. [docs/rules/版本管理规则.md](docs/rules/版本管理规则.md) —— 版本号与 Changelog 规则
4. [backend/docs/api.md](backend/docs/api.md) —— API 契约唯一事实来源
5. [docs/handoff.md](docs/handoff.md) —— 项目交接摘要
6. [.ai/context.md](.ai/context.md) —— 项目上下文与完整 Changelog（只读顶部）

## 许可

MIT
