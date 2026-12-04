# 仓库维护检查表

本表记录常规开源桌面项目的实际配置，不将未申请的认证、签名或赞助账户写成已具备。

| 检查项 | 对应位置或配置 |
| --- | --- |
| 项目定位、系统要求、下载、校验、快速上手 | 根目录中英文 README、兼容说明、Releases |
| 真实配置界面截图 | `docs/images`，独立演示数据 |
| 功能、数据位置、配置和恢复边界 | [使用指南](USAGE.md)、[兼容说明](COMPATIBILITY.md) |
| 开发、测试、打包与版本变化 | [开发指南](DEVELOPMENT.md)、[版本记录](../CHANGELOG.md) |
| 项目许可与第三方声明 | MIT、[版权说明](../COPYRIGHT.md)、[第三方声明](../THIRD_PARTY_NOTICES.md) |
| 资源许可和依赖源码位置 | [资产来源](ASSET_SOURCES.json)、[依赖清单](DEPENDENCIES.json)、许可全文 |
| 可再分发包内声明 | `license-files.json`、Tauri resources、便携 ZIP 检查与 Release 许可归档 |
| PR 协作 | 贡献指南、PR 模板、CODEOWNERS、只读 PR CI |
| 问题入口 | 缺陷、功能、兼容、版权四种 Issue 表单及帮助导航 |
| 社区维护 | 行为准则、支持文档、维护者指南、公开招募 Discussion、可认领 Issue |
| 安全 | SECURITY、私密漏洞报告、Dependabot、密钥扫描和推送保护 |
| 仓库展示 | 中文描述、下载主页、平台与技术 topics；Issues/Discussions 已启用 |
| 原生自动构建 | Windows、macOS、Linux CI；发布含四个系统/架构目标 |

GitHub 社区资料 API 在检查时返回完整度 100%；这只是资料可发现性指标，不是法律或安全认证。YAML Issue 表单直接维护于 `.github/ISSUE_TEMPLATE`，不依赖该 API 的旧式 `issue_template` 字段。

未虚构安全邮箱、赞助账户、论文引用信息或第三方认证。Wiki 未启用，文档随源码审阅；普通贡献者 Fork 后即可发 PR，无须仓库写权限。签名和 Apple 公证尚未配置。macOS/Linux 的真实桌面和各 Agent 仍欢迎社区验证，CI 成功只说明相应构建和自动测试通过。

版本发布前执行 `npm run check`；该检查验证文档本地链接、必备材料、已保留图标哈希、锁文件许可覆盖及安装包声明映射，避免后续漏项。改动来源不明的历史文件时先核对授权，不将免责声明当作授权。
