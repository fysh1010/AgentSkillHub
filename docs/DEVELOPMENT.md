# 开发、验证与发布

## 环境

Node.js 22.12+，Rust stable；依赖按 `npm ci` 与 `Cargo.lock` 安装。Windows 使用 MSVC 工具链、VS Build Tools 和 WebView2；macOS 安装 Xcode Command Line Tools（最低系统 12.0）；Linux 参考 Tauri 2 系统依赖，Ubuntu 22.04：

```bash
sudo apt-get update
sudo apt-get install -y build-essential libwebkit2gtk-4.1-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev libarchive-tools patchelf curl git
```

市场压缩包使用 `bsdtar`（Windows 自带 tar.exe、macOS 系统 tar、Linux `libarchive-tools`）。文件选择器使用 Windows 原生对话框或 Unix `rfd`。系统回收站失败不会回退永久删除。

## 常用命令

```bash
npm ci
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev
npm run tauri -- build --ci -- --locked
```

`npm run check` 校验版本一致、`vue-tsc --noEmit` 类型检查、仓库一致性（Markdown 链接、图标来源/哈希、依赖许可清单、安装包资源映射）以及 13 个 Node 单测：`mcp-command`、`mcp-market-installation`、`skill-categories`、`market-categories`、`agent-status`、`markdown`、`translation-queue`、`overlay-stack`、`assignment-plan`、`selectors`、`route`、`setup-checklist`、`deploy-mode`。生产构建不等于自动类型检查。

## 目录结构

| 目录 | 职责 |
| --- | --- |
| `src/views` | 页面与业务入口（Dashboard、Skills、McpManager、AgentsPage、AgentConfig、Workspaces、Market、Backups、Settings） |
| `src/components` | 共享界面、抽屉、顶部窗口栏与分配控件 |
| `src/composables`、`src/utils` | 组合状态和纯工具 |
| `src/stores`、`src/api`、`src/types.ts` | 状态分域、IPC 封装与前后端类型 |
| `src-tauri/src/commands` | 发现、分配、项目、MCP（含 `mcp_dsh.rs`）、市场、备份和平台适配 |
| `scripts` | 检查、原生验证、截图和打包 |
| `docs/screenshots` | 隔离环境验收截图（不包含个人配置） |

保留现有 IPC、配置原子写入和格式适配，重 I/O 放 `spawn_blocking` 或同步命令线程，不持有配置锁跨网络/重 I/O。测试使用 `commands::test_scratch`，真实网络测试默认忽略。

## 界面验证与截图

Windows 的 Node.js 22+ 内置 WebSocket 用于 WebView2 CDP。原生验证必须使用独立应用标识、临时用户目录和调试端口，禁止指向个人配置；通过后脚本会清理临时环境与 debug 构建产物。

```bash
npm run build
node scripts/verify-ui-architecture.mjs
node scripts/verify-full-regression.mjs --build
```

- `verify-ui-architecture.mjs`：模拟 IPC 的前端交互验收，覆盖 32 项断言 / 23 张截图，输出到 `docs/screenshots/ui-architecture/`；覆盖首次引导、点击即分配、筛选/路由、WorkBuddy 风格顶部菜单与侧栏品牌/搜索、悬停规则、表格/设置部署覆盖确认、备份清单导入导出与命令面板。
- `verify-full-regression.mjs --build`：真实 Tauri debug 可执行文件 + 真实 IPC + WebView2 CDP，19 项断言 / 32 张截图，输出到 `docs/screenshots/full-regression/`（附 `report.json`）；覆盖启动与别名归一、本机发现、技能库（含二级文件夹分类 `开发/前端/design-helper`）、详情、新建、点击即分配、部署、本机工具、自有技能折叠、MCP（含 DSH YAML 与豆包指南）、多 Agent 部署文件夹实拍、项目工作区/文件夹选择/外部删除识别、设置与清单、市场、命令面板。截图包括 7 张真实 Windows 资源管理器文件夹截图（Codex、Claude Code、Trae CN、DeepSeek Harness、项目部署目录以及中央仓库 `开发/前端` 二级目录）。桌面会话不可用时脚本保留已有文件夹截图并继续生成其余界面截图。
- 旧版 `verify-skills.mjs`、`verify-mcp.mjs`、`verify-requested-features.mjs` 等仍保留作历史参考，其中部分按旧界面断言，不作为当前验收依据。
- 逐项结果与截图见 `docs/TEST_REPORT.md`；README 展示图位于 `docs/images/`，从最新隔离截图挑选并保持无个人数据。

### MCP 适配验证要点

- 单元测试覆盖 JSON/JSONC/TOML/YAML 的原样保留、外部修改保护、预览票据、写入/还原与冲突拒绝；DSH 专用测试在 `mcp_dsh.rs`，覆盖 `cordis.patch.yml` 的 `insert` 列表、注释与 `!!js` 表达式保留、空容器清理与不支持传输拒绝。
- 原生隔离回归以临时 `~/.dsh/profiles/desktop/cordis.patch.yml` 为夹具，验证 DSH 读取已有 MCP、写入 `demo-mcp`、保留无关 patch 并还原；豆包只验证指南展示与不误报状态。
- 探测仅初始化与 `tools/list`，不调用业务工具；Windows 使用 Job Object 回收整棵子进程树。

## 控制磁盘占用

`src-tauri/target` 包含依赖、调试信息、增量与多平台中间产物。不要为每个临时测试创建独立 target；原生验证共用 `src-tauri/target`，数据隔离通过应用标识和临时 HOME/APPDATA/LOCALAPPDATA 完成。默认 dev profile 关闭调试符号及增量缓存，减少磁盘占用。

退出本项目所有实例、保留所需发行包与截图后，可清理构建产物。`_tmp` 与 `%TEMP%/agentskillhub-*` 是本地测试临时目录，不应提交到仓库；不要清理全局 Cargo、其他项目或用户真实技能目录。

## 发布

版本同时修改 `package.json`、`package-lock.json`、Cargo 包/锁、Tauri 配置，并写 `docs/releases/vX.Y.Z.md`。标签 `vX.Y.Z` 触发三个系统的原生 runner，包含 Windows x64、macOS ARM64/x64、Linux x64；全部通过后才发布 Release。

Windows 发布 NSIS 安装包与便携 ZIP（EXE 加 `licenses` 目录），macOS 发布两个 DMG，Linux 发布 DEB/AppImage。所有安装包携带同一套版权与依赖声明，Release 另附 `*-licenses.zip`。`license-files.json` 是声明文件清单，修改时同步 Tauri resources；便携打包脚本逐文件校验 SHA-256。GitHub Release 资产不进源码仓库。签名和 Apple 公证目前未配置，不能写成已认证。

### 依赖与版权材料

修改锁文件或图标后，必须同步许可记录；重新生成需要下载锁定的各平台 Cargo 源和 npm 依赖：

```bash
cargo metadata --manifest-path src-tauri/Cargo.toml --locked --format-version 1 > cargo-metadata.json
python scripts/generate-license-notices.py --metadata cargo-metadata.json
npm run check
```

PowerShell 5.1 重定向可能生成 UTF-16，请使用 PowerShell 7 或显式 UTF-8 输出。生成器只读取包源文件，不运行依赖代码或构建脚本；缺少许可全文时会停止。人工核对固定上游来源后，才将补充文件和出处加入 `licenses/overrides.json`。不要凭依赖名推断许可，不删除上游版权和 NOTICE。资产要求逐文件固定上游提交并记录哈希；未确认授权使用文字占位。

普通 PR CI 使用只读权限；只有标签发布任务可写 Release。自动 CI 不能证明每个桌面/Agent 的实际使用成功，应记录平台验证边界。
