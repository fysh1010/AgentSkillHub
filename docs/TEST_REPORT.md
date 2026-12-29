# 全功能回归测试报告（独立隔离环境 + 界面/文件夹截图）

- 日期：2026-12-29
- 版本：v3.0.0
- 环境：Windows x64；隔离用户目录 `D:\Tools\tmp\agentskillhub-full-OTtpgb\home`，独立应用标识 `com.agentskillhub.validation.full-regression`；真实 Tauri debug 可执行文件 + WebView2 CDP；未读写个人 Agent 配置或技能目录
- 测试数据：隔离技能库（`dev-assistant`、`data-analysis`、`doc-writer`、嵌套分类 `设计/前端/design-helper`、界面新建 `regression-created`）；隔离项目 `AI问答`；Agent 自有技能 `owned-codex`、`owned-claude`；MCP 测试服务 `demo-mcp`
- 结论：**全部通过**。原生真实 IPC 回归 19 项断言 / 32 张截图（含 7 张 Windows 文件夹截图、2 张 MCP 专项截图、2 张二级目录分类截图）；前端架构截图验收 32 项断言 / 23 张截图；Rust 后端 217 passed / 0 failed / 8 ignored；项目检查与 Node 单测通过。上一轮与最近修复见第 5 节。

> 关于分配频率：点击即分配适合“一次分配一个或一次分配多个”的节奏；按钮在写入期间自动锁定，不会因为连续频繁点击反复写入。批量分配仍可在批量对话框里一次选择 Agent 与部署方式后统一应用。

## 1. 总体结果

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 类型 / 仓库一致性 / Node 单测 | `npm run check` | 通过：34 个 Markdown、71 个归属图标、483 条依赖声明、16 份随包权利文件；13 个 Node 单测通过 |
| Rust 后端单测 | `cargo test --manifest-path src-tauri/Cargo.toml --lib --locked` | 通过：217 passed / 0 failed / 8 ignored |
| 前端架构截图验收（模拟 IPC） | `node scripts/verify-ui-architecture.mjs` | 通过：32 项断言 / 23 张截图 |
| 全功能原生回归（真实 IPC） | `node scripts/verify-full-regression.mjs --build` | 通过：19 项断言 / 32 张截图 |
| 生产前端构建 | `npm run build` | 通过 |

- 隔离回归脚本：`scripts/verify-full-regression.mjs`（自动创建隔离用户目录、应用数据目录、技能库、项目目录与 Agent 目录，结束后清理临时目录）
- 原生回归截图目录：`docs/screenshots/full-regression/`（32 张，附 `report.json`）
- 前端补充截图目录：`docs/screenshots/ui-architecture/`（23 张）

## 2. 功能逐项截图测试（原生真实 IPC）

| # | 功能 | 验证内容 | 结果 | 截图 |
| --- | --- | --- | --- | --- |
| 1 | 启动与配置归一 | 仪表盘渲染；`deepseek` 与 `deepseek-harness` 合并为一条并保留手动确认路径/部署方式；未显式开启的 Agent 不进入部署同步 | 通过 | ![仪表盘](screenshots/full-regression/01-dashboard.png) |
| 2 | 本机发现 | 已安装 Agent 完整识别；未安装工具不混入；无重复 DeepSeek | 通过 | ![本机工具全部](screenshots/full-regression/07-agents-local-tools-all.png) |
| 3 | 技能库渲染、二级文件夹分类与搜索 | 示例技能渲染；`开发/前端/design-helper` 渲染为 `开发 / 前端` 二级分组并显示真实目录路径；关键词搜索命中正确；Trae CN 彩色图标加载 | 通过 | ![技能库](screenshots/full-regression/02-skills-library.png) ![中央仓库二级目录](screenshots/full-regression/folder-08-skill-library-two-level.png) |
| 4 | 技能详情 | 点击技能打开详情抽屉，渲染 SKILL.md 正文并可关闭 | 通过 | ![技能详情](screenshots/full-regression/03-skill-detail.png) |
| 5 | 新建技能 | 界面填写名称/描述/正文创建目录与 SKILL.md，列表即时出现 | 通过 | ![新建技能弹窗](screenshots/full-regression/04-skill-create-modal.png) ![创建后](screenshots/full-regression/05-skill-created.png) |
| 6 | 点击即分配 | 点击技能行 Codex 图标后直接创建 Junction 并显示已分配，无待应用条与预览弹窗；再次点击直接撤销并删除链接 | 通过 | ![点击即分配](screenshots/full-regression/05b-skill-direct-assign.png) |
| 7 | 全局分配与部署 | 勾选写入配置、计算 diff、创建 Junction、取消后重新部署清理链接 | 通过（真实 IPC + 文件系统断言） | — |
| 8 | 部署同步页 | 无「已安装，尚未启用配置」提醒；未开启 Agent 不出现在同步列表 | 通过 | ![部署同步](screenshots/full-regression/06-agents-deploy-sync.png) |
| 9 | 本机工具筛选 | 只列已安装工具；页签为全部/已启用/未启用；开关状态与计数正确 | 通过 | ![已启用](screenshots/full-regression/08-agents-local-tools-enabled.png) ![未启用](screenshots/full-regression/09-agents-local-tools-disabled.png) |
| 10 | 自有技能折叠 | 按 Agent 分组默认折叠；点击分组展开查看技能，再次点击折叠 | 通过 | ![折叠](screenshots/full-regression/10-owned-collapsed.png) ![展开](screenshots/full-regression/11-owned-expanded.png) |
| 11 | MCP 服务页 | 服务库与原 Agent 配置读取；MCP 编辑器开关；DeepSeek Harness / GitLab Duo 等位置指引；预览写入 Codex 配置并可还原 | 通过 | ![MCP 服务](screenshots/full-regression/12-mcp-services.png) ![MCP 编辑器](screenshots/full-regression/13-mcp-editor.png) |
| 11b | DeepSeek Harness / 豆包 Doubao MCP | DSH 读取并写入 `~/.dsh/profiles/desktop/cordis.patch.yml` 的 `@deepseek-ai/dsh-mcp-client` YAML patch 条目，写入后可还原，保留其它 patch、注释与 `!!js` 表达式；豆包展示应用内自定义连接器指南，不再误报“尚未开启 MCP 配置管理” | 通过 | ![DSH MCP](screenshots/full-regression/12b-mcp-dsh-config.png) ![豆包 MCP 指南](screenshots/full-regression/12c-mcp-doubao-guide.png) |
| 12 | 多 Agent 部署与文件夹核对 | 直接分配 `dev-assistant`/`data-analysis` 到 Codex、Claude Code、Trae CN、DeepSeek Harness；Codex/Claude 为 Junction，Trae CN/DeepSeek 为复制副本（含 SKILL.md）；项目部署到 Codex 后项目目录出现 3 个链接；中央仓库保留 `开发/前端/design-helper` 二级目录 | 通过 | 见第 3 节 7 张文件夹截图 |
| 13 | 项目工作区 | 项目自动选中并显示 3 个已分配技能；添加 Skill 抽屉可打开/关闭 | 通过 | ![项目工作区](screenshots/full-regression/14-project-workspace.png) ![添加 Skill](screenshots/full-regression/15-project-add-skill-sheet.png) |
| 14 | 新建项目与文件夹选择 | 系统文件夹对话框路径输入框可接受完整路径；项目路径可直接粘贴并成功创建项目 | 通过 | ![新建项目路径](screenshots/full-regression/16-project-dialog-picked-path.png) |
| 15 | 外部删除识别 | 在文件夹中删除 `doc-writer` 后重新扫描，自动清理项目失效分配与项目目录链接，数量同步为 2 | 通过 | ![删除技能后](screenshots/full-regression/17-project-after-external-delete.png) |
| 16 | 设置与配置清单 | 设置通用页渲染；备份与同步 → 配置清单导出成功并显示路径 | 通过 | ![设置](screenshots/full-regression/18-settings-general.png) ![配置清单](screenshots/full-regression/19-backups-manifest.png) |
| 17 | 技能市场 | 市场页面与来源栏渲染；Git 仓库安装弹窗可打开、取消关闭 | 通过 | ![技能市场](screenshots/full-regression/20-market.png) ![Git 安装](screenshots/full-regression/21-market-git-modal.png) |
| 18 | 命令面板 | 入口按钮打开面板，Esc 关闭 | 通过 | ![命令面板](screenshots/full-regression/22-command-palette.png) |

## 3. 文件夹截图测试（资源管理器实拍）

以下截图取隔离环境中的真实 Windows 文件夹，分别覆盖 Junction 软连接模式、直接复制模式、复制后的技能内容以及项目级部署目录。

### 3.1 Codex（Junction 软连接）

`dev-assistant`、`data-analysis` 显示为带快捷方式箭头的链接目录，`owned-codex` 为 Codex 自有技能原目录。脚本同时断言两项均为 SymbolicLink/Junction。

![Codex 技能文件夹](screenshots/full-regression/folder-01-codex-skills.png)

### 3.2 Claude Code（Junction 软连接）

`dev-assistant`、`data-analysis` 显示为链接目录，`owned-claude` 为自有技能。

![Claude Code 技能文件夹](screenshots/full-regression/folder-02-claude-skills.png)

### 3.3 Trae CN（直接复制模式）

Trae CN 单独覆盖为直接复制，分配后 `data-analysis`、`dev-assistant` 为普通文件夹（无快捷方式箭头）。

![Trae CN 复制目录](screenshots/full-regression/folder-03-trae-cn-copy.png)

打开复制后的 `dev-assistant` 目录，确认实际技能文件 `SKILL.md` 已完整落盘：

![Trae CN 复制技能内容](screenshots/full-regression/folder-04-trae-cn-copied-skill.png)

### 3.4 DeepSeek Harness（历史别名合并后沿用复制模式）

`deepseek` 别名合并到 `deepseek-harness`，保留既有 `deploy_mode=copy`，因此目标目录为复制副本。

![DeepSeek Harness 复制目录](screenshots/full-regression/folder-05-deepseek-copy.png)

### 3.5 项目工作区部署目录（Codex）

项目 `AI问答` 部署到 Codex 后，`project-aiqa\.codex\skills` 下出现 `data-analysis`、`dev-assistant`、`doc-writer` 三个链接目录；外部删除技能后重新扫描会清理失效链接。

![项目 Codex 技能文件夹](screenshots/full-regression/folder-06-project-codex-skills.png)

### 3.6 中央技能库二级文件夹分类（技能用文件夹分类）

技能可以直接按 `中央技能库/一级目录/二级目录/技能名/SKILL.md` 放入文件夹分类；回归夹具为 `skills-library/开发/前端/design-helper/SKILL.md`。界面按 `开发 / 前端` 分组并展示真实磁盘路径，资源管理器可核对两级目录；更深层目录仍会被识别并保留完整相对路径。

![技能库二级文件夹分类](screenshots/full-regression/02-skills-library.png)

中央仓库 `开发/前端` 二级目录实拍（资源管理器地址栏显示 `skills-library > 开发 > 前端`，内含 `design-helper` 文件夹）：

![中央仓库二级目录](screenshots/full-regression/folder-08-skill-library-two-level.png)

技能库界面中 `开发 / 前端` 二级分组与真实目录路径：

![技能库二级文件夹分组](screenshots/full-regression/02-skills-library.png)

## 4. 补充交互与部署方式截图（前端架构验收，模拟 IPC）

以下补充覆盖真实 IPC 回归没有逐张截屏的交互细节：

- 技能点击分配直接生效、再次点击直接停用：

  ![点击直接分配](screenshots/ui-architecture/03-skills-direct-assign.png)

- 全部部署弹窗与 Agent 页签可访问性：

  ![全部部署](screenshots/ui-architecture/09-agents-deploy-all.png)

- 侧栏品牌与搜索入口：品牌 logo 只保留在侧栏顶部，搜索改为 logo 右侧的放大镜按钮；顶部参考 WorkBuddy 使用无 logo 的自定义窗口栏，左侧为「编辑(E) / 窗口(W) / 帮助(H) / 关于(A)」菜单，右侧为最小化/最大化/关闭按钮：

  ![侧栏品牌与搜索](screenshots/ui-architecture/21-sidebar-brand-search.png)

- 侧栏「项目工作区」折叠/展开，折叠箭头已移除，`＋` 位于该行右侧：

  ![侧栏折叠](screenshots/ui-architecture/20-sidebar-workspace-collapsed.png)

- 设置中单 Agent 部署方式覆盖与确认弹窗：

  ![部署覆盖确认](screenshots/ui-architecture/22-settings-deploy-override-confirm.png)

- 全局默认=直接复制时点击分配直接按复制落地；全局默认=软连接时未覆盖 Agent 直接按 Junction 落地：

  ![跟随全局复制](screenshots/ui-architecture/24-deploy-follows-global-copy.png)

  ![跟随全局软连接](screenshots/ui-architecture/25-deploy-follows-global-junction.png)

- 配置清单导入确认与导入结果：

  ![导入确认](screenshots/ui-architecture/17-backups-import-confirm.png)

  ![导入结果](screenshots/ui-architecture/18-backups-import-result.png)

## 5. 本轮及上一轮修复记录

本轮隔离回归未发现新的功能问题；以下问题此前已修复并通过本次回归验证：

| 问题 | 修复内容 | 验证截图 |
| --- | --- | --- |
| 分配需要预览/待应用两步操作 | 技能行图标、单行全选/反选、Agent 配置改为点击即应用；保留失败回滚与批量应用弹窗一次确认；移除待应用条和预览弹窗 | `05b-skill-direct-assign.png`、`03-skills-direct-assign.png` |
| 侧栏「项目工作区」箭头占位、＋号位置不直观 | 移除折叠箭头，保留点击文字展开/收起，将「＋」移到该行右侧 | `20-sidebar-workspace-collapsed.png`、`01-dashboard.png` |
| 文件夹选择器不支持输入/粘贴完整路径 | 系统文件夹对话框与现代弹窗均支持路径输入/粘贴并回填 | `16-project-dialog-picked-path.png` |
| 自有技能平铺过长 | 按 Agent 分组默认折叠，可展开/再次折叠 | `10-owned-collapsed.png`、`11-owned-expanded.png` |
| 本机工具混入未安装项且筛选不合理 | 只列已安装工具，页签改为「全部/已启用/未启用」 | `07/08/09-agents-local-tools-*.png` |
| 部署同步页面出现过时提醒 | 移除「已安装，尚未启用配置」提醒与待处理提示 | `06-agents-deploy-sync.png` |
| 外部删除技能后项目残留失效分配/链接 | 重新扫描自动清理失效项目分配与项目目录链接，数量同步并提示 | `17-project-after-external-delete.png` |
| Trae CN 图标不正确 | 改用彩色品牌图形 `trae-color.svg` | `02-skills-library.png` |
| DeepSeek Harness MCP 指向 `settings.yaml` 且按 JSON 处理，实际是 YAML patch | 新增 DSH 专用 `cordis.patch.yml` YAML 适配器，读写 `@deepseek-ai/dsh-mcp-client` 实例并保留注释/`!!js`/无关 patch；修正配置路径与格式选项 | `12b-mcp-dsh-config.png` |
| 豆包 MCP 页面提示误导，像是“未开启配置” | 明确展示应用内连接器指南并使用信息样式提示，不再误报；目录说明更新 | `12c-mcp-doubao-guide.png` |
| 标题栏品牌与布局调整 | 品牌 logo 只保留在侧栏顶部，搜索框改为 logo 右侧放大镜按钮；顶部参考 WorkBuddy 改为无 logo 的「编辑(E) / 窗口(W) / 帮助(H) / 关于(A)」窗口栏 | `21-sidebar-brand-search.png` |

## 6. 说明

- 隔离环境由 `verify-full-regression.mjs` 临时创建并在通过后自动清理；报告中的 `isolatedHome` 仅记录本次临时路径，不包含任何个人配置。
- 旧版 `verify-skills.mjs` / `verify-requested-features.mjs` 含旧界面断言，不作为当前验收依据；当前以 `verify-full-regression.mjs` 与 `verify-ui-architecture.mjs` 为准。
- 本次回归前已重新编译 `src-tauri/target/release/agentskillhub.exe`，包含点击即分配与侧栏调整改动。
