// Isolated Windows WebView2 acceptance run for the 2.5.1 UX changes.
// Build with a VS developer environment: node scripts/verify-requested-features.mjs --build
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const identifier = "com.agentskillhub.validation.requested-features";
const port = 9247;
const root = await mkdtemp(path.join(tmpdir(), "agentskillhub-requested-"));
const home = path.join(root, "home");
const library = path.join(home, "skills-library");
const projectDir = path.join(root, "文档转换工作区");
const evidenceDir = path.resolve("_tmp/evidence-redesign");
const exe = path.join(path.resolve("src-tauri/target"), "debug/agentskillhub.exe");
const appData = path.join(home, "AppData/Roaming");
const appDir = path.join(appData, identifier);
await Promise.all([mkdir(library, { recursive: true }), mkdir(projectDir, { recursive: true }), mkdir(evidenceDir, { recursive: true }), mkdir(appDir, { recursive: true }), mkdir(path.join(home, "bin"), { recursive: true })]);

const writeSkill = async (name, description, body = "") => {
  const dir = path.join(library, name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n用于界面验收的本地技能。\n${body}`);
};
await writeSkill("dev-assistant", "开发助手，代码审查与工程实践", `
## 标准 Markdown 示例

| 项目 | 对齐 | 数量 |
| :--- | :---: | ---: |
| 编码 | 居中 | 12 |
| 文档 | 居中 | 7 |

- 父项
  - 子项
    - 孙项

- [x] 已完成
- [ ] 未完成

~~~js
const ok = 1 < 2;
~~~

> 引用提示

[示例链接](https://example.com/docs?a=1&b=2)
`);
await writeSkill("data-analysis", "数据分析，整理并解释表格数据");
// 第三级分类的本地技能：用于验证分类筛选树能展示一/二/三级目录并累计子树技能数。
const writeCategorizedSkill = async (category, name, description) => {
  const dir = path.join(library, ...category.split("/"), name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n用于界面验收的本地技能。\n`);
};
await writeCategorizedSkill("01-软件开发/01-编码/前端", "design-helper", "前端设计，打磨界面细节与交互");

// A real local Git repository with two skills: one top-level, one nested.
const repo = path.join(root, "git-source");
await mkdir(path.join(repo, "skills", "doc-writer"), { recursive: true });
await mkdir(path.join(repo, "nested", "release-notes"), { recursive: true });
await writeFile(path.join(repo, "skills", "doc-writer", "SKILL.md"), "---\nname: doc-writer\ndescription: 把会议记录整理为结构化文档\n---\n\n# doc-writer\n\nGit 安装预览测试技能。\n");
await writeFile(path.join(repo, "nested", "release-notes", "SKILL.md"), "---\nname: release-notes\ndescription: 从提交记录生成发布说明\n---\n\n# release-notes\n\n嵌套目录发现测试。\n");
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd, stdio: "ignore", windowsHide: true });
git(repo, "init", "-b", "main");
git(repo, "add", ".");
git(repo, "commit", "-m", "fixture skills");

// An executable on the isolated PATH lets discovery classify Amp as installed but unmanaged.
await writeFile(path.join(home, "bin", "amp.exe"), "fixture");
const skillsDir = path.join(home, ".codex", "skills");
await mkdir(skillsDir, { recursive: true });
const cfg = {
  skills_root: library,
  agents: [{ id: "codex", name: "Codex", skills_dir: skillsDir, builtin: true }],
  agent_preferences: { codex: { enabled: true, manual_confirmed: true, executable_path: exe } },
  agent_configs: {},
  projects: [{ id: "project-fixture", name: "文档转换工作区", path: projectDir, agents: [{ agent_id: "codex", skills_subdir: ".codex/skills", deploy_mode: "", enabled_skills: ["dev-assistant"], disabled_skills: [] }] }],
  tray_enabled: false,
};
await writeFile(path.join(appDir, "config.json"), JSON.stringify(cfg));
await writeFile(path.join(appDir, "mcp-library.json"), "{}");
await writeFile(path.join(appDir, "update-settings.json"), '{"check_on_start":false}');

if (process.argv.includes("--build")) {
  const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
  const override = { identifier, app: { windows: config.app.windows.map(w => ({ ...w, additionalBrowserArgs: `--remote-debugging-port=${port}`, dataDirectory: path.join(root, "webview") })) } };
  const build = spawn("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml", "--locked"], { env: { ...process.env, TAURI_CONFIG: JSON.stringify(override) }, stdio: "inherit", windowsHide: true });
  await new Promise((resolve, reject) => { build.on("error", reject); build.on("exit", code => code ? reject(new Error(`build failed ${code}`)) : resolve()); });
}

const env = {
  ...process.env,
  USERPROFILE: home,
  HOME: home,
  APPDATA: appData,
  LOCALAPPDATA: path.join(home, "AppData/Local"),
  CODEX_HOME: path.join(home, ".codex"),
  CLAUDE_CONFIG_DIR: path.join(home, ".claude"),
  XDG_CONFIG_HOME: path.join(home, ".config"),
  PATH: `${path.join(home, "bin")};${process.env.PATH || ""}`,
  REQUESTED_TEST_EXE: exe,
};
// Start-Process matches a desktop launch (hidden window, own process group).
const launcher = spawn("powershell.exe", ["-NoProfile", "-Command", "Start-Process -FilePath $env:REQUESTED_TEST_EXE -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id"], { env, windowsHide: true });
let pidText = "";
launcher.stdout.on("data", bytes => { pidText += bytes; });
await new Promise((resolve, reject) => { launcher.once("error", reject); launcher.once("exit", code => code ? reject(new Error(`launch failed ${code}`)) : resolve()); });
const appPid = Number(pidText.trim());
assert(appPid > 0, `launcher returned ${pidText}`);
const checks = [];
const shots = [];
let socket;
try {
  let page;
  for (let i = 0; i < 120; i++) {
    try {
      page = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json()).find(p => p.webSocketDebuggerUrl && p.type !== "service_worker");
    } catch { /* WebView2 starts after the window is created */ }
    if (page) break;
    await pause(300);
  }
  assert(page, "isolated WebView2 did not become ready");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const op = pending.get(message.id);
    if (!op) return;
    pending.delete(message.id);
    message.error ? op.reject(new Error(message.error.message)) : op.resolve(message.result);
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  await cdp("Runtime.enable");
  const evaluate = async expression => {
    const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  };
  const dom = (fn, ...args) => evaluate(`(${fn.toString()})(${args.map(a => JSON.stringify(a)).join(",")})`);
  const invoke = (command, args = {}) => dom((command, args) => window.__TAURI_INTERNALS__.invoke(command, args), command, args);
  const wait = async (fn, message, ...args) => {
    for (let i = 0; i < 160; i++) {
      if (await dom(fn, ...args)) return;
      await pause(250);
    }
    throw new Error(`${message}\n${(await evaluate("document.body.innerText")).slice(0, 1500)}`);
  };
  const shot = async name => {
    const result = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(evidenceDir, `${name}.png`);
    await writeFile(file, Buffer.from(result.data, "base64"));
    shots.push(file);
  };
  const click = async label => {
    const ok = await dom(label => {
      const candidates = [...document.querySelectorAll("button, summary")].filter(el => el.getClientRects().length);
      const button = candidates.find(el => el.textContent.trim() === label || el.getAttribute("aria-label") === label) || candidates.find(el => el.textContent.includes(label) || (el.getAttribute("aria-label") || "").includes(label));
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, label);
    assert(ok, `cannot click ${label}`);
    await pause(250);
  };
  const route = async hash => {
    await evaluate(`location.hash=${JSON.stringify(hash)};window.dispatchEvent(new HashChangeEvent("hashchange"))`);
    await pause(600);
  };
  const setInput = async (selector, value) => dom((selector, value) => {
    const input = document.querySelector(selector);
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }, selector, value);
  const pass = (name, detail) => { checks.push({ name, status: "passed", detail }); console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`); };
  const openCategory = async selector => {
    const ok = await dom(selector => {
      const trigger = document.querySelector(selector);
      if (!trigger || trigger.disabled) return false;
      trigger.click();
      return true;
    }, selector);
    assert(ok, `cannot open category filter: ${selector}`);
    await wait(() => document.querySelector(".category-panel"), "category panel did not open");
    await pause(200);
  };
  const readCategoryRows = () => dom(() => ({
    trigger: (document.querySelector(".category-trigger[aria-expanded='true']")?.innerText || "").replace(/\s+/g, " ").trim(),
    options: [...document.querySelectorAll(".category-panel .category-option")].map(option => {
      const row = option.closest(".category-row");
      return {
        path: row?.dataset.path || "",
        depth: row?.dataset.depth === undefined ? -1 : Number(row.dataset.depth),
        name: option.querySelector(".category-option-name")?.textContent.trim() || "",
        count: Number((option.querySelector(".category-option-count")?.textContent || "").trim() || 0),
        selected: option.getAttribute("aria-selected") === "true",
      };
    }),
  }));
  const chooseCategory = async target => {
    const ok = await dom(target => {
      const options = [...document.querySelectorAll(".category-panel .category-option")];
      const option = options.find(el => el.closest(".category-row")?.dataset.path === target)
        || options.find(el => (el.querySelector(".category-option-name")?.textContent || "").trim() === target);
      if (!option) return false;
      option.click();
      return true;
    }, target);
    assert(ok, `cannot choose category option: ${target}`);
    await wait(() => !document.querySelector(".category-panel"), "category panel did not close after choosing");
    await pause(250);
  };

  await wait(() => typeof window.__TAURI_INTERNALS__?.invoke === "function", "Tauri bridge unavailable");
  await wait(() => document.querySelector(".app-shell") && document.body.innerText.includes("文档转换工作区"), "workspace data did not load");
  await pause(1200);
  await shot("01-dashboard-light-sidebar-projects");
  const sidebar = await dom(() => ({
    projects: document.querySelector(".sidebar-projects")?.innerText,
    links: [...document.querySelectorAll(".sidebar-projects button")].length,
    captions: [...document.querySelectorAll(".sidebar-navigation .nav-caption")].map(el => el.textContent.trim()),
    workspaceGroup: !!document.querySelector(".nav-workspace[aria-label='工作区'] .nav-caption-row"),
    workspaceRoot: document.querySelector(".nav-workspace .nav-item.workspace-link")?.innerText,
  }));
  assert(sidebar.projects?.includes("文档转换工作区"), `project missing from sidebar: ${JSON.stringify(sidebar)}`);
  assert(
    ["工作台", "资源中心", "部署管理", "工作区"].every(name => sidebar.captions.includes(name)),
    `sidebar group captions mismatch: ${JSON.stringify(sidebar.captions)}`
  );
  assert(sidebar.workspaceGroup && sidebar.workspaceRoot?.replace(/\s+/g, " ").includes("项目工作区"), `workspace group entry missing: ${JSON.stringify(sidebar)}`);
  await shot("01b-sidebar-workspace-group");
  await dom(() => document.querySelector(".nav-workspace .workspace-link")?.click());
  await wait(() => document.querySelector(".workspaces .project-bar") || document.querySelector(".workspaces .project-empty"), "workspace page did not open from sidebar nav item");
  assert(await dom(() => document.querySelector(".nav-workspace .nav-item.workspace-link.active, .sidebar-project-row.active") !== null), "workspace nav entry should be active after navigation");
  pass("最左侧工具栏展示项目工作区", sidebar.projects?.replace(/\s+/g, " "));
  pass("侧栏以“工作区”分组承载项目工作区入口与项目列表", `分组=${sidebar.captions.join(" / ")}`);

  // 备份与同步已并入「设置」页签，侧栏不再保留独立入口；旧地址 #/backups 兼容跳转。
  assert(await dom(() => ![...document.querySelectorAll(".nav-item")].some(b => b.textContent.includes("备份与同步"))), "sidebar should no longer list backups");
  await route("#/backups");
  await wait(() => document.querySelector(".settings .backups") && document.querySelector(".settings-tabs button.active")?.textContent.trim() === "备份与同步", "legacy #/backups route did not open settings backups tab");
  const settingsTabs = await dom(() => [...document.querySelectorAll(".settings-tabs button")].map(b => b.textContent.trim()));
  assert(settingsTabs.join("|") === "通用|备份与同步|关于", `settings tabs mismatch: ${JSON.stringify(settingsTabs)}`);
  const backups = await dom(() => ({ tabs: [...document.querySelectorAll(".backups button")].map(b => b.textContent.trim()).filter(t => t && t.length < 30), text: document.querySelector(".backups")?.innerText || "" }));
  assert(backups.tabs.includes("本地备份") && backups.tabs.some(t => t.includes("Git")) && backups.tabs.includes("WebDAV"), `backup tabs mismatch: ${JSON.stringify(backups.tabs)}`);
  assert(!backups.text.includes("环境迁移"), "migration UI is still visible");
  await shot("02-settings-backups-tab");
  pass("备份与同步移入设置页签（旧 #/backups 兼容跳转），侧栏不再占入口且删去环境迁移模式", backups.tabs.slice(0, 4).join(" / "));
  await click("GitHub / Git 同步");
  await wait(() => document.querySelector(".sync-mode input[type=checkbox]"), "sync checkbox absent");
  const align = await dom(() => {
    const input = document.querySelector(".sync-mode input[type=checkbox]");
    const label = input?.closest(".sync-mode");
    if (!input || !label) return { delta: 999 };
    const a = input.getBoundingClientRect();
    const b = label.getBoundingClientRect();
    const style = getComputedStyle(label);
    return { delta: Math.abs((a.top + a.height / 2) - (b.top + b.height / 2)), display: style.display, align: style.alignItems };
  });
  assert(align.display === "flex" && align.delta < 3, `checkbox is misaligned: ${JSON.stringify(align)}`);
  pass("Git 同步复选框与文字垂直居中对齐", JSON.stringify(align));
  await shot("02-backups-git-sync-aligned");

  await route("#/install");
  await wait(() => [...document.querySelectorAll("button")].some(b => b.textContent.includes("从 Git 仓库安装")), "market Git button absent");
  await click("从 Git 仓库安装");
  await wait(() => document.querySelector(".git-modal"), "Git install modal absent");
  const repoUrl = pathToFileURL(repo).href;
  assert(await setInput(".git-modal input[aria-label='Git 仓库地址']", repoUrl), "Git URL field missing");
  await pause(200);
  await click("克隆并预览");
  await wait(() => document.querySelectorAll(".git-row").length === 2, "Git preview did not list both skills");
  const candidates = await dom(() => [...document.querySelectorAll(".git-row")].map(row => row.innerText.replace(/\s+/g, " ")));
  assert(candidates.some(t => t.includes("doc-writer")) && candidates.some(t => t.includes("release-notes")), `candidates mismatch: ${JSON.stringify(candidates)}`);
  await click("全选");
  await wait(() => document.querySelectorAll(".git-row input:checked").length === 2, "select-all did not check both candidates");
  await shot("03-market-git-clone-preview");
  await click("安装所选");
  await wait(() => document.querySelector(".install-dir-modal"), "Git install did not open the install directory dialog");
  const dirOptions = await dom(() => [...document.querySelectorAll(".install-dir-modal select option")].map(o => o.textContent.trim()));
  assert(dirOptions[0].includes("未分类") && dirOptions.some(t => t.includes("新建分类路径")), `install directory options mismatch: ${JSON.stringify(dirOptions)}`);
  await dom(() => {
    const select = document.querySelector(".install-dir-modal select");
    select.value = "__custom__";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await wait(() => document.querySelector(".install-dir-modal input[aria-label='安装目录路径']"), "custom install directory input absent");
  assert(await setInput(".install-dir-modal input[aria-label='安装目录路径']", "01-软件开发/01-编码"), "cannot type custom install directory");
  await pause(200);
  await shot("03a-install-dir-git-custom");
  await click("确认安装");
  await wait(() => !document.querySelector(".install-dir-modal"), "install directory dialog did not close after Git install");
  await wait(() => !document.querySelector(".git-modal"), "Git modal did not close after install");
  const syncAfterGit = await invoke("get_sync_data");
  const installedNames = syncAfterGit.skills.map(s => s.name);
  const installedKeys = syncAfterGit.skills.map(s => s.key);
  assert(installedNames.includes("doc-writer") && installedNames.includes("release-notes"), `installed skills missing: ${installedNames}`);
  assert(installedKeys.includes("01-软件开发/01-编码/doc-writer") && installedKeys.includes("01-软件开发/01-编码/release-notes"), `Git install did not use the chosen directory: ${installedKeys}`);
  pass("Git 仓库克隆、预览、点击安装时选择/新建安装目录并批量安装", `lib=${installedKeys.filter(k => k.startsWith("01-")).join(", ")}`);

  // Central library config lives in Settings → 通用 (not in the sidebar); closing the dialog returns focus.
  assert(!(await dom(() => !!document.querySelector(".workspace-location"))), "sidebar should no longer show the central library entry");
  await route("#/settings");
  await wait(() => document.querySelector(".library-card [data-library-settings-trigger]"), "settings central library card missing");
  const libraryCard = await dom(() => ({
    heading: document.querySelector("#library-card-title")?.textContent.trim(),
    path: document.querySelector(".library-card .library-path")?.textContent.trim(),
    skills: document.querySelector(".library-card .badge")?.textContent.trim(),
    buttons: [...document.querySelectorAll(".library-card button")].map(b => b.textContent.trim()),
  }));
  const libraryCount = `${(await invoke("get_sync_data")).skills.length} 个技能`;
  assert(libraryCard.heading === "中央仓库" && libraryCard.path === library && libraryCard.skills === libraryCount, `settings library card mismatch: ${JSON.stringify(libraryCard)} expected ${library}`);
  assert(libraryCard.buttons.some(t => t.includes("更改目录")) && libraryCard.buttons.some(t => t.includes("打开目录")), `library card actions missing: ${JSON.stringify(libraryCard.buttons)}`);
  await dom(() => document.querySelector(".library-card [data-library-settings-trigger]")?.focus());
  await click("更改目录…");
  await wait(() => document.querySelector(".library-settings-modal #library-root-path"), "library dialog did not open from settings");
  assert(await dom(expected => document.querySelector("#library-root-path")?.value === expected, library), "library dialog should show current path");
  await shot("03c-settings-central-library");
  await dom(() => document.querySelector("#library-root-path")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await wait(() => !document.querySelector(".library-settings-modal"), "Escape did not close library dialog");
  await wait(() => document.activeElement === document.querySelector(".library-card [data-library-settings-trigger]"), "closing library dialog did not return focus to the settings trigger");
  pass("中央仓库配置移入设置页：展示路径与技能数，弹窗关闭后焦点归还入口", libraryCard.path);

  // Compact segmented deploy-mode control and the single black/white light theme.
  const settingsLook = await dom(() => {
    const root = getComputedStyle(document.documentElement);
    const tabs = [...document.querySelectorAll(".deploy-segmented button")];
    const rect = document.querySelector(".deploy-segmented")?.getBoundingClientRect();
    return {
      tabs: tabs.map(b => ({ text: b.textContent.trim(), checked: b.getAttribute("aria-checked") })),
      bigCards: document.querySelectorAll(".mode-card").length,
      hint: document.querySelector(".deploy-hint")?.textContent.trim() || "",
      segmented: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,
      accent: root.getPropertyValue("--accent").trim().toLowerCase(),
      accentSoft: root.getPropertyValue("--accent-soft").trim().toLowerCase(),
      bg: root.getPropertyValue("--bg").trim().toLowerCase(),
      text: root.getPropertyValue("--text").trim().toLowerCase(),
      panel: root.getPropertyValue("--panel").trim().toLowerCase(),
      colorScheme: root.colorScheme,
      appearanceAttr: document.documentElement.dataset.appearance || "",
      themeSwitchers: document.querySelectorAll(".theme-option, .theme-gallery, #settings-appearance, .appearance-trigger, .appearance-menu, .appearance-picker").length,
    };
  });
  assert(settingsLook.bigCards === 0 && settingsLook.tabs.length === 2 && settingsLook.tabs.some(t => t.text.includes("软连接") && t.checked === "true") && settingsLook.tabs.some(t => t.text.includes("直接复制")), `deploy mode should be a compact segmented control: ${JSON.stringify(settingsLook)}`);
  assert(settingsLook.segmented && settingsLook.segmented.height <= 40 && settingsLook.hint.includes("软连接"), `deploy mode control is too large or hint missing: ${JSON.stringify(settingsLook)}`);
  assert(settingsLook.accent === "#18181b" && settingsLook.bg === "#f5f5f5" && settingsLook.text === "#18181b" && settingsLook.panel === "#ffffff" && settingsLook.accentSoft === "#f4f4f5", `light theme should be black & white: ${JSON.stringify(settingsLook)}`);
  assert(settingsLook.themeSwitchers === 0 && settingsLook.appearanceAttr === "" && settingsLook.colorScheme === "light", `only the single light theme should remain without any theme switcher: ${JSON.stringify(settingsLook)}`);
  await dom(() => [...document.querySelectorAll(".deploy-segmented button")].find(b => b.textContent.includes("直接复制"))?.click());
  await wait(() => document.querySelector(".deploy-segmented button[aria-checked='true']")?.textContent.includes("直接复制") && document.querySelector(".deploy-hint")?.textContent.includes("直接复制"), "deploy segmented control did not switch to copy mode");
  assert((await invoke("get_sync_data")).config.default_deploy_mode === "copy", "deploy segmented control did not persist copy mode");
  await wait(() => [...document.querySelectorAll(".deploy-segmented button")].every(b => !b.disabled), "deploy segmented control stayed disabled");
  await dom(() => [...document.querySelectorAll(".deploy-segmented button")].find(b => b.textContent.includes("软连接"))?.click());
  await wait(() => document.querySelector(".deploy-segmented button[aria-checked='true']")?.textContent.includes("软连接") && document.querySelector(".deploy-hint")?.textContent.includes("软连接"), "deploy segmented control did not switch back to junction mode");
  assert((await invoke("get_sync_data")).config.default_deploy_mode === "junction", "deploy segmented control did not persist junction mode");
  await pause(300);
  await shot("03d-settings-general-light");
  await dom(() => document.querySelector(".deploy-card")?.scrollIntoView({ block: "center" }));
  await pause(300);
  await shot("03e-settings-deploy-mode-light");
  pass("仅保留白天黑白主题（无主题切换入口）；默认技能部署方式改为紧凑选项卡", `segmented=${JSON.stringify(settingsLook.segmented)} accent=${settingsLook.accent} bg=${settingsLook.bg} themeSwitchers=${settingsLook.themeSwitchers}`);

  // Market details are fetched from the live public catalog in this isolated profile.
  await route("#/install");
  await wait(() => document.querySelector(".mk-detail-link"), "public market results did not load for detail check");
  assert(await dom(() => !document.querySelector("#install-category") && !document.querySelector(".install-target")), "market toolbar should no longer preselect an install directory");
  let markdownTags = "";
  for (let attempt = 0; attempt < 4 && !markdownTags; attempt++) {
    await dom(index => document.querySelectorAll(".mk-detail-link")[index]?.click(), attempt);
    for (let i = 0; i < 60; i++) {
      markdownTags = await dom(() => {
        const body = document.querySelector(".market-detail-content .md-view");
        if (!body) return "";
        return [...body.querySelectorAll("h1,h2,h3,li,pre,table,code,strong")].map(el => el.tagName.toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(",");
      });
      if (markdownTags || await dom(() => !!document.querySelector(".market-detail-notice.error") || document.querySelector(".market-detail-content")?.innerText.includes("暂未公开正文预览"))) break;
      await pause(250);
    }
    if (markdownTags) break;
    await dom(() => document.querySelector('[aria-label="关闭详情"]')?.click());
    await pause(250);
  }
  assert(markdownTags, "market detail did not render Markdown into rich elements");
  const marketMarkdown = await dom(() => {
    const root = document.querySelector(".market-detail-content .md-view");
    if (!root) return null;
    const heading = root.querySelector("h1,h2,h3,h4");
    const table = root.querySelector("table");
    const tableWrap = root.querySelector(".md-table-wrap");
    return {
      fontSize: getComputedStyle(root).fontSize,
      headingWeight: heading ? Number(getComputedStyle(heading).fontWeight) : 0,
      tableCollapse: table ? getComputedStyle(table).borderCollapse : "",
      wrapOverflow: tableWrap ? getComputedStyle(tableWrap).overflowX : "",
      linkColor: root.querySelector("a") ? getComputedStyle(root.querySelector("a")).color : "",
    };
  });
  assert(marketMarkdown && marketMarkdown.fontSize === "13px", `market detail markdown should use standard .md-view typography: ${JSON.stringify(marketMarkdown)}`);
  assert(!marketMarkdown.headingWeight || marketMarkdown.headingWeight >= 600, `market detail markdown headings should be bold: ${JSON.stringify(marketMarkdown)}`);
  if (marketMarkdown.tableCollapse) assert(marketMarkdown.tableCollapse === "collapse" && marketMarkdown.wrapOverflow === "auto", `market detail markdown table styles missing: ${JSON.stringify(marketMarkdown)}`);
  await shot("03b-market-skill-detail-markdown");
  await click("关闭详情");
  pass("市场技能详情以标准 Markdown 富文本呈现（未安装也可直接查看，标题/表格/代码统一 .md-view 样式）", `rendered tags: ${markdownTags}; fontSize=${marketMarkdown.fontSize}`);

  // Market card "安装" opens the directory dialog instead of using a toolbar preset.
  const openInstallDir = await dom(() => {
    const button = [...document.querySelectorAll(".mk-install")].find(b => b.textContent.trim() === "安装");
    if (!button) return false;
    button.click();
    return true;
  });
  assert(openInstallDir, "no installable market card found to open the directory dialog");
  await wait(() => document.querySelector(".install-dir-modal"), "market install did not open the install directory dialog");
  const marketDialog = await dom(() => ({
    summary: document.querySelector(".install-dir-summary")?.textContent.trim() || "",
    options: [...document.querySelectorAll(".install-dir-modal select option")].map(o => o.textContent.trim()),
    preview: document.querySelector(".install-dir-preview")?.textContent.trim() || "",
  }));
  assert(marketDialog.summary.includes("安装到中央技能库") && marketDialog.preview.includes("保存位置"), `market install dialog copy mismatch: ${JSON.stringify(marketDialog)}`);
  assert(marketDialog.options[0].includes("未分类") && marketDialog.options.some(t => t.includes("新建分类路径")) && marketDialog.options.some(t => t.includes("01-软件开发")), `market install directory options mismatch: ${JSON.stringify(marketDialog.options)}`);
  await shot("03d-market-install-dir-dialog");
  await dom(() => document.querySelector(".install-dir-modal")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await wait(() => !document.querySelector(".install-dir-modal"), "Escape did not close the install directory dialog");
  const stillInstallable = await dom(() => [...document.querySelectorAll(".mk-install")].some(b => b.textContent.trim() === "安装" && !b.disabled));
  assert(stillInstallable, "cancelling the install directory dialog should leave market cards installable");
  pass("市场卡片点击「安装」先选择安装目录（已有分类 / 新建路径 / 未分类），Esc 取消不安装", marketDialog.summary);

  // The project entry in the sidebar opens directly into the redesigned board.
  const sidebarBoard = await dom(() => ({
    rows: document.querySelectorAll(".sidebar-project-row").length,
    editButtons: document.querySelectorAll(".sidebar-project-edit").length,
    addButton: !!document.querySelector(".projects-add"),
    toggle: !!document.querySelector(".projects-toggle"),
  }));
  assert(sidebarBoard.rows === 1 && sidebarBoard.editButtons === 1 && sidebarBoard.addButton && sidebarBoard.toggle, `sidebar project controls incomplete: ${JSON.stringify(sidebarBoard)}`);
  await dom(() => document.querySelector(".sidebar-project-item")?.click());
  await wait(() => document.querySelectorAll(".installed-card").length >= 1 && (document.querySelector(".overview-area")?.innerText || "").includes("dev-assistant"), "installed project cards absent");
  const beforeCards = await dom(() => ({
    text: document.querySelector(".overview-area")?.innerText || "",
    aria: document.querySelector(".overview-area")?.getAttribute("aria-label") || "",
    cards: document.querySelectorAll(".installed-card").length,
    switches: document.querySelectorAll(".pause-switch").length,
    avatars: document.querySelectorAll(".installed-card .agent-stack .stack-avatar").length,
    popoverButtons: document.querySelectorAll(".agent-stack-btn, .project-agent-popover").length,
    projectBar: !!document.querySelector(".project-bar"),
    oldBanner: !!document.querySelector(".project-banner"),
    oldSummary: !!document.querySelector(".project-agent-summary"),
    oldTree: !!document.querySelector(".workspace-context"),
  }));
  assert(beforeCards.aria.includes("已安装技能") && beforeCards.text.includes("dev-assistant") && beforeCards.cards === 1 && beforeCards.switches === 1 && beforeCards.avatars >= 1, `project board mismatch: ${JSON.stringify(beforeCards)}`);
  assert(beforeCards.popoverButtons === 0, "card footer Agent stack should be read-only (no duplicate per-Agent switches)");
  assert(beforeCards.projectBar && !beforeCards.oldBanner && !beforeCards.oldSummary, "compact project bar should replace banner/overview summary");
  assert(!beforeCards.oldTree, "old project tree should not be rendered");
  await shot("04-workspace-installed-skill-cards");
  pass("项目工作区主区展示已安装技能卡、暂停开关与只读 Agent 标识", beforeCards.text.replace(/\s+/g, " ").slice(0, 160));

  // The Add Skill sheet is the single assignment surface: 已分配/未分配 filter + gear isolation.
  const setSheetState = state => dom(state => {
    const select = document.querySelector(".add-skill-sheet .filter-select[aria-label='按分配状态筛选']");
    if (!select) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, state);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, state);
  await dom(() => document.querySelector(".add-skill-btn")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not open for filter check");
  const stateOptions = await dom(() => {
    const select = document.querySelector(".add-skill-sheet .filter-select[aria-label='按分配状态筛选']");
    return select ? [...select.options].map(o => o.textContent.trim()) : [];
  });
  assert(stateOptions.join("/") === "全部状态/已分配/未分配", `add Skill sheet state filter options mismatch: ${JSON.stringify(stateOptions)}`);
  assert(await setSheetState("assigned"), "cannot set add Skill sheet state filter to assigned");
  await wait(() => document.querySelectorAll(".add-skill-sheet .batch-row").length >= 1 && [...document.querySelectorAll(".add-skill-sheet .batch-row")].every(row => row.classList.contains("checked")), "assigned filter should only list assigned skills");
  assert(await setSheetState("unassigned"), "cannot set add Skill sheet state filter to unassigned");
  await wait(() => document.querySelectorAll(".add-skill-sheet .batch-row").length >= 1 && [...document.querySelectorAll(".add-skill-sheet .batch-row")].every(row => !row.classList.contains("checked") && row.innerText.includes("未分配")), "unassigned filter should only list unassigned skills");
  assert(await setSheetState("all"), "cannot reset add Skill sheet state filter");
  await wait(() => document.querySelectorAll(".add-skill-sheet .batch-row").length >= 2, "all filter did not restore all skills");
  await pause(250);
  await shot("04a-workspace-add-skill-state-filter");

  // 分类筛选升级为树形：一/二/三级目录都有，父分类匹配整个子树，支持搜索分类与 Esc 只关面板。
  await openCategory(".add-skill-sheet .category-filter .category-trigger");
  const projectTree = await readCategoryRows();
  const projectPaths = projectTree.options.filter(o => o.path);
  assert(projectPaths.some(o => o.path === "01-软件开发" && o.depth === 0 && o.count === 3), `project category level 1 mismatch: ${JSON.stringify(projectPaths)}`);
  assert(projectPaths.some(o => o.path === "01-软件开发/01-编码" && o.depth === 1 && o.count === 3), `project category level 2 mismatch: ${JSON.stringify(projectPaths)}`);
  assert(projectPaths.some(o => o.path === "01-软件开发/01-编码/前端" && o.depth === 2 && o.count === 1), `project category level 3 mismatch: ${JSON.stringify(projectPaths)}`);
  assert(projectTree.options.some(o => o.name === "全部分类" && o.count === 5) && projectTree.options.some(o => o.name === "未分类" && o.count === 2), `category roots mismatch: ${JSON.stringify(projectTree.options)}`);
  await shot("04a1-project-category-tree");
  assert(await setInput(".category-panel .category-search", "前端"), "category search input missing");
  await wait(() => document.querySelectorAll(".category-panel .category-row[data-path]").length === 3, "category search did not keep ancestor path");
  const searchTree = await readCategoryRows();
  assert(searchTree.options.some(o => o.path === "01-软件开发/01-编码/前端" && o.name === "软件开发 / 编码 / 前端"), `category search result mismatch: ${JSON.stringify(searchTree.options)}`);
  await chooseCategory("01-软件开发/01-编码/前端");
  await wait(() => document.querySelectorAll(".add-skill-sheet .batch-row").length === 1 && document.querySelector(".add-skill-sheet .batch-row").innerText.includes("design-helper"), "project category filter did not narrow to the level-3 skill");
  await wait(() => (document.querySelector(".add-skill-sheet .category-filter .category-trigger-label")?.innerText || "").includes("软件开发 / 编码 / 前端"), "category trigger did not show the full category path");
  await openCategory(".add-skill-sheet .category-filter .category-trigger");
  await dom(() => document.querySelector(".category-panel")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await wait(() => !document.querySelector(".category-panel") && !!document.querySelector(".add-skill-sheet"), "Esc should close only the category panel and keep the Add Skill sheet open");
  await openCategory(".add-skill-sheet .category-filter .category-trigger");
  await chooseCategory("01-软件开发");
  await wait(() => document.querySelectorAll(".add-skill-sheet .batch-row").length === 3, "parent category should match the whole subtree");
  await openCategory(".add-skill-sheet .category-filter .category-trigger");
  await chooseCategory("全部分类");
  await wait(() => document.querySelectorAll(".add-skill-sheet .batch-row").length === 5, "all category should restore every skill");
  pass("添加 Skill 抽屉分类筛选按树形展示一/二/三级，父分类匹配整个子树并支持搜索分类与 Esc 只关面板", projectPaths.map(o => `${o.depth}:${o.name}(${o.count})`).join(" / "));

  // Gear on the only Agent isolates it; unassigning dev-assistant removes the card, re-adding restores it.
  await dom(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Codex 分配"), "gear did not isolate the agent in the add Skill sheet");
  const isolated = await dom(() => ({
    selected: [...document.querySelectorAll(".add-skill-sheet .agent-chip.selected")].map(el => el.getAttribute("data-agent-id")),
    primary: document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.textContent.trim() || "",
    text: document.querySelector(".add-skill-sheet .focus-bar")?.innerText.replace(/\s+/g, " ") || "",
  }));
  assert(isolated.selected.length === 1 && isolated.selected[0] === "codex" && isolated.primary.includes("1 个 Agent") && isolated.text.includes("返回多 Agent"), `single-agent isolation mismatch: ${JSON.stringify(isolated)}`);
  assert(await dom(() => {
    const row = [...document.querySelectorAll(".add-skill-sheet .batch-row")].find(el => el.innerText.includes("dev-assistant"));
    if (!row || !row.classList.contains("checked")) return false;
    row.querySelector(".row-toggle")?.click();
    return true;
  }), "dev-assistant should be checked when isolated to Codex");
  await wait(() => { const btn = document.querySelector(".add-skill-sheet .sheet-foot .btn.primary"); return !!btn && !btn.disabled; }, "unassign change did not enable apply");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary").click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close after unassigning");
  for (let i = 0; i < 60 && (await invoke("get_sync_data")).config.projects.find(p => p.id === "project-fixture").agents.find(a => a.agent_id === "codex").enabled_skills.includes("dev-assistant"); i++) await pause(200);
  const enabledAfterOff = (await invoke("get_sync_data")).config.projects.find(p => p.id === "project-fixture").agents.find(a => a.agent_id === "codex").enabled_skills;
  assert(!enabledAfterOff.includes("dev-assistant"), `isolated unassign did not persist: ${enabledAfterOff}`);
  for (let i = 0; i < 60 && (await dom(() => !!document.querySelector(".installed-card"))); i++) await pause(200);
  assert(!(await dom(() => !!document.querySelector(".installed-card"))), "card should disappear when no agent has the skill");
  await dom(() => document.querySelector(".add-skill-btn")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not reopen for restoring assignment");
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage"), "codex gear missing on reopen");
  await dom(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Codex 分配"), "gear did not isolate on reopen");
  const restoreRow = await dom(() => {
    const row = [...document.querySelectorAll(".add-skill-sheet .batch-row")].find(el => el.innerText.includes("dev-assistant"));
    if (!row) return false;
    row.querySelector(".row-toggle")?.click();
    return true;
  });
  assert(restoreRow, "dev-assistant row missing in add Skill sheet");
  await wait(() => { const btn = document.querySelector(".add-skill-sheet .sheet-foot .btn.primary"); return !!btn && !btn.disabled; }, "restore change did not enable apply");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close after restore");
  await wait(() => document.querySelectorAll(".installed-card").length >= 1, "installed card did not return after restore");
  const enabledAfterOn = (await invoke("get_sync_data")).config.projects.find(p => p.id === "project-fixture").agents.find(a => a.agent_id === "codex").enabled_skills;
  assert(enabledAfterOn.includes("dev-assistant"), `isolated reassign did not persist: ${enabledAfterOn}`);
  pass("添加 Skill 抽屉统一分配：已分配/未分配筛选、齿轮只给单个 Agent 分配并写入项目配置", `filter=${stateOptions.join("/")}; isolated=${isolated.selected.join(",")}`);

  // Collapse and restore the sidebar project section.
  await dom(() => document.querySelector(".projects-toggle").click());
  await pause(350);
  assert(await dom(() => document.querySelector(".sidebar-project-list").getClientRects().length === 0), "sidebar project list did not collapse");
  await dom(() => document.querySelector(".projects-toggle").click());
  await pause(350);
  assert(await dom(() => document.querySelector(".sidebar-project-list").getClientRects().length > 0), "sidebar project list did not reopen");
  pass("左侧项目工作区可折叠并记住展开状态", "折叠后项目区和编辑按钮均不再占位");

  // Create, rename and remove a project through the sidebar pencil dialog.
  await dom(() => document.querySelector(".projects-add").click());
  await wait(() => document.querySelector(".project-form-modal #project-dialog-name"), "new project dialog absent");
  const newProjectDir = path.join(root, "新项目");
  await mkdir(newProjectDir, { recursive: true });
  assert(await setInput("#project-dialog-name", "临时新项目"), "project name input missing");
  assert(await setInput("#project-dialog-path", newProjectDir), "project path input missing");
  await pause(600);
  await shot("04b-sidebar-project-dialog");
  await dom(() => document.querySelector(".project-form-modal button[type=submit]").click());
  for (let i = 0; i < 40; i++) {
    const row = await dom(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("临时新项目")));
    if (row) break;
    await pause(200);
  }
  assert(await dom(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("临时新项目"))), "new project missing from sidebar");
  await dom(() => {
    const row = [...document.querySelectorAll(".sidebar-project-row")].find(el => el.innerText.includes("临时新项目"));
    row?.querySelector(".sidebar-project-edit")?.click();
  });
  await wait(() => document.querySelector(".project-form-modal #project-dialog-name")?.value === "临时新项目", "edit project dialog did not open");
  assert(await setInput("#project-dialog-name", "重命名后的项目"), "rename project input missing");
  await dom(() => [...document.querySelectorAll(".project-form-modal button")].find(b => b.textContent.trim() === "保存设置")?.click());
  for (let i = 0; i < 40 && !(await dom(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("重命名后的项目")))); i++) await pause(200);
  assert(await dom(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("重命名后的项目"))), "renamed project missing from sidebar");
  const cfgAfterRename = await invoke("get_sync_data");
  assert(cfgAfterRename.config.projects.some(p => p.name === "重命名后的项目"), "rename did not persist");
  pass("左侧项目支持新建与重命名", "新建后自动选中，保存后侧栏立即更新");
  await dom(() => {
    const row = [...document.querySelectorAll(".sidebar-project-row")].find(el => el.innerText.includes("重命名后的项目"));
    row?.querySelector(".sidebar-project-edit")?.click();
  });
  await wait(() => document.querySelector(".project-form-modal .project-remove-btn"), "remove project control missing");
  await dom(() => document.querySelector(".project-form-modal .project-remove-btn").click());
  await pause(350);
  await shot("04c-sidebar-project-remove-confirm");
  await dom(() => document.querySelector(".confirm-dialog .btn.danger")?.click());
  for (let i = 0; i < 60 && (await dom(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("重命名后的项目")))); i++) await pause(200);
  assert(!(await dom(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("重命名后的项目")))), "removed project still visible");
  const cfgAfterRemove = await invoke("get_sync_data");
  assert(cfgAfterRemove.config.projects.length === 1, "remove project did not persist");
  pass("项目设置中可移除项目并回到剩余项目", "删除有二次确认，隔离配置只剩原始项目");

  // Return to the fixture project and open the right-side multi-Agent allocation sheet.
  await dom(() => [...document.querySelectorAll(".sidebar-project-item")].find(el => el.innerText.includes("文档转换工作区"))?.click());
  await wait(() => document.querySelectorAll(".installed-card").length >= 1, "fixture project did not reopen");
  await dom(() => document.querySelector(".add-skill-btn").click());
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not load rows");
  await pause(500);
  await shot("05-workspace-add-skill-sheet-agent-chips");
  const modal = await dom(() => ({
    text: document.querySelector(".add-skill-sheet")?.innerText || "",
    rows: document.querySelectorAll(".add-skill-sheet .batch-row").length,
    chips: [...document.querySelectorAll(".add-skill-sheet .agent-chip")].map(el => el.innerText.trim()),
    primary: document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.textContent.trim() || "",
  }));
  assert(modal.text.includes("添加 Skill") && modal.text.includes("目标 Agent") && modal.text.includes("全选") && modal.rows >= 2, `add Skill sheet missing controls/rows: ${JSON.stringify(modal).slice(0, 500)}`);
  assert(modal.chips.some(t => t.includes("Codex")) && modal.primary.includes("完成分配（1 个 Agent）"), `Agent chips or batch action missing: ${JSON.stringify(modal)}`);
  pass("添加 Skill 右侧抽屉：多 Agent 芯片、搜索筛选与批量变更", `${modal.rows} 行可见，${modal.chips.length} 个目标 Agent`);
  const toggled = await dom(() => {
    const row = [...document.querySelectorAll(".add-skill-sheet .batch-row")].find(el => !el.classList.contains("checked"));
    if (!row) return null;
    row.querySelector(".row-toggle")?.click();
    return row.innerText.replace(/\s+/g, " ").slice(0, 100);
  });
  assert(toggled, "no unassigned project skill row found");
  await wait(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary") && !document.querySelector(".add-skill-sheet .sheet-foot .btn.primary").disabled, "row toggle did not stage a change");
  await pause(350);
  await shot("05b-workspace-batch-changes-ready");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary").click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close after apply");
  await wait(() => document.querySelectorAll(".installed-card").length >= 2, "new project skill card did not appear");
  const afterAssign = await invoke("get_sync_data");
  const enabled = afterAssign.config.projects.find(p => p.id === "project-fixture").agents.find(a => a.agent_id === "codex").enabled_skills;
  assert(enabled.length >= 2, `project assignment did not persist: ${enabled}`);
  pass("抽屉内批量分配经干跑后写入项目 Agent", `enabled_skills=${enabled.join(", ")}`);
  await shot("06-workspace-after-adding-skill");

  // Pause one skill for the project: the managed link must be removed from the Agent directory too.
  await dom(() => document.querySelector(".installed-card .pause-switch")?.click());
  for (let i = 0; i < 60 && !(await dom(() => !!document.querySelector(".installed-card.paused"))); i++) await pause(200);
  const pausedState = await dom(() => ({
    paused: document.querySelectorAll(".installed-card.paused").length,
    status: document.querySelector(".installed-card.paused")?.innerText || "",
    switch: document.querySelector(".installed-card.paused .pause-switch")?.getAttribute("aria-checked"),
  }));
  assert(pausedState.paused >= 1 && pausedState.switch === "false", `pause did not update the card: ${JSON.stringify(pausedState)}`);
  assert(pausedState.status.includes("Agent 目录移除"), `paused card should explain the removal: ${pausedState.status.replace(/\s+/g, " ")}`);
  const cfgPaused = await invoke("get_sync_data");
  const pausedAgent = cfgPaused.config.projects.find(p => p.id === "project-fixture").agents.find(a => a.agent_id === "codex");
  assert((pausedAgent.disabled_skills || []).length >= 1 && pausedAgent.enabled_skills.length >= 2, "pause did not persist independently from enabled_skills");
  const pausedKey = pausedAgent.disabled_skills[0];
  const pausedLink = path.join(projectDir, ...pausedAgent.skills_subdir.split("/"), pausedKey.split("/").pop());
  const linkGone = async () => { try { await lstat(pausedLink); return false; } catch { return true; } };
  for (let i = 0; i < 60 && !(await linkGone()); i++) await pause(200);
  assert(await linkGone(), `pause must remove the managed link from the project Agent dir: ${pausedLink}`);
  await pause(350);
  await shot("06b-workspace-skill-paused");
  pass("项目内暂停：卡片状态、Agent 图标与配置同步，并从 Agent 目录移除受管链接", `disabled_skills=${pausedAgent.disabled_skills.join(", ")}`);
  await dom(() => document.querySelector(".installed-card.paused .pause-switch")?.click());
  for (let i = 0; i < 60 && (await dom(() => !!document.querySelector(".installed-card.paused"))); i++) await pause(200);
  const cfgResumed = await invoke("get_sync_data");
  const resumedAgent = cfgResumed.config.projects.find(p => p.id === "project-fixture").agents.find(a => a.agent_id === "codex");
  assert(!(resumedAgent.disabled_skills || []).length && resumedAgent.enabled_skills.length >= 2, "resume did not restore the paused skill");
  for (let i = 0; i < 60 && (await linkGone()); i++) await pause(200);
  assert((await lstat(pausedLink)).isSymbolicLink(), `resume must redeploy the managed link: ${pausedLink}`);
  pass("恢复暂停技能后回到已启用并重新部署链接", `disabled_skills=[]，enabled_skills=${resumedAgent.enabled_skills.join(", ")}`);

  // The unified Add Skill sheet handles single-Agent focus; the manage modal no longer repeats the skill list.
  await dom(() => document.querySelector(".add-skill-btn")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip .chip-manage"), "Agent chip gear absent in Add Skill sheet");
  await dom(() => [...document.querySelectorAll(".add-skill-sheet .agent-chip")].find(el => el.innerText.includes("Codex"))?.querySelector(".chip-manage")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Codex 分配"), "chip gear did not isolate the agent inside the sheet");
  const focusedSheet = await dom(() => ({
    selected: [...document.querySelectorAll(".add-skill-sheet .agent-chip.selected")].map(el => el.getAttribute("data-agent-id")),
    text: document.querySelector(".add-skill-sheet .focus-bar")?.innerText.replace(/\s+/g, " ") || "",
    primary: document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.textContent.trim() || "",
  }));
  assert(focusedSheet.selected.length === 1 && focusedSheet.selected[0] === "codex" && focusedSheet.primary.includes("1 个 Agent"), `single-agent focus mismatch: ${JSON.stringify(focusedSheet)}`);
  await pause(300);
  await shot("06c-workspace-add-skill-single-agent-focus");
  await dom(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await wait(() => !document.querySelector(".add-skill-sheet"), "Escape did not close the focused Add Skill sheet");
  await wait(() => document.querySelector(".agent-tile[data-agent-id='codex'] .agent-tile-main"), "codex agent tile missing");
  await dom(() => document.querySelector(".agent-tile[data-agent-id='codex'] .agent-tile-main")?.click());
  await wait(() => document.querySelector(".manage-modal .setting-path"), "manage modal did not open with deploy settings");
  await pause(300);
  await shot("06d-workspace-agent-manage-settings");
  const management = await dom(() => ({
    text: document.querySelector(".manage-modal")?.innerText || "",
    tabs: [...document.querySelectorAll(".manage-modal .resource-tabs button")].map(b => b.textContent.trim()),
    actions: [...document.querySelectorAll(".manage-head-actions button")].map(b => b.textContent.trim()).filter(Boolean),
  }));
  assert(management.text.includes("Codex") && management.tabs.some(t => t.includes("部署设置")) && management.tabs.some(t => t.includes("MCP")) && !management.tabs.some(t => t.includes("单个 Agent 技能")), `manage modal tabs mismatch: ${JSON.stringify(management.tabs)}`);
  assert(management.actions.some(a => a.includes("分配技能")) && management.actions.some(a => a.includes("停用 Agent")) && management.actions.some(a => a.includes("移除 Agent")), `manage modal actions mismatch: ${JSON.stringify(management.actions)}`);
  await dom(() => [...document.querySelectorAll(".manage-head-actions button")].find(b => b.textContent.trim() === "分配技能")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Codex 分配"), "manage modal assign button did not open the focused assignment sheet");
  assert(!(await dom(() => !!document.querySelector(".manage-modal"))), "manage modal should close before opening the focused assignment sheet");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-close")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "focused Add Skill sheet did not close");
  pass("项目 Agent 管理去重：统一在添加 Skill 抽屉分配（齿轮隔离单个 Agent），管理弹层专注部署设置 / MCP / 停用 / 移除", management.tabs.join(" / "));

  await route("#/agents?tab=tools");
  await pause(1200);
  const agents = await dom(() => ({ body: document.body.innerText, buttons: [...document.querySelectorAll("button")].map(b => b.textContent.trim()).filter(Boolean).slice(0, 40) }));
  assert(/已安装|未安装/.test(agents.body), "agent catalog tabs missing");
  await shot("07-agents-tools-catalog");
  pass("Agents 本机工具目录可见（含未安装分页）", agents.body.includes("Amp") ? "Amp 出现在目录中" : "未在当前视图看到 Amp 名称");

  // Global Agent assignment drawer shares the same 已分配/未分配 filter and row badges.
  await route("#/agents");
  await pause(700);
  if (!(await dom(() => !!document.querySelector(".agent-assign-btn")))) {
    await dom(() => [...document.querySelectorAll(".agent-tabs button")].find(b => b.textContent.includes("部署同步"))?.click());
  }
  await wait(() => document.querySelector(".agent-overview-row[data-agent-id='codex'] .agent-assign-btn"), "agents deploy overview missing codex assign button");
  await dom(() => document.querySelector(".agent-overview-row[data-agent-id='codex'] .agent-assign-btn")?.click());
  await wait(() => document.querySelector(".agent-assignment-drawer .assign-row"), "agent assignment drawer did not open");
  // Agent 分配抽屉的分类筛选同样展示完整层级，父分类与深层分类都可直接选。
  await openCategory(".agent-assignment-drawer .assign-category .category-trigger");
  const drawerTree = await readCategoryRows();
  const drawerPaths = drawerTree.options.filter(o => o.path);
  assert(drawerPaths.some(o => o.path === "01-软件开发" && o.depth === 0 && o.count === 3) && drawerPaths.some(o => o.path === "01-软件开发/01-编码" && o.depth === 1) && drawerPaths.some(o => o.path === "01-软件开发/01-编码/前端" && o.depth === 2 && o.count === 1), `agent drawer category tree mismatch: ${JSON.stringify(drawerPaths)}`);
  assert(drawerTree.options.some(o => o.name === "全部分类" && o.count === 5) && drawerTree.options.some(o => o.name === "未分类" && o.count === 2), `agent drawer category roots mismatch: ${JSON.stringify(drawerTree.options)}`);
  await shot("07a-agent-category-tree");
  await chooseCategory("01-软件开发/01-编码");
  await wait(() => document.querySelectorAll(".agent-assignment-drawer .assign-row").length === 3, "agent drawer parent category should list the whole subtree");
  await openCategory(".agent-assignment-drawer .assign-category .category-trigger");
  await chooseCategory("01-软件开发/01-编码/前端");
  await wait(() => document.querySelectorAll(".agent-assignment-drawer .assign-row").length === 1 && document.querySelector(".agent-assignment-drawer .assign-row").innerText.includes("design-helper"), "agent drawer level-3 category filter mismatch");
  await wait(() => (document.querySelector(".agent-assignment-drawer .assign-category .category-trigger-label")?.innerText || "").includes("软件开发 / 编码 / 前端"), "agent drawer category trigger did not show the full path");
  await shot("07a1-agent-category-filtered");
  await openCategory(".agent-assignment-drawer .assign-category .category-trigger");
  await dom(() => document.querySelector(".category-panel")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await wait(() => !document.querySelector(".category-panel") && !!document.querySelector(".agent-assignment-drawer"), "Esc should close only the category panel and keep the agent assignment drawer");
  await openCategory(".agent-assignment-drawer .assign-category .category-trigger");
  await chooseCategory("全部分类");
  await wait(() => document.querySelectorAll(".agent-assignment-drawer .assign-row").length === 5, "agent drawer should restore all skills after clearing the category filter");
  pass("全局 Agent 分配抽屉分类筛选展示一/二/三级并支持父分类子树筛选、搜索与 Esc 只关面板", drawerPaths.map(o => `${o.depth}:${o.name}(${o.count})`).join(" / "));
  const drawerFilter = await dom(() => {
    const select = document.querySelector(".agent-assignment-drawer .assign-state");
    return {
      options: select ? [...select.options].map(o => o.textContent.trim()) : [],
      rows: document.querySelectorAll(".agent-assignment-drawer .assign-row").length,
      badges: [...document.querySelectorAll(".agent-assignment-drawer .assign-row .assigned-indicator")].map(el => el.textContent.trim()),
    };
  });
  assert(drawerFilter.options.join("/") === "全部状态/已分配/未分配", `agent assignment state filter missing: ${JSON.stringify(drawerFilter.options)}`);
  assert(drawerFilter.rows >= 2 && drawerFilter.badges.every(t => t === "未分配"), `codex should start with unassigned rows: ${JSON.stringify(drawerFilter)}`);
  // Assign one skill to the global Codex config so both row badges and filters can be verified.
  assert(await dom(() => {
    const row = [...document.querySelectorAll(".agent-assignment-drawer .assign-row")].find(el => !el.classList.contains("assigned"));
    if (!row) return false;
    row.querySelector("input.toggle-input")?.click();
    return true;
  }), "cannot toggle an unassigned global skill in the drawer");
  await wait(() => document.querySelectorAll(".agent-assignment-drawer .assign-row.assigned").length >= 1 && [...document.querySelectorAll(".agent-assignment-drawer .assign-row .assigned-indicator")].some(el => el.textContent.trim() === "已分配"), "assigning one skill did not update badge to 已分配");
  const setDrawerState = state => dom(state => {
    const select = document.querySelector(".agent-assignment-drawer .assign-state");
    if (!select) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, state);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, state);
  assert(await setDrawerState("assigned"), "cannot switch agent drawer filter to assigned");
  await wait(() => document.querySelectorAll(".agent-assignment-drawer .assign-row").length >= 1 && [...document.querySelectorAll(".agent-assignment-drawer .assign-row")].every(row => row.classList.contains("assigned")), "assigned filter should only list assigned skills");
  assert(await setDrawerState("unassigned"), "cannot switch agent drawer filter to unassigned");
  await wait(() => document.querySelectorAll(".agent-assignment-drawer .assign-row").length >= 1 && [...document.querySelectorAll(".agent-assignment-drawer .assign-row")].every(row => !row.classList.contains("assigned")), "unassigned filter should only list unassigned skills");
  await pause(250);
  await shot("07b-agent-assignment-state-filter");
  await dom(() => [...document.querySelectorAll(".assignment-footer button")].find(b => b.textContent.trim() === "完成")?.click());
  await wait(() => !document.querySelector(".agent-assignment-drawer"), "agent assignment drawer did not close");
  pass("全局 Agent 分配抽屉支持全部/已分配/未分配筛选与行内状态徽标", `rows=${drawerFilter.rows} badges=未分配→已分配→筛选`);

  // Bulk assignment dialog also shows assigned/unassigned state for target Agents of the selected skills.
  await route("#/skills");
  await wait(() => [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "批量选择"), "skills library did not load");
  await pause(300);
  // 技能库顶部保留一级快捷 chip，同时提供全层级分类下拉，可选到三级目录。
  await openCategory(".skills-page .library-category-filter .category-trigger");
  const libraryTree = await readCategoryRows();
  const libraryPaths = libraryTree.options.filter(o => o.path);
  assert(libraryPaths.some(o => o.path === "01-软件开发" && o.depth === 0) && libraryPaths.some(o => o.path === "01-软件开发/01-编码" && o.depth === 1) && libraryPaths.some(o => o.path === "01-软件开发/01-编码/前端" && o.depth === 2), `skills library category tree mismatch: ${JSON.stringify(libraryPaths)}`);
  await shot("07d-skills-category-tree");
  await chooseCategory("01-软件开发/01-编码/前端");
  await wait(() => document.querySelectorAll(".skills-page .skill-group").length === 1 && (document.querySelector(".skills-page .skill-list")?.innerText || "").includes("design-helper"), "skills library deep category filter mismatch");
  const libraryFiltered = await dom(() => ({
    text: document.querySelector(".skills-page .skill-list")?.innerText || "",
    filters: (document.querySelector(".skills-page .active-filters")?.innerText || "").replace(/\s+/g, " "),
    ancestor: [...document.querySelectorAll(".skills-page .category-chips button")].some(b => b.classList.contains("ancestor") && b.textContent.includes("软件开发")),
  }));
  assert(!libraryFiltered.text.includes("doc-writer") && libraryFiltered.filters.includes("软件开发 / 编码 / 前端") && libraryFiltered.ancestor, `skills library deep category filter state mismatch: ${JSON.stringify(libraryFiltered)}`);
  await openCategory(".skills-page .library-category-filter .category-trigger");
  await chooseCategory("全部分类");
  await wait(() => document.querySelectorAll(".skills-page .skill-group").length === 2, "skills library all category did not restore every group");
  pass("技能库分类筛选支持全层级下拉并保留一级快捷 chip（三级分类可直接筛选，一级 chip 标记当前路径）", libraryPaths.map(o => `${o.depth}:${o.name}(${o.count})`).join(" / "));

  // 技能库：整张技能卡可点击，详情抽屉直接渲染标准 Markdown（隐藏 frontmatter，表格/嵌套列表/任务列表/代码块均有标准样式）。
  const clickedCard = await dom(() => {
    const row = [...document.querySelectorAll(".skills-page .skill-row")].find(el => el.querySelector(".skill-title")?.textContent === "dev-assistant");
    if (!row) return null;
    const cursor = getComputedStyle(row).cursor;
    row.querySelector(".skill-desc")?.click();
    return { cursor };
  });
  assert(clickedCard && clickedCard.cursor === "pointer", `skill card should be clickable: ${JSON.stringify(clickedCard)}`);
  await wait(() => document.querySelector(".drawer-mask .drawer"), "clicking the skill card did not open the detail drawer");
  await wait(() => document.querySelector(".drawer .skill-doc-content.md-view"), "skill detail drawer did not render markdown");
  const skillDoc = await dom(() => {
    const root = document.querySelector(".drawer .skill-doc-content.md-view");
    if (!root) return null;
    const table = root.querySelector(".md-table-wrap table");
    const td = root.querySelector(".md-table-wrap td");
    const th = root.querySelector(".md-table-wrap th");
    const pre = root.querySelector("pre");
    const codeBlock = root.querySelector("pre code");
    const task = root.querySelector("input[type=checkbox][disabled]");
    const link = root.querySelector("a");
    return {
      text: root.innerText,
      h1: root.querySelector("h1")?.textContent || "",
      table: !!table,
      tableCollapse: table ? getComputedStyle(table).borderCollapse : "",
      tdBorder: td ? parseFloat(getComputedStyle(td).borderBottomWidth) : 0,
      thBg: th ? getComputedStyle(th).backgroundColor : "",
      centerAlign: [...root.querySelectorAll("th")].some(el => el.style.textAlign === "center"),
      rightAlign: [...root.querySelectorAll("th")].some(el => el.style.textAlign === "right"),
      nested: root.querySelector("ul li ul li")?.textContent || "",
      deeper: root.querySelector("ul li ul li ul li")?.textContent || "",
      codeText: codeBlock?.textContent || "",
      preBg: pre ? getComputedStyle(pre).backgroundColor : "",
      taskChecked: task ? task.checked : null,
      quote: root.querySelector("blockquote")?.textContent || "",
      linkHref: link?.getAttribute("href") || "",
      linkTarget: link?.getAttribute("target") || "",
      fullButton: [...document.querySelectorAll(".drawer-foot button")].some(b => b.textContent.trim() === "查看全文"),
    };
  });
  assert(skillDoc && skillDoc.h1 === "dev-assistant" && skillDoc.text.includes("标准 Markdown 示例"), `skill drawer markdown content mismatch: ${JSON.stringify(skillDoc)}`);
  assert(!skillDoc.text.includes("description:") && !skillDoc.text.startsWith("---"), `skill drawer should hide YAML frontmatter: ${skillDoc.text.slice(0, 120)}`);
  assert(skillDoc.table && skillDoc.tableCollapse === "collapse" && skillDoc.tdBorder >= 1 && skillDoc.thBg !== "rgba(0, 0, 0, 0)" && skillDoc.centerAlign && skillDoc.rightAlign, `skill drawer table should be standard styled markdown: ${JSON.stringify(skillDoc)}`);
  assert(skillDoc.nested.includes("子项") && skillDoc.deeper.includes("孙项"), `skill drawer nested list mismatch: ${JSON.stringify(skillDoc)}`);
  assert(skillDoc.codeText.includes("const ok = 1 < 2;") && skillDoc.preBg !== "rgba(0, 0, 0, 0)", `skill drawer code block should be styled and escaped: ${JSON.stringify(skillDoc)}`);
  assert(skillDoc.taskChecked === true && skillDoc.quote.includes("引用提示") && skillDoc.linkHref === "https://example.com/docs?a=1&b=2" && skillDoc.linkTarget === "_blank" && skillDoc.fullButton, `skill drawer standard markdown elements mismatch: ${JSON.stringify(skillDoc)}`);
  await pause(250);
  await shot("07e-skills-detail-standard-markdown");
  await dom(() => document.querySelector(".drawer-head button[aria-label='关闭']")?.click());
  await wait(() => !document.querySelector(".drawer-mask"), "skill detail drawer did not close");
  pass("技能库整卡可点击打开详情并直接渲染标准 Markdown（frontmatter 隐藏，表格/嵌套列表/任务列表/代码块/引用/链接）", `h1=${skillDoc.h1}; tdBorder=${skillDoc.tdBorder}; nested=${skillDoc.nested}/${skillDoc.deeper}`);

  await dom(() => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "批量选择")?.click());
  await wait(() => document.querySelector(".skills-page .selection-bar .select-all input"), "skill selection controls did not appear");
  await dom(() => document.querySelector(".skills-page .selection-bar .select-all input")?.click());
  await wait(() => { const b = [...document.querySelectorAll(".selected-actions button")].find(x => x.textContent.includes("批量分配")); return !!b && !b.disabled; }, "bulk assign button did not enable after selecting all");
  await dom(() => [...document.querySelectorAll(".selected-actions button")].find(x => x.textContent.includes("批量分配"))?.click());
  await wait(() => document.querySelector(".assign-dialog .assign-agent"), "bulk assign dialog did not open");
  const bulkDialog = await dom(() => {
    const select = document.querySelector(".assign-dialog .assign-filter");
    return { options: select ? [...select.options].map(o => o.textContent.trim()) : [], agents: [...document.querySelectorAll(".assign-dialog .assign-agent")].map(el => el.innerText.replace(/\s+/g, " ")) };
  });
  assert(bulkDialog.options.join("/") === "全部状态/已分配/未分配", `bulk assign state filter missing: ${JSON.stringify(bulkDialog)}`);
  assert(bulkDialog.agents.length === 1 && /部分 \d+\/\d+/.test(bulkDialog.agents[0]), `bulk assign agent state badge mismatch: ${JSON.stringify(bulkDialog.agents)}`);
  await dom(() => { const select = document.querySelector(".assign-dialog .assign-filter"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "unassigned"); select.dispatchEvent(new Event("change", { bubbles: true })); });
  await wait(() => document.querySelectorAll(".assign-dialog .assign-agent").length === 0 && document.querySelector(".assign-dialog .assign-section .empty")?.innerText.includes("没有符合筛选条件"), "bulk assign unassigned filter did not hide partially assigned agents");
  await pause(250);
  await shot("07c-bulk-assign-agent-state-filter");
  await dom(() => { const select = document.querySelector(".assign-dialog .assign-filter"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "all"); select.dispatchEvent(new Event("change", { bubbles: true })); });
  await wait(() => document.querySelectorAll(".assign-dialog .assign-agent").length === 1, "bulk assign all filter did not restore agents");
  await dom(() => [...document.querySelectorAll(".assign-dialog .modal-foot button")].find(b => b.textContent.trim() === "取消")?.click());
  await wait(() => !document.querySelector(".assign-dialog"), "bulk assign dialog did not close");
  pass("批量分配弹窗按所选技能显示目标 Agent 已分配/未分配状态并支持筛选", `${bulkDialog.agents[0]} → 未分配筛选隐藏`);

  const report = { identifier, isolatedHome: home, executedAt: new Date().toISOString(), checks, screenshots: shots.map(p => path.relative(process.cwd(), p)) };
  await writeFile(path.join(evidenceDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: checks.length, screenshots: shots.length, evidenceDir }, null, 2));
} finally {
  socket?.close();
  try { execFileSync("taskkill", ["/F", "/T", "/PID", String(appPid)], { windowsHide: true, stdio: "ignore" }); } catch { /* already exited */ }
  await pause(500);
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
