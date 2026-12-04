<div align="center">

# AgentSkillHub

**技能管理工具 · 一份技能库，按需分配给多个 AI Agent**

Skills · MCP · 项目工作区 · 技能市场 · 加密备份

[![Release](https://img.shields.io/github/v/release/fysh1010/AgentSkillHub)](https://github.com/fysh1010/AgentSkillHub/releases/latest)
[![CI](https://github.com/fysh1010/AgentSkillHub/actions/workflows/ci.yml/badge.svg)](https://github.com/fysh1010/AgentSkillHub/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Contributions welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[下载](https://github.com/fysh1010/AgentSkillHub/releases/latest) · [使用指南](docs/USAGE.md) · [English](README.en.md) · [参与维护](CONTRIBUTING.md) · [交流讨论](https://github.com/fysh1010/AgentSkillHub/discussions)

</div>

## 为什么做这个工具

同时使用 Claude Code、Codex、Cursor、Gemini CLI 或其他 Agent 时，技能文件往往散落在多个目录，分配、更新和排查都要重复操作。AgentSkillHub 把技能集中到中央仓库，按全局或项目分配给指定 Agent，并把 MCP 配置、市场和备份放在同一个桌面界面中。

这是一款本地管理工具。技能与配置保存在自己的电脑上；市场、英文描述翻译、版本检查、Git 同步和 WebDAV 会按相应操作联网。它不替代 Agent 本身，也不提供模型账号或推理服务。

## 界面预览

以下为真实 Windows 桌面界面截图，使用独立演示数据，不包含个人配置或密钥。其他平台使用同一前端，窗口和系统对话框随平台变化。

| 技能库：图标直接分配 | Agent 配置 |
| --- | --- |
| ![技能库三列布局与 Agent 图标分配](docs/images/skills.png) | ![Agent 技能分配抽屉](docs/images/agent-config.png) |

| 仪表盘 | 项目工作区 |
| --- | --- |
| ![仪表盘](docs/images/dashboard.png) | ![项目工作区](docs/images/workspaces.png) |

| MCP 服务 | 外观设置 |
| --- | --- |
| ![MCP 配置界面](docs/images/mcp.png) | ![主题与通用设置](docs/images/settings.png) |

## 下载与安装

从 [GitHub Releases](https://github.com/fysh1010/AgentSkillHub/releases/latest) 获取与你的系统及架构相符的文件。只把实际发布的资产视为可下载包，构建状态见 [Actions](https://github.com/fysh1010/AgentSkillHub/actions)。

| 系统 | 发行格式 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `*-windows-x64-portable.zip` / `*-windows-x64-setup.exe` | 解压运行 / 安装；需要 WebView2 |
| macOS Apple Silicon | `*-macos-arm64.dmg` | 打开 DMG，将应用拖入 Applications |
| macOS Intel | `*-macos-x64.dmg` | 同上，选择 x64 包 |
| Linux x64 | `*-linux-x64.deb` / `*-linux-x64.AppImage` | Debian/Ubuntu 安装 DEB；AppImage 添加执行权限后运行 |

macOS 包目前没有 Developer ID 签名或 Apple 公证。请遵循系统的“隐私与安全性”流程核实来源后打开，不需要关闭系统安全功能。Linux 的市场解压依赖 `bsdtar`（Debian/Ubuntu 包名 `libarchive-tools`）；Git 同步需要 `git`，联网功能需要 `curl`。AppImage 的系统依赖仍由发行版提供。最低环境与已知边界见 [兼容说明](docs/COMPATIBILITY.md)。

下载后可使用同一 Release 中的 `SHA256SUMS.txt` 校验文件。便携包不代表配置与技能文件跟随 EXE 移动；数据位置见使用指南。

## 快速上手

1. 在侧栏底部 **中央仓库** 设置技能目录。默认是当前用户主目录下的 `.agents/skills`。
2. 打开 **Agents → 本机工具**，核对识别结果，开启需要由本工具管理的 Agent。
3. 在 **技能库** 安装或创建技能，点击 Agent 图标分配。彩色高亮表示已配置，灰色表示未配置；悬停查看名称及状态。
4. **全选 / 全不选 / 反选** 先展示变更预览。搜索、分类和 Agent 筛选可组合使用；列表、三列、四列布局自动保存。
5. 项目单独需要技能时，在 **项目工作区** 添加项目和项目 Agent，分配只作用于该项目。
6. 重要变更前在 **备份与同步** 创建加密备份或环境清单。更多步骤见 [使用指南](docs/USAGE.md)。

## 已实现功能

- **技能库**：解析 `SKILL.md`、多层目录识别、两层分类展示、列表/三列/四列布局、48 项分页、搜索、收藏与标签、Markdown 预览、编辑、移动和重命名。
- **直接分配**：常驻 Agent 品牌图标，支持单项及批量分配；Windows Junction、macOS/Linux 目录符号链接，或带托管标记的复制部署。
- **批量删除**：核对完整目录与分配影响后移入应用内回收站，清理托管关系，支持还原及部分失败重试。
- **Agent 管理**：只读发现、逐 Agent 配置开关、自定义路径、部署差异、干跑、确认、回滚和审计。
- **项目与场景包**：项目级分配与全局独立；把当前筛选结果保存为场景包，预览后应用。
- **技能市场**：腾讯 SkillHub、ClawHub、GitHub 技能源、SkillsMP、skills.sh 与目录入口；具体能力、认证要求及网络可用性因来源不同。
- **MCP**：服务库、逐 Agent 分配、JSON/JSONC/TOML 格式适配、备份和外部修改检测；探测只握手与 `tools/list`，不调用业务工具。
- **备份与同步**：本地加密备份、HTTPS WebDAV、Git 技能同步、环境清单导入导出；不自动处理 Git 冲突或强推。
- **桌面体验**：十套主题、字号、侧栏宽度、命令搜索、系统托盘、版本通知；隐藏窗口暂停轮询。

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

## 一起维护

欢迎直接提交 PR，也欢迎先开 Issue / Discussion 认领任务。优先需要 macOS/Linux 实机验证、Agent 目录和 MCP 适配、Vue 界面与无障碍、自动化测试、文档与翻译方面的贡献。

- [贡献指南](CONTRIBUTING.md)：开发步骤、提交范围与验证要求。
- [good first issue](https://github.com/fysh1010/AgentSkillHub/labels/good%20first%20issue) / [help wanted](https://github.com/fysh1010/AgentSkillHub/labels/help%20wanted)：可认领任务。
- [问题反馈](https://github.com/fysh1010/AgentSkillHub/issues/new/choose)：缺陷、功能建议与兼容性报告。
- [维护者招募](docs/MAINTAINERS.md)：方向与协作方式。参与贡献不要求预先拥有写权限。

## 常见问题

**文件夹为什么有几十 GB？** `src-tauri/target` 是 Cargo 的依赖、调试符号和中间产物，不是应用安装体积。重复使用不同 `--target-dir` 会放大占用；退出本项目运行实例后可清理生成目录，下次重新编译。不要删除自己的技能库。

**修改后 Agent 没有识别？** 先核对图标对应的 Agent、真实目标路径、部署方式及差异，再在目标工具重新加载。部分工具需要复制模式或再次授权。

**删除能恢复吗？** 实体技能先进入应用内回收站；恢复文件不会擅自重新启用此前取消的分配。链接条目只移除链接。

**是否支持自动安装更新？** 当前提供版本通知与 Release 下载入口；不会在后台替换正在运行的程序。

**可以提 PR 吗？** 可以。Fork 后提交分支与 PR，自动检查会运行；维护者审阅后合并。

## 安全、许可与致谢

代码采用 [MIT License](LICENSE)。品牌图标及第三方资源说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。漏洞请通过 [Security Advisories](https://github.com/fysh1010/AgentSkillHub/security/advisories/new) 私下报告，见 [安全政策](SECURITY.md)。

文档组织参考 [CC Switch](https://github.com/farion1231/cc-switch) 和 [Skills Manager](https://github.com/xingkongliang/skills-manager) 的下载、截图、功能与贡献导航；未复制其功能声明或产品截图。Agent 技能生态参考 [Anthropic Skills](https://github.com/anthropics/skills) 与 [Vercel Skills](https://github.com/vercel-labs/skills)。
