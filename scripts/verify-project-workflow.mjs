// Isolated Windows WebView2 acceptance run for the project-level Agent → Skill workflow.
// Build with a VS developer environment: node scripts/verify-project-workflow.mjs --build
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const identifier = "com.agentskillhub.validation.project-workflow";
const port = 9248;
const root = await mkdtemp(path.join(tmpdir(), "agentskillhub-project-flow-"));
const home = path.join(root, "home");
const library = path.join(home, "skills-library");
const projectDir = path.join(root, "项目演练");
const newProjectDir = path.join(root, "新项目-界面验收");
const evidenceDir = path.resolve("_tmp/evidence-project-workflow");
const exe = path.join(path.resolve("src-tauri/target"), "debug/agentskillhub.exe");
const appData = path.join(home, "AppData/Roaming");
const appDir = path.join(appData, identifier);
await Promise.all([
  mkdir(library, { recursive: true }),
  mkdir(projectDir, { recursive: true }),
  mkdir(newProjectDir, { recursive: true }),
  mkdir(path.join(projectDir, ".codebuddy", "skills", "existing-skill"), { recursive: true }),
  mkdir(evidenceDir, { recursive: true }),
  mkdir(appDir, { recursive: true }),
  mkdir(path.join(home, "bin"), { recursive: true }),
]);

const writeSkill = async (name, description) => {
  const dir = path.join(library, name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n用于项目工作流界面验收的本地技能。\n`);
};
await writeSkill("dev-assistant", "开发助手，代码审查与工程实践");
await writeSkill("data-analysis", "数据分析，整理并解释表格数据");
await writeSkill("doc-writer", "把会议记录整理为结构化文档");

const skillDir = id => path.join(home, `.${id === "kimi-code" ? "kimi-code" : id}`, "skills");
const agentDefs = [
  { id: "codex", name: "Codex" },
  { id: "codebuddy", name: "CodeBuddy" },
  { id: "kimi-code", name: "Kimi Code" },
];
for (const agent of agentDefs) await mkdir(skillDir(agent.id), { recursive: true });
const cfg = {
  skills_root: library,
  default_deploy_mode: "copy",
  agents: agentDefs.map(agent => ({ id: agent.id, name: agent.name, skills_dir: skillDir(agent.id), builtin: true })),
  agent_preferences: Object.fromEntries(agentDefs.map(agent => [agent.id, { enabled: true, manual_confirmed: true, executable_path: exe }])),
  agent_configs: {},
  projects: [{ id: "project-fixture", name: "项目演练", path: projectDir, agents: [] }],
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
  XDG_CONFIG_HOME: path.join(home, ".config"),
  PATH: `${path.join(home, "bin")};${process.env.PATH || ""}`,
  PROJECT_WORKFLOW_EXE: exe,
};
const launcher = spawn("powershell.exe", ["-NoProfile", "-Command", "Start-Process -FilePath $env:PROJECT_WORKFLOW_EXE -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id"], { env, windowsHide: true });
let pidText = "";
launcher.stdout.on("data", bytes => { pidText += bytes; });
await new Promise((resolve, reject) => { launcher.once("error", reject); launcher.once("exit", code => code ? reject(new Error(`launch failed ${code}`)) : resolve()); });
const appPid = Number(pidText.trim());
assert(appPid > 0, `launcher returned ${pidText}`);
const checks = [];
const shots = [];
let socket;
let page;
const wait = async (fn, message, ...args) => {
  for (let i = 0; i < 160; i++) {
    if (await dom(fn, ...args)) return;
    await pause(250);
  }
  throw new Error(`${message}\n${(await evaluate("document.body.innerText")).slice(0, 1800)}`);
};
let dom;
let evaluate;
let invoke;
try {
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
  evaluate = async expression => {
    const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  };
  dom = (fn, ...args) => evaluate(`(${fn.toString()})(${args.map(a => JSON.stringify(a)).join(",")})`);
  invoke = (command, args = {}) => dom((command, args) => window.__TAURI_INTERNALS__.invoke(command, args), command, args);
  const shot = async name => {
    const result = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(evidenceDir, `${name}.png`);
    await writeFile(file, Buffer.from(result.data, "base64"));
    shots.push(file);
  };
  const setInput = async (selector, value) => dom((selector, value) => {
    const input = document.querySelector(selector);
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }, selector, value);
  const waitFor = async (fn, message, timeout = 60) => {
    for (let i = 0; i < timeout; i++) {
      if (await fn()) return true;
      await pause(200);
    }
    throw new Error(message);
  };
  const syncConfig = () => invoke("get_sync_data");
  const projectByName = async name => (await syncConfig()).config.projects.find(p => p.name === name);
  const projectAgent = async (projectName, agentId) => (await projectByName(projectName))?.agents.find(a => a.agent_id === agentId);
  const waitProjectAgent = (projectName, agentId) => waitFor(async () => !!await projectAgent(projectName, agentId), `${agentId} was not added to ${projectName}`);
  const waitProjectAgentGone = (projectName, agentId) => waitFor(async () => !(await projectAgent(projectName, agentId)), `${agentId} was not removed from ${projectName}`);
  const clickAgentTile = async id => {
    await waitFor(() => dom(id => {
      const el = document.querySelector(`.agent-tile[data-agent-id="${id}"] .agent-tile-main`);
      return !!el && !el.disabled;
    }, id), `agent tile ${id} is not clickable`);
    return dom(id => {
      const el = document.querySelector(`.agent-tile[data-agent-id="${id}"] .agent-tile-main`);
      if (!el || el.disabled) return false;
      el.focus();
      el.click();
      return true;
    }, id);
  };
  const pass = (name, detail) => { checks.push({ name, status: "passed", detail }); console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`); };
  const fileExists = async file => { try { await access(file); return true; } catch { return false; } };

  await wait(() => typeof window.__TAURI_INTERNALS__?.invoke === "function", "Tauri bridge unavailable");
  await wait(() => document.querySelector(".sidebar-project-item"), "sidebar projects did not load");
  await dom(() => { const item = [...document.querySelectorAll(".sidebar-project-item")].find(el => el.innerText.includes("项目演练")); item?.click(); });
  await wait(() => document.querySelectorAll(".agent-tile").length === 3, "enabled agents did not appear in step 1");
  await pause(400);

  // 1. 两步式首页 + 空的第二步状态
  const initial = await dom(() => ({
    steps: [...document.querySelectorAll(".step-card .step-copy h3")].map(el => el.textContent.trim()),
    tiles: [...document.querySelectorAll(".agent-tile")].map(el => {
      const main = el.querySelector(".agent-tile-main");
      const icon = el.querySelector(".tile-icon");
      return {
        id: el.getAttribute("data-agent-id"),
        cls: el.className,
        text: el.innerText.replace(/\s+/g, " ").trim(),
        title: main?.getAttribute("title") || "",
        height: Math.round(el.getBoundingClientRect().height),
        iconWidth: Math.round(icon?.getBoundingClientRect().width || 0),
        hasSubtext: !!el.querySelector("small, .tile-state"),
      };
    }),
    blankText: document.querySelector(".skills-step .overview-empty")?.innerText.replace(/\s+/g, " ") || "",
    addDisabled: document.querySelector(".add-skill-btn")?.disabled,
  }));
  assert.deepEqual(initial.steps, ["选择项目 Agent", "为项目 Agent 分配技能"], `step headings mismatch: ${JSON.stringify(initial.steps)}`);
  const syncAgents = (await syncConfig()).agents.map(a => a.agent.id);
  const stepText = await dom(() => document.querySelector(".agent-step")?.innerText.replace(/\s+/g, " "));
  assert(initial.tiles.length === 3 && initial.tiles.every(tile => !tile.cls.includes("in-project")), `all enabled agents must be listed dark: syncAgents=${JSON.stringify(syncAgents)} step=${stepText} tiles=${JSON.stringify(initial.tiles)}`);
  assert(initial.tiles.some(tile => tile.id === "codex" && tile.title.includes("点击加入本项目")), `dark tiles should invite click to add: ${JSON.stringify(initial.tiles)}`);
  const expectedNames = { codex: "Codex", codebuddy: "CodeBuddy", "kimi-code": "Kimi Code CLI" };
  assert(initial.tiles.every(tile => tile.text === expectedNames[tile.id]), `agent tile should only show icon + name: ${JSON.stringify(initial.tiles)}`);
  assert(initial.tiles.every(tile => tile.height <= 30 && tile.iconWidth <= 18 && !tile.hasSubtext), `agent tiles should stay tiny (<=30px, 16px icon, no subtext): ${JSON.stringify(initial.tiles)}`);
  const detectedTile = initial.tiles.find(tile => tile.id === "codebuddy");
  assert(detectedTile?.title.includes("项目中已有 .codebuddy 目录"), `detected directory hint missing: ${JSON.stringify(detectedTile)} detectedApi=${JSON.stringify(await invoke("detect_project_agents", { projectId: "project-fixture" }))} exists=${await fileExists(path.join(projectDir, ".codebuddy", "skills", "existing-skill"))}`);
  assert(initial.blankText.includes("先选择这个项目的 Agent") && initial.addDisabled === true, `empty project step 2 should ask for agents and disable add: ${JSON.stringify(initial)}`);
  await shot("01-workspace-two-steps-empty");

  // 2. 暗色 Agent 点一下加入项目（点亮），目录与配置持久化
  assert(await clickAgentTile("codex"), "cannot click dark codex tile");
  await waitProjectAgent("项目演练", "codex");
  assert(await clickAgentTile("codebuddy"), "cannot click dark codebuddy tile");
  await waitProjectAgent("项目演练", "codebuddy");
  await wait(() => document.querySelectorAll(".agent-tile.in-project").length === 2 && !document.querySelector(".tile-spinner"), "tiles did not light up after adding agents");
  await pause(300);
  assert(await dom(() => { const title = document.querySelector(".agent-tile[data-agent-id='codebuddy'] .agent-tile-main")?.getAttribute("title") || ""; return title.includes("已加入本项目") && title.includes(".codebuddy/skills"); }), "detected .codebuddy/skills directory was not preserved");
  const codexAdded = await projectAgent("项目演练", "codex");
  const codebuddyAdded = await projectAgent("项目演练", "codebuddy");
  assert(codexAdded.skills_subdir === ".codex/skills", `codex subdir mismatch: ${codexAdded.skills_subdir}`);
  assert(codebuddyAdded.skills_subdir === ".codebuddy/skills", `codebuddy subdir mismatch: ${codebuddyAdded.skills_subdir}`);
  await shot("02-workspace-agents-lit");
  pass("两步式项目工作区：暗色 Agent 点一下加入并点亮，检测到的专属目录被沿用", `codex=${codexAdded.skills_subdir}, codebuddy=${codebuddyAdded.skills_subdir}`);

  // 3. 添 Skill 抽屉：计划加入不落盘，取消无副作用
  await dom(() => { const b = document.querySelector(".add-skill-btn"); b?.focus(); b?.click(); });
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not open");
  await pause(350);
  const sheetInitial = await dom(() => ({
    chips: [...document.querySelectorAll(".add-skill-sheet .agent-chip")].map(el => ({ id: el.getAttribute("data-agent-id"), cls: el.className, gears: el.querySelectorAll(".chip-manage").length })),
    primary: document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.textContent.trim() || "",
    disabled: document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.disabled,
  }));
  assert(sheetInitial.chips.length === 3, `sheet should list all enabled agents: ${JSON.stringify(sheetInitial.chips)}`);
  assert(sheetInitial.chips.find(c => c.id === "kimi-code")?.cls.includes("pending"), "kimi-code should be shown as dark pending chip");
  assert(sheetInitial.chips.every(c => c.gears === 1), `every agent chip (including planned new agents) should expose the single-agent gear: ${JSON.stringify(sheetInitial.chips)}`);
  assert(sheetInitial.disabled === true, "apply should be disabled before any change");
  // 等上一步的 toast 消失（toast 固定在窗口右上角，会盖住标题栏命中区域）。
  await wait(() => !document.querySelector(".toast"), "toasts did not clear before titlebar hit test");
  const sheetGeometry = await dom(() => {
    const titlebar = document.querySelector(".window-titlebar");
    const layer = document.querySelector(".add-skill-layer");
    const sheet = document.querySelector(".add-skill-sheet");
    const bar = titlebar?.getBoundingClientRect();
    const layerRect = layer?.getBoundingClientRect();
    const sheetRect = sheet?.getBoundingClientRect();
    const point = document.elementFromPoint(20, 12);
    const control = document.querySelector(".window-controls button");
    const controlRect = control?.getBoundingClientRect();
    const controlHit = controlRect ? document.elementFromPoint(controlRect.left + controlRect.width / 2, controlRect.top + controlRect.height / 2) : null;
    return {
      titlebarHeight: Math.round(bar?.height || 0),
      layerTop: Math.round(layerRect?.top || 0),
      sheetTop: Math.round(sheetRect?.top || 0),
      titlebarHit: !!titlebar?.contains(point),
      controlHit: !!control?.contains(controlHit),
    };
  });
  assert(sheetGeometry.titlebarHeight === 38 && sheetGeometry.layerTop === 38 && sheetGeometry.sheetTop === 38, `right-side drawer must start below the window titlebar: ${JSON.stringify(sheetGeometry)}`);
  assert(sheetGeometry.titlebarHit && sheetGeometry.controlHit, `right-side drawer must not cover the window titlebar or its controls: ${JSON.stringify(sheetGeometry)}`);
  await shot("03-add-skill-sheet-initial");
  assert(await dom(() => { const chip = document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-toggle"); chip?.click(); return true; }), "cannot click dark kimi chip");
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-new"), "planned new agent badge missing");
  assert(!(await projectAgent("项目演练", "kimi-code")), "clicking a dark chip must not persist before 完成分配");
  await shot("04-add-skill-sheet-planned-new-agent");
  // 计划加入的新 Agent 也有齿轮：只给它一个分配，完成前仍不写入项目。
  await dom(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-manage")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Kimi Code"), "pending agent gear did not enter single-agent focus mode");
  const focusedPending = await dom(() => ({
    text: document.querySelector(".add-skill-sheet .focus-bar")?.innerText.replace(/\s+/g, " ") || "",
    selected: [...document.querySelectorAll(".add-skill-sheet .agent-chip.selected")].map(el => el.getAttribute("data-agent-id")),
    rows: document.querySelectorAll(".add-skill-sheet .batch-row").length,
    active: document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-manage")?.classList.contains("active"),
    primary: document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.textContent.trim() || "",
  }));
  assert(focusedPending.selected.length === 1 && focusedPending.selected[0] === "kimi-code" && focusedPending.active && focusedPending.rows >= 3, `single-agent focus for pending agent mismatch: ${JSON.stringify(focusedPending)}`);
  assert(focusedPending.text.includes("完成分配") && focusedPending.primary.includes("1 个 Agent"), `single-agent focus hint/action mismatch: ${JSON.stringify(focusedPending)}`);
  assert(!(await projectAgent("项目演练", "kimi-code")), "focusing a pending agent must not persist before apply");
  await shot("04b-add-skill-sheet-focus-pending-agent");
  await dom(() => document.querySelector(".add-skill-sheet .focus-bar .link-btn")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet .focus-bar"), "returning from single-agent focus did not clear focus bar");
  await dom(() => [...document.querySelectorAll(".add-skill-sheet .sheet-foot button")].find(b => b.textContent.trim() === "取消")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close on cancel");
  assert(!(await projectAgent("项目演练", "kimi-code")), "cancel must not persist planned agent");
  await wait(() => document.activeElement === document.querySelector(".add-skill-btn"), "cancel did not return focus to the add Skill trigger");
  assert(await dom(() => document.body.innerText.includes("未保存的更改已放弃")), "closing with planned changes should tell the user they were discarded");
  pass("添 Skill 抽屉：暗色 Agent 点亮为「计划加入」，点取消不会写入项目");

  // 3b. 抽屉关闭：焦点进入抽屉，点击遮罩或按 Esc 即卸载，不写入任何变更并把焦点还给触发按钮
  await dom(() => { const b = document.querySelector(".add-skill-btn"); b?.focus(); b?.click(); });
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not reopen for backdrop check");
  await pause(250);
  assert(await dom(() => document.activeElement === document.querySelector(".add-skill-sheet")), "opening add Skill sheet should move focus into the dialog");
  await dom(() => { const chip = document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-toggle"); chip?.click(); });
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-new"), "planned chip missing before backdrop close");
  await dom(() => document.querySelector(".add-skill-backdrop")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "clicking the backdrop did not close the add Skill sheet");
  assert(!(await projectAgent("项目演练", "kimi-code")), "backdrop close must not persist planned agent");
  await wait(() => document.activeElement === document.querySelector(".add-skill-btn"), "backdrop close did not return focus to the trigger");
  await dom(() => { const b = document.querySelector(".add-skill-btn"); b?.focus(); b?.click(); });
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not reopen for Esc check");
  await dom(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await wait(() => !document.querySelector(".add-skill-sheet"), "Escape did not close the add Skill sheet");
  await wait(() => document.activeElement === document.querySelector(".add-skill-btn"), "Escape close did not return focus to the trigger");
  pass("添 Skill 抽屉：× / 取消 / Esc / 点击遮罩关闭即彻底卸载并归还焦点，未保存计划全部丢弃");

  // 4. 完成分配：一次写入新 Agent 与技能，三个 Agent 各自写入专属目录
  await dom(() => { const b = document.querySelector(".add-skill-btn"); b?.focus(); b?.click(); });
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not reopen");
  await pause(250);
  assert(await dom(() => { const chip = document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'] .chip-toggle"); if (!chip || chip.classList.contains("selected")) return false; chip.click(); return true; }), "cannot select planned kimi chip");
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='kimi-code'].selected"), "kimi chip was not selected");
  const stagedRow = await dom(() => {
    const row = [...document.querySelectorAll(".add-skill-sheet .batch-row")].find(el => el.innerText.includes("data-analysis"));
    if (!row) return null;
    row.querySelector(".row-toggle")?.click();
    return row.innerText.replace(/\s+/g, " ").slice(0, 120);
  });
  assert(stagedRow, "data-analysis row missing in add Skill sheet");
  await waitFor(async () => !(await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.disabled)), "apply button still disabled after staging data-analysis");
  await shot("05-add-skill-sheet-ready-to-apply");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close after apply", 240);
  await waitProjectAgent("项目演练", "kimi-code");
  const kimiAdded = await projectAgent("项目演练", "kimi-code");
  assert(kimiAdded.skills_subdir === ".kimi-code/skills", `kimi subdir mismatch: ${kimiAdded.skills_subdir}`);
  const deployedPaths = {};
  for (const id of ["codex", "codebuddy", "kimi-code"]) {
    const pa = await projectAgent("项目演练", id);
    assert(pa.enabled_skills.includes("data-analysis"), `${id} should receive data-analysis: ${pa.enabled_skills}`);
    const target = path.join(projectDir, ...pa.skills_subdir.split("/"), "data-analysis", "SKILL.md");
    const content = await readFile(target, "utf8").catch(() => "");
    assert(content.includes("name: data-analysis"), `deployed skill file missing or wrong: ${target}`);
    deployedPaths[id] = target;
  }
  const subdirs = (await projectByName("项目演练")).agents.map(a => a.skills_subdir);
  assert(new Set(subdirs).size === 3 && !subdirs.includes(".agents/skills"), `agents should use dedicated dirs: ${subdirs}`);
  await wait(() => document.querySelectorAll(".installed-card").length >= 1 && document.querySelectorAll(".installed-card .agent-stack .stack-avatar").length >= 3, "installed cards or agent stack did not refresh");
  await pause(400);
  await shot("06-workspace-after-batch-assignment");
  pass("完成分配：新 Agent 与技能一次写入，Codex / CodeBuddy / Kimi Code 使用各自目录", subdirs.join(" / "));

  // 5. 添加 Skill 抽屉的齿轮：隔离单个 Agent 分配 / 取消，其他 Agent 不受影响
  await dom(() => document.querySelector(".add-skill-btn")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not reopen for single-agent assignment");
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage"), "codex gear missing in add Skill sheet");
  await dom(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Codex 分配"), "codex gear did not isolate the agent");
  const focusRow = await dom(() => {
    const row = [...document.querySelectorAll(".add-skill-sheet .batch-row")].find(el => el.innerText.includes("data-analysis"));
    if (!row) return null;
    const checked = row.classList.contains("checked");
    row.querySelector(".row-toggle")?.click();
    return { checked, text: row.innerText.replace(/\s+/g, " ").slice(0, 120) };
  });
  assert(focusRow?.checked === true, `isolated codex should show data-analysis as assigned: ${JSON.stringify(focusRow)}`);
  await waitFor(async () => !(await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.disabled)), "single-agent change did not enable apply");
  await pause(250);
  await shot("06a-add-skill-sheet-single-agent-focus");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close after single-agent apply", 240);
  await waitFor(async () => !(await projectAgent("项目演练", "codex")).enabled_skills.includes("data-analysis"), "isolated off did not persist for codex");
  assert((await projectAgent("项目演练", "codebuddy")).enabled_skills.includes("data-analysis") && (await projectAgent("项目演练", "kimi-code")).enabled_skills.includes("data-analysis"), "isolated change must not touch other agents");
  await waitFor(async () => !(await fileExists(deployedPaths["codex"])), "isolated off did not remove codex managed copy");
  await wait(() => document.querySelector(".installed-card")?.innerText.includes("已启用 · 2 个 Agent"), "card did not reflect 2 agents after one agent lost the skill");
  const partialCard = await dom(() => ({
    text: document.querySelector(".installed-card")?.innerText.replace(/\s+/g, " ") || "",
    avatars: document.querySelectorAll(".installed-card .agent-stack .stack-avatar").length,
  }));
  assert(partialCard.text.includes("已启用 · 2 个 Agent") && partialCard.avatars === 2, `card state after single-agent unassign mismatch: ${JSON.stringify(partialCard)}`);
  await pause(250);
  await shot("06b-workspace-partial-skill-card");
  await dom(() => document.querySelector(".add-skill-btn")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .batch-row"), "add Skill sheet did not reopen to restore codex");
  await wait(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage"), "codex gear missing on reopen");
  await dom(() => document.querySelector(".add-skill-sheet .agent-chip[data-agent-id='codex'] .chip-manage")?.click());
  await wait(() => document.querySelector(".add-skill-sheet .focus-bar")?.innerText.includes("只给 Codex 分配"), "codex gear did not isolate on reopen");
  await dom(() => { const row = [...document.querySelectorAll(".add-skill-sheet .batch-row")].find(el => el.innerText.includes("data-analysis")); row?.querySelector(".row-toggle")?.click(); });
  await waitFor(async () => !(await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.disabled)), "reassign change did not enable apply");
  await dom(() => document.querySelector(".add-skill-sheet .sheet-foot .btn.primary")?.click());
  await wait(() => !document.querySelector(".add-skill-sheet"), "add Skill sheet did not close after restoring codex", 240);
  await waitFor(async () => (await projectAgent("项目演练", "codex")).enabled_skills.includes("data-analysis"), "isolated on did not persist for codex");
  await waitFor(() => fileExists(deployedPaths["codex"]), "isolated on did not restore codex managed copy");
  await wait(() => document.querySelector(".installed-card")?.innerText.includes("已启用 · 3 个 Agent") && document.querySelectorAll(".installed-card .agent-stack .stack-avatar").length === 3, "card did not return to 3 agents after restoring codex");
  pass("齿轮隔离单 Agent 分配：只影响该 Agent，其余 Agent 与技能卡片状态同步", "3 个 Agent → 2 个（Codex 移除） → 恢复 3 个");

  // 5b. 关掉 / 再启用整个项目 Agent：停用移出受管副本并清理空目录、保留分配清单，启用后重新部署
  await dom(() => document.querySelector(".agent-tile[data-agent-id='kimi-code'] .agent-tile-pause")?.click());
  await waitFor(async () => (await projectAgent("项目演练", "kimi-code"))?.paused === true, "agent pause did not persist");
  assert((await projectAgent("项目演练", "kimi-code")).enabled_skills.includes("data-analysis"), "pausing an agent must keep its assignment list");
  await waitFor(async () => !(await fileExists(deployedPaths["kimi-code"])), "pausing an agent did not remove its managed copy");
  await waitFor(async () => !(await fileExists(path.join(projectDir, ".kimi-code"))), "pausing an agent did not prune the now-empty .kimi-code directory");
  await wait(() => document.querySelector(".agent-tile[data-agent-id='kimi-code']")?.classList.contains("paused"), "paused tile styling missing");
  await wait(() => document.querySelector(".installed-card.partial")?.innerText.includes("已启用 2/3 个 Agent"), "paused agent should reduce active skill count");
  await pause(300);
  assert(!(await dom(() => !!document.querySelector(".missing-agents-alert") || !!document.querySelector(".agent-tile.paused.missing"))), "paused agent must not be reported as a missing directory");
  await shot("06c-workspace-agent-paused");
  await dom(() => document.querySelector(".agent-tile[data-agent-id='kimi-code'] .agent-tile-pause")?.click());
  await waitFor(async () => (await projectAgent("项目演练", "kimi-code"))?.paused === false, "agent resume did not persist");
  await waitFor(() => fileExists(deployedPaths["kimi-code"]), "resuming an agent did not redeploy its skills");
  await wait(() => !document.querySelector(".agent-tile[data-agent-id='kimi-code']")?.classList.contains("paused"), "paused styling did not clear after resume");
  await waitFor(async () => !(await dom(() => !!document.querySelector(".installed-card.partial"))), "partial card state did not clear after resuming the agent");
  pass("Agent 可关掉再启用：停用移出受管副本并清理空目录、保留分配清单，启用后重新部署", "kimi-code paused/resumed");

  // 6. 暂停 / 恢复项目内技能：真实移除 / 恢复所有已分配 Agent 目录里的受管副本
  await dom(() => document.querySelector(".installed-card .pause-switch")?.click());
  await wait(() => !!document.querySelector(".installed-card.paused"), "skill pause did not update card");
  for (const id of ["codex", "codebuddy", "kimi-code"]) {
    const pa = await projectAgent("项目演练", id);
    assert((pa.disabled_skills || []).includes("data-analysis"), `pause did not persist for ${id}: ${JSON.stringify(pa.disabled_skills)}`);
    await waitFor(async () => !(await fileExists(deployedPaths[id])), `pause did not remove the managed copy in ${id}`);
    const diff = await invoke("compute_project_diff", { projectId: "project-fixture", agentId: id });
    assert(!diff.some(item => item.skill_key === "data-analysis"), `paused skill should not be planned for deploy again (${id}): ${JSON.stringify(diff)}`);
  }
  const pausedCard = await dom(() => ({
    text: document.querySelector(".installed-card.paused")?.innerText.replace(/\s+/g, " ") || "",
    style: getComputedStyle(document.querySelector(".installed-card.paused")).borderStyle,
  }));
  assert(pausedCard.text.includes("已从 3 个 Agent 目录移除") && pausedCard.style === "dashed", `paused card should clearly show removal: ${JSON.stringify(pausedCard)}`);
  await pause(250);
  await shot("07-workspace-skill-paused");
  await dom(() => document.querySelector(".installed-card.paused .pause-switch")?.click());
  await wait(() => !document.querySelector(".installed-card.paused"), "skill resume did not update card");
  for (const id of ["codex", "codebuddy", "kimi-code"]) {
    const pa = await projectAgent("项目演练", id);
    assert(!(pa.disabled_skills || []).includes("data-analysis"), `resume did not clear pause for ${id}`);
    await waitFor(() => fileExists(deployedPaths[id]), `resume did not redeploy the managed copy in ${id}`);
  }
  pass("项目技能停用即从全部 Agent 目录移除受管副本，恢复后重新部署，配置与磁盘一致");

  // 7. 已点亮 Agent 打开管理浮层：查看部署设置、确认移除弹窗盖在浮层之上
  assert(await clickAgentTile("codebuddy"), "cannot open manage modal from lit codebuddy tile");
  await wait(() => document.querySelector(".manage-modal"), "manage modal did not open");
  await pause(300);
  const manage = await dom(() => ({
    title: document.querySelector(".manage-title")?.innerText.replace(/\s+/g, " ") || "",
    tabs: [...document.querySelectorAll(".manage-modal .resource-tabs button")].map(b => b.textContent.trim()),
    actions: [...document.querySelectorAll(".manage-head-actions button")].map(b => b.textContent.trim()).filter(Boolean),
  }));
  assert(manage.title.includes("CodeBuddy") && manage.tabs.some(t => t.includes("部署设置")) && !manage.tabs.some(t => t.includes("单个 Agent 技能")), `manage modal incomplete or still duplicates the skill list: ${JSON.stringify(manage)}`);
  assert(manage.actions.some(a => a.includes("分配技能")) && manage.actions.some(a => a.includes("停用 Agent")), `manage modal actions missing: ${JSON.stringify(manage.actions)}`);
  await pause(250);
  await shot("08-agent-manage-deploy-settings");
  await dom(() => [...document.querySelectorAll(".manage-modal .resource-tabs button")].find(b => b.textContent.trim() === "部署设置")?.click());
  await wait(() => document.querySelector(".manage-modal .setting-path"), "deploy settings tab did not render");
  const settingPath = await dom(() => document.querySelector(".manage-modal .setting-path")?.textContent.trim() || "");
  assert(settingPath.replace(/\//g, "\\").includes(".codebuddy\\skills"), `deploy target path mismatch: ${settingPath}`);
  await dom(() => [...document.querySelectorAll(".manage-head-actions button")].find(b => b.textContent.trim() === "移除 Agent")?.click());
  await wait(() => document.querySelector(".confirm-dialog"), "remove confirm did not open");
  await pause(250);
  const confirmLayer = await dom(() => {
    const dialog = document.querySelector(".confirm-dialog");
    const mask = dialog?.closest(".modal-mask");
    const rect = dialog?.getBoundingClientRect();
    const hit = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + 24) : null;
    return { z: mask ? getComputedStyle(mask).zIndex : "", covered: !!hit && !!dialog?.contains(hit), text: dialog?.innerText.replace(/\s+/g, " ") || "" };
  });
  assert(confirmLayer.covered && confirmLayer.z === "1700", `confirm dialog should sit above manage modal: ${JSON.stringify(confirmLayer)}`);
  assert(confirmLayer.text.includes("CodeBuddy") && confirmLayer.text.includes("受管副本") && confirmLayer.text.includes("不会删除"), `confirm text missing details: ${confirmLayer.text}`);
  await shot("09-remove-agent-confirm-above-manage");
  await dom(() => [...document.querySelectorAll(".confirm-dialog button")].find(b => b.textContent.trim() === "取消")?.click());
  await wait(() => !document.querySelector(".confirm-dialog"), "confirm cancel did not close dialog");
  assert(await dom(() => !!document.querySelector(".manage-modal")), "manage modal should remain after cancelling remove");
  assert(!!(await projectAgent("项目演练", "codebuddy")), "cancelling confirm must not remove the agent");
  await dom(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await wait(() => !document.querySelector(".manage-modal"), "Escape did not close manage modal");
  await wait(() => document.activeElement === document.querySelector(".agent-tile[data-agent-id='codebuddy'] .agent-tile-main"), "closing manage modal did not return focus to the agent entry");
  pass("已点亮 Agent 打开管理浮层查看部署设置，移除二次确认盖在浮层之上且取消无副作用", settingPath);

  // 8. 从 Agent 瓷砖移除项目 Agent：仍需确认，清理本工具受管副本但保留其它文件
  const externalFile = path.join(projectDir, ".kimi-code", "skills", "external-note.txt");
  await writeFile(externalFile, "keep me");
  await dom(() => document.querySelector(".agent-tile[data-agent-id='kimi-code'] .agent-tile-remove")?.click());
  await wait(() => document.querySelector(".confirm-dialog"), "tile remove confirm did not open");
  await pause(200);
  await dom(() => document.querySelector(".confirm-dialog .btn.danger")?.click());
  await waitProjectAgentGone("项目演练", "kimi-code");
  await wait(() => { const el = document.querySelector(".agent-tile[data-agent-id='kimi-code']"); return !!el && !el.classList.contains("in-project"); }, "kimi tile did not turn dark after removal");
  await waitFor(async () => !(await fileExists(deployedPaths["kimi-code"])), "removing a project agent did not clean its managed copy");
  assert(await fileExists(externalFile), "removing a project agent must keep non-managed files on disk");
  await wait(() => document.querySelector(".agent-tile[data-agent-id='kimi-code']")?.classList.contains("detected"), "removed agent directory should still be detected");
  await pause(300);
  await shot("10-workspace-after-removing-agent");
  pass("Agent 瓷砖移除项目 Agent 需二次确认，清理受管副本并保留其它文件，重新识别为已发现目录");

  // 8b. 手动删除项目里的 Agent 目录：实时刷新自动识别为「目录缺失」，界面明确警示且技能不计为已生效，可重新部署恢复
  const codexDir = path.join(projectDir, ".codex");
  const stampBeforeDelete = await invoke("workspace_stamp");
  await rm(codexDir, { recursive: true, force: true });
  assert(!(await fileExists(deployedPaths["codex"])), "fixture failed to delete .codex");
  const stampAfterDelete = await invoke("workspace_stamp");
  assert(stampBeforeDelete !== stampAfterDelete, "workspace_stamp should watch registered project agent directories");
  const afterDeleteStates = await invoke("project_agent_dirs", { projectId: "project-fixture" });
  const codexDeletedState = afterDeleteStates.find(item => item.agent_id === "codex");
  assert(codexDeletedState && !codexDeletedState.dir_exists && !codexDeletedState.skills_dir_exists, `project_agent_dirs should report deleted .codex: ${JSON.stringify(afterDeleteStates)}`);
  const codebuddyState = afterDeleteStates.find(item => item.agent_id === "codebuddy");
  assert(codebuddyState?.dir_exists && codebuddyState?.skills_dir_exists, `untouched codebuddy directory should stay present: ${JSON.stringify(afterDeleteStates)}`);
  assert(!(await fileExists(codexDir)), "directory probe must stay read-only and never recreate the directory");
  // 切入应用窗口：实时刷新立即检查指纹并重新加载，无需手动刷新页面
  await dom(() => window.dispatchEvent(new Event("focus")));
  await wait(() => document.querySelector(".agent-tile[data-agent-id='codex']")?.classList.contains("missing"), "manually deleted .codex directory was not detected as missing");
  await wait(() => document.querySelector(".missing-agents-alert"), "missing directory alert did not appear");
  await wait(() => document.querySelector(".installed-card.missing"), "skill card did not switch to missing state");
  await pause(350);
  const missingUi = await dom(() => ({
    alert: document.querySelector(".missing-agents-alert")?.innerText.replace(/\s+/g, " ") || "",
    tileTitle: document.querySelector(".agent-tile[data-agent-id='codex'] .agent-tile-main")?.getAttribute("title") || "",
    tileText: document.querySelector(".agent-tile[data-agent-id='codex']")?.innerText.replace(/\s+/g, " ").trim() || "",
    card: document.querySelector(".installed-card")?.innerText.replace(/\s+/g, " ") || "",
    cardClass: document.querySelector(".installed-card")?.className || "",
  }));
  assert(missingUi.tileText.includes("!") && missingUi.tileTitle.includes("技能目录缺失") && missingUi.tileTitle.includes("重新部署"), `missing tile should warn clearly: ${JSON.stringify(missingUi)}`);
  assert(missingUi.alert.includes("1 个 Agent 的技能目录已被删除") && missingUi.alert.includes("Codex") && missingUi.alert.includes("重新部署恢复"), `missing alert copy mismatch: ${JSON.stringify(missingUi)}`);
  assert(missingUi.cardClass.includes("missing") && missingUi.card.includes("目录缺失 · 1/2 个生效"), `skill card should not claim full success when a directory is missing: ${JSON.stringify(missingUi)}`);
  await shot("10a-workspace-missing-agent-dir");

  // 打开缺失 Agent 的管理浮层：同样给出警示与恢复入口，点击后重建目录并恢复技能
  assert(await clickAgentTile("codex"), "cannot open manage modal for missing codex tile");
  await wait(() => document.querySelector(".manage-modal .manage-missing"), "manage modal did not surface the missing directory warning");
  await pause(250);
  const manageMissing = await dom(() => document.querySelector(".manage-modal .manage-missing")?.innerText.replace(/\s+/g, " ") || "");
  assert(manageMissing.includes("技能目录已不存在") && manageMissing.includes(".codex\\skills") && manageMissing.includes("重新部署恢复目录"), `manage missing warning mismatch: ${manageMissing}`);
  await shot("10b-manage-missing-agent-dir");
  await dom(() => document.querySelector(".manage-missing .btn")?.click());
  await waitFor(async () => await fileExists(deployedPaths["codex"]), "redeploy did not recreate the deleted .codex directory and skills", 80);
  await wait(() => !document.querySelector(".manage-missing"), "missing warning did not clear after redeploying from manage modal");
  await wait(() => !document.querySelector(".missing-agents-alert") && !document.querySelector(".agent-tile[data-agent-id='codex']")?.classList.contains("missing"), "workspace missing indicators did not clear after recovery");
  const codexRestored = await projectAgent("项目演练", "codex");
  assert(codexRestored && codexRestored.enabled_skills.includes("data-analysis"), `restored agent lost its assignments: ${JSON.stringify(codexRestored)}`);
  const restoredStates = await invoke("project_agent_dirs", { projectId: "project-fixture" });
  const codexRestoredState = restoredStates.find(item => item.agent_id === "codex");
  assert(codexRestoredState?.dir_exists && codexRestoredState?.skills_dir_exists && codexRestoredState.skill_count >= 1, `project_agent_dirs should report restored .codex: ${JSON.stringify(restoredStates)}`);
  await dom(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await wait(() => !document.querySelector(".manage-modal"), "Escape did not close manage modal after recovery");
  await pause(300);
  await shot("10c-workspace-agent-dir-restored");
  pass("手动删除项目内 .codex 目录后自动识别为目录缺失：瓷砖/技能卡片/提示条如实警示，管理浮层可重新部署恢复目录与技能", `alert=${missingUi.alert.slice(0, 48)}…`);

  // 9. 新建项目弹窗：文件夹路径自动补全项目名、内联错误、创建后进入空白两步式工作区
  await dom(() => document.querySelector(".projects-add")?.click());
  await wait(() => document.querySelector(".project-form-modal #project-dialog-path"), "new project dialog did not open");
  assert(await setInput("#project-dialog-path", path.join(root, "不存在的项目目录")), "cannot set project path");
  await pause(250);
  assert(await dom(() => document.querySelector("#project-dialog-name")?.value === "不存在的项目目录"), "project name was not auto-filled from folder name");
  await dom(() => document.querySelector(".project-form-modal button[type=submit]")?.click());
  await wait(() => document.querySelector(".project-form-modal .form-error"), "saving a missing project folder should show inline error");
  const inlineError = await dom(() => document.querySelector(".project-form-modal .form-error")?.textContent.trim() || "");
  assert(inlineError.length > 0 && await dom(() => !!document.querySelector(".project-form-modal")), "inline error should keep dialog open");
  await shot("11-new-project-inline-error");
  assert(await setInput("#project-dialog-path", newProjectDir), "cannot set valid project path");
  await pause(250);
  assert(await dom(() => document.querySelector("#project-dialog-name")?.value === "新项目-界面验收"), "project name should follow the corrected folder");
  assert(await dom(() => !document.querySelector(".project-form-modal .form-error")), "inline error should clear after correcting the path");
  await shot("12-new-project-dialog-auto-name");
  await dom(() => document.querySelector(".project-form-modal button[type=submit]")?.click());
  await wait(() => !document.querySelector(".project-form-modal"), "new project dialog did not close after save", 120);
  await wait(() => [...document.querySelectorAll(".sidebar-project-item")].some(el => el.innerText.includes("新项目-界面验收")), "new project missing from sidebar");
  const created = await projectByName("新项目-界面验收");
  assert(created && created.agents.length === 0, `new project should be registered without agents: ${JSON.stringify(created)}`);
  await wait(() => document.querySelectorAll(".agent-tile").length === 3 && document.querySelector(".project-name")?.textContent.includes("新项目-界面验收"), "workspace did not switch to the new project");
  await wait(() => document.querySelector(".skills-step .overview-empty"), "new project skills panel did not finish loading");
  const createdWorkspace = await dom(() => ({
    tiles: [...document.querySelectorAll(".agent-tile")].map(el => el.className),
    addDisabled: document.querySelector(".add-skill-btn")?.disabled,
    empty: document.querySelector(".skills-step .overview-empty")?.innerText.replace(/\s+/g, " ") || "",
  }));
  assert(createdWorkspace.tiles.every(cls => !cls.includes("in-project")) && createdWorkspace.addDisabled === true && createdWorkspace.empty.includes("先选择这个项目的 Agent"), `new project workspace mismatch: ${JSON.stringify(createdWorkspace)}`);
  await pause(350);
  await shot("13-new-project-workspace-empty");
  pass("新建项目：输入路径自动补全项目名，内联错误不清空表单，创建后进入两步式空白工作区", `项目名=新项目-界面验收`);

  // 10. 回到原项目，确认分配与已发现目录仍然保持
  await dom(() => [...document.querySelectorAll(".sidebar-project-item")].find(el => el.innerText.includes("项目演练"))?.click());
  await wait(() => document.querySelectorAll(".agent-tile.in-project").length === 2 && document.querySelectorAll(".installed-card").length >= 1, "original project did not restore after switching");
  const finalProject = await projectByName("项目演练");
  assert(finalProject.agents.length === 2 && finalProject.agents.every(a => a.enabled_skills.includes("data-analysis")), `original project state lost: ${JSON.stringify(finalProject.agents)}`);
  await shot("14-workspace-restored-original-project");
  pass("切换项目后原有 Agent 与技能分配保持", finalProject.agents.map(a => `${a.agent_id}:${a.skills_subdir}`).join(", "));

  // 11. 移除项目技能：取消所有 Agent 分配，清理项目目录里的受管副本与空目录，保留外部文件与中央仓库技能
  await wait(() => document.querySelector(".installed-card .card-remove"), "installed card remove button missing");
  await dom(() => document.querySelector(".installed-card .card-remove")?.click());
  await wait(() => document.querySelector(".confirm-dialog"), "remove project skill confirm did not open");
  await pause(200);
  const removeSkillConfirm = await dom(() => ({
    title: document.querySelector(".confirm-dialog .modal-head b")?.textContent.trim() || "",
    text: document.querySelector(".confirm-dialog")?.innerText.replace(/\s+/g, " ") || "",
  }));
  assert(removeSkillConfirm.title.includes("移除项目技能") && removeSkillConfirm.text.includes("data-analysis") && removeSkillConfirm.text.includes("受管副本") && removeSkillConfirm.text.includes("空目录") && removeSkillConfirm.text.includes("中央仓库"), `remove skill confirm copy mismatch: ${JSON.stringify(removeSkillConfirm)}`);
  await shot("15-remove-project-skill-confirm");
  await dom(() => document.querySelector(".confirm-dialog .btn.danger")?.click());
  await wait(() => !document.querySelector(".installed-card"), "removed project skill card did not disappear");
  const afterSkillRemove = await projectByName("项目演练");
  assert(afterSkillRemove.agents.length === 2 && afterSkillRemove.agents.every(a => !a.enabled_skills.includes("data-analysis") && !(a.disabled_skills || []).includes("data-analysis")), `skill removal did not clear assignments: ${JSON.stringify(afterSkillRemove.agents)}`);
  for (const id of ["codex", "codebuddy"]) await waitFor(async () => !(await fileExists(deployedPaths[id])), `skill removal did not remove managed copy in ${id}`);
  await waitFor(async () => !(await fileExists(codexDir)), "skill removal should prune the now-empty .codex directory");
  assert(await fileExists(path.join(projectDir, ".codebuddy", "skills", "existing-skill")), "skill removal must keep external project files");
  assert(await fileExists(path.join(library, "data-analysis", "SKILL.md")), "removing a project skill must keep the central library copy");
  await wait(() => document.querySelector(".skills-step .overview-empty")?.innerText.includes("还没有为项目分配技能"), "empty skills state did not return after removing the last project skill");
  await pause(300);
  await shot("16-workspace-after-removing-project-skill");
  pass("移除项目技能：取消全部 Agent 分配并清理受管副本与空目录，保留外部文件与中央仓库技能", "data-analysis removed; .codex pruned; .codebuddy/skills/existing-skill kept");

  const report = { identifier, isolatedHome: home, executedAt: new Date().toISOString(), checks, screenshots: shots.map(p => path.relative(process.cwd(), p)) };
  await writeFile(path.join(evidenceDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: checks.length, screenshots: shots.length, evidenceDir }, null, 2));
} finally {
  socket?.close();
  try { execFileSync("taskkill", ["/F", "/T", "/PID", String(appPid)], { windowsHide: true, stdio: "ignore" }); } catch { /* already exited */ }
  await pause(500);
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
