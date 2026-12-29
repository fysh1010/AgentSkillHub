# 参与贡献 / Contributing

欢迎提交 PR。第一次参与可以从 `good first issue` 和 `help wanted` 开始；较大的功能或格式调整请先开 Issue 说明具体问题、场景和实现范围，避免重复开发。

## 本地开发

Fork 仓库并创建自己的功能分支，使用 Node.js 22.12+、Rust stable 和对应平台的 Tauri 系统依赖。

```bash
npm ci
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev
```

系统依赖、原生 Windows 集成测试见 [开发指南](docs/DEVELOPMENT.md)。普通 PR 在 Windows、macOS、Linux 自动检查；不需要向 Fork 提供发布密钥。CI 不使用 `pull_request_target` 执行贡献者代码。

## 修改约定

- 让一个 PR 解决一个可说明的问题，沿用 Vue `<script setup lang="ts">`、TypeScript 和现有 Rust IPC 架构。
- 前端两空格，Rust 四空格；不顺带全仓库格式化或升级无关依赖。
- 修改 IPC 字段时同步 Rust 模型和 `src/types.ts`。
- 文件系统测试使用 `commands::test_scratch`；不能依赖贡献者真实技能库、配置、凭证或在线硬件。
- 技能分配写入前检查冲突并在失败时回滚，批量分配与部署变更保留确认/干跑；只修改本工具拥有的链接或托管副本，保留同名外部内容。
- 网络探测只做 MCP 握手和工具清单，不执行业务工具。系统/内置来源保持只读。
- 新平台行为需要相应平台的测试证据，不能只凭编译成功宣布完整兼容。
- 界面变更附截图；不要提交用户名、真实路径、令牌、个人配置或私有仓库数据。
- 第三方代码或图片须注明固定来源、版本、适用许可和修改情况，保留版权与 NOTICE；官网可下载、公开仓库或学习用途不能单独作为授权证明。不明确时使用自己编写的实现或文字占位。
- 修改依赖时同步更新 `docs/DEPENDENCIES.json` 与 `THIRD_PARTY_LICENSES.txt`，修改图标时同步 `docs/ASSET_SOURCES.json`。发行包必须保留 `license-files.json` 列出的许可文件。

## 提交 PR

1. 使用简短标题，例如 `fix: 保留筛选外的项目技能分配`。
2. 填写 PR 模板：问题、最终行为、验证、截图、兼容与恢复方式。
3. 等待自动检查，响应审阅意见。修复已有失败应说明原因，不能靠跳过所有测试通过。
4. 维护者可使用 squash merge；不要求贡献者提供发布权限或长期承诺。

提交贡献表示你同意按项目 MIT 许可发布相应代码；请确认代码和图片的使用权。第三方品牌资源需补充来源和许可。漏洞不要公开发完整利用过程，见 [SECURITY.md](SECURITY.md)。

此约定不要求转让你的著作权，也不会改变第三方材料原有的许可。提交者确认自己有权作出相应授权，未经权利人许可不得提交雇主、客户或第三方的保密与受限内容。具体规则和权利反馈方式见 [COPYRIGHT.md](COPYRIGHT.md)。

We welcome small, reviewable pull requests. Please describe the problem and final behavior, include relevant validation, and keep user data out of fixtures and screenshots. Platform claims need platform evidence. Contributions are distributed under the MIT license.
