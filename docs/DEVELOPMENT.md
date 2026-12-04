# 开发、验证与发布

## 环境

Node.js 22.12+，Rust stable；开发依赖按 `npm ci` 与 `Cargo.lock` 安装。Windows 使用 MSVC 工具链、VS Build Tools 和 WebView2。macOS 安装 Xcode Command Line Tools。Linux 参考 Tauri 2 系统依赖；Ubuntu 22.04：

```bash
sudo apt-get update
sudo apt-get install -y build-essential libwebkit2gtk-4.1-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev libarchive-tools patchelf curl git
```

市场压缩包使用 bsdtar：Windows 自带 tar.exe、macOS 系统 tar、Linux `libarchive-tools`。文件选择器使用 Windows 原生对话框或 Unix `rfd`。系统回收站失败不会回退永久删除。

## 常用命令

```bash
npm ci
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev
npm run tauri -- build --ci -- --locked
```

`npm run check` 检查三个版本声明一致、Vue/TypeScript 类型、命令解析、分类、Agent 状态、Markdown 和翻译队列。生产构建不等于自动类型检查。不要在普通清理任务全局安装/升级工具链。

## 目录结构

| 目录 | 职责 |
| --- | --- |
| `src/views` | 页面与业务入口 |
| `src/components` | 共享界面、抽屉和分配控件 |
| `src/composables`、`src/utils` | 状态组合和纯工具 |
| `src/api`、`src/types.ts` | IPC 与前后端类型 |
| `src-tauri/src/commands` | 发现、分配、MCP、市场、备份和平台适配 |
| `scripts` | 可复用检查、原生验证、截图和打包 |
| `.github` | PR/Issue 模板、CI、发布与依赖更新 |

保留现有 IPC、配置原子写入和格式适配，重 I/O 放 `spawn_blocking`，不要持有配置锁跨网络操作。测试使用 `commands::test_scratch`，真实网络默认忽略。

## 原生界面验证和截图

Windows 的 Node.js 22+ 内置 WebSocket 用于 WebView2 CDP。必须使用独立应用标识、临时用户目录和调试端口，禁止指向个人配置。

```bash
npm run build
node scripts/verify-skills.mjs --build
node scripts/verify-skills.mjs --build --layouts-only
node scripts/verify-mcp.mjs --build --offline
```

完整验证覆盖分配/项目/预览/还原、主题、字号与多分辨率；布局验证用8个 Agent 和121项临时技能，检查48项挂载、图标不撑高卡片、批量删除及失败重试。截图位于 `_tmp/`，挑选无个人数据的真实截图加入 `docs/images/`。

## 控制磁盘占用

`src-tauri/target` 包含依赖、调试信息、增量与多平台中间产物。不要为每个临时测试创建一套 target；原生验证共用 `src-tauri/target`，数据隔离用应用标识和配置目录。默认开发 profile 关闭调试符号及增量缓存，减少磁盘占用。

退出本项目所有实例、保留所需发行包和截图后，可用 `cargo clean --manifest-path src-tauri/Cargo.toml` 清理构建目录。它不删除源码和技能库，但下次会完整编译。`_tmp` 是本地调查、截图和调试产物，删除前应检查是否有尚需保留的恢复快照。`node_modules` 可重装但无需日常清理；不要清理全局 Cargo、其他项目或用户技能目录。

## 发布

版本同时修改 `package.json`、`package-lock.json`、Cargo 包/锁、Tauri 配置，并写 `docs/releases/vX.Y.Z.md`。标签 `vX.Y.Z` 触发三个系统的原生 runner，包含 Windows x64、macOS ARM64/x64、Linux x64。所有目标成功后才发布 Release。

Windows 发布 NSIS 安装包与校验过的单 EXE 便携 ZIP，macOS 发布两个 DMG，Linux 发布 DEB/AppImage。`scripts/collect-release.mjs` 汇总并生成 SHA-256；GitHub Release 资产不进源码仓库。签名和 Apple 公证目前未配置，不能写成已认证。

普通 PR CI 使用只读权限；只有标签发布任务可写 Release。自动 CI 不能证明每个桌面/Agent 的实际使用成功，应记录平台验证边界。
