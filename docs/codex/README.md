# Trae → Codex 迁移说明

本项目已从 Trae 工作区迁移为 Codex 可直接接管的仓库。代码本身在 GitHub
（`github.com/TLR-Official/TLRphotos-UI`），需要迁移的是规则、上下文、技能与记忆。

## 一、已完成的迁移

| 原位置（Trae） | 新位置（Codex） | 说明 |
|---|---|---|
| `.trae/rules/` | `docs/rules/` | 强制项目规范、版本管理规则、提交格式 |
| `.trae/specs/` | `docs/specs/` | 12 套规格（spec / tasks / checklist / review） |
| `.trae/documents/` + `docs/prd-*.md` | `docs/plans/` | 方案、PRD、应急预案共 24 份 |
| 无（新增） | `AGENTS.md` | 仓库根总规则，Codex 启动即读取 |
| 无（新增） | `.agents/skills/` | 2 个项目技能 + 6 个通用技能（随仓库生效，服务器无需额外安装） |
| 无（新增） | `docs/codex/AGENTS.global.md` | 全局偏好模板 → `~/.codex/AGENTS.md` |
| 无（新增） | `docs/codex/config.toml.example` | MCP 配置模板 → `~/.codex/config.toml` |
| 无（新增） | `docs/handoff.md` | 会话交接摘要（Trae 聊天记录无法导入） |

路径引用已全部更新：`.ai/context.md`、`docs/rules/版本管理规则.md`、各规格文档中的
`.trae/...` 与 `docs/prd-*` 均改为新路径。

## 二、Codex 安装与连接方式（本地运行）

Codex 运行在**你自己的本地电脑**，通过 SSH / Remote-SSH 连接并打开服务器上的仓库。
**服务器不需要安装 Codex CLI**（本项目已确认并卸载服务器端安装）。

```bash
# 以下命令均在你本地电脑执行（macOS / Linux；Windows 的全局目录为 %USERPROFILE%\.codex）
# 1) 安装 Codex CLI
npm i -g @openai/codex
codex --version

# 2) 全局规则与 MCP 配置
mkdir -p ~/.codex ~/.agents/skills
cp docs/codex/AGENTS.global.md ~/.codex/AGENTS.md
cp docs/codex/config.toml.example ~/.codex/config.toml
# 编辑 ~/.codex/config.toml，填入 Lark app id / secret（不用飞书可忽略）

# 3) 全局技能（跨仓库可用，可选）
cp -r .agents/skills/* ~/.agents/skills/

# 4) 本地登录（浏览器授权）
codex login

# 5) 通过 SSH / Remote-SSH 打开服务器仓库后，在仓库根启动
codex
```

- 项目级 `AGENTS.md` 与 `.agents/skills/` 位于服务器仓库内，Codex 连接远程工作区后直接读取。
- 全局 `~/.codex/AGENTS.md`、`~/.codex/config.toml`、`~/.agents/skills` 只放本地，与服务器无关。
- 若使用 Remote-SSH 插件，请确认 Codex 走的是本地 CLI 与本地全局配置。
- 服务器只提供代码与运行环境，不承担 AI 客户端安装。

## 三、Trae 专属能力的 Codex 替代

| Trae 能力 | Codex 方案 | 说明 |
|---|---|---|
| 飞书消息 / 文档 / 日历 / 多维表格 | 官方 Lark OpenAPI MCP：`@larksuiteoapi/lark-mcp` | 见 `config.toml.example`，需自建应用 app id/secret |
| 浏览器自动化、网页抓取、截图 | Chrome DevTools MCP：`chrome-devtools-mcp` | 服务器无图形界面，必须 `--headless` |
| 图片生成 / 海报 / 配图 | Codex 内置 `$imagegen` 技能（gpt-image-2） | 无需 API Key，直接对话生成 |
| Office（docx / xlsx / pptx / pdf） | Python 库：`python-docx`、`openpyxl`、`python-pptx`、`pypdf` | Codex 直接执行脚本，无需插件 |
| GitHub PR / Issue | `gh` CLI（`gh auth login`） | 需要 MCP 时再启用 GitHub 远端 MCP |
| Cloudflare 部署 / 配置 | `wrangler` CLI | 项目当前未使用，按需安装 |
| 深度搜索 / 行业研究 | Web 搜索 MCP（Exa / Tavily / Brave）+ 迁移的技能 | 需自备 API Key |
| 股票 / 财报分析 | 行情数据 API 或 MCP + 技能 | Trae 技能文件依赖其插件数据源，需重建 |
| Android 测试 | `adb` + Android SDK | 直接执行命令 |
| 计划任务 / 定时提醒 | `cron` / systemd timer / Codex 自动化 | 按任务类型选择 |

## 四、已迁移技能

项目级（`.agents/skills/`，随仓库版本管理）：

- `tlrphotos-release`：版本评估、四处版本号同步、Changelog、校验、提交推送
- `tlrphotos-deploy`：前端 dist 发布、后端构建重启、健康检查、回滚与排障

通用技能（从 Trae 迁移，跨项目可用）：

- `ponytail`：反过度设计，最小可行实现
- `frontend-skill`：高质量前端页面与交互
- `design-taste-frontend`：前端设计品味与反模板化
- `minimalist-ui`：极简编辑风格 UI
- `high-end-visual-design`：高端视觉规范
- `full-output-enforcement`：禁止截断，完整输出

## 五、未迁移内容（及原因）

| 内容 | 原因 | 建议 |
|---|---|---|
| Trae 聊天历史 / 会话记忆 | Codex 不支持导入 | 已生成 `docs/handoff.md` 交接摘要 |
| Trae 市场插件（Lark、office、chrome、cloudflare 等 30+） | 与 Trae 运行时绑定，非通用文件 | 按上表改用 MCP / CLI / Python 库 |
| Trae 内置工具（browseruse、debugger、security-review） | 平台内置 | Codex 用 shell + MCP + 技能替代 |
| `~/.trae-cn/memory` 每日 topics / session jsonl | 平台内部格式 | 关键结论已沉淀到 `docs/handoff.md` 与 `.ai/context.md` |
| 设计/图像类重技能（hallmark、drawio-skill、local-computer-use 等） | 体积大（最高 4.8 MB） | 需要时从原 Trae 技能目录复制到本地 `~/.agents/skills` |

## 六、迁移后验证清单

1. `codex` 启动后能读取根目录 `AGENTS.md`（可让它复述版本管理四条同步项）。
2. `docs/rules/版本管理规则.md` 内路径均为 `docs/...`，无 `.trae/` 残留。
3. `git status` 中没有 `.env`、`dist/`、数据库文件。
4. `tlrphotos-release` 技能能完整走一遍：评估版本 → 改四处 → 测试 → 提交。
5. MCP：本地执行 `codex mcp list` 能看到 `lark`、`chrome-devtools`（配置后）。
6. 项目构建：前端 `npm run build`、后端 `npm run build` 均通过。
7. 服务器侧确认未安装 Codex：`command -v codex` 应无输出（仅本地安装）。

## 七、注意

- 人机验证目前处于**临时撤销**状态（详见根 `AGENTS.md` 第 8 节），恢复时前后端开关必须同步。
- `AGENTS.md` 有 32 KiB 上限，后续新增规则请写到 `docs/rules/` 并在 `AGENTS.md` 中引用，不要无限追加。
- `docs/rules/版本管理规则.md` 体积较大（约 82 KB），只在发版时读取「当前版本」「版本更新流程」「历史记录表头」，不要全文加载。
