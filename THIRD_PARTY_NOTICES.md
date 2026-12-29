# 第三方资源声明

本项目自己的 MIT 许可见 [LICENSE](LICENSE)。第三方作品的版权与许可不因本项目开源而改变；完整处理规则见 [版权说明](COPYRIGHT.md)。

## 图标

| 来源 | 固定上游版本 | 保留声明 |
| --- | --- | --- |
| [Lobe Icons](https://github.com/lobehub/lobe-icons) | `5034719d101444e1e5931831bdc1a858c9111f8a` | Copyright (c) 2023 LobeHub；[MIT 全文](public/agent-icons/LICENSE.lobe-icons) |
| [Magpie 图标资源](https://github.com/yetone/magpie/tree/a6f0141f212573c5b53a27ddc5ff7a95aeb37e51/internal/gui/assets/icons) | `a6f0141f212573c5b53a27ddc5ff7a95aeb37e51` | Copyright (c) 2026 yetone；[MIT 全文](public/agent-icons/LICENSE.magpie) |
| [skills-manager 图标资源](https://github.com/xingkongliang/skills-manager/tree/28c9f62effb865aeb22849f6d199db50769eb0c8/public/agent-icons) | `28c9f62effb865aeb22849f6d199db50769eb0c8` | Copyright (c) 2026 Tianliang Zhang；[MIT 全文](public/agent-icons/LICENSE.skills-manager) |

逐文件路径、上游永久链接和 SHA-256 见 [ASSET_SOURCES.json](docs/ASSET_SOURCES.json)。此记录核对的是文件与上游开源许可，不授予品牌商标权，也不表示品牌所有者背书。没有收录品牌图的 Agent 使用应用自绘的彩色字母徽章，不冒充任何产品的官方图标。

## 软件依赖

- Vue 与其运行依赖、`@tauri-apps/api`：按锁定版本的上游许可分发。
- Tauri、Serde、TOML、加密库、文件选择、回收站、平台绑定等 Rust 依赖：各自许可表达式、版本、仓库、源码归档及许可文件见 [DEPENDENCIES.json](docs/DEPENDENCIES.json)。
- 可再分发的版权、LICENSE、COPYING、NOTICE 全文汇总于 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)，由 [生成脚本](scripts/generate-license-notices.py) 从对应包源文件收集，不以本项目版权替换上游版权。
- Windows 静态链接的 WebView2 Loader 来自 Microsoft.Web.WebView2 `1.0.3650.58`；已核对 SDK 与绑定包内三个架构的 Loader 一致，保留 [SDK 许可](licenses/microsoft-webview2-sdk/1.0.3650.58/LICENSE.txt)、[NOTICE](licenses/microsoft-webview2-sdk/1.0.3650.58/NOTICE.txt) 及 [来源哈希](licenses/microsoft-webview2-sdk/1.0.3650.58/SOURCE.json)。此项与系统提供的 WebView2 Runtime 分开处理。

部分 crate 未在归档根目录附许可全文，补充文件及取得依据见 [许可补充记录](licenses/overrides.json)。MPL-2.0 等涉及源码提供的依赖均保持上游源码不变，依赖清单提供对应版本的源码归档。再分发时请一并保留源码获取说明。

清单包含构建和其他平台依赖，是保守范围，不表示所有条目都链接进入每个平台二进制。npm 开发工具依锁文件单独提供，不随应用作为独立工具分发；其许可应在修改构建或重新分发工具时复核。

## 系统与外部内容

WebView2、系统 WebKit、WebKitGTK、Git、curl 和 bsdtar 由用户系统或各自安装包提供。本项目不重新授权这些系统组件。市场技能、MCP 配置、远程图标及用户导入文件仍归其来源方所有，需按其许可与条款使用。

新版安装包和便携包提供 `licenses` 目录；应用“设置 → 关于”可离线查看许可。Release 另附许可归档。再分发或修改包时请保留这些声明。
