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

`npm run check` 检查版本声明一致、Vue/TypeScript 类型、命令解析、分类、Agent 状态、Markdown、翻译队列，以及文档链接、资源来源、依赖许可清单和安装包声明配置。生产构建不等于自动类型检查。不要在普通清理任务全局安装/升级工具链。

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
node scripts/verify-mcp.mjs --build --offline --catalog-online
```

完整验证覆盖分配/项目/预览/还原、主题、字号与多分辨率；布局验证用8个 Agent 和121项临时技能，检查48项挂载、图标不撑高卡片、批量删除及失败重试。截图位于 `_tmp/`，挑选无个人数据的真实截图加入 `docs/images/`。

MCP 验证始终用本机301项 HTTP 仓库检查首屏60项、滚动分页和失败重试。Skills/MCP 额外检查1320宽4列、1920/2560宽5列、长说明悬停全文与卡片限高；延迟夹具验证慢响应提示、离屏不翻译、筛选/换列不额外翻页。指定 `--catalog-online` 会读取魔搭、火山和腾讯的真实公开目录，验证两页不同内容，并将一个魔搭技能安装到隔离的临时技能库；不会启动目录中的 MCP 或写入个人 Agent。

市场安装状态回归还覆盖取消/失败不标记、保存后即时更新、改名后的来源关联、管理已有定义、重进页面、删除清除和旧配置兼容；市场关联只存本地服务库，不写入 Agent 的 MCP 配置。

MCP 刷新只重读 MCP 配置，不触发整机发现；磁盘扫描在后台线程执行，复制内存快照后释放配置锁。刷新保留旧列表且不禁用搜索与其他入口。同一页面的重复刷新合并，写入期间收到更新时补读一次。安装使用独立的后台任务，可跨页查看阶段/计时、取消或恢复失败草稿；同名在途任务去重，连接验证仍限制为两个并发。安装成功保存服务库，分配和原配置修改继续走预览确认；保存前核对原定义，拒绝覆盖安装期间的外部修改。退出应用会结束本次进程中的任务，未完成任务不持久化。

该交互参考 [Magpie 后台安装去重](https://github.com/yetone/magpie/blob/003ea565e1e3097cc60c3c581a3c295c1b640778/internal/library/mcp_npx.go#L219)及[独立健康检测](https://github.com/yetone/magpie/blob/003ea565e1e3097cc60c3c581a3c295c1b640778/internal/library/mcp_check.go#L179)。保留现有 npx/uvx 运行器和缓存，不改用户 registry、代理及 Agent 命令。`verify-mcp-responsiveness.mjs` 随原生 MCP 验证运行，覆盖慢刷新可交互、跨页安装、取消进程树、失败草稿恢复与过期保存保护；依赖下载另用全新隔离 npm 缓存实际安装本地 MCP 包验证。

场景包成员展开集中在 `utils/presets.ts`，读取时兼容历史分类组合。新建与编辑仅保存明确勾选的技能，分类下拉仅筛选列表；编辑旧组合时将当前展开成员转成显式 key，缺失的显式成员继续保留。全选/反选只处理当前搜索与分类内的技能。

`PresetApplyDialog.vue` 统一全局与项目应用，切换范围或项目清空旧目标，任何成员/配置/目标变化使预览失效。复用实际分配 IPC 先干跑再确认，仅补齐缺失技能；全局同名外部技能跳过。`PresetGroups.vue` 只计算整包勾选状态并发出同批成员变更，由 Agent 分配入口保存，取消整包会移除包内可管理技能，重叠组合按实际技能重新计算状态。

项目工作区用紧凑 Agent 切换栏与内嵌 `ProjectSkillDrawer`，项目切换关闭旧抽屉并选择新项目自己的 Agent。技能库批量操作仅消费 checkedKeys，一级及二级目录选择从全部筛选结果展开，覆盖当前分页外成员；二级分组按实际展示的两层目录投影匹配，不扩展到其他组。

`verify-presets.mjs` 随原生 `verify-skills.mjs` 检查分类筛选/明确勾选、旧包兼容、菜单编辑删除、全局与项目应用预览零写入、场景包卡片 Agent 图标分配与取消、丢失项目路径重新定位、范围隔离、整包勾选取消、四种窗口布局及57项跨页目录批量选择。截图使用隔离夹具并保存在 `_tmp`。

## 控制磁盘占用

`src-tauri/target` 包含依赖、调试信息、增量与多平台中间产物。不要为每个临时测试创建一套 target；原生验证共用 `src-tauri/target`，数据隔离用应用标识和配置目录。默认开发 profile 关闭调试符号及增量缓存，减少磁盘占用。

退出本项目所有实例、保留所需发行包和截图后，可用 `cargo clean --manifest-path src-tauri/Cargo.toml` 清理构建目录。它不删除源码和技能库，但下次会完整编译。`_tmp` 是本地调查、截图和调试产物，删除前应检查是否有尚需保留的恢复快照。`node_modules` 可重装但无需日常清理；不要清理全局 Cargo、其他项目或用户技能目录。

## 发布

版本同时修改 `package.json`、`package-lock.json`、Cargo 包/锁、Tauri 配置，并写 `docs/releases/vX.Y.Z.md`。标签 `vX.Y.Z` 触发三个系统的原生 runner，包含 Windows x64、macOS ARM64/x64、Linux x64。所有目标成功后才发布 Release。

Windows 发布 NSIS 安装包与便携 ZIP（EXE 加 `licenses` 目录），macOS 发布两个 DMG，Linux 发布 DEB/AppImage。所有安装包携带同一套版权与依赖声明，Release 另附 `*-licenses.zip`。`license-files.json` 是声明文件清单，修改时同步 Tauri resources；便携打包脚本逐文件校验 SHA-256。`scripts/collect-release.mjs` 汇总并生成 SHA-256；GitHub Release 资产不进源码仓库。签名和 Apple 公证目前未配置，不能写成已认证。

Windows 发行校验使用 runner 预装的 7-Zip 解包 NSIS，逐文件核对安装包中的许可；本地运行相同收集脚本时也需已有 7-Zip。macOS 同时构建 `app,dmg`，保留用于 DMG 的应用目录以检查资源；Linux 解开 DEB 与 AppImage，分别核对许可。不要依赖打包器可能已删除的暂存目录。

### 依赖与版权材料

修改锁文件或图标后，必须同步许可记录。已提交的许可全文允许普通 CI 离线检查；重新生成需要下载锁定的各平台 Cargo 源包和安装 npm 依赖：

```bash
cargo metadata --manifest-path src-tauri/Cargo.toml --locked --format-version 1 > cargo-metadata.json
python scripts/generate-license-notices.py --metadata cargo-metadata.json
npm run check
```

PowerShell 5.1 重定向可能生成 UTF-16，请使用 PowerShell 7 或显式 UTF-8 输出。生成器仅读取包源文件，不运行依赖代码或构建脚本。缺少许可全文时会停止；人工核对固定上游来源后，才将补充文件和出处加入 `licenses/overrides.json`。不要凭依赖名推断许可，不删除上游版权和 NOTICE。资产要求逐文件固定上游提交并记录哈希；未确认授权使用文字占位。

普通 PR CI 使用只读权限；只有标签发布任务可写 Release。自动 CI 不能证明每个桌面/Agent 的实际使用成功，应记录平台验证边界。
