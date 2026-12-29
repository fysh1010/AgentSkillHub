# AgentSkillHub

**A local desktop manager for AI agent skills and MCP configuration.**

[简体中文](README.md) · [Download](https://github.com/fysh1010/AgentSkillHub/releases/latest) · [Usage](docs/USAGE.md) · [Test report](docs/TEST_REPORT.md) · [Contribute](CONTRIBUTING.md)

Keep one central skill library and assign skills to selected agents globally or per project. AgentSkillHub also manages MCP definitions, skill marketplaces, encrypted backups and Git sync. It uses Vue 3, TypeScript, Rust and Tauri 2 with the system WebView.

The project is open source under MIT for learning, research and practical skills management. Third-party skills, dependencies and marks keep their own licenses and rights; see [copyright and attribution](COPYRIGHT.md).

## Interface previews

Screenshots captured from isolated full-regression runs of the current interface (v3.0.1, same UI as v3.0.0; no personal paths, configurations or secrets). Window layout is shared across platforms; system dialogs and link types follow the OS.

| Skills: click an agent icon to assign | Agents: deploy sync |
| --- | --- |
| ![Skills library and direct agent assignment](docs/images/skills.png) | ![Agents deploy sync](docs/images/agents.png) |

| Two-level folder categories (UI) | Two-level folder categories (Explorer) |
| --- | --- |
| ![Skills grouped by first/second folder](docs/images/skill-folders.png) | ![Central library 开发/前端 folder hierarchy](docs/images/skill-folders-explorer.png) |

**Classify skills with folders**: place a skill at `central-library/level1/level2/skill-name/SKILL.md` (for example `开发/前端/design-helper/SKILL.md`). The library filters by the first-level folder, groups skills by `level1 / level2` with the real folder path, and accepts `level1/level2` when creating or moving a skill. Deeper folders are still recognized and keep their full relative path.

| Dashboard | Project workspace |
| --- | --- |
| ![Dashboard](docs/images/dashboard.png) | ![Project workspace](docs/images/workspaces.png) |

| MCP: DeepSeek Harness | Doubao MCP guide |
| --- | --- |
| ![DeepSeek Harness MCP config](docs/images/mcp.png) | ![Doubao MCP guide](docs/images/mcp-doubao.png) |

| Settings and deploy mode | Backups and manifest |
| --- | --- |
| ![Settings](docs/images/settings.png) | ![Backups manifest](docs/images/backups.png) |

| Skill marketplace: sources and Git repo install |
| --- |
| ![Skill marketplace with Git repository install dialog](docs/images/market.png) |

See the [full regression test report](docs/TEST_REPORT.md) for UI screenshots, real Agent folder captures and item-by-item verification.

## Features

- Central skill library with `SKILL.md` parsing and two-level folder categories (`level1/level2/skill/SKILL.md`); UI groups by both levels and shows real folder paths; list / three-column / four-column layouts, 48-item pagination, search, favorites and tags.
- Click-to-assign agent icons with immediate apply/undo, rollback on failure, batch assignment, Windows junctions, macOS/Linux symlinks and managed-copy deployment.
- Protected same-name external skills; batch deletion to application trash with restore and retry for partial failures; stale project assignments and links are cleaned after external deletion.
- Agent discovery with installed-only filtering (All / Enabled / Disabled), per-agent enablement, custom paths, deploy diffs and dry runs; owned skills grouped by agent.
- Project workspace with independent project assignments, pausable/removable project agents and folder picker accepting pasted paths.
- MCP service library, per-agent assignment and JSON / JSONC / TOML adapters, plus a YAML patch adapter for **DeepSeek Harness** (`cordis.patch.yml`, `@deepseek-ai/dsh-mcp-client` entries; preserves comments, `!!js` and unrelated patches). **Doubao** and other app-managed tools show clear in-app configuration guidance without false errors.
- Skill marketplaces, encrypted local/WebDAV backups, Git sync, manifest export/import with confirmation dialogs.
- Light Fluent UI, font sizing, sidebar width, WorkBuddy-style top menu bar (Edit / Window / Help / About), single sidebar brand logo with magnifier search (`Ctrl+K`), command palette, system tray and release notifications.

Existing files or configuration do not guarantee that a running Agent has reloaded or authorized them. Agent-side reload, trust and permission rules still apply.

## Download

Use actual assets in [Releases](https://github.com/fysh1010/AgentSkillHub/releases/latest). Windows x64 builds include a portable ZIP and NSIS installer. macOS has separate Apple Silicon and Intel DMGs. Linux x64 has DEB and AppImage packages. Verify downloads against `SHA256SUMS.txt`.

Starting with v1.3.1, packages include a `licenses` directory and the in-app **Settings → About** section provides offline notices. A separate `*-licenses.zip` is attached to each release. Preserve these notices when redistributing the application.

Windows requires WebView2. macOS builds are currently unsigned and not notarized. Linux marketplace extraction requires `bsdtar` (`libarchive-tools` on Debian/Ubuntu); network and Git features use `curl` and `git`. See [compatibility](docs/COMPATIBILITY.md).

## Getting started

Open **Settings → General** to choose the central library, then enable the tools you want under **Agents → Local tools**. In the skill library, click an agent icon on a skill row to assign or unassign immediately; bulk actions confirm once in a batch dialog. Add a project in **Project workspace** for project-only assignments. Use the magnifier or `Ctrl+K` for command search, and create an encrypted backup or manifest under **Settings → Backups & sync** before major changes.

Data stays on your machine. Marketplaces, optional translation, release checks, Git and WebDAV contact their corresponding services. There is no model account or inference service bundled with the app.

## Development and contribution

```bash
npm ci
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev
```

See [development](docs/DEVELOPMENT.md), [contribution guidelines](CONTRIBUTING.md), [security policy](SECURITY.md) and [MIT license](LICENSE). We welcome PRs for platform testing, agent/MCP adapters, Vue accessibility, regression tests and documentation. Claims in this README describe implemented behavior, not certification by third-party agent vendors.

## Project documentation and rights

[Usage](docs/USAGE.md) · [Test report](docs/TEST_REPORT.md) · [Compatibility](docs/COMPATIBILITY.md) · [Architecture](docs/ARCHITECTURE.md) · [Changelog](CHANGELOG.md) · [Support](SUPPORT.md) · [Copyright](COPYRIGHT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

The [asset inventory](docs/ASSET_SOURCES.json) records pinned upstream files and hashes. The [dependency inventory](docs/DEPENDENCIES.json) records versions, licenses and upstream source archives; [license texts](THIRD_PARTY_LICENSES.txt) preserve the supplied notices. Product names and marks identify compatibility only and imply no affiliation, sponsorship or endorsement. Upstream software licensing does not grant trademark rights. Report specific rights concerns through the [rights form](https://github.com/fysh1010/AgentSkillHub/issues/new?template=rights.yml).
