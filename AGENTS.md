# Repository guidelines

## Project

AgentSkillHub uses Vue 3, TypeScript, Vite 7 and Tauri 2. Desktop releases target Windows x64, macOS ARM64/x64 and Linux x64. Pages are in `src/views`, shared UI in `src/components`, IPC in `src/api`, shared state in `src/store.ts`, and models in `src/types.ts` / `src-tauri/src/models.rs`. Rust commands live in `src-tauri/src/commands`.

## Commands

```bash
npm ci
npm run check
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib --locked
npm run tauri -- dev
```

Windows Rust commands need an MSVC developer environment. Linux/macOS dependencies and release steps are documented in `docs/DEVELOPMENT.md`. `npm run build` alone does not check types. Native Windows integration scripts use separate application identifiers, temporary configuration and WebView2 ports; never point them at personal Agent configuration.

## Style and scope

Use Vue `<script setup lang="ts">`, two-space indentation in Vue/TypeScript and four spaces in Rust. Follow nearby code, avoid unrelated formatting, preserve uncommitted user changes, and keep abstractions driven by current needs. Sync IPC model changes across languages. Use theme variables in `src/styles/global.css` and scoped page styles.

Do not create branches, commit or push unless the user asks. Never include local configuration, credentials, audit data, build outputs or personal screenshots in commits. Do not modify external skills or system configuration as incidental cleanup.

## Filesystem and configuration boundaries

Reuse existing scanners, IPC and configuration adapters. System/builtin skill sources are read-only. Deployment preserves previews, dry runs, rollback and audit; only remove owned links or marked managed copies. Preserve same-name external content. Respect disabled Agent management. User-authorized Git sync may update a dedicated skill library but must not force-push or automatically resolve conflicts.

MCP writes preserve unrelated fields and reject stale external edits. Probes only initialize and list tools, never invoke business tools. Heavy IO belongs in `spawn_blocking`; hold configuration locks only for short critical sections and never across network calls. Tests use `commands::test_scratch`, not real libraries or personal config. Add meaningful regression tests for behavior fixes, and document platform evidence accurately.

## Community and release

PRs should explain the concrete problem, final behavior, validation and compatibility; attach sanitized screenshots for UI changes. Follow `CONTRIBUTING.md` and `SECURITY.md`. Version declarations and release tags must match. Packaging requires successful native platform jobs, verified archives and checksums. Preserve third-party license notices.
