# AgentSkillHub 项目架构

> 版本：3.0.1 ｜ 桌面应用（Windows x64 / macOS ARM64·x64 / Linux x64）
> 定位：本地优先的 AI Agent 技能与 MCP 管理台。技能收拢到中央技能库，按全局或项目分配给 Agent，并在同一界面管理 MCP、技能市场、加密备份与 Git 同步。

## 1. 技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 桌面壳 | Tauri 2（`tray-icon`、默认 `custom-protocol`） | 系统 WebView，不内嵌 Chromium；自定义无边框窗口栏 |
| 前端 | Vue 3 + TypeScript（strict） | `<script setup lang="ts">`，无 Vue Router / Pinia |
| 构建 | Vite 7 + `vue-tsc` | dev 端口 1420，`npm run build` 仅构建 |
| 后端 | Rust（edition 2021，`agentskillhub_lib`） | 文件、配置、市场、MCP、备份与平台逻辑均在 Rust 命令 |
| 序列化 | `serde` / `serde_json` / `toml_edit 0.20.2` | JSON / JSONC / TOML 适配；DSH YAML patch 使用专用行级适配器 |
| 加密 | `aes-gcm` + `argon2` + `getrandom` + `zeroize` | 加密备份与密钥清理 |
| 平台 | `windows-sys`、`rfd`、`trash` | Junction/Job Object/IOCTL、文件选择、系统回收站 |
| 外部工具 | `git`、`curl`、`bsdtar`（Windows `tar.exe`） | 经 `hidden_command` 静默调用 |

版本号在 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json` 五处一致，由 `npm run check` 校验。

## 2. 分层

```
表示层   src/App.vue（壳：WindowTitlebar / 侧栏 / 页面 / 弹层）
         src/views/*.vue（9 个页面）  src/components/*.vue（共享控件）
组合逻辑 src/composables/*（可出现状态）  src/utils/*（纯函数）
状态层   src/stores/*（快照 / 动作 / 路由 / 计划兼容 / 提示 / 翻译 / 图标）
         src/store.ts 统一出口；src/navigation.ts 页面注册；src/types.ts 与 models.rs 对齐
IPC 层   src/api/tauri.ts  src/api/mcp.ts  src/api/maintenance.ts（薄 invoke 封装）
命令层   src-tauri/src/lib.rs（托盘、窗口兜底、invoke_handler） + commands/*.rs
系统资源 中央技能库、Agent 全局/项目目录、MCP 配置文件、Git/WebDAV、市场 API、应用内回收站
```

**数据流**：用户操作 → store/actions → `api/*` invoke → Rust 读写磁盘/网络 → 返回新 `SyncResult`/`AppConfig` → store 整体替换（`markRaw`）→ Vue 重渲染。

## 3. 前端模块

### 页面（`src/views`）

- `Dashboard.vue`：总览统计与首次使用引导清单。
- `Skills.vue`：核心页；支持二级文件夹分类（`一级目录/二级目录/技能名/SKILL.md`，顶部按一级目录筛选，分组显示 `一级 / 二级` 与真实路径）、列表/三列/四列、48 项分页、搜索、收藏标签、Markdown 详情、编辑/移动/新建、点击 Agent 图标直接分配、单行批量操作、批量删除/回收站。
- `McpManager.vue`：MCP 服务库、逐 Agent 分配、多格式适配、预览/应用/还原、后台安装任务、连接探测；对豆包等应用内工具显示明确指南，不误报。
- `AgentsPage.vue`：Agents 页签入口（部署同步 / 本机工具）。
- `AgentConfig.vue`：Agent 总览、部署差异与干跑、分配抽屉（技能库 / MCP）、路径与启用状态。
- `Workspaces.vue`：项目工作区；项目 Agent 点亮/停用/移除，项目内分配与外部删除自动清理。
- `Market.vue`：技能市场多来源、搜索/筛选/分页、详情、安装目录选择、Git 安装。
- `Backups.vue` / `Settings.vue`：设置页签中的备份与同步、配置清单导入导出、通用设置与关于/离线许可。

已移除旧的场景包（Presets）与独立审计页。

### 组件、composables、utils

- `WindowTitlebar.vue`：WorkBuddy 风格无 logo 顶部窗口栏，菜单「编辑(E) / 窗口(W) / 帮助(H) / 关于(A)」+ 最小化/最大化/关闭 + 关于弹层；拖动、双击最大化。
- 分配与项目：`SkillRow`、`SkillAssignments`、`AssignDialog`、`AgentAssignmentList`、`ProjectAddSkillsSheet`、`ProjectSkillAgents`、`ProjectDialog`、`SkillReadOnlyDrawer`。
- MCP：`McpEditor`、`McpMarket`、`McpMarketSources`、`McpInstallationTasks`、`McpCheckStatus`。
- 通用：`CommandPalette`、`CategoryFilter`、`AttentionStrip`、`AttentionList`、`LibrarySettingsDialog`、`DeployPreviewDialog`、`DeployAllDialog`、`AgentOwnedSkills`、`AgentManager`。
- `composables`：`useSkillAssignments`（直接应用与兼容封装）、`useLiveRefresh`、`useAttention`、`useEsc` + `overlayStack`、`useMarketScroll`、`useMcpChecks`、`useMcpInstallations`、`usePagination`、`usePreferences`、`useUpdates`。
- `utils`：`assignmentPlan`（兼容旧接口）、`deployMode`、`selectors`、`skillFilter`、`route`、`storage`、`setupChecklist`、`markdown`、`translationQueue`、`overlayStack`、`mcpCommand`、`mcpMarketInstallation`、`skillCategories`、`marketCategories`、`errors`。

### 状态（`src/stores`）

- `state.ts`：`store`（skills/agents/config/ownedSkills/loading/assigning/revision/toasts）与 `ui`。
- `sync.ts`：`loadInitial`/`loadAll`/`assignSkills`/`toggleSkill`/`deploy`/`deleteSkills` 与派生索引；请求令牌丢弃过期后台读取。
- `routing.ts`：路由解析/写回 hash、作用域选择、打开 Agent 配置/分配。
- `discovery.ts`、`icons.ts`、`toasts.ts`、`translation.ts`、`plan.ts`（保留旧计划工具与单测兼容；UI 不再展示全局待应用条）。

## 4. 后端模块（`src-tauri/src/commands`）

- `assignments.rs` / `deploy.rs`：`apply_skill_assignments` 直接应用（失败回滚）、`toggle_skill`、`compute_diff_cmd`、`deploy_cmd`；Junction/symlink/托管复制；只处理自有链接/副本，保留同名外部内容。
- `projects.rs`：项目与项目 Agent 登记、检测项目目录、项目分配/停用/移除、`prune_project_missing_skills` 清理失效分配与链接。
- `discovery.rs` / `known_agents.rs` / `agent_policy.rs`：只读发现已安装工具、内置路径目录、别名归一（`deepseek`→`deepseek-harness`）、开关管理（关闭后拒绝自动写入）、路径迁移。
- `scan.rs` / `edit.rs` / `delete.rs`：`SKILL.md` 扫描与 frontmatter、指纹/mtime 缓存、创建/编辑/移动/重命名、回收站与还原。
- `mcp.rs` / `mcp_catalog.rs` / `mcp_dsh.rs` / `mcp_probe.rs`：MCP 服务库与绑定、JSON/JSONC/TOML 适配、DSH `cordis.patch.yml` YAML 适配（只改 `@deepseek-ai/dsh-mcp-client` 实例，保留注释/`!!js`/无关 patch）、预览票据/备份/还原、外部修改保护；探测只做握手与 `tools/list`，Windows Job Object 回收进程树。
- `market.rs` 及 `modelscope.rs` / `volcengine_market.rs` / `skillsmp.rs` / `skills_sh.rs` / `mcpso.rs`：技能市场适配、分页缓存、安装进中央技能库、图标缓存。
- `skill_backup.rs` / `skill_sync.rs` / `manifest.rs`：加密本地/WebDAV 备份、Git 同步、配置清单导出/导入。
- `security.rs` / `tokens.rs` / `cache.rs` / `updates.rs` / `native.rs` / `folder_picker.rs`：安全扫描、Token 估算、缓存、更新检查、打开链接/定位、原生文件夹选择。

### 关键边界

- 本工具不替代 Agent，不提供模型/推理服务；文件存在不等于 Agent 已加载或授权。
- 联网仅限市场、英文翻译（可选）、版本检查、Git 同步与 WebDAV。
- 配置锁仅在短临界区持有，不跨网络/重 I/O；`SKILL_IO` 串行化分配写入。
- 测试用 `commands::test_scratch` 或独立临时 HOME/APPDATA 目录，不触碰真实技能库与个人配置。
- MCP 只展示指南的工具（如豆包）不写入外部文件；DSH 仅支持 stdio / streamable-http，`sse` 与未知字段会拒绝写入。

## 5. 验证与文档

- 后端单测：`cargo test --manifest-path src-tauri/Cargo.toml --lib --locked`（217 passed / 0 failed / 8 ignored）。
- 前端/仓库检查：`npm run check`（`vue-tsc`、仓库一致性、13 个 Node 单测）。
- 界面交互验收：`node scripts/verify-ui-architecture.mjs`（32 项断言 / 23 张截图）。
- 全功能隔离回归：`node scripts/verify-full-regression.mjs --build`（真实 IPC，19 项断言 / 32 张截图，含 7 张文件夹实拍，包含中央仓库 `开发/前端/design-helper` 二级目录分类验证）。
- 报告与截图：`docs/TEST_REPORT.md`、`docs/screenshots/`；README 展示图：`docs/images/`。

更多操作与维护说明见 `docs/USAGE.md`、`docs/DEVELOPMENT.md`、`docs/COMPATIBILITY.md`、`docs/ARCHITECTURE.md`。
