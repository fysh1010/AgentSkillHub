# 平台与 Agent 兼容说明

## 桌面平台

| 平台 | 架构/产物 | 实现 |
| --- | --- | --- |
| Windows | x64，ZIP/NSIS | Junction、WebView2、原生文件选择、系统回收站 |
| macOS | ARM64 与 Intel x64，DMG | symlink、系统 WebKit、原生文件选择、系统回收站 |
| Linux | x64，DEB/AppImage | symlink、WebKitGTK 4.1、GTK 文件选择、桌面回收站 |

Windows 以本机原生测试和 CI 为证据。macOS/Linux 由对应系统 CI 构建并运行后端回归；实际桌面会话、Wayland/X11、发行版依赖、第三方 Agent 的加载仍需用户实机反馈。当前没有 macOS 签名、公证、Windows 代码签名或 ARM Linux 包。

建议 Windows 10/11 x64，macOS 12+，Linux 使用与 Ubuntu 22.04+ 运行库兼容的发行版。AppImage 不是完全静态可执行文件。

## Agent 目录与发现

清单位于 `src-tauri/src/commands/known_agents.rs` 和 `resources/mcp-agents.json`。Claude Code、Codex、Cursor、Gemini CLI 等基于用户目录的路径可跨平台解析；Windows 专属桌面软件的注册表/安装目录证据只在 Windows 生效。规则存在不表示该软件一定安装。自定义目录应由用户核对。

系统或产品内置技能来源只读。默认不把插件缓存、市场内部示例和程序包当作用户技能根目录。旧版本路径迁移必须保留有效自定义路径。

## MCP

配置适配按目标 schema 区分 JSON、JSONC、TOML、YAML 与 `mcpServers`、`servers`、`mcp_servers` 等结构，不能把一个客户端的格式直接套给另一个。DeepSeek Harness 使用 profile 的 `cordis.patch.yml`（`@deepseek-ai/dsh-mcp-client` 插件实例，支持 stdio / streamable-http）；豆包 Doubao 等仅提供应用内连接器的工具只显示指南，不凭目录存在就写入。未核实的产品显示指南或允许手动配置。

握手成功、工具清单成功、目标 Agent 读取成功是不同层次。远端来源和协议支持会变化，报告问题时注明版本、系统、Agent 和脱敏配置。

## 市场与网络

部分来源需要 API key、认证、curl/git/bsdtar 或浏览器访问。网络成功不是永久可用承诺。外部目录站只提供跳转时会说明，不伪装为已经安装。
