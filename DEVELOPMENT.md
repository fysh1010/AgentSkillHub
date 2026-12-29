# 开发规范与代码规范

> 配合 `AGENTS.md`、`docs/DEVELOPMENT.md` 使用；本文件是落到工作流里的规范索引。

---

## 1. 环境与依赖

- **Node.js 22.12+**、**Rust stable**、版本以 `package-lock.json` 与 `Cargo.lock` 为准（`npm ci`、`--locked`）。
- Windows：MSVC 工具链 + VS Build Tools + WebView2；Rust 构建需要 MSVC 开发者环境。
- macOS：Xcode Command Line Tools，最低系统 12.0。
- Linux（Ubuntu 22.04 参考）：

```bash
sudo apt-get update
sudo apt-get install -y build-essential libwebkit2gtk-4.1-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev libarchive-tools patchelf curl git
```

- 市场解压依赖 `bsdtar`（Windows 自带 `tar.exe`、Linux `libarchive-tools`）。不要在普通清理任务中全局安装或升级工具链。

---

## 2. 常用命令

```bash
npm ci                  # 干净安装
npm run check           # 版本一致 + vue-tsc --noEmit + 仓库一致性 + 13 个单测
npm run build           # vite build（仅构建，不等同于类型检查）
node scripts/verify-ui-architecture.mjs # 截图验收（需先 npm run build；Edge headless + 模拟 IPC）
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit   # 单独类型检查（npm run check 已包含）
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev    # 开发运行（Vite 1420）
npm run tauri -- build --ci -- --locked   # 发布构建（Windows 产出 NSIS 安装包）
```

- `tauri build` 的 `--` 之后才是透传给 Cargo 的参数（如 `--locked`）；Windows 只想出 NSIS 安装包、不拉取 WiX 时用：`npm run tauri -- build --ci --bundles nsis --no-sign -- --locked`（需要本机 `%LOCALAPPDATA%\tauri\NSIS` 缓存或可访问下载源）。
- 本机未安装 `7z` 时 `scripts/collect-release.mjs <target> <platform-label>` 会在校验安装包内许可资源前失败；`release/artifacts/` 需按同样命名手工放置已验证产物。
- 发布构建前清掉旧 `dist/`、`src-tauri/target/` 与 `release/`，避免误用旧产物。
- 便携 ZIP：`pwsh scripts/package-portable.ps1 -ExePath <exe> -OutputDirectory release`（逐文件 SHA-256 校验，附带 `licenses/`）。
- 发布资产收集：`node scripts/collect-release.mjs`。

`npm run check` 依次执行：

1. `package.json` / `tauri.conf.json` / `Cargo.toml` 版本一致，标签 `vX.Y.Z` 与版本一致；
2. `vue-tsc --noEmit` 全量类型检查；
3. `scripts/check-repository.mjs`：必备文档存在、全部本地 Markdown 链接可达、图标来源哈希与许可、依赖许可清单与锁文件一致、安装包资源声明齐全；
4. 13 个纯 Node 单测：`mcp-command`、`mcp-market-installation`、`skill-categories`、`market-categories`、`agent-status`、`markdown`、`translation-queue`、`overlay-stack`、`assignment-plan`、`selectors`、`route`、`setup-checklist`、`deploy-mode`。

---

## 3. 代码规范

### 3.1 通用

- Vue/TypeScript：**两空格缩进**；Rust：**四空格缩进**。跟随邻近代码，不做无关格式化。
- 保持改动聚焦；不创建分支、不 commit、不 push，除非明确要求。
- 不提交本地配置、凭证、审计/个人数据、构建产物、个人截图。
- `tsconfig` 开启 `strict`、`noUnusedLocals`、`noUnusedParameters`、`noFallthroughCasesInSwitch`——不用的变量/参数直接删。
- 测试与验证只用 `commands::test_scratch` / 隔离临时目录；真实网络测试默认忽略。

### 3.2 前端（Vue / TS）

- 全部使用 `<script setup lang="ts">`；页面级状态放 `views`，跨页共享才进 `stores`。
- 状态出口统一从 `src/stores/*` 经 `src/store.ts` 导出；`reactive` 快照从后端返回后用 `markRaw` 整体替换，不就地深层修改。
- 高频查询用 `computed` 预建索引（参考 `stores/sync.ts` 的 `enabledIndex` 等），禁止在卡片渲染函数里线性扫大数组。
- 所有 IPC 只经 `src/api/tauri.ts` / `mcp.ts` / `maintenance.ts` 封装，不在组件里直接 `invoke`。
- `src/types.ts` 的接口字段与 `src-tauri/src/models.rs` 的 `serde` 字段保持同名同义；改一侧必须改另一侧。
- 样式使用 `src/styles/global.css` 里的 CSS 变量（浅色 Fluent 单一主题）与页面内 scoped 样式；支持界面字号设置。
- 手动可访问性：按钮有 `aria-label`/title，Esc 关闭由 `useEsc` 栈（`utils/overlayStack.ts`）统一处理，只有栈顶激活浮层消费 Esc；不要拦截原生下拉的 Esc。
- 全局分配以点击即应用为主：技能行 Agent 图标、单行批量按钮与 Agent 配置开关直接调用 `apply_assignments`/`applyAssignments`，由后端 `SKILL_IO` 串行化并在失败时回滚；批量对话框只做一次目标/方式确认。不要再引入全局待应用条或单条预览弹窗。
- 纯函数优先放 `src/utils` 并配 `scripts/test-*.mjs` 单测；组合式函数放 `src/composables`。
- 懒加载大页面/大组件；长列表分页（技能 48 项/页），窗口隐藏时暂停轮询。
- 错误面统一用 `friendlyError` 转成可读文本，toast 文案简短；不吞掉关键错误。

### 3.3 后端（Rust / Tauri）

- 命令函数加 `#[tauri::command]` 并在 `lib.rs` 的 `invoke_handler` 注册；新命令同步补前端 `api/*.ts` 封装。
- 阻塞/重 I/O 放 `tokio::task::spawn_blocking` 或同步命令的线程池，不在 `async` 里直接做重磁盘/网络。
- 配置锁只用于读写内存结构的短临界区；**不得**持锁跨网络或重文件操作。需要先复制快照再释放锁（参考 `refresh_discovery`、`get_sync_data`）。
- 分配/部署等写操作统一走 `SKILL_IO` 串行锁，避免交错写链接。
- 外部子进程统一用 `hidden_command`（Windows 抑制黑框），并处理退出码与 stderr。
- 只写本工具创建的链接或带 `.copy-marker` 的托管副本；遇到同名外部内容、未托管链接一律跳过并报告，不强制覆盖。
- 写入配置文件前备份并核对指纹（`expected`）；MCP 适配器保留未知字段；探测只做初始化和 `tools/list`。
- 路径操作必须 `canonicalize`/规范化后校验位于允许根目录内；拒绝中间目录为链接（项目目录）。
- 敏感数据（SkillsMP Key、备份口令）用 `zeroize`/`Zeroizing`，不打印到日志。
- 新增行为修复补回归测试；测试放同文件 `#[cfg(test)] mod tests`，仅测试使用的辅助函数标 `#[cfg(test)]` 避免 dead_code 警告。
- Rust 错误返回 `Result<T, String>`，消息面向用户可读；不要 `unwrap()` 在可恢复路径上。

### 3.4 命名与提交（如被要求提交时）

- 提交信息沿用现有风格：`feat:` / `fix:` / `perf:` / `chore:` / `docs:` + 简短中文摘要。
- 版本发布：同时改五处版本声明并写 `docs/releases/vX.Y.Z.md`；标签 `vX.Y.Z` 触发三平台原生构建。

---

## 4. 验证要求

| 改动类型 | 必须验证 |
| --- | --- |
| 任意前端/TS 改动 | `npm run check` |
| Rust 改动 | `npm run check` + `cargo test --manifest-path src-tauri/Cargo.toml --lib --locked` |
| 界面行为 | `node scripts/verify-ui-architecture.mjs`（模拟 IPC）与 `node scripts/verify-full-regression.mjs --build`（隔离真实 IPC，生成 `docs/screenshots/full-regression/`） |
| 图标/许可/锁文件 | 重新生成许可清单并 `npm run check` |
| 打包 | 重新 `npm run build` + `tauri build`，核对安装包与便携包内容及许可 |

- 原生验证必须用独立应用标识、临时配置目录与调试端口，禁止指向个人 Agent 配置；Windows 依赖 Node 22+ 内置 WebSocket 驱动 WebView2 CDP。
- CI：PR 只读权限；只有标签发布任务可写 Release。不要把未实机验证的平台写成已认证。
- 截图放 `_tmp/`，筛选无个人数据的真实截图才入 `docs/images/`。

---

## 5. 文件与清理边界

- **不入库/可重建**：`node_modules/`、`dist/`、`src-tauri/target/`、`src-tauri/gen/schemas/`、`release/`、`_tmp*/`、`*.log`、`.env*`。
- 清理生成物时先退出项目进程；不触碰全局 Cargo、其他项目、用户真实技能库与 Agent 配置。
- `src-tauri/target` 含依赖与中间产物（约 3–4 GB），只在需要干净重打包时整体删除重编。
- `.trae/`、`.screenshots/`、`_tmp/` 是本地调查残留，不属于交付物。
- 许可全文、来源清单、版权声明随安装包分发，**不能删**。

---

## 6. 第三方许可变更流程

```bash
cargo metadata --manifest-path src-tauri/Cargo.toml --locked --format-version 1 > cargo-metadata.json
python scripts/generate-license-notices.py --metadata cargo-metadata.json
npm run check
```

- PowerShell 5.1 重定向可能生成 UTF-16，使用 PowerShell 7 或显式 UTF-8。
- 修改 `license-files.json` 时同步 `src-tauri/tauri.conf.json` 的 `bundle.resources`。
- 新图标必须登记到 `docs/ASSET_SOURCES.json`（上游提交 URL + SHA-256），否则 `check-repository.mjs` 失败。

## 7. Agent 目录、图标与发行口径

- 内置目录、项目目录默认值、MCP 指南、图标映射和本地化名称必须一起核对；删除一个产品时同时清理旧别名、路径迁移特例、脚本标签与资产归属，保留可复用图标文件本身。
- 「已安装」只由后端 `MachineAgent.installed / confidence` 决定。不要在前端根据技能目录为空、旧目录残留或同版本名称猜测安装；配置目录证据需排除共享目录及无法唯一归属的产品。
- MCP 未绑定时显示 `guide_path` 只能作为配置位置提示，不能据此写入任何外部配置。项目级与全局配置位置分别由 `projects.rs` / `utils/projectAgents.ts` 处理。
- 图标缺失先检查 `public/agent-icons/` 实际文件名与来源清单，再改映射；不要生成占位资产冒充官方图标。
- 干净打包前停止项目进程，清除 `dist/`、`src-tauri/target/`、`src-tauri/gen/schemas/`、`release/`，再用 MSVC 环境重新 `tauri build`；安装包与便携包需分别核对版本、体积、SHA-256 及随包许可。
