# AgentSkillHub

**A desktop manager for agent skills and MCP configuration.**

[简体中文](README.md) · [Download](https://github.com/fysh1010/AgentSkillHub/releases/latest) · [Contribute](CONTRIBUTING.md) · [Contributors wanted](https://github.com/fysh1010/AgentSkillHub/discussions/2)

![Skills library and inline agent allocation](docs/images/skills.png)

Keep one central skill library and assign skills to selected agents globally or per project. AgentSkillHub also manages MCP definitions, skill marketplaces, presets and encrypted backups. It uses Vue 3, TypeScript, Rust and Tauri 2, with the operating system WebView.

This is an open-source project for learning, research and practical skills management. Its original code is MIT-licensed; that includes commercial use subject to preserving applicable notices. An educational purpose does not replace third-party permission. Dependencies, third-party content and trademarks retain their respective rights. See [copyright and attribution](COPYRIGHT.md).

## Features

- List, three-column and four-column skill layouts; search, categories, favorites, tags and 48-item pagination.
- Inline agent icons, per-agent toggles and previewed select-all / deselect-all / invert operations.
- Windows junctions or macOS/Linux symlinks; managed-copy deployment is also available.
- Skill editing, renaming, relocation, batch deletion, application trash and restoration.
- Separate project assignments, presets, deployment previews, dry runs, rollback and audit history.
- MCP configuration adapters with backup, external-edit protection and handshake / tools-list diagnostics.
- Marketplace installation, Git synchronization, encrypted local/WebDAV backups and environment manifests.
- Ten themes, font sizing, command search, tray controls and release notifications.

## Download

Use actual assets in [Releases](https://github.com/fysh1010/AgentSkillHub/releases/latest). Windows x64 builds include a portable ZIP and NSIS installer. macOS has separate Apple Silicon and Intel DMGs. Linux x64 has DEB and AppImage packages. Verify downloads against `SHA256SUMS.txt`.

Starting with v1.3.1, packages include a `licenses` directory and the About page provides offline notices. A separate `*-licenses.zip` is attached to each release. Preserve these notices when redistributing the application.

Windows requires WebView2. macOS builds are currently unsigned and not notarized. Linux marketplace extraction requires `bsdtar` (`libarchive-tools` on Debian/Ubuntu); network and Git features use `curl` and `git`. Package builds do not prove every supported agent works on each host. See [compatibility](docs/COMPATIBILITY.md).

## Getting started

Choose a central library, enable the agents you want to manage, then click agent icons in the library. Add a workspace for project-specific assignments. Bulk operations show a preview; deleting a skill moves its files into application trash. Restoring files does not automatically re-enable previous assignments.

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

[Usage](docs/USAGE.md) · [Compatibility](docs/COMPATIBILITY.md) · [Changelog](CHANGELOG.md) · [Support](SUPPORT.md) · [Copyright](COPYRIGHT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

The [asset inventory](docs/ASSET_SOURCES.json) records pinned upstream files and hashes. The [dependency inventory](docs/DEPENDENCIES.json) records versions, licenses and upstream source archives; [license texts](THIRD_PARTY_LICENSES.txt) preserve the supplied notices. Product names and marks identify compatibility only and imply no affiliation, sponsorship or endorsement. Upstream software licensing does not grant trademark rights. Report specific rights concerns through the [rights form](https://github.com/fysh1010/AgentSkillHub/issues/new?template=rights.yml).
