# 架构与数据边界

```mermaid
flowchart LR
  UI[Vue 页面、共享组件与顶部窗口栏] --> IPC[Tauri IPC]
  IPC --> Core[Rust 命令与配置]
  Core --> Library[中央技能库]
  Core --> Global[用户级 Agent 目录]
  Core --> Projects[项目级 Agent 目录]
  Core --> MCP[MCP 配置适配与备份]
  Core --> Remote[用户选择的市场 / Git / WebDAV]
```

前端状态集中于 `src/stores/*` 经 `src/store.ts` 统一出口，后端快照整体替换并使用 `markRaw` 避免深层响应式代理。页面按需加载，技能列表分页；目录指纹减少无变化时的全量重扫，窗口隐藏时暂停轮询。翻译请求有并发、去重、失败冷却与有界缓存。

顶部使用 `WindowTitlebar.vue` 自定义无边框窗口栏：左侧为「编辑(E) / 窗口(W) / 帮助(H) / 关于(A)」菜单，右侧为窗口控制按钮，不显示 logo；品牌 logo 与放大镜搜索只保留在侧栏顶部。

中央技能库是技能源；Agent 目录只写本工具创建的链接或有托管标记的副本，同名外部内容受保护。全局与项目分配分开存储；技能行点击 Agent 图标即通过 `apply_skill_assignments` 写入并落地，由 `SKILL_IO` 串行化，失败回滚；移动/删除会同步本工具管理的相关引用。关闭 Agent 管理后不能继续自动修改它的配置。

MCP 服务定义和目标文件写入分离。适配器保留无关节点、注释与未知字段，支持 JSON / JSONC / TOML 以及 DeepSeek Harness 的 `cordis.patch.yml` YAML patch（只改写 `@deepseek-ai/dsh-mcp-client` 实例条目，保留其它 patch 与 `!!js`）。预览记录外部修改指纹，写入前备份，可还原；豆包等仅应用内配置的工具只展示指南，不猜测可写文件。诊断不是业务执行。

配置锁仅用于短临界区，重 I/O 放线程池或后台线程；网络调用不持配置锁。应用内回收站与系统回收站分开；还原文件不擅自重新启用配置。审计、密钥及本机数据不进入源码仓库。
