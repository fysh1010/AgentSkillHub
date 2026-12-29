<div align="center">

# AgentSkillHub

**技能管理工具 · 一份技能库，按需分配给多个 AI Agent**

Skills · MCP · 项目工作区 · 技能市场 · 加密备份

[![Release](https://img.shields.io/github/v/release/fysh1010/AgentSkillHub)](https://github.com/fysh1010/AgentSkillHub/releases/latest)
[![CI](https://github.com/fysh1010/AgentSkillHub/actions/workflows/ci.yml/badge.svg)](https://github.com/fysh1010/AgentSkillHub/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Contributions welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[下载](https://github.com/fysh1010/AgentSkillHub/releases/latest) · [使用指南](docs/USAGE.md) · [English](README.en.md) · [测试报告](docs/TEST_REPORT.md) · [参与维护](CONTRIBUTING.md) · [帮助反馈](SUPPORT.md) · [版权说明](COPYRIGHT.md)

</div>

## 为什么做这个工具

同时使用 Claude Code、Codex、Cursor、Gemini CLI、WorkBuddy、豆包等 Agent 时，技能文件往往散落在多个目录，分配、更新和排查都要重复操作。AgentSkillHub 把技能集中到中央仓库，按全局或项目分配给指定 Agent，并把 MCP 配置、市场和备份放在同一个桌面界面中。

这是一款本地管理工具。技能与配置保存在自己的电脑上；市场、英文描述翻译、版本检查、Git 同步和 WebDAV 会按相应操作联网。它不替代 Agent 本身，也不提供模型账号或推理服务。

项目面向学习、研究与技能管理实践，按 **MIT** 开源。学习用途不替代第三方授权；MIT 允许商业使用，分发时仍须保留版权与许可声明。第三方技能、依赖和品牌标识各自适用其权利与许可，详见 [版权说明](COPYRIGHT.md)。

## 界面预览

以下为隔离环境全功能回归截取的真实 Windows 桌面界面（v3.0.1 界面，与 v3.0.0 一致），不包含个人配置或密钥。窗口逻辑在其他平台一致，系统对话框和符号链接方式随平台变化。

| 技能库：点击图标直接分配 | Agents：部署同步 |
| --- | --- |
| ![技能库与 Agent 图标直接分配](docs/images/skills.png) | ![Agents 部署同步](docs/images/agents.png) |

| 技能二级文件夹分类（界面分组） | 技能二级文件夹分类（资源管理器） |
| --- | --- |
| ![技能库按一级/二级文件夹分组](docs/images/skill-folders.png) | ![中央技能库 开发/前端 文件夹层级](docs/images/skill-folders-explorer.png) |

**用文件夹分类技能**：在中央仓库创建 `一级目录/二级目录/技能名/SKILL.md`（例如 `开发/前端/design-helper/SKILL.md`），技能库会按一级目录筛选，并用 `开发 / 前端` 二级分组展示技能与真实目录路径；也可以在界面新建分类时输入 `一级/二级`。更深的磁盘目录仍可识别并保留完整路径。

| 仪表盘 | 项目工作区 |
| --- | --- |
| ![仪表盘](docs/images/dashboard.png) | ![项目工作区](docs/images/workspaces.png) |

| MCP：DeepSeek Harness | 豆包 MCP 配置说明 |
| --- | --- |
| ![DeepSeek Harness MCP 配置](docs/images/mcp.png) | ![豆包 Doubao MCP 指南](docs/images/mcp-doubao.png) |

| 设置与部署方式 | 备份与配置清单 |
| --- | --- |
| ![设置页](docs/images/settings.png) | ![配置清单](docs/images/backups.png) |

| 技能市场：来源与 Git 仓库安装 |
| --- |
| ![技能市场与 Git 仓库安装弹窗](docs/images/market.png) |

更多隔离环境界面截图、Agent 文件夹部署实拍和逐项验证记录见 [全功能回归测试报告](docs/TEST_REPORT.md)。

## 下载与安装

从 [GitHub Releases](https://github.com/fysh1010/AgentSkillHub/releases/latest) 获取与你的系统及架构相符的文件。只把实际发布的资产视为可下载包，构建状态见 [Actions](https://github.com/fysh1010/AgentSkillHub/actions)。

| 系统 | 发行格式 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `*-windows-x64-portable.zip` / `*-windows-x64-setup.exe` | 解压运行 / 安装；需要 WebView2 |
| macOS Apple Silicon | `*-macos-arm64.dmg` | 打开 DMG，将应用拖入 Applications |
| macOS Intel | `*-macos-x64.dmg` | 同上，选择 x64 包 |
| Linux x64 | `*-linux-x64.deb` / `*-linux-x64.AppImage` | Debian/Ubuntu 安装 DEB；AppImage 添加执行权限后运行 |

macOS 包目前没有 Developer ID 签名或 Apple 公证。请遵循系统的“隐私与安全性”流程核实来源后打开，不需要关闭系统安全功能。Linux 的市场解压依赖 `bsdtar`（Debian/Ubuntu 包名 `libarchive-tools`）；Git 同步需要 `git`，联网功能需要 `curl`。最低环境与已知边界见 [兼容说明](docs/COMPATIBILITY.md)。

下载后可使用同一 Release 中的 `SHA256SUMS.txt` 校验文件。便携包不代表配置与技能文件跟随 EXE 移动；数据位置见使用指南。

从 `v1.3.1` 起，便携包及安装包附带 `licenses` 目录；可在 **设置 → 关于** 展开查看离线许可，Release 另附 `*-licenses.zip`。解压后请保留许可目录，勿只转发 EXE。

## 快速上手

1. 在 **设置 → 通用** 设置中央仓库目录；默认是当前用户主目录下的 `.agents/skills`。
2. 打开 **Agents → 本机工具**，核对已安装工具并开启需要由本工具管理的 Agent；未启用的工具不会进入同步列表。
3. 在 **技能库** 安装或创建技能，**点击技能行的 Agent 图标即可直接分配或停用**；批量操作可在批量对话框里一次确认。部署方式跟随全局默认或 Agent 单独覆盖（软连接 / 直接复制）。
4. 需要项目级技能时打开 **项目工作区**，新建项目（文件夹选择支持输入或粘贴路径），添加项目 Agent，再通过 **添加 Skill** 分配；项目分配只作用于该项目。
5. 侧栏顶部的放大镜或 `Ctrl+K` 打开命令面板；顶部菜单提供「编辑 / 窗口 / 帮助 / 关于」。
6. 重要变更前在 **设置 → 备份与同步** 创建加密备份或导出/导入配置清单。更多步骤见 [使用指南](docs/USAGE.md)。

## 已实现功能

- **技能库与二级文件夹分类**：解析 `SKILL.md`；支持用文件夹 `一级目录/二级目录/技能名/SKILL.md` 分类，界面按一级/二级目录分组并显示真实路径；列表/三列/四列布局、48 项分页、搜索、收藏与标签、Markdown 预览、编辑、移动和重命名。
- **直接分配**：点击 Agent 图标即应用/撤销，写入期间加锁，失败自动回滚；支持批量分配、Windows Junction、macOS/Linux 目录符号链接，或带托管标记的复制部署；同名外部技能保持不动。
- **批量删除**：核对完整目录与分配影响后移入应用内回收站，清理托管关系，支持还原及部分失败重试；外部删除技能后项目会自动清理失效分配与链接。
- **Agent 管理**：只读发现已安装工具，支持「全部 / 已启用 / 未启用」筛选、逐 Agent 管理开关、自定义路径与部署差异/干跑；自有技能按 Agent 折叠浏览。
- **项目工作区**：项目级分配与全局独立；项目 Agent 可停用/移除，项目目录为空时自动清理；支持外部删除识别与修复。
- **技能市场**：腾讯 SkillHub、ClawHub、GitHub 技能源、SkillsMP、skills.sh 与目录入口；具体能力、认证要求及网络可用性因来源不同。
- **MCP**：服务库、逐 Agent 分配、JSON/JSONC/TOML 适配，并新增 **DeepSeek Harness `cordis.patch.yml` YAML patch 适配**（读写 `@deepseek-ai/dsh-mcp-client` 实例并保留注释与 `!!js`）；豆包 Doubao 等仅支持应用内配置的工具展示明确指南，不误报配置状态；探测只握手与 `tools/list`，不调用业务工具。
- **备份与同步**：本地加密备份、HTTPS WebDAV、Git 技能同步、配置清单导出/导入；不自动处理 Git 冲突或强推。配置清单导入前有确认弹窗。
- **桌面体验**：浅色 Fluent 界面、界面字号、侧栏宽度、WorkBuddy 风格顶部菜单栏、侧栏 logo 与放大镜搜索（`Ctrl+K`）、命令面板、系统托盘、版本通知；隐藏窗口暂停轮询。

已有文件或配置不等于技能已在原 Agent 中生效。Agent 自身的重载、信任、授权和目录规则仍需满足。

## 开发与构建

Vue 3 + TypeScript + Vite 7 + Tauri 2 + Rust，使用系统 WebView，不内嵌 Chromium。

```bash
npm ci
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev
```

生产包由三个系统的原生 CI 构建，macOS 同时生成两种架构。完整系统依赖、目录结构、原生集成验证、磁盘清理和发行流程见 [开发指南](docs/DEVELOPMENT.md)。

## 文档导航

| 需要做什么 | 文档 |
| --- | --- |
| 安装、设置技能目录、分配与恢复 | [使用指南](docs/USAGE.md) |
| 查看逐项验证结果与界面/文件夹截图 | [全功能回归测试报告](docs/TEST_REPORT.md) |
| 核对系统、Agent 与 MCP 边界 | [兼容说明](docs/COMPATIBILITY.md) |
| 构建、验证、截图与打包 | [开发指南](docs/DEVELOPMENT.md) |
| 理解本地文件与配置的数据流 | [架构说明](docs/ARCHITECTURE.md) |
| 查看版本变化与已发布文件 | [版本记录](CHANGELOG.md) |
| 提问、反馈或参与维护 | [帮助反馈](SUPPORT.md)、[贡献指南](CONTRIBUTING.md) |
| 核对授权、资源来源与依赖 | [版权说明](COPYRIGHT.md)、[第三方声明](THIRD_PARTY_NOTICES.md) |
| 核对开源仓库配套配置 | [仓库维护检查表](docs/REPOSITORY_CHECKLIST.md) |

## 一起维护

欢迎直接提交 PR，也欢迎先开 Issue / Discussion 认领任务。优先需要 macOS/Linux 实机验证、Agent 目录和 MCP 适配、Vue 界面与无障碍、自动化测试、文档与翻译方面的贡献。

- [贡献指南](CONTRIBUTING.md)：开发步骤、提交范围与验证要求。
- [good first issue](https://github.com/fysh1010/AgentSkillHub/labels/good%20first%20issue) / [help wanted](https://github.com/fysh1010/AgentSkillHub/labels/help%20wanted)：可认领任务。
- [问题反馈](https://github.com/fysh1010/AgentSkillHub/issues/new/choose)：缺陷、功能建议与兼容性报告。
- [维护者招募帖](https://github.com/fysh1010/AgentSkillHub/discussions/2)：方向与[协作方式](docs/MAINTAINERS.md)。参与贡献不要求预先拥有写权限。

## 常见问题

**文件夹为什么有几十 GB？** `src-tauri/target` 是 Cargo 的依赖、调试符号和中间产物，不是应用安装体积。重复使用不同 `--target-dir` 会放大占用；退出本项目运行实例后可清理生成目录，下次重新编译。不要删除自己的技能库。

**修改后 Agent 没有识别？** 先核对图标对应的 Agent、真实目标路径、部署方式及差异，再在目标工具重新加载。部分工具需要复制模式或再次授权。

**DeepSeek Harness 与豆包 MCP 支持范围？** DeepSeek Harness 写入 profile 的 `cordis.patch.yml` YAML patch 中的 MCP 插件实例，支持 stdio 与 streamable-http，修改后需在 DSH 中重载或重启；豆包桌面端通过应用内「连接器」配置远程 MCP，当前没有可安全读写的外部 MCP 文件，本工具只展示指南。

**删除能恢复吗？** 实体技能先进入应用内回收站；恢复文件不会擅自重新启用此前取消的分配。链接条目只移除链接。

**是否支持自动安装更新？** 当前提供版本通知与 Release 下载入口；不会在后台替换正在运行的程序。

**可以提 PR 吗？** 可以。Fork 后提交分支与 PR，自动检查会运行；维护者审阅后合并。

## 安全与许可

原创代码采用 [MIT License](LICENSE)，第三方版权不因本项目开源而改变。图标固定来源及哈希见 [资源清单](docs/ASSET_SOURCES.json)；依赖版本、许可与源码链接见 [依赖清单](docs/DEPENDENCIES.json)，许可全文见 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)。

产品名称与标识仅用于说明兼容对象，不表示相应厂商授权、合作或背书，不授予商标权。市场内容和用户导入技能按其来源许可使用。权利问题请使用 [版权反馈](https://github.com/fysh1010/AgentSkillHub/issues/new?template=rights.yml)；漏洞按 [安全政策](SECURITY.md) 私下报告。完整范围见 [COPYRIGHT.md](COPYRIGHT.md)。
