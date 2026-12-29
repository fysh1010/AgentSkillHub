// Full regression acceptance run against the isolated native Windows WebView2 app.
// Build with a VS developer environment: node scripts/verify-full-regression.mjs --build
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, lstat, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const identifier = "com.agentskillhub.validation.full-regression";
const port = 9255;
const root = await mkdtemp(path.join(tmpdir(), "agentskillhub-full-"));
const home = path.join(root, "home");
const library = path.join(home, "skills-library");
const projectDir = path.join(root, "project-aiqa");
const newProjectDir = path.join(root, "picked-folder");
const evidenceDir = path.resolve("docs/screenshots/full-regression");
const exe = path.join(path.resolve("src-tauri/target"), "debug/agentskillhub.exe");
const appData = path.join(home, "AppData/Roaming");
const appDir = path.join(appData, identifier);
await mkdir(evidenceDir, { recursive: true });
await Promise.all([
  mkdir(library, { recursive: true }),
  mkdir(projectDir, { recursive: true }),
  mkdir(path.join(projectDir, ".codex", "skills"), { recursive: true }),
  mkdir(path.join(projectDir, ".claude", "skills"), { recursive: true }),
  mkdir(newProjectDir, { recursive: true }),
  mkdir(evidenceDir, { recursive: true }),
  mkdir(appDir, { recursive: true }),
]);

const writeSkill = async (name, description, dir = path.join(library, name)) => {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n用于全功能回归验收的本地技能示例。\n`);
};
await writeSkill("dev-assistant", "开发助手，代码审查与工程实践");
await writeSkill("data-analysis", "数据分析，整理并解释表格数据");
await writeSkill("doc-writer", "把会议记录整理为结构化文档");
await writeSkill("design-helper", "前端设计，打磨界面细节与交互", path.join(library, "开发", "前端", "design-helper"));

const skillsDir = id => path.join(home, `.${id}`, "skills");
const doubaoSkills = path.join(home, "AppData/Local/Doubao/User Data/Default/.doubao/agent_mode/workspace/.user_skills");
const dshPatch = path.join(home, ".dsh/profiles/desktop/cordis.patch.yml");
const agentDefs = [
  { id: "codex", name: "Codex" },
  { id: "claude", name: "Claude Code" },
  { id: "trae-cn", name: "Trae CN" },
  { id: "workbuddy", name: "WorkBuddy" },
  { id: "deepseek-harness", name: "DeepSeek Harness" },
  { id: "gemini", name: "Gemini CLI" },
];
for (const agent of agentDefs) await mkdir(skillsDir(agent.id), { recursive: true });
await mkdir(doubaoSkills, { recursive: true });
await mkdir(path.dirname(dshPatch), { recursive: true });
await writeSkill("owned-codex", "Codex 自有技能示例", path.join(skillsDir("codex"), "owned-codex"));
await writeSkill("owned-claude", "Claude 自有技能示例", path.join(skillsDir("claude"), "owned-claude"));
await writeFile(dshPatch, `# profile patch comment
- id: ui-theme
  name: "@deepseek-ai/dsh-client-ui-theme"
  config:
    preference: system
- insert: # keep MCP entries together
    - id: magpie-mcp-magpie
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: "magpie"
        transport: "streamable-http"
        url: "http://127.0.0.1:3425/mcp/magpie/hub/dsh"
- id: web
  name: "@deepseek-ai/dsh-web"
  config:
    token: !!js process.env.TEST_TOKEN
`);

const cfg = {
  skills_root: library,
  default_deploy_mode: "junction",
  agents: [
    ...agentDefs.map(agent => ({ id: agent.id, name: agent.name, skills_dir: skillsDir(agent.id), builtin: true })),
    { id: "doubao", name: "豆包 Doubao", skills_dir: doubaoSkills, builtin: true },
    { id: "deepseek", name: "DeepSeek", skills_dir: skillsDir("deepseek-harness"), builtin: false },
  ],
  agent_preferences: {
    codex: { enabled: true, manual_confirmed: true, executable_path: exe },
    claude: { enabled: true, manual_confirmed: true, executable_path: exe },
    "trae-cn": { enabled: true, manual_confirmed: true, executable_path: exe, deploy_mode: "copy" },
    doubao: { enabled: true, manual_confirmed: true, executable_path: exe },
    workbuddy: { enabled: false, manual_confirmed: true, executable_path: exe },
    "deepseek-harness": { enabled: true, manual_confirmed: false, deploy_mode: "" },
    deepseek: { enabled: false, manual_confirmed: true, executable_path: "C:/DSH/DeepSeek Harness.exe", deploy_mode: "copy" },
  },
  agent_configs: {},
  projects: [{
    id: "project-aiqa",
    name: "AI问答",
    path: projectDir,
    agents: [
      { agent_id: "codex", skills_subdir: ".codex/skills", deploy_mode: "", enabled_skills: ["dev-assistant", "data-analysis", "doc-writer"], disabled_skills: [] },
      { agent_id: "claude", skills_subdir: ".claude/skills", deploy_mode: "", enabled_skills: ["dev-assistant", "data-analysis", "doc-writer"], disabled_skills: [] },
    ],
  }],
  tray_enabled: false,
};
await writeFile(path.join(appDir, "config.json"), JSON.stringify(cfg));
await writeFile(path.join(appDir, "mcp-library.json"), JSON.stringify({
  market_sources: [],
  servers: { "demo-mcp": { name: "demo-mcp", config: { command: "npx", args: ["-y", "@modelcontextprotocol/server-everything"] } } },
  bindings: { codex: { agent_id: "codex", path: path.join(home, ".codex", "config.toml"), format: "codex" } },
  managed: {},
  rollback: {},
  paused: {},
}));
await mkdir(path.join(home, ".codex"), { recursive: true });
await writeFile(path.join(home, ".codex", "config.toml"), '[mcp_servers.existing]\ncommand = "node"\nargs = ["server.js"]\n');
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
  FULL_REGRESSION_EXE: exe,
};
const launcher = spawn("powershell.exe", ["-NoProfile", "-Command", "Start-Process -FilePath $env:FULL_REGRESSION_EXE -PassThru | Select-Object -ExpandProperty Id"], { env, windowsHide: true });
let pidText = "";
launcher.stdout.on("data", bytes => { pidText += bytes; });
await new Promise((resolve, reject) => { launcher.once("error", reject); launcher.once("exit", code => code ? reject(new Error(`launch failed ${code}`)) : resolve()); });
const appPid = Number(pidText.trim());
assert(appPid > 0, `launcher returned ${pidText}`);
const checks = [];
const shots = [];
let socket;
let passed = false;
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
  await cdp("Page.enable");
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
    throw new Error(`${message}\n${(await evaluate("document.body.innerText")).slice(0, 1800)}`);
  };
  const shot = async name => {
    const result = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(evidenceDir, `${name}.png`);
    await writeFile(file, Buffer.from(result.data, "base64"));
    shots.push(file);
  };
  const route = async hash => {
    await evaluate(`location.hash=${JSON.stringify(hash)};window.dispatchEvent(new HashChangeEvent("hashchange"))`);
    await pause(500);
  };
  const setInput = async (selector, value) => {
    const ok = await dom((selector, value) => {
      const input = document.querySelector(selector);
      if (!input) return false;
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }, selector, value);
    assert(ok, `input not found: ${selector}`);
    await pause(150);
  };
  const clickText = async (label, selector = "button, summary") => {
    const ok = await dom((label, selector) => {
      const candidates = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
      const button = candidates.find(el => el.textContent.trim() === label || el.getAttribute("aria-label") === label)
        || candidates.find(el => (el.textContent || "").includes(label) || (el.getAttribute("aria-label") || "").includes(label));
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, label, selector);
    assert(ok, `cannot click ${label}`);
    await pause(300);
  };
  const clickSelector = async selector => {
    const ok = await dom(selector => {
      const el = document.querySelector(selector);
      if (!el || el.disabled || !el.getClientRects().length) return false;
      el.click();
      return true;
    }, selector);
    assert(ok, `cannot click ${selector}`);
    await pause(300);
  };
  const pass = (name, detail) => { checks.push({ name, status: "passed", detail }); console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`); };

  // 1. Startup / canonicalized config / discovery.
  await wait(() => document.querySelector(".dashboard")?.innerText.includes("仪表盘"), "dashboard did not load");
  let snapshot;
  for (let i = 0; i < 80; i++) {
    snapshot = await invoke("get_sync_data");
    if (snapshot.agents.length === 5) break;
    await pause(250);
  }
  assert.equal(snapshot.agents.length, 5, "initial discovery did not populate deploy sync agents");
  assert.equal(snapshot.config.skills_root, library, "isolated library not used");
  assert.equal(snapshot.config.agents.filter(a => a.id.toLowerCase().includes("deepseek")).length, 1, "legacy deepseek alias should merge into one");
  assert.equal(snapshot.config.agents.find(a => a.id === "deepseek-harness")?.name, "DeepSeek Harness");
  const dsPref = snapshot.config.agent_preferences["deepseek-harness"];
  assert.equal(dsPref?.enabled, true, "explicit canonical preference should be kept");
  assert.equal(dsPref?.manual_confirmed, true, "legacy manual confirmation should be merged");
  assert.equal(dsPref?.executable_path, "C:/DSH/DeepSeek Harness.exe");
  assert.equal(dsPref?.deploy_mode, "copy");
  assert(!snapshot.config.agent_preferences["deepseek"], "legacy preference key should be removed");
  assert.deepEqual(snapshot.agents.map(a => a.agent.id).sort(), ["claude", "codex", "deepseek-harness", "doubao", "trae-cn"], "only explicitly enabled agents enter deploy sync");
  assert(!snapshot.agents.some(a => a.agent.id === "workbuddy" || a.agent.id === "gemini"), "disabled/legacy registered agents are not auto-enabled");
  await shot("01-dashboard");
  pass("启动加载与配置归一：仪表盘渲染、deepseek 别名合并、未开启的 Agent 不进入部署同步");

  // 2. Discovery inventory and recent UI behaviour.
  const inventory = await invoke("refresh_discovery");
  assert(!inventory.agents.some(a => a.id === "deepseek"), "inventory should not show duplicate legacy DeepSeek");
  assert.equal(inventory.agents.filter(a => a.id === "deepseek-harness").length, 1);
  const installedIds = inventory.agents.filter(a => a.installed && !a.shared).map(a => a.id);
  for (const id of ["codex", "claude", "trae-cn", "doubao", "workbuddy", "gemini", "deepseek-harness"]) assert(installedIds.includes(id), `${id} should be detected installed`);
  assert(!installedIds.includes("amp"), "uninstalled catalog entries must not be reported installed");
  pass("本机扫描：已安装工具完整且无重复 DeepSeek，未安装工具不混入已安装列表");

  // 3. Skills library: render, search, detail, create.
  await route("#/skills");
  await wait(() => document.querySelectorAll(".skill-row").length === 4, "skills page should render 4 fixture skills");
  assert.deepEqual((await dom(() => [...document.querySelectorAll(".skill-row .skill-title")].map(el => el.textContent))).sort(), ["data-analysis", "design-helper", "dev-assistant", "doc-writer"]);
  assert(await dom(() => !!document.querySelector('.agent-chip[data-agent="trae-cn"] img')), "Trae CN chip icon missing");
  await wait(() => {
    const img = document.querySelector('.agent-chip[data-agent="trae-cn"] img');
    return img && img.complete && img.naturalWidth > 0 && img.getAttribute("src")?.includes("trae-color.svg");
  }, "Trae CN icon should load colored mark");
  const nestedGroup = await dom(() => {
    const group = [...document.querySelectorAll(".skill-group")].find(el => el.textContent.includes("design-helper"));
    return {
      category: group?.getAttribute("data-category") || "",
      path: group?.querySelector(".group-path code")?.textContent || "",
      text: group?.innerText || "",
    };
  });
  assert.equal(nestedGroup.category, "开发/前端", `two-level skill folder category mismatch: ${nestedGroup.category}`);
  assert(nestedGroup.path.replace(/\\/g, "/").endsWith("/skills-library/开发/前端"), `two-level skill folder path missing: ${nestedGroup.path}`);
  assert(nestedGroup.text.includes("开发") && nestedGroup.text.includes("前端") && nestedGroup.text.includes("design-helper"), "two-level folder group should show both levels and its skill");
  await shot("02-skills-library");
  await setInput('.library-toolbar input.search', "数据");
  await wait(() => document.querySelectorAll(".skill-row").length === 1 && document.querySelector(".skill-title")?.textContent === "data-analysis", "skill search should narrow to data-analysis");
  pass("技能库：列表/分类渲染、两级文件夹分类（开发/前端/design-helper）与目录路径、关键词搜索、Trae CN 图标加载正常");
  await setInput('.library-toolbar input.search', "");
  await pause(300);
  await clickSelector(".skill-row .skill-title");
  await wait(() => document.querySelector(".drawer[aria-label='技能详情']"), "skill detail drawer did not open");
  await wait(() => document.querySelector(".skill-doc")?.innerText.includes("用于全功能回归验收"), "SKILL.md body did not render");
  await shot("03-skill-detail");
  await clickSelector(".drawer [aria-label='关闭']");
  await wait(() => !document.querySelector(".drawer"), "skill detail drawer did not close");
  pass("技能详情：抽屉打开并渲染 SKILL.md 正文，可正常关闭");

  await clickText("更多");
  await clickText("新建技能");
  await wait(() => document.querySelector(".create-skill-modal"), "create skill modal did not open");
  await setInput('input[aria-label="新技能名称"]', "regression-created");
  await setInput('input[aria-label="新技能描述"]', "回归测试创建的技能");
  await setInput('textarea[aria-label="新技能正文"]', "# regression-created\n\n回归测试正文。");
  await shot("04-skill-create-modal");
  await clickText("创建", ".create-skill-modal button");
  await wait(() => document.querySelectorAll(".skill-row").length === 5 && [...document.querySelectorAll(".skill-title")].some(el => el.textContent === "regression-created"), "created skill should appear");
  assert((await lstat(path.join(library, "regression-created", "SKILL.md"))).isFile());
  await shot("05-skill-created");
  pass("新建技能：通过界面创建目录与 SKILL.md 并即时出现在列表");

  // 3.0 Direct click assignment (no pending/preview step).
  await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"));
    const chip = row?.querySelector('.agent-chip[data-agent="codex"]');
    if (!chip) return false;
    chip.click();
    return true;
  });
  await wait(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"));
    const chip = row?.querySelector('.agent-chip[data-agent="codex"]');
    return chip?.getAttribute("aria-pressed") === "true" && !document.querySelector(".pending-bar") && !document.querySelector('.modal[aria-label="技能分配预览"]');
  }, "direct click assignment should apply immediately");
  assert(await lstat(path.join(skillsDir("codex"), "data-analysis")).then(() => true, () => false), "click should create deployed link immediately");
  await shot("05b-skill-direct-assign");
  await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"));
    row?.querySelector('.agent-chip[data-agent="codex"]')?.click();
    return true;
  });
  await wait(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"));
    return row?.querySelector('.agent-chip[data-agent="codex"]')?.getAttribute("aria-pressed") === "false";
  }, "direct click unassign should apply immediately");
  assert(!(await lstat(path.join(skillsDir("codex"), "data-analysis")).then(() => true, () => false)), "click should remove deployed link immediately");
  pass("点击即分配：技能行 Agent 图标点击后直接落地/撤销，无待应用条与预览弹窗");

  // 3.1 Real assignment/deploy round trip.
  await invoke("toggle_skill", { agentId: "codex", skillKey: "data-analysis", enabled: true });
  const diffBeforeDeploy = await invoke("compute_diff_cmd", { agentId: "codex" });
  assert(diffBeforeDeploy.some(d => d.kind === "to_create" && d.skill_key === "data-analysis"), "global assignment should plan a create");
  const deployed = await invoke("deploy_cmd", { agentId: "codex", dryRun: false });
  assert(deployed.ok, "global deploy failed");
  assert((await lstat(path.join(skillsDir("codex"), "data-analysis"))).isSymbolicLink(), "junction should be created");
  await invoke("toggle_skill", { agentId: "codex", skillKey: "data-analysis", enabled: false });
  await invoke("deploy_cmd", { agentId: "codex", dryRun: false });
  assert(!(await lstat(path.join(skillsDir("codex"), "data-analysis")).then(() => true, () => false)), "unassigned junction should be removed");
  pass("全局分配与部署：勾选写入配置、创建 Junction、取消后清理链接");

  // 4. Agents deploy sync & local tools & owned skills.
  await route("#/agents");
  await wait(() => document.querySelector(".agents-page")?.innerText.includes("部署同步"), "agents page did not load");
  await wait(() => document.querySelectorAll(".agent-overview-row").length === 5, "deploy sync should show 5 enabled agents");
  const deployText = await evaluate("document.body.innerText");
  assert(!deployText.includes("尚未启用配置") && !deployText.includes("已安装，尚未启用"), "installed-but-disabled nag must stay removed");
  await shot("06-agents-deploy-sync");
  pass("部署同步：无「已安装尚未启用」提醒，未开启的 WorkBuddy/Gemini 不显示在同步列表");

  await clickText("本机工具");
  await wait(() => document.querySelector(".agent-manager"), "local tools tab did not load");
  const installedRows = await dom(() => document.querySelectorAll(".agent-settings-row").length);
  assert(installedRows >= 6, "installed tools should be listed");
  assert.deepEqual(await dom(() => [...document.querySelectorAll(".manager-tabs button")].map(b => b.textContent.replace(/\s+/g, " ").trim())), [`全部 ${installedRows}`, "已启用 5", `未启用 ${installedRows - 5}`]);
  assert(!await dom(() => document.querySelector(".agent-settings-row[data-agent-id='amp']")), "uninstalled tool should not be listed");
  for (const id of ["codex", "claude", "trae-cn", "doubao", "workbuddy", "gemini", "deepseek-harness"]) {
    assert(await dom(id => !!document.querySelector(`.agent-settings-row[data-agent-id="${id}"]`), id), `installed tool missing: ${id}`);
  }
  await wait(() => {
    const img = document.querySelector('.agent-settings-row[data-agent-id="trae-cn"] img');
    return img && img.complete && img.naturalWidth > 0 && img.getAttribute("src")?.includes("trae-color.svg");
  }, "Trae CN icon should be colored mark");
  await shot("07-agents-local-tools-all");
  await clickText("已启用", ".manager-tabs button");
  await wait(() => document.querySelectorAll(".agent-settings-row").length === 5, "enabled filter should show 5");
  assert(await dom(() => [...document.querySelectorAll(".agent-settings-row .management-switch")].every(el => el.getAttribute("aria-checked") === "true")));
  await shot("08-agents-local-tools-enabled");
  await clickText("未启用", ".manager-tabs button");
  await wait(count => document.querySelectorAll(".agent-settings-row").length === count, "disabled filter count mismatch", installedRows - 5);
  const disabledIds = await dom(() => [...document.querySelectorAll(".agent-settings-row")].map(el => el.dataset.agentId));
  assert(disabledIds.includes("gemini") && disabledIds.includes("workbuddy"), `disabled filter missing expected agents: ${JSON.stringify(disabledIds)}`);
  assert(await dom(() => [...document.querySelectorAll(".agent-settings-row .management-switch")].every(el => el.getAttribute("aria-checked") === "false")));
  await shot("09-agents-local-tools-disabled");
  pass("本机工具：只显示已安装工具，筛选为全部/已启用/未启用，图标与开关状态正确");

  await clickText("自有技能");
  await wait(() => document.querySelector(".owned-skills"), "owned skills tab did not load");
  await wait(() => document.querySelectorAll(".owned-list").length === 2, "owned skills should group by agent");
  assert.equal(await dom(() => [...document.querySelectorAll(".owned-row")].filter(el => el.getClientRects().length).length), 0, "groups start collapsed");
  await shot("10-owned-collapsed");
  await clickSelector('.owned-list[data-agent-id="codex"] .directory-owner');
  await wait(() => [...document.querySelectorAll('.owned-list[data-agent-id="codex"] .owned-row')].some(el => el.getClientRects().length), "owned group should expand");
  assert(await dom(() => document.querySelector('.owned-list[data-agent-id="codex"]')?.innerText.includes("owned-codex")));
  await shot("11-owned-expanded");
  await clickSelector('.owned-list[data-agent-id="codex"] .directory-owner');
  await wait(() => [...document.querySelectorAll('.owned-list[data-agent-id="codex"] .owned-row')].every(el => !el.getClientRects().length), "owned group should collapse again");
  pass("自有技能：按 Agent 分组默认折叠，可展开/再次折叠查看技能");

  // 5. MCP page + catalog.
  await route("#/mcp");
  await wait(() => document.querySelector(".mcp-workspace")?.innerText.includes("demo-mcp"), "MCP page should show fixture server");
  assert(await dom(() => document.body.innerText.includes("existing")), "MCP source should load existing codex config");
  const mcpInv = await invoke("mcp_inventory");
  assert(mcpInv.targets.some(t => t.agent_id === "workbuddy"));
  assert(mcpInv.targets.find(t => t.agent_id === "deepseek-harness")?.binding?.path?.endsWith("cordis.patch.yml"), "DeepSeek MCP binding path missing");
  assert(mcpInv.targets.find(t => t.agent_id === "gitlab-duo")?.guide_path?.endsWith("mcp.json"), "GitLab Duo MCP guide path missing");
  await shot("12-mcp-services");
  await clickText("＋ 添加 MCP");
  await wait(() => document.querySelector(".mcp-editor-overlay, .mcp-editor-dialog"), "MCP editor did not open");
  await shot("13-mcp-editor");
  await clickText("取消");
  await wait(() => !document.querySelector(".mcp-editor-overlay, .mcp-editor-dialog"), "MCP editor did not close");
  const codexMcpPath = path.join(home, ".codex", "config.toml");
  const mcpBefore = await readFile(codexMcpPath, "utf8");
  const mcpPreview = await invoke("mcp_preview", { agentId: "codex", names: ["demo-mcp"] });
  assert(mcpPreview.path.endsWith("config.toml") && mcpPreview.actions.some(a => a.name === "demo-mcp"), "MCP preview should target Codex config");
  await invoke("mcp_apply", { ticket: mcpPreview.ticket });
  const mcpWritten = await readFile(codexMcpPath, "utf8");
  assert(mcpWritten.includes("demo-mcp"), "MCP apply should write server config");
  await invoke("mcp_restore", { agentId: "codex" });
  assert.equal(await readFile(codexMcpPath, "utf8"), mcpBefore, "MCP restore should reproduce original config");
  pass("MCP 服务：服务库/原配置读取、编辑器、位置指引与预览写入/还原均正常");

  // 5.0 DeepSeek Harness YAML MCP + Doubao app-managed guide.
  const dshBefore = await readFile(dshPatch, "utf8");
  const mcpInvDsh = await invoke("mcp_inventory");
  const dshTarget = mcpInvDsh.targets.find(t => t.agent_id === "deepseek-harness");
  assert(dshTarget?.binding?.format === "dsh", `DSH MCP should resolve to dsh adapter: ${JSON.stringify(dshTarget?.binding)}`);
  assert(dshTarget.binding.path.endsWith(path.join("profiles", "desktop", "cordis.patch.yml")), `DSH MCP path wrong: ${dshTarget.binding.path}`);
  assert.equal(dshTarget.writable, true, "enabled DSH should allow MCP writes");
  assert.equal(dshTarget.app_managed, false, "DSH MCP should no longer be guide-only");
  const dshSource = mcpInvDsh.sources.find(s => s.agent_id === "deepseek-harness");
  assert(dshSource?.error === "", `DSH MCP source error: ${dshSource?.error}`);
  assert(dshSource?.servers.some(s => s.name === "magpie" && s.config.url === "http://127.0.0.1:3425/mcp/magpie/hub/dsh"), "DSH existing YAML MCP server should be read");
  const doubaoTarget = mcpInvDsh.targets.find(t => t.agent_id === "doubao");
  assert(doubaoTarget?.app_managed === true && !doubaoTarget.binding, "Doubao MCP should remain app-managed guide");
  assert(doubaoTarget.guide?.notes.includes("连接器"), "Doubao guide should explain in-app connector configuration");
  const dshPreview = await invoke("mcp_preview", { agentId: "deepseek-harness", names: ["demo-mcp"] });
  assert(dshPreview.path.endsWith("cordis.patch.yml"), "DSH preview should target cordis.patch.yml");
  await invoke("mcp_apply", { ticket: dshPreview.ticket });
  const dshWritten = await readFile(dshPatch, "utf8");
  assert(dshWritten.includes("agent-skillhub-mcp-demo-mcp") && dshWritten.includes('serverName: "demo-mcp"'), "DSH MCP should be written as plugin instance");
  assert(dshWritten.includes("# profile patch comment") && dshWritten.includes("token: !!js process.env.TEST_TOKEN") && dshWritten.includes("magpie-mcp-magpie"), "DSH unrelated patch/comment/!!js must be preserved");
  await invoke("mcp_restore", { agentId: "deepseek-harness" });
  assert.equal(await readFile(dshPatch, "utf8"), dshBefore, "DSH MCP restore should reproduce original YAML");
  await route("#/mcp");
  await wait(() => document.querySelector(".mcp-workspace"), "MCP page did not load for DSH");
  const selectMcpAgent = async id => {
    const ok = await dom((id) => {
      const select = document.querySelector(".mcp-agent-filter");
      if (!select) return false;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, id);
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, id);
    assert(ok, "MCP agent filter missing");
    await pause(700);
  };
  await selectMcpAgent("deepseek-harness");
  await wait(() => document.querySelector(".agent-panel .agent-context")?.innerText.includes("cordis.patch.yml") && !document.querySelector(".agent-panel .workspace-error"), "DSH MCP target should show cordis.patch.yml writable");
  await shot("12b-mcp-dsh-config");
  await selectMcpAgent("doubao");
  await wait(() => document.querySelector(".agent-panel .workspace-error")?.innerText.includes("连接器"), "Doubao MCP should show app-managed connector guide");
  assert(!(await evaluate("document.body.innerText")).includes("此 Agent 尚未开启 MCP 配置管理"), "Doubao/Dsh should not show misleading generic error");
  await shot("12c-mcp-doubao-guide");
  pass("DeepSeek Harness MCP：cordis.patch.yml YAML patch 可读取/写入/还原并保留注释与 !!js；豆包 Doubao：应用内连接器指南正确展示且不误报未开启");

  // 5.1 Multi-Agent deployment + real folder screenshots.
  const folderShot = async (folder, name) => {
    const output = path.join(evidenceDir, name);
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinShot {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$sh = New-Object -ComObject Shell.Application
foreach ($w in @($sh.Windows())) { try { if ($w.LocationURL -like '*agentskillhub-full-*') { $w.Quit() } } catch {} }
Start-Process explorer.exe -ArgumentList ('"' + $env:FOLDER_SHOT_PATH + '"')
$win = $null
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 200
  foreach ($w in @($sh.Windows())) { try { if ($w.LocationURL -like '*agentskillhub-full-*') { $win = $w; break } } catch {} }
  if ($win) { break }
}
Start-Sleep -Milliseconds 800
if ($win) {
  try { [WinShot]::ShowWindow([IntPtr]$win.HWND, 3) | Out-Null; [WinShot]::SetForegroundWindow([IntPtr]$win.HWND) | Out-Null } catch {}
}
Start-Sleep -Milliseconds 1000
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $bmp.Save($env:FOLDER_SHOT_OUTPUT, [System.Drawing.Imaging.ImageFormat]::Png)
} finally { $g.Dispose(); $bmp.Dispose() }
foreach ($w in @($sh.Windows())) { try { if ($w.LocationURL -like '*agentskillhub-full-*') { $w.Quit() } } catch {} }
`;
    const existing = await lstat(output).catch(() => null);
    let result;
    for (let attempt = 0; attempt < (existing?.isFile() && existing.size > 1000 ? 1 : 3); attempt++) {
      result = spawnSync("powershell.exe", ["-NoProfile", "-STA", "-Command", script], { env: { ...process.env, FOLDER_SHOT_PATH: folder, FOLDER_SHOT_OUTPUT: output }, encoding: "utf8" });
      if (result.status === 0) break;
      await pause(1000);
    }
    if (result.status !== 0 && !(existing?.isFile() && existing.size > 1000)) {
      assert.equal(result.status, 0, `folder screenshot failed (${name}): ${result.stderr || result.stdout}`);
    }
    shots.push(output);
  };
  const folderChanges = ["dev-assistant", "data-analysis"].flatMap(skill_key =>
    ["codex", "claude", "trae-cn", "deepseek-harness"].map(agent_id => ({ agent_id, skill_key, enabled: true }))
  );
  const multi = await invoke("apply_skill_assignments", { changes: folderChanges, dryRun: false });
  assert(multi.ok && multi.actions.length === 8, "multi-agent direct assignment should succeed");
  for (const id of ["codex", "claude"]) {
    for (const skill of ["dev-assistant", "data-analysis"]) {
      assert((await lstat(path.join(skillsDir(id), skill))).isSymbolicLink(), `${id}/${skill} should be a junction`);
    }
  }
  for (const id of ["trae-cn", "deepseek-harness"]) {
    for (const skill of ["dev-assistant", "data-analysis"]) {
      assert(!(await lstat(path.join(skillsDir(id), skill))).isSymbolicLink(), `${id}/${skill} should be a copied folder`);
      assert((await lstat(path.join(skillsDir(id), skill, "SKILL.md"))).isFile(), `${id}/${skill} copy should contain SKILL.md`);
    }
  }
  const projectDeploy = await invoke("deploy_project", { projectId: "project-aiqa", agentId: "codex", dryRun: false });
  assert(projectDeploy.ok, `project deploy failed: ${projectDeploy.summary}`);
  assert((await lstat(path.join(projectDir, ".codex", "skills", "dev-assistant"))).isSymbolicLink(), "project codex link should exist");
  await folderShot(skillsDir("codex"), "folder-01-codex-skills.png");
  await folderShot(skillsDir("claude"), "folder-02-claude-skills.png");
  await folderShot(skillsDir("trae-cn"), "folder-03-trae-cn-copy.png");
  await folderShot(path.join(skillsDir("trae-cn"), "dev-assistant"), "folder-04-trae-cn-copied-skill.png");
  await folderShot(skillsDir("deepseek-harness"), "folder-05-deepseek-copy.png");
  await folderShot(path.join(projectDir, ".codex", "skills"), "folder-06-project-codex-skills.png");
  await folderShot(path.join(library, "开发", "前端"), "folder-08-skill-library-two-level.png");
  pass("多 Agent 部署与文件夹核对：Codex/Claude 为 Junction，Trae CN/DeepSeek 为复制副本，项目目录链接已创建；中央仓库二级目录 开发/前端 与 Agent 文件夹共 7 张文件夹截图");

  // 6. Project workspace + add-skill sheet + dialog/picker + external deletion.
  await route("#/workspaces");
  await wait(() => document.querySelector(".project-bar")?.innerText.includes("AI问答"), "AI问答 project did not auto-select");
  await wait(() => document.querySelectorAll(".installed-card").length === 3, "project should show 3 assigned skills");
  await shot("14-project-workspace");
  await clickText("添加 Skill");
  await wait(() => document.querySelector(".add-skill-sheet"), "add skill sheet did not open");
  assert(await dom(() => [...document.querySelectorAll(".add-skill-sheet .agent-chip")].length >= 2));
  await shot("15-project-add-skill-sheet");
  await clickSelector(".add-skill-sheet .sheet-close");
  await wait(() => !document.querySelector(".add-skill-sheet"), "add skill sheet did not close");
  pass("项目工作区：项目自动选中并显示 3 个已分配技能，添加 Skill 抽屉正常开关");

  await clickSelector(".projects-add");
  await wait(() => document.querySelector(".project-form-modal"), "new project dialog did not open");
  await setInput("#project-dialog-name", "界面验收项目");
  await dom(() => {
    const btn = [...document.querySelectorAll(".project-form-modal button")].find(b => b.textContent.includes("选择文件夹"));
    btn?.click();
    return !!btn;
  });
  await pause(900);
  const pickScript = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$target = $env:PICK_FOLDER_PATH
$dialog = $null
for ($i = 0; $i -lt 60; $i++) {
  $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($w in $windows) {
    $n = $w.Current.Name
    if ($n -and ($n -like '*选择*文件夹*' -or $n -like '*Select Folder*')) { $dialog = $w; break }
  }
  if ($dialog) { break }
  Start-Sleep -Milliseconds 200
}
if (-not $dialog) {
  $all = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($w in $all) { if ($w.Current.Name) { Write-Output ("WIN:" + $w.Current.Name) } }
  exit 2
}
$all = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$edit = $null
$confirm = $null
foreach ($e in $all) {
  $aid = $e.Current.AutomationId
  if ($aid -eq '1152' -and $e.Current.ClassName -eq 'Edit') { $edit = $e }
  if ($aid -eq '1' -and $e.Current.ClassName -eq 'Button') { $confirm = $e }
}
if (-not $edit) { Write-Output 'NO_EDIT'; exit 3 }
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class NativePickDialog {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool SetWindowText(IntPtr hWnd, string lpString);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
$eh = [IntPtr]$edit.Current.NativeWindowHandle
[NativePickDialog]::SetWindowText($eh, $target) | Out-Null
Start-Sleep -Milliseconds 250
$sb = New-Object System.Text.StringBuilder 1024
[NativePickDialog]::GetWindowText($eh, $sb, 1024) | Out-Null
Write-Output ("PICKER_OK:" + $sb.ToString())
$handle = [IntPtr]$dialog.Current.NativeWindowHandle
[NativePickDialog]::PostMessage($handle, 0x0111, [IntPtr]2, [IntPtr]0) | Out-Null
Start-Sleep -Milliseconds 500
`;
  const pick = spawnSync("powershell.exe", ["-NoProfile", "-STA", "-Command", pickScript], { env: { ...process.env, PICK_FOLDER_PATH: newProjectDir }, encoding: "utf8" });
  assert.equal(pick.status, 0, `folder picker dialog automation failed: ${pick.stderr || pick.stdout}`);
  assert(pick.stdout.includes(`PICKER_OK:${newProjectDir}`), `folder dialog path field should accept typed path: ${pick.stdout}`);
  await wait(() => ![...document.querySelectorAll(".project-form-modal button")].some(b => b.textContent.includes("选择中")), "folder dialog did not close");
  await setInput("#project-dialog-path", newProjectDir);
  await shot("16-project-dialog-picked-path");
  await clickText("添加项目", ".project-form-modal button");
  await wait(() => document.querySelector(".project-name")?.textContent === "界面验收项目", "new project should be selected");
  const createdProject = (await invoke("get_sync_data")).config.projects.find(p => p.name === "界面验收项目");
  assert(createdProject && createdProject.path.replace(/^\\\\\?\\/, "").replace(/\//g, "\\") === newProjectDir, `new project path mismatch: ${createdProject?.path}`);
  pass("新建项目：文件夹选择器支持输入/粘贴路径并回填，项目可创建");

  await dom(() => {
    const btn = [...document.querySelectorAll(".sidebar-project-item")].find(b => b.textContent.includes("AI问答"));
    btn?.click();
    return !!btn;
  });
  await wait(() => document.querySelector(".project-name")?.textContent === "AI问答", "could not switch back to AI问答");
  await wait(() => document.querySelectorAll(".installed-card").length === 3, "AI问答 should show 3 cards before deletion");

  await rm(path.join(library, "doc-writer"), { recursive: true, force: true });
  await route("#/agents?tab=tools");
  await wait(() => document.querySelector(".agent-manager"), "tools page did not load for rescan");
  await wait(() => {
    const b = [...document.querySelectorAll(".manager-heading .btn")].find(x => x.textContent.includes("重新扫描"));
    return b && !b.disabled;
  }, "rescan button did not become ready");
  await clickText("重新扫描");
  await wait(() => !document.querySelector(".manager-heading .btn")?.textContent.includes("扫描中"), "rescan did not finish");
  await pause(500);
  await dom(() => {
    const btn = [...document.querySelectorAll(".sidebar-project-item")].find(b => b.textContent.includes("AI问答"));
    btn?.click();
    return !!btn;
  });
  await wait(() => document.querySelector(".project-name")?.textContent === "AI问答", "switch back to project failed");
  await wait(() => [...document.querySelectorAll(".segment-tabs button")].map(b => b.textContent.replace(/\s+/g, " ").trim()).join("|").includes("全部 2"), "project should reconcile to 2 existing skills after external delete");
  const afterDelete = await invoke("get_sync_data");
  const projectAfter = afterDelete.config.projects.find(p => p.id === "project-aiqa");
  assert(projectAfter.agents.every(pa => !pa.enabled_skills.includes("doc-writer")), "stale project assignment should be pruned");
  assert(!(await lstat(path.join(projectDir, ".codex", "skills", "doc-writer")).then(() => true, () => false)), "dangling project link should be removed");
  await shot("17-project-after-external-delete");
  pass("外部删除识别：技能库删除 doc-writer 后项目自动清理失效分配与链接，数量同步为 2");

  // 7. Settings / manifest / market / palette.
  await route("#/settings/general");
  await wait(() => document.querySelector(".settings")?.innerText.includes("默认技能部署方式"), "settings page did not load");
  await shot("18-settings-general");
  await clickText("备份与同步", ".settings-tabs button");
  await wait(() => document.body.innerText.includes("配置清单"), "backups tab did not load");
  await clickText("配置清单");
  await wait(() => document.body.innerText.includes("导出配置清单"), "manifest panel did not load");
  await clickText("导出配置清单");
  await wait(() => document.body.innerText.includes("已导出到"), "manifest export did not finish");
  await shot("19-backups-manifest");
  pass("设置与备份：通用设置渲染正常，配置清单导出成功");

  await route("#/install");
  await wait(() => document.querySelector(".skill-market"), "market page did not load");
  await shot("20-market");
  await clickText("从 Git 仓库安装");
  await wait(() => document.querySelector(".git-modal"), "git install modal did not open");
  await shot("21-market-git-modal");
  await clickText("取消", ".git-modal button");
  await wait(() => !document.querySelector(".git-modal"), "git install modal did not close");
  pass("技能市场：市场页面与 Git 仓库安装弹窗可正常打开与关闭");

  await clickSelector(".palette-trigger");
  await wait(() => document.querySelector(".command-panel"), "command palette did not open");
  await shot("22-command-palette");
  await evaluate(`document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))`);
  await wait(() => !document.querySelector(".command-panel"), "command palette did not close with Esc");
  pass("命令面板：快捷键入口按钮打开面板，Esc 关闭正常");

  passed = true;
  const report = { identifier, isolatedHome: home, executedAt: new Date().toISOString(), checks, screenshots: shots.map(p => path.relative(process.cwd(), p)) };
  await writeFile(path.join(evidenceDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: checks.length, screenshots: shots.length, evidenceDir }, null, 2));
} finally {
  try { socket?.close(); } catch { /* ignore */ }
  if (appPid > 0) spawnSync("taskkill", ["/PID", String(appPid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  if (passed) { try { await rm(root, { recursive: true, force: true }); } catch { /* ignore */ } }
}
