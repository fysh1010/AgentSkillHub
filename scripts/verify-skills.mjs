// Windows 原生 WebView2 集成验证：仪表盘/技能库两层目录分组与一级分类、Agent 徽标即时部署、
// Agent 分配抽屉、工作区项目分配、设置两页签、市场与外观/侧栏，以及 1080/1320/1920/2560 宽度布局。
// 使用独立应用标识与临时用户目录。
// 先 npm run build，再 node scripts/verify-skills.mjs --build。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, lstat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { verifySkillLayouts } from "./verify-skill-layouts.mjs";

const identifier = "com.agentskillhub.skillvalidation";
const port = 9241;
const root = await mkdtemp(path.join(tmpdir(), "agentskillhub-skills-"));
const home = path.join(root, "home");
const library = path.join(home, "library");
let projectDir = path.join(root, "中文项目 空格", "文档转换");
const validationTarget = path.resolve("src-tauri/target");
const exe = path.join(validationTarget, "debug/agentskillhub.exe");
const output = path.resolve("_tmp/skill-allocation-preview.png");
const agentNames = { codex: "Codex", claude: "Claude Code", zcode: "Zcode", workbuddy: "WorkBuddy", doubao: "豆包 Doubao", "trae-cn": "Trae CN", "qoder-cn": "Qoder CN", antigravity: "Google Antigravity" };
const agentIds = process.argv.includes("--layouts-only") || process.argv.includes("--presets-only") ? Object.keys(agentNames) : ["codex", "claude"];
const dirs = Object.fromEntries(agentIds.map(id => [id, path.join(home, "." + id, "skills")]));
const skill = (name, description) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
async function makeSkill(dir, name, description) {
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, name, "SKILL.md"), skill(name, description));
}
await Promise.all([mkdir(library, { recursive:true }), ...Object.values(dirs).map(dir => mkdir(dir, { recursive:true })), mkdir(projectDir, { recursive:true }), mkdir(path.dirname(output), { recursive:true })]);
await makeSkill(library, "dev-assistant", "开发助手，代码审查与工程实践");
await makeSkill(path.join(library, "包一层/再包一层/01-开发工程"), "web-design", "网页设计，构建清晰的产品界面");
await makeSkill(path.join(library, "05-文档知识库"), "data-analysis", "数据分析，整理并解释表格数据");
const cfg = {
  skills_root: library,
  agents: Object.entries(dirs).map(([id, skills_dir]) => ({ id, name: agentNames[id], skills_dir, builtin: true })),
  agent_preferences: Object.fromEntries(Object.keys(dirs).map(id => [id, { enabled: true, manual_confirmed: true, executable_path: exe }])),
  agent_configs: {}, audit: [], projects: [], tray_enabled: false,
};
const configDirs = [...new Set([path.join(process.env.APPDATA, identifier), path.join(home, "AppData/Roaming", identifier)])];
for (const dir of configDirs) {
  await mkdir(dir, { recursive:true });
  await writeFile(path.join(dir, "config.json"), JSON.stringify(cfg));
  await writeFile(path.join(dir, "mcp-library.json"), "{}");
  await writeFile(path.join(dir, "update-settings.json"), '{"check_on_start":false}');
}
if (process.argv.includes("--build")) {
  const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
  const override = { identifier, app: { windows: config.app.windows.map(w => ({ ...w, additionalBrowserArgs: `--remote-debugging-port=${port}`, dataDirectory: path.join(root, "webview") })) } };
  const build = spawn("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml", "--target-dir", validationTarget, "--locked"], { env: { ...process.env, TAURI_CONFIG: JSON.stringify(override) }, stdio: "inherit", windowsHide: true });
  await new Promise((resolve, reject) => { build.on("error", reject); build.on("exit", code => code ? reject(new Error(`编译失败 ${code}`)) : resolve()); });
}
const env = { ...process.env, USERPROFILE: home, HOME: home, APPDATA: path.join(home, "AppData/Roaming"), LOCALAPPDATA: path.join(home, "AppData/Local"), CODEX_HOME: path.dirname(dirs.codex), CLAUDE_CONFIG_DIR: path.dirname(dirs.claude), QODER_CONFIG_DIR: path.join(home, ".qoder"), WORKBUDDY_CONFIG_DIR: path.join(home, ".workbuddy"), GEMINI_CLI_HOME: path.join(home, ".gemini"), XDG_CONFIG_HOME: path.join(home, ".config"), SKILL_TEST_EXE: exe };
const launcher = spawn("powershell.exe", ["-NoProfile", "-Command", 'Start-Process -FilePath $env:SKILL_TEST_EXE -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id'], { env, windowsHide: true });
let pidText = "";
launcher.stdout.on("data", bytes => { pidText += bytes; });
await new Promise((resolve, reject) => { launcher.on("error", reject); launcher.on("exit", code => code ? reject(new Error(`启动失败 ${code}`)) : resolve()); });
const pid = Number(pidText.trim());
assert(pid > 0);
let socket;
const checks = [];
try {
  let page;
  for (let i = 0; i < 80; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p => p.webSocketDebuggerUrl && p.type !== "service_worker"); } catch { /* 等待 WebView2 */ }
    if (page) break;
    await pause(300);
  }
  assert(page, "WebView2 未就绪");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  const exceptions = [];
  socket.onmessage = event => {
    const result = JSON.parse(event.data);
    if (result.method === "Runtime.exceptionThrown") exceptions.push(result.params.exceptionDetails);
    const request = pending.get(result.id);
    if (!request) return;
    pending.delete(result.id);
    result.error ? request.reject(new Error(result.error.message)) : request.resolve(result.result);
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  await cdp("Runtime.enable");
  const evaluate = async expression => { const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result?.value; };
  const dom = (fn, ...args) => evaluate(`(${fn.toString()})(${args.map(a => JSON.stringify(a)).join(",")})`);
  const invoke = (command, args = {}) => dom((command, args) => window.__TAURI_INTERNALS__.invoke(command, args), command, args);
  const wait = async (fn, message, ...args) => { for (let i = 0; i < 100; i++) { if (await dom(fn, ...args)) return; await pause(200); } throw new Error(message + "\n" + await dom(() => document.body.innerText)); };
  const click = async label => { assert(await dom(label => { const b = [...document.querySelectorAll("button, summary")].find(b => (b.textContent.trim() === label || b.getAttribute("aria-label") === label) && b.getClientRects().length); if (!b || b.disabled) return false; b.click(); return true; }, label), `不可点击 ${label}`); await pause(160); };
  const navigation = async text => {
    if (text.includes("市场")) {
      await navigation("技能库");
      await click(text.includes("市场") ? "安装技能" : "场景包");
    } else if (text === "设置") {
      assert(await dom(() => { const b = document.querySelector(".nav-settings"); if (!b || !b.getClientRects().length) return false; b.click(); return true; }), "设置导航不可点");
    } else {
      assert(await dom(text => { const b = [...document.querySelectorAll(".nav-item")].find(b => b.textContent.includes(text) && b.getClientRects().length); if (!b) return false; b.click(); return true; }, text), `导航不可点 ${text}`);
    }
    await pause(250);
  };
  const setField = async (selector, value) => { assert(await dom((selector, value) => { const el = document.querySelector(selector); if (!el) return false; el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); return true; }, selector, value), `字段不存在 ${selector}`); await pause(120); };
  const rows = () => dom(() => document.querySelectorAll(".skill-row").length);
  const row = name => `[...document.querySelectorAll('.skill-row')].find(r=>r.querySelector('.skill-title')?.textContent==='${name}')`;
  const chipState = (name, id) => dom((name, id) => eval(`[...document.querySelectorAll('.skill-row')].find(r=>r.querySelector('.skill-title')?.textContent===name)?.querySelector('[data-agent="'+id+'"]')?.getAttribute('aria-pressed')`), name, id);
  const waitChip = async (name, id, on) => { for (let i = 0; i < 100; i++) { if (await chipState(name, id) === String(on)) return; await pause(150); } throw new Error(`Agent 状态未更新 ${name} ${id} ${on}\n` + await dom(() => document.body.innerText)); };
  const toggleChip = async (name, id) => { assert(await dom((name, id) => { const b = eval(`[...document.querySelectorAll('.skill-row')].find(r=>r.querySelector('.skill-title')?.textContent===name)?.querySelector('[data-agent="'+id+'"]')`); if (!b || b.disabled) return false; b.click(); return true; }, name, id), `Agent 图标不可点 ${name} ${id}`); };
  const shellEvidence = [];
  const assertShell = async label => {
    const evidence = await dom(() => {
      const sidebar = document.querySelector('.layout > .sidebar');
      const main = document.querySelector('.layout > .main');
      const rect = element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const surface = element => { const style = getComputedStyle(element); return { ...rect(element), radius: parseFloat(style.borderTopLeftRadius), border: parseFloat(style.borderTopWidth), shadow: style.boxShadow }; };
      return { viewport: { width: innerWidth, height: innerHeight }, theme: document.documentElement.dataset.appearance,
        sidebar: surface(sidebar), main: surface(main),
        footer: ['.nav-settings', '.workspace-location'].map(selector => rect(document.querySelector(selector))) };
    });
    for (const [name, surface] of [['导航', evidence.sidebar], ['内容', evidence.main]]) {
      assert(surface.left >= 0 && surface.top >= 0 && surface.right <= evidence.viewport.width && surface.bottom <= evidence.viewport.height,
        `${label} ${name}区域不应越过窗口 ${JSON.stringify(evidence)}`);
    }
    assert(Math.abs(evidence.main.left - evidence.sidebar.right) <= 1, `${label} 两栏应保持连贯布局 ${JSON.stringify(evidence)}`);
    assert.equal(evidence.sidebar.radius, 0, `${label} 导航不再包裹厚重悬浮圆角`);
    assert(evidence.main.radius > 0 && evidence.main.border > 0 && evidence.main.shadow === 'none', `${label} 正文使用轻描边而非悬浮重阴影 ${JSON.stringify(evidence)}`);
    assert(evidence.footer.every(footer => footer.top >= evidence.sidebar.top && footer.bottom <= evidence.sidebar.bottom + 1), `${label} 侧栏底部入口被裁切 ${JSON.stringify(evidence)}`);
    shellEvidence.push({ label, ...evidence });
  };
  const assertViewportOverlay = async (selector, label) => {
    const evidence = await dom(selector => {
      const mask = document.querySelector(selector);
      const r = mask.getBoundingClientRect();
      const sidebar = document.querySelector('.sidebar').getBoundingClientRect();
      const covering = document.elementFromPoint(sidebar.left + sidebar.width / 2, sidebar.top + 32);
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight, coversSidebar: !!covering?.closest(selector) };
    }, selector);
    assert(Math.abs(evidence.left) <= 1 && Math.abs(evidence.top) <= 1 && Math.abs(evidence.right - evidence.width) <= 1 && Math.abs(evidence.bottom - evidence.height) <= 1 && evidence.coversSidebar,
      `${label} 遮罩应覆盖整个窗口并在导航上方 ${JSON.stringify(evidence)}`);
  };

  await wait(() => typeof window.__TAURI_INTERNALS__?.invoke === "function", "IPC 未就绪");
  assert.equal((await invoke("get_sync_data")).config.skills_root, library, "未使用隔离目录，禁止继续");
  await invoke("refresh_discovery");
  await navigation("技能库");
  await wait(() => document.querySelectorAll(".skill-row").length === 3, "技能库未显示三个技能");
  if (process.argv.includes("--layouts-only")) {
    await verifySkillLayouts({ cdp, dom, invoke, wait, navigation, click, setField, library, dirs, projectDir, root, output });
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  } else if (process.argv.includes('--presets-only')) {
    const config = await invoke('save_project', { project: { id: '', name: '验证项目', path: projectDir, agents: [] } });
    const project = config.projects[0];
    for (const agent_id of ['claude', 'codex', 'zcode', 'workbuddy', 'doubao']) await invoke('save_project_agent', { projectId: project.id, agent: { agent_id, skills_subdir: '', deploy_mode: '', enabled_skills: [] } });
    await invoke('apply_project_assignments', { projectId: project.id, agentId: 'claude', changes: [{ agent_id: 'claude', skill_key: 'dev-assistant', enabled: true }], dryRun: false });
    await cdp('Page.reload');
    await wait(() => !!document.querySelector('.skills-page'), '重载夹具失败');
    const pressEscape = async () => { await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
    const openAssignment = async id => { await wait(id=>!!document.querySelector(`.agent-overview-row[data-agent-id="${id}"]`),'Agent列表未就绪',id); await dom(id=>document.querySelector(`.agent-overview-row[data-agent-id="${id}"] .agent-assign-btn`).click(),id); await wait(()=>!!document.querySelector('.agent-assignment-drawer'),'分配抽屉未打开'); };
    const closeAssignment = async () => { await click('关闭分配面板'); await wait(()=>!document.querySelector('.agent-assignment-drawer'),'分配抽屉未关闭'); };
    const { verifyPresets } = await import('./verify-presets.mjs');
    await verifyPresets({invoke,dom,wait,click,setField,navigation,pressEscape,cdp,checks,openAssignment,closeAssignment});
    assert.equal(exceptions.length,0,JSON.stringify(exceptions));
    console.log(JSON.stringify({ok:true,checks},null,2));
  } else {
  assert.equal(await dom(() => !!document.querySelector('.workspace-bar,.breadcrumb')), false, "不应重复显示全局面包屑工具栏");
  assert.equal(await dom(() => document.querySelectorAll('.skill-row .agent-chip').length), 6, "每个技能应直接显示两个 Agent 图标");
  assert.equal(await dom(() => document.querySelectorAll('.skill-row .row-assign-btn,.row-assignment-panel').length), 0, "图标分配不应保留展开区域");
  assert(await dom(() => [...document.querySelectorAll('.skill-row .agent-chip')].every(button => !button.textContent.trim() && button.title && button.getAttribute('aria-label'))), "图标应无常驻名称并保留可访问提示");

  // 顶部是一级分类；下面按二级目录成组，组内直接展示技能，不递归第三层目录。
  const chipNames = await dom(() => [...document.querySelectorAll(".category-chips button")].map(b => b.firstChild.textContent.trim()));
  assert.deepEqual(chipNames.slice().sort(), ["全部", "文档知识库", "包一层", "未分类"].sort());
  const directoryGroups = await dom(() => [...document.querySelectorAll('.skill-group')].map(group => ({
    category: group.dataset.category, title: group.querySelector('.group-heading h2')?.textContent,
    path: group.querySelector('.group-path code')?.textContent,
    directRows: group.querySelectorAll(':scope > .skill-group-rows > .skill-row').length,
    skills: [...group.querySelectorAll('.skill-title')].map(title => title.textContent),
    copy: !!group.querySelector('.group-actions button[aria-label^="复制"]'), open: !!group.querySelector('.group-actions button[aria-label^="打开"]'),
  })));
  assert.deepEqual(directoryGroups.map(group => group.category).sort(), ['(根)', '05-文档知识库', '包一层/再包一层'].sort(), '根目录、一级直下和二级目录应分别成组');
  assert(directoryGroups.every(group => group.directRows === 1 && group.copy && group.open), '每个分组应直接展示技能并保留目录复制/打开入口');
  assert.equal(directoryGroups.find(group => group.category === '(根)').title, '未分类');
  assert.equal(directoryGroups.find(group => group.category === '05-文档知识库').title, '直属技能');
  const deepGroup = directoryGroups.find(group => group.category === '包一层/再包一层');
  assert.equal(deepGroup.title, '再包一层');
  assert.deepEqual(deepGroup.skills, ['web-design']);
  assert.equal(deepGroup.path.replace(/\\/g, '/'), path.join(library, '包一层', '再包一层').replace(/\\/g, '/'), '分组目录应停留在前两层');
  assert.equal(await dom(() => document.querySelectorAll('.skill-group .skill-group,.folder-box,.category-browser').length), 0, '二级分组下不得再嵌套目录');
  await assertShell('默认窗口');
  await dom(() => [...document.querySelectorAll(".category-chips button")].find(b => b.textContent.includes("文档知识库")).click());
  await wait(() => document.querySelectorAll(".skill-row").length === 1, "顶部标签未筛选分类");
  assert.equal(await dom(() => document.querySelector(".skill-title")?.textContent), "data-analysis");
  assert.equal(await dom(() => document.querySelector('.skill-group')?.dataset.category), '05-文档知识库');
  await dom(() => [...document.querySelectorAll('.category-chips button')].find(b => b.firstChild.textContent.trim() === '包一层').click());
  await wait(() => document.querySelectorAll('.skill-group').length === 1 && document.querySelector('.skill-group')?.dataset.category === '包一层/再包一层', '一级分类应显示对应二级分组');
  assert.equal(await dom(() => document.querySelector('.group-heading h2')?.textContent), '再包一层');
  await dom(() => [...document.querySelectorAll(".category-chips button")].find(b => b.textContent.startsWith("全部")).click());
  await wait(() => document.querySelectorAll(".skill-row").length === 3, "全部标签未恢复");
  checks.push("技能库顶部显示一级分类、下面按二级目录分组；根/一级直下技能可见，深层目录投影至二级且组内直接显示技能，保留完整真实 key");

  // 外壳磨砂层不能改变 Skills 内联 fixed 遮罩的定位或让侧栏盖在其上方。
  await dom(() => [...document.querySelectorAll('.skill-row')].find(row => row.querySelector('.skill-title')?.textContent === 'web-design').querySelector('.skill-title').click());
  await wait(() => !!document.querySelector('.drawer-mask .drawer'), '技能详情未打开');
  await assertViewportOverlay('.drawer-mask', '技能详情');
  assert.equal(await dom(() => document.querySelector('.drawer-title code')?.textContent), '包一层/再包一层/01-开发工程/web-design', '二级目录展示不应截断真实技能 key');
  await click('查看全文');
  await wait(() => !!document.querySelector('.full-body .md-view'), '技能全文未读取');
  await assertViewportOverlay('.modal-mask', '技能全文');
  await dom(() => document.querySelector('.modal-mask .modal-foot button').click());
  await wait(() => !document.querySelector('.full-body'), '技能全文未关闭');
  await dom(() => document.querySelector('.drawer-head button[aria-label="关闭"]').click());
  await wait(() => !document.querySelector('.drawer-mask'), '技能详情未关闭');
  checks.push('轻描边外壳保留完整窗口遮罩：技能详情与全文位于导航上方，深层技能仍按真实 key 读取');

  await setField('input[aria-label="搜索技能"]', "05-文档知识库/data-analysis");
  await wait(() => document.querySelectorAll(".skill-row").length === 1, "搜索未匹配分类路径");
  await setField('input[aria-label="搜索技能"]', "");
  await wait(() => document.querySelectorAll(".skill-row").length === 3, "清空搜索后未恢复");

  // 选择全局 Agent 默认只看已部署，再添加技能
  await setField("select.agent-filter", "codex");
  await wait(() => !!document.querySelector(".agent-banner"), "Agent 筛选提示未显示");
  await wait(() => document.querySelectorAll(".skill-row").length === 0, "未部署 Agent 应默认只看已部署");
  await click("＋ 添加技能");
  await wait(() => document.querySelectorAll(".skill-row").length === 3, "添加技能后未显示全部技能");
  assert(await dom(() => [...document.querySelectorAll('.skill-row')].every(row => row.querySelectorAll('.agent-chip').length === 1 && row.querySelector('.agent-chip')?.dataset.agent === 'codex')), "选择 Agent 后每行只能显示当前目标开关");
  await toggleChip("dev-assistant", "codex");
  await waitChip("dev-assistant", "codex", true);
  assert((await lstat(path.join(dirs.codex, "dev-assistant"))).isSymbolicLink());
  await click("只看已部署");
  await wait(() => document.querySelectorAll(".skill-row").length === 1, "只看已部署未生效");
  await click("＋ 添加技能");
  await wait(() => document.querySelectorAll(".skill-row").length === 3, "添加技能未恢复全部");
  await toggleChip("dev-assistant", "codex");
  await waitChip("dev-assistant", "codex", false);
  assert(await lstat(path.join(dirs.codex, "dev-assistant")).then(() => false, () => true));
  await click("清除全部");
  checks.push("点击 Agent 默认只看已部署；「添加技能」放开全部；行内图标即时创建/移除真实 Junction");

  // 简化筛选入口；批量预览不得修改分配或文件。
  assert.equal(await dom(() => !!document.querySelector(".advanced-filters,.filter-trigger")), false);
  assert(!await dom(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === '存为场景包')), '未进入批量选择时不能出现保存入口');
  await click("批量选择");
  assert(!await dom(() => [...document.querySelectorAll('.selection-bar button')].some(b => b.textContent.startsWith('批量分配'))), '未勾选技能时不能出现分配操作');
  await dom(() => document.querySelector('.select-all input').click());
  await dom(() => [...document.querySelectorAll("button")].find(b => b.textContent.trim().startsWith("批量分配")).click());
  await wait(() => !!document.querySelector(".assign-dialog"), "当前结果批量分配未打开");
  await dom(() => [...document.querySelectorAll(".assign-agent")].find(b => b.textContent.includes("Codex")).click());
  await wait(() => !!document.querySelector(".assign-preview"), "批量分配未完成真实干跑预览");
  assert.equal((await invoke("get_sync_data")).config.agent_configs.codex?.enabled_skills?.length || 0, 0);
  assert(await lstat(path.join(dirs.codex, "dev-assistant")).then(() => false, () => true));
  await click("取消");
  await setField('input[aria-label="搜索技能"]', "dev-assistant");
  await dom(() => document.querySelector('.select-all input').click());
  await click("存为场景包");
  await setField('.preset-modal input.input', "验证开发场景");
  await click("保存场景包");
  await wait(() => !document.querySelector(".preset-modal"), "场景包未保存并关闭");
  const savedPreset = (await invoke("get_sync_data")).config.presets.find(p => p.name === "验证开发场景");
  assert.deepEqual(savedPreset.skills, ["dev-assistant"]);
  await setField('input[aria-label="搜索技能"]', "");
  await click("完成选择");
  checks.push("批量选择后才出现保存/分配入口；只处理勾选的技能，预览取消不落盘");

  // Agents 默认只显示工具列表；分配技能、MCP 与配置在右侧抽屉内完成。
  const agentTab = async label => {
    assert(await dom(label => { const b = [...document.querySelectorAll(".agent-tabs button")].find(x => x.textContent.includes(label)); if (!b) return false; b.click(); return true; }, label), `页签不可点 ${label}`);
    await pause(220);
  };
  await navigation("Agents");
  await wait(() => document.querySelector("h1")?.textContent === "Agents", "Agents 页未打开");
  await wait(() => !!document.querySelector(".agent-tabs"), "Agents 页签未显示");
  await agentTab("部署同步");
  await wait(() => document.querySelectorAll(".agent-overview-row").length === 2, "Agent 总览未显示两个已启用工具");
  assert.equal(await dom(() => !!document.querySelector(".agent-assignment-drawer,.assign-card")), false, "主页面不应常驻分配面板");
  for (const [id, directory] of Object.entries(dirs)) {
    const location = await dom(id => { const button = document.querySelector(`.agent-overview-row[data-agent-id="${id}"] .overview-directory .directory-link`); return button && { path: button.querySelector("code")?.textContent, disabled: button.disabled }; }, id);
    assert.equal(location?.path, directory, `${id} 未显示实际技能目录`);
    assert.equal(location?.disabled, false, `${id} 已存在的目录应可打开`);
    assert(await dom(id => !!document.querySelector(`.agent-overview-row[data-agent-id="${id}"] .agent-path-btn`), id), `${id} 总览缺少配置路径入口`);
  }
  await setField('input[aria-label="搜索已允许配置的 Agent"]', dirs.codex);
  await wait(() => document.querySelectorAll(".agent-overview-row").length === 1 && document.querySelector(".agent-overview-row")?.dataset.agentId === "codex", "Agent 搜索未匹配目录");
  await setField('input[aria-label="搜索已允许配置的 Agent"]', "");
  await wait(() => document.querySelectorAll(".agent-overview-row").length === 2, "清空目录搜索未恢复列表");
  const openAssignment = async id => {
    assert(await dom(id => {
      const button = document.querySelector(`.agent-overview-row[data-agent-id="${id}"] .agent-assign-btn`);
      if (!button || button.disabled) return false;
      button.focus();
      button.click();
      return true;
    }, id), `Agent 分配按钮不可点 ${id}`);
    await wait(id => document.querySelector(".agent-assignment-drawer")?.dataset.agentId === id, `Agent 抽屉未锁定目标 ${id}`, id);
    await wait(() => !!document.querySelector(".agent-assignment-drawer")?.contains(document.activeElement), "焦点未进入分配抽屉");
  };
  const closeAssignment = async id => {
    await click("关闭分配面板");
    await wait(() => !document.querySelector(".agent-assignment-drawer"), "分配抽屉未关闭");
    await wait(id => document.activeElement === document.querySelector(`.agent-overview-row[data-agent-id="${id}"] .agent-assign-btn`), "关闭抽屉后焦点未返回分配按钮", id);
  };
  const assignmentTab = async label => {
    assert(await dom(label => {
      const button = [...document.querySelectorAll(".assignment-tabs button")].find(b => b.textContent.trim() === label);
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, label), `抽屉页签不可点 ${label}`);
    await wait(label => [...document.querySelectorAll(".assignment-tabs button")].some(b => b.textContent.trim() === label && b.getAttribute("aria-selected") === "true"), `抽屉页签未选中 ${label}`, label);
  };
  const assertDrawerFit = async (label, selector = '.agent-assignment-drawer') => {
    let fit;
    for (let attempt = 0; attempt < 30; attempt++) {
      fit = await dom(selector => {
        const drawer = document.querySelector(selector);
        if (!drawer) return null;
        const rect = drawer.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: drawer.clientWidth, scroll: drawer.scrollWidth, windowWidth: innerWidth, windowHeight: innerHeight };
      }, selector);
      if (fit && fit.right <= fit.windowWidth + 1) break;
      await pause(50); // 等待右侧滑入动画结束后再检查边界。
    }
    assert(fit && fit.left >= -1 && fit.right <= fit.windowWidth + 1 && fit.top >= -1 && fit.bottom <= fit.windowHeight + 1 && fit.scroll <= fit.width + 2, label + " 抽屉超出窗口 " + JSON.stringify(fit));
  };
  const pressEscape = async () => {
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  };
  await openAssignment("codex");
  await wait(() => !!document.querySelector(".assign-card"), "抽屉未显示技能分配");
  await assertDrawerFit("默认窗口");
  await pressEscape();
  await wait(() => !document.querySelector(".agent-assignment-drawer"), "Esc 未关闭分配抽屉");
  await wait(() => document.activeElement === document.querySelector('.agent-overview-row[data-agent-id="codex"] .agent-assign-btn'), "Esc 关闭后焦点未返回分配按钮");
  await openAssignment("claude");
  await dom(() => document.querySelector(".agent-assignment-mask").click());
  await wait(() => !document.querySelector(".agent-assignment-drawer"), "点击遮罩未关闭分配抽屉");
  await wait(() => document.activeElement === document.querySelector('.agent-overview-row[data-agent-id="claude"] .agent-assign-btn'), "遮罩关闭后焦点未返回分配按钮");
  checks.push("Agents 主页面只显示工具列表；分配抽屉按目标打开，Esc/遮罩可关闭并归还焦点");
  const assignRow = name => `[...document.querySelectorAll('.assign-row')].find(r=>r.querySelector('.assign-name')?.textContent==='${name}')`;
  const assignChecked = (name, on) => dom((expr, on) => !!eval(expr)?.querySelector('input')?.checked === on, assignRow(name), on);
  const waitAssign = async (name, on) => { for (let i = 0; i < 100; i++) { if (await assignChecked(name, on)) return; await pause(150); } throw new Error(`Agent 分配勾选状态未更新 ${name} ${on}\n` + await dom(() => document.body.innerText)); };
  // 明确打开 Codex，在抽屉勾选技能并落盘为 Junction。
  await openAssignment("codex");
  await wait(() => [...document.querySelectorAll(".assign-row")].some(r => r.querySelector(".assign-name")?.textContent === "dev-assistant"), "分配列表未渲染技能");
  await dom(expr => eval(expr)?.querySelector('input')?.click(), assignRow("dev-assistant"));
  // 原生点击会先翻转 DOM checked，真正的落盘在 IPC 之后；以文件系统结果为准。
  const waitLink = async (p, exists) => {
    for (let i = 0; i < 100; i++) { if (await lstat(p).then(() => true, () => false) === exists) return; await pause(150); }
    throw new Error(`链接状态未更新 ${p} → ${exists}`);
  };
  const waitEnabled = async name => {
    for (let i = 0; i < 100; i++) { if (await dom(expr => { const el = eval(expr)?.querySelector('input'); return !!el && !el.disabled; }, assignRow(name))) return; await pause(150); }
    throw new Error(`分配行未恢复可操作 ${name}`);
  };
  await waitAssign("dev-assistant", true);
  await waitLink(path.join(dirs.codex, "dev-assistant"), true);
  assert((await lstat(path.join(dirs.codex, "dev-assistant"))).isSymbolicLink(), "Agent 页勾选未创建 Junction");
  await waitEnabled("dev-assistant");
  await dom(expr => eval(expr)?.querySelector('input')?.click(), assignRow("dev-assistant"));
  await waitAssign("dev-assistant", false);
  await waitLink(path.join(dirs.codex, "dev-assistant"), false);
  await waitEnabled("dev-assistant");

  // 当前筛选批量选择：分类/搜索交集只改可见项，隐藏的已分配技能与其他 Agent 保持。
  const bulkBefore = await invoke("get_sync_data");
  const bulkSkillKeys = Object.fromEntries(bulkBefore.skills.map(skill => [skill.name, skill.key]));
  const bulkOtherAgentBefore = [...(bulkBefore.config.agent_configs.claude?.enabled_skills || [])].sort();
  const assertBulkState = async names => {
    await wait(() => document.querySelector('.assign-list')?.getAttribute('aria-busy') === 'false', "批量分配未完成保存与刷新");
    const snapshot = await invoke("get_sync_data");
    assert.deepEqual([...(snapshot.config.agent_configs.codex?.enabled_skills || [])].sort(), names.map(name => bulkSkillKeys[name]).sort(), "Codex 批量分配应仅改变当前筛选内技能");
    assert.deepEqual([...(snapshot.config.agent_configs.claude?.enabled_skills || [])].sort(), bulkOtherAgentBefore, "Codex 批量选择不应改变 Claude 分配");
    for (const name of ["dev-assistant", "web-design", "data-analysis"]) {
      const link = path.join(dirs.codex, name);
      await waitLink(link, names.includes(name));
      if (names.includes(name)) assert((await lstat(link)).isSymbolicLink(), `批量分配应创建真实 Junction ${name}`);
      assert(await lstat(path.join(dirs.claude, name)).then(() => false, () => true), `Codex 批量选择不应创建 Claude 文件 ${name}`);
    }
  };
  await dom(expr => eval(expr)?.querySelector('input')?.click(), assignRow("data-analysis"));
  await waitLink(path.join(dirs.codex, "data-analysis"), true);
  await waitEnabled("data-analysis");
  await setField('input[aria-label="搜索要分配的技能"]', "e");
  await wait(() => document.querySelectorAll('.assign-row').length === 2, "搜索 e 应只留下开发与网页技能");
  await setField('select[aria-label="按分类筛选分配技能"]', "包一层");
  await wait(() => document.querySelectorAll('.assign-row').length === 1 && document.querySelector('.assign-name')?.textContent === 'web-design', "分类与搜索应叠加筛选当前批次");
  assert(await dom(() => document.querySelector('.assign-selection')?.textContent.includes('当前筛选 1 项')), "批量工具栏应明确显示当前筛选数量");
  await click("全选");
  await assertBulkState(["web-design", "data-analysis"]);
  await setField('select[aria-label="按分类筛选分配技能"]', "");
  await wait(() => document.querySelectorAll('.assign-row').length === 2, "清除分类后应保留搜索结果");
  await click("反选");
  await assertBulkState(["dev-assistant", "data-analysis"]);
  await waitAssign("dev-assistant", true);
  await waitAssign("web-design", false);
  await click("全不选");
  await assertBulkState(["data-analysis"]);
  await click("全选");
  await assertBulkState(["dev-assistant", "web-design", "data-analysis"]);
  await click("全不选");
  await assertBulkState(["data-analysis"]);
  await setField('input[aria-label="搜索要分配的技能"]', "");
  await wait(() => document.querySelectorAll('.assign-row').length === 3, "清除搜索后应恢复完整技能列表");
  await waitEnabled("data-analysis");
  await dom(expr => eval(expr)?.querySelector('input')?.click(), assignRow("data-analysis"));
  await assertBulkState([]);
  checks.push("Agent 抽屉按当前分类/搜索结果全选、反选与全不选；真实 Junction 与配置同步，筛选外已分配技能和其他 Agent 保持");
  await closeAssignment("codex");
  const mcpFixturePath = path.join(home, ".claude.json");
  const mcpFixtureOriginal = '{"fixture":"keep-unrelated","mcpServers":{}}\n';
  const codexMcpPath = path.join(home, ".codex/config.toml");
  const codexMcpBefore = await readFile(codexMcpPath, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  await writeFile(mcpFixturePath, mcpFixtureOriginal);
  await invoke("mcp_save_binding", { binding: { agent_id: "claude", path: mcpFixturePath, format: "json" } });
  await invoke("mcp_save_server", { server: { name: "drawer-preview-fixture", config: { command: "fixture-do-not-run" } } });
  // MCP 在同一个抽屉内锁定当前目标，不再跳转到另一个拥挤的工作台。
  await openAssignment("claude");
  await assignmentTab("MCP 服务");
  await wait(() => document.querySelector('.agent-assignment-drawer .mcp-workspace')?.dataset.agentId === "claude", "抽屉 MCP 未锁定 Claude");
  assert(await dom(() => window.location.hash.startsWith("#/agents/claude")), "抽屉内管理 MCP 不应跳离 Agents 页面");
  assert.equal(await dom(() => document.querySelectorAll('.agent-assignment-drawer .agent-sidebar').length), 0, "MCP 抽屉不应重复显示 Agent 侧栏");
  await wait(() => {
    const button = document.querySelector('.embedded-library-row[data-mcp-name="drawer-preview-fixture"] .embedded-assign');
    return button && !button.disabled;
  }, "MCP 抽屉服务库分配按钮未就绪");
  await dom(() => document.querySelector('.embedded-library-row[data-mcp-name="drawer-preview-fixture"] .embedded-assign').click());
  await wait(() => document.querySelector("#preview-title")?.textContent === "确认分配与启用", "抽屉 MCP 未生成真实变更预览");
  assert.equal(await readFile(mcpFixturePath, "utf8"), mcpFixtureOriginal, "仅预览不应修改 Claude 配置");
  assert.equal(await readFile(codexMcpPath, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; }), codexMcpBefore, "Claude MCP 预览不应修改 Codex 配置");
  await pressEscape();
  await wait(() => !document.querySelector("#preview-title"), "Esc 未关闭 MCP 预览");
  assert.equal(await dom(() => document.querySelector(".agent-assignment-drawer")?.dataset.agentId), "claude", "Esc 关闭嵌套预览时不应连带关闭主抽屉");
  assert.equal(await readFile(mcpFixturePath, "utf8"), mcpFixtureOriginal, "取消 MCP 预览不应落盘");
  await assignmentTab("技能");
  await wait(() => [...document.querySelectorAll(".assign-row")].some(r => r.querySelector(".assign-name")?.textContent === "dev-assistant"), "切回技能未恢复列表");
  assert.equal(await dom(() => document.querySelector(".agent-assignment-drawer")?.dataset.agentId), "claude");
  await closeAssignment("claude");
  checks.push("同一抽屉切换技能/MCP 时保持 Claude 目标；真实 MCP 预览取消不落盘，Esc 只关闭顶层预览");
  // 设置类入口应直接落到「本机工具」页签（hash 可恢复）。
  await evaluate(`window.location.hash = "#/agents/codex?tab=tools"`);
  await wait(() => document.body.innerText.includes("＋ 自定义工具"), "本机工具页签未随路由恢复");
  await agentTab("部署同步");
  await wait(() => !!document.querySelector('.agent-overview-row[data-agent-id="codex"]'), "返回部署同步未显示 Agent 列表");
  assert.equal(await dom(() => !!document.querySelector(".agent-assignment-drawer,.assign-card")), false, "切回部署同步不应自动展开分配抽屉");
  await openAssignment("codex");
  checks.push("Agents 抽屉直接勾选技能并即时落盘；工具页深链可恢复，返回总览保持收起");

  // 差异 → 干跑 → 部署 → 回滚：只在确认后落盘，回滚能撤销本次部署。
  // 先用面板启用，再在外部删除链接；重载（等价重启应用）后应出现待部署差异。
  await dom(expr => eval(expr)?.querySelector('input')?.click(), assignRow("data-analysis"));
  await waitLink(path.join(dirs.codex, "data-analysis"), true);
  await waitEnabled("data-analysis");
  await rm(path.join(dirs.codex, "data-analysis"), { recursive: true, force: true });
  await evaluate("setTimeout(() => location.reload(), 50), true");
  await pause(2000);
  await wait(() => document.querySelectorAll(".nav-item").length > 0, "重载后界面未恢复");
  await navigation("Agents");
  await wait(() => !!document.querySelector(".agent-tabs"), "Agents 页未恢复");
  await agentTab("部署同步");
  await openAssignment("codex");
  await assignmentTab("配置");
  await wait(() => document.body.innerText.includes("待创建") || document.body.innerText.includes("新增 1"), "重载后未识别待部署差异");
  await click("部署");
  await wait(() => !!document.querySelector(".modal-head")?.textContent.includes("部署预览"), "部署预览未打开");
  await click("仅预览（干跑）");
  await waitLink(path.join(dirs.codex, "data-analysis"), false);
  await click("部署");
  await click("确认部署");
  await waitLink(path.join(dirs.codex, "data-analysis"), true);
  await click("部署");
  await click("回滚上次部署");
  await click("确认回滚？");
  await waitLink(path.join(dirs.codex, "data-analysis"), false);
  await assignmentTab("技能");
  await dom(expr => eval(expr)?.querySelector('input')?.click(), assignRow("data-analysis"));
  await waitEnabled("data-analysis");
  await closeAssignment("codex");
  checks.push("部署差异支持干跑不落盘、确认后创建链接，回滚可撤销本次部署");

  // 工作区：添加项目文件夹 → 添加项目 Agent → 项目级分配
  await navigation("工作区");
  await wait(() => document.querySelector("h1")?.textContent === "项目工作区", "工作区页面未打开");
  assert(await dom(() => document.querySelector('.project-empty h2')?.textContent === '为项目配置专属技能'
    && document.querySelector('.project-empty p')?.textContent.includes('勾选技能或场景包')), "首次打开应说明添加项目、选择 Agent、分配技能的顺序");
  await click("＋ 添加项目文件夹");
  await assertViewportOverlay('.modal-mask', '添加项目');
  assert(await dom(() => { const input=document.querySelector('#project-folder-path'); return input?.type === 'text' && !document.querySelector('.project-folder-input button'); }), '项目路径应在应用弹窗内直接输入，不打开系统文件夹选择框');
  const projectsBeforeAdd = (await invoke('get_sync_data')).config.projects.length;
  await setField('input[aria-label="项目文件夹绝对路径"]', projectDir);
  assert.equal((await invoke('get_sync_data')).config.projects.length, projectsBeforeAdd, '输入路径但未提交时不应保存项目');
  checks.push('添加项目使用应用内路径输入弹窗，输入可编辑且提交前不保存');
  await setField('input[aria-label="项目名称"]', "验证项目");
  await setField('input[aria-label="项目文件夹绝对路径"]', projectDir);
  await click("添加项目");
  await wait(() => !!document.querySelector(".project-item"), "项目未加入左侧项目列表");
  await wait(() => !!document.querySelector(".project-main"), "新建项目应自动打开详情");
  const projectPathText = await dom(() => document.querySelector('.project-path')?.textContent);
  assert(projectPathText.includes('中文项目 空格') && projectPathText.includes('文档转换') && !projectPathText.startsWith('\\\\?\\'), "中文/空格路径应完整显示且不暴露系统扩展前缀");
  assert(await dom(() => !!document.querySelector('[aria-label="复制项目路径"]') && !!document.querySelector('[aria-label="打开项目目录"]')), "项目路径应提供复制和打开入口");
  await click("全局技能");
  await navigation("工作区");
  await wait(() => document.querySelector('.project-head h2')?.textContent === '验证项目' && !!document.querySelector('.project-item.active'), "从全局返回工作区应恢复项目，无需再次选择");
  await click('为项目 验证项目 添加 Agent');
  await setField('select[aria-label="选择 Agent"]', "claude");
  await click("添加 Agent");
  await wait(() => !!document.querySelector(".project-agent-line"), "项目 Agent 未添加");
  await click('为项目 验证项目 添加 Agent');
  await setField('select[aria-label="选择 Agent"]', "codex");
  await click("添加 Agent");
  await wait(() => document.querySelectorAll('.project-agent-line').length === 2, "第二个项目 Agent 未添加");
  assert(await dom(() => !!document.querySelector('.project-item.active') && document.querySelectorAll('.project-children .project-agent-line').length === 2 && !!document.querySelector('.project-add-agent[aria-label="为项目 验证项目 添加 Agent"]')), '项目树应折叠显示项目 Agent，并在项目行提供添加入口');
  await click('收起项目 验证项目');
  await wait(() => !document.querySelector('.project-children'), '项目树应能收起 Agent 子项');
  await click('展开项目 验证项目');
  await wait(() => document.querySelectorAll('.project-children .project-agent-line').length === 2, '展开项目后应恢复 Agent 子项');
  assert(await dom(() => !!document.querySelector('.project-assignment-inline') && !document.querySelector('.project-assignment-mask') && [...document.querySelectorAll('.project-agent-line')].every(row => row.querySelector('.project-agent-select .agent-icon')) && document.querySelectorAll('.project-assignment-inline').length === 1), '工作区只显示一个技能与场景包分配区');
  const projectBefore = await invoke('get_sync_data');
  const projectId = projectBefore.config.projects[0].id;
  const projectSkillKeys = Object.fromEntries(projectBefore.skills.map(skill => [skill.name, skill.key]));
  const globalBeforeProjectBulk = projectBefore.config.agent_configs;
  const missingProjectDirectory = projectDir;
  await rm(projectDir, { recursive: true, force: true });
  await navigation('技能库');
  await navigation('项目工作区');
  await wait(() => !!document.querySelector('.project-directory-error'), '丢失的项目路径应在分配前给出修复提示');
  assert(await dom(() => !!document.querySelector('.project-directory-error .btn.primary') && document.querySelector('.project-assignment-inline .drawer-footer span')?.textContent.includes('不可用')), '失效目录应锁定分配区并提供重新定位入口');
  const repairedProjectDir = missingProjectDirectory + '-restored';
  await mkdir(repairedProjectDir, { recursive: true });
  await click('重新定位文件夹');
  await setField('input[aria-label="项目文件夹绝对路径"]', repairedProjectDir);
  await click('保存项目');
  await wait(() => !document.querySelector('.project-directory-error'), '重新定位后项目目录错误应清除');
  projectDir = repairedProjectDir;
  assert.deepEqual((await invoke('get_sync_data')).config.projects[0].agents.map(agent => agent.agent_id).sort(), ['claude', 'codex'], '重新定位应保留项目 Agent 配置');
  checks.push('项目路径失效时提示重新定位，不创建空目录；改路径后保留 Agent');
  const openProjectAssignment = async id => {
    await dom(id => {
      const button = document.querySelector('.project-agent-line[data-agent-id="' + id + '"] .project-agent-select');
      if (button && button.getAttribute('aria-pressed') !== 'true') button.click();
    }, id);
    await wait((id, projectId) => document.querySelector('.project-assignment-inline .project-assignment-drawer')?.dataset.agentId === id && document.querySelector('.project-assignment-inline .project-assignment-drawer')?.dataset.projectId === projectId, '内嵌分配未锁定项目与 Agent', id, projectId);
  };
  const closeProjectAssignment = async id => {
    await dom(id => {
      const button = document.querySelector('.project-agent-line[data-agent-id="' + id + '"] .project-agent-select');
      if (button && button.getAttribute('aria-pressed') === 'true') button.click();
    }, id);
    await wait(id => document.querySelector('.project-assignment-inline .project-assignment-drawer')?.dataset.agentId === id, '再次点击树中 Agent 应保留当前分配区', id);
  };
  const assertProjectWorkspacePane = async label => {
    const evidence = await dom(() => {
      const panel = document.querySelector('.project-assignment-inline');
      const rect = panel.getBoundingClientRect();
      const main = document.querySelector('.project-main').getBoundingClientRect();
      return { viewport:{width:innerWidth,height:innerHeight}, panel:{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height}, main:{left:main.left,right:main.right}, overflow:document.querySelector('.main').scrollWidth>document.querySelector('.main').clientWidth+2 };
    });
    assert(evidence.panel.width>400 && evidence.panel.height>280 && evidence.panel.left>=evidence.main.left-1 && evidence.panel.right<=evidence.main.right+1 && !evidence.overflow, label+' 应只有一个完整且不横溢的项目分配区 '+JSON.stringify(evidence));
  };

  const toggleProjectSkill = async name => {
    assert(await dom(name => {
      const row = [...document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row')].find(row => row.querySelector('.skill-name')?.textContent === name);
      const input = row?.querySelector('input[role="switch"]');
      if (!input || input.disabled) return false;
      input.click(); return true;
    }, name), `项目技能开关不可点 ${name}`);
  };
  const assertProjectState = async (id, names) => {
    await wait(() => document.querySelector('.project-assignment-inline .project-assignment-drawer .assign-list')?.getAttribute('aria-busy') === 'false', '项目分配未完成保存与刷新');
    const snapshot = await invoke('get_sync_data');
    const current = snapshot.config.projects.find(project => project.id === projectId);
    assert.deepEqual([...current.agents.find(agent => agent.agent_id === id).enabled_skills].sort(), names.map(name => projectSkillKeys[name]).sort(), '仅应改变当前项目当前 Agent 的技能分配');
    assert.deepEqual(snapshot.config.agent_configs, globalBeforeProjectBulk, '项目操作不得改变全局 Agent 配置');
    for (const name of ['dev-assistant', 'web-design', 'data-analysis']) {
      const link = path.join(projectDir, `.${id}/skills`, name);
      await waitLink(link, names.includes(name));
      if (names.includes(name)) assert((await lstat(link)).isSymbolicLink(), `项目分配应创建真实 Junction ${id}/${name}`);
    }
  };
  await openProjectAssignment('claude');
  await assertProjectWorkspacePane('1320×840 项目分配');
  assert(await dom(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 3
    && [...document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row')].every(row => row.querySelector('.skill-icon') && row.querySelector('input.toggle-input[role="switch"]'))), '项目技能行应包含图标、说明与滑动开关');
  assert((await dom(() => document.querySelector('.project-head .project-path')?.textContent)).includes('中文项目 空格'), '项目抽屉应展示中文目标目录');
  await toggleProjectSkill('web-design');
  await assertProjectState('claude', ['web-design']);
  const projectLink = path.join(projectDir, '.claude/skills/web-design');
  await closeProjectAssignment('claude');
  await openProjectAssignment('codex');
  await toggleProjectSkill('data-analysis');
  await assertProjectState('codex', ['data-analysis']);
  await closeProjectAssignment('codex');
  await openProjectAssignment('claude');

  // 分类/搜索只对当前项目的 Claude 生效；Codex 的不同分配作为隔离证据。
  const projectCategoryOptions = await dom(() => [...document.querySelector('select[aria-label="按项目技能分类筛选"]').options].map(option => option.value));
  for (const category of ["包一层", "包一层/再包一层", "包一层/再包一层/01-开发工程"]) assert(projectCategoryOptions.includes(category), `项目分类缺少层级 ${category}`);
  await setField('select[aria-label="按项目技能分类筛选"]', "包一层");
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 1 && document.querySelector('.project-assignment-inline .project-assignment-drawer .skill-name')?.textContent === 'web-design', "项目父分类应包含深层子目录技能");
  await setField('select[aria-label="按项目技能分类筛选"]', "包一层/再包一层/01-开发工程");
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 1, '项目深层子分类筛选未生效');
  await setField('input[aria-label="搜索项目 Agent 技能"]', 'web');
  await dom(() => document.querySelector('.project-assignment-inline .project-assignment-drawer .assigned-filter input').click());
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 1, '分类、关键词和当前 Agent 已分配应取交集');
  await setField('input[aria-label="搜索项目 Agent 技能"]', 'dev-assistant');
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 0, '项目分类与关键词必须取交集');
  await setField('input[aria-label="搜索项目 Agent 技能"]', '');
  await setField('select[aria-label="按项目技能分类筛选"]', "05-文档知识库");
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 0, '只看已分配应过滤当前 Agent 未分配项，即使另一个项目 Agent 已分配此技能');
  await dom(() => document.querySelector('.project-assignment-inline .project-assignment-drawer .assigned-filter input').click());
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 1, '关闭只看已分配后应显示当前分类技能');
  await click('全选');
  await assertProjectState('claude', ['web-design', 'data-analysis']);
  await click('全不选');
  await assertProjectState('claude', ['web-design']);
  await click('反选');
  await assertProjectState('claude', ['web-design', 'data-analysis']);
  await click('反选');
  await assertProjectState('claude', ['web-design']);
  const afterProjectBulk = (await invoke('get_sync_data')).config.projects.find(project => project.id === projectId);
  assert.deepEqual(afterProjectBulk.agents.find(agent => agent.agent_id === 'codex').enabled_skills, [projectSkillKeys['data-analysis']], 'Claude 筛选批量操作不得改变本项目 Codex 分配');
  assert((await lstat(path.join(projectDir, '.codex/skills/data-analysis'))).isSymbolicLink(), 'Claude 批量取消不得清理 Codex 的真实链接');
  await setField('select[aria-label="按项目技能分类筛选"]', "(根)");
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 1 && document.querySelector('.project-assignment-inline .project-assignment-drawer .skill-name')?.textContent === 'dev-assistant', '项目未分类筛选未生效');
  await setField('select[aria-label="按项目技能分类筛选"]', '');
  await wait(() => document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row').length === 3, '清空分类应恢复全部技能');
  assert((await lstat(projectLink)).isSymbolicLink(), "项目筛选不应改变已部署技能");
  checks.push('工作区以项目 Agent 为入口；抽屉图标/开关、中文路径、父子分类与搜索/已分配筛选有效，批量只改当前筛选的当前 Agent，其他项目 Agent 和全局分配保持');
  await toggleProjectSkill('web-design');
  await assertProjectState('claude', []);
  assert(await lstat(projectLink).then(() => false, () => true), "项目移除后链接未清理");
  await dom(() => [...document.querySelectorAll('.project-assignment-inline .project-assignment-drawer .assign-row')].find(row => row.querySelector('.skill-name')?.textContent === 'web-design').querySelector('.skill-name').click());
  await wait(() => !!document.querySelector('.skill-detail-drawer') && document.querySelector('.skill-detail-content')?.textContent.includes('web-design'), "项目技能详情未读取正文");
  assert.equal(await dom(() => !!document.querySelector('.project-item.selected,.project-item.active')), true, "查看详情应保留当前项目");
  await pressEscape();
  await wait(() => !document.querySelector('.skill-detail-drawer') && !!document.querySelector('.project-assignment-inline .project-assignment-drawer'), '关闭详情应返回唯一项目分配区');
  assert(await dom(() => !document.querySelector('.main').inert), '关闭内嵌技能详情后工作区保持可用');
  await closeProjectAssignment('claude');
  await openProjectAssignment('codex');
  await closeProjectAssignment('codex');
  checks.push('项目单技能开关创建/清理真实链接；技能详情关闭后仍可操作，树中 Agent 保持当前分配区');
  // 项目场景包直接在唯一分配区勾选；应用范围预览在场景包仓库单独验证。
  const {verifyPresets} = await import('./verify-presets.mjs');
  await verifyPresets({invoke,dom,wait,click,setField,navigation,pressEscape,cdp,checks,openAssignment,closeAssignment});

  // 外部项目选择变化时关闭旧目标抽屉，避免分配到错误项目。
  const secondProjectDir = path.join(root, '中文项目 空格', '第二个项目');
  await mkdir(secondProjectDir, { recursive: true });
  await click('＋ 添加项目');
  await setField('input[aria-label="项目名称"]', '第二个验证项目');
  await setField('input[aria-label="项目文件夹绝对路径"]', secondProjectDir);
  await click('添加项目');
  await wait(() => document.querySelectorAll('.project-item').length === 2 && document.querySelector('.project-head h2')?.textContent === '第二个验证项目', '第二个项目未自动选中');
  await dom(() => [...document.querySelectorAll('.project-item')].find(item => item.querySelector('.pj-name')?.textContent === '验证项目').click());
  await openProjectAssignment('claude');
  await dom(() => [...document.querySelectorAll('.project-item')].find(item => item.querySelector('.pj-name')?.textContent === '第二个验证项目').click());
  await wait(() => !document.querySelector('.project-assignment-inline .project-assignment-drawer') && document.querySelector('.project-head h2')?.textContent === '第二个验证项目' && !document.querySelector('.main').inert, '切换项目应关闭旧分配目标并恢复背景');
  const afterProjectSwitch = await invoke('get_sync_data');
  assert.deepEqual(afterProjectSwitch.config.projects.find(project => project.name === '第二个验证项目').agents, [], '切换项目不得向新项目带入旧 Agent 或技能分配');
  assert.deepEqual(afterProjectSwitch.config.agent_configs, globalBeforeProjectBulk, '切换项目不得更改全局分配');
  await dom(() => [...document.querySelectorAll('.project-item')].find(item => item.querySelector('.pj-name')?.textContent === '验证项目').click());
  await wait(() => document.querySelector('.project-head h2')?.textContent === '验证项目', '切换检查后未恢复原项目');
  checks.push('外部切换项目会关闭旧 Agent 分配抽屉，新项目不继承旧目标，原项目和全局分配保持');

  await navigation("备份与同步");
  await wait(() => !!document.querySelector(".task-tabs"), "备份任务入口未显示");
  assert(await dom(() => !!document.querySelector('.primary-backup .skill-backup')?.getClientRects().length), "备份页首次打开不应空白");
  assert.equal(await dom(() => !!document.querySelector('.sync-card')), false, "本地备份不应提前挂载 Git 同步，避免非当前功能影响页面");
  assert.equal(await dom(() => !!document.querySelector(".sync-card")?.getClientRects().length), false);
  await click("环境迁移");
  assert(await dom(() => [...document.querySelectorAll("h3")].some(h => h.textContent === "环境清单" && h.getClientRects().length)));
  await click("GitHub / Git 同步");
  assert(await dom(() => !!document.querySelector(".sync-card")?.getClientRects().length));
  checks.push("本地备份、GitHub同步、WebDAV和环境迁移直接可达，各保留单一入口");

  // 中央仓库由侧栏直接配置，不跳转设置、不因取消改动配置。
  await navigation("仪表盘");
  const libraryRoute = await dom(() => location.hash);
  await dom(() => document.querySelector('.workspace-location').focus());
  await click("配置中央仓库");
  await wait(() => !!document.querySelector('.library-settings-modal'), "侧栏未打开中央仓库配置");
  assert.equal(await dom(() => document.querySelector('#library-root-path')?.value), library, "中央仓库路径未显示");
  assert.equal(await dom(() => location.hash), libraryRoute, "配置中央仓库不应跳转设置页");
  await setField('#library-root-path', library + '-cancelled-draft');
  await pressEscape();
  await wait(() => !document.querySelector('.library-settings-modal'), "Esc 未关闭中央仓库配置");
  await wait(() => document.activeElement === document.querySelector('.workspace-location'), "关闭仓库配置后焦点未返回侧栏入口");
  assert.equal((await invoke("get_sync_data")).config.skills_root, library, "取消仓库配置不应落盘");
  checks.push("侧栏中央仓库直接打开配置并保留当前页面；取消不落盘，Esc 返回入口焦点");

  // 设置：两个页签、直接切换主题、字号、托盘、关于；中央仓库由侧栏管理。
  await navigation("设置");
  await wait(() => !!document.querySelector(".settings-tabs"), "设置页未显示");
  assert.equal(await dom(() => [...document.querySelectorAll(".settings-tabs button")].map(b => b.textContent.trim()).join("|")), "通用|关于");
  assert.equal(await dom(() => [...document.querySelectorAll('.settings-section h3')].some(heading => heading.textContent.trim() === '中央仓库')), false, "中央仓库不应重复放在设置页");
  assert.equal(await dom(() => document.querySelector('#settings-appearance')?.options.length), 10, "设置页应提供十种主题");
  assert.equal(await dom(() => document.querySelectorAll('.theme-grid .theme-option').length), 10, "十套主题应提供实景预览");
  await setField('#settings-appearance', 'fluent');
  await wait(() => document.documentElement.dataset.appearance === 'fluent' && document.querySelector('.appearance-trigger')?.getAttribute('aria-label')?.includes('Fluent 云母'), "设置与侧栏主题未同步");
  const themeIds = await dom(() => [...document.querySelector('#settings-appearance').options].map(option => option.value));
  const themeSignatures = new Set();
  for (const id of themeIds) {
    await dom(id => document.querySelector(`.theme-option[data-theme="${id}"]`).click(), id);
    await wait(id => document.documentElement.dataset.appearance === id && document.querySelector('#settings-appearance').value === id, `主题卡片未切换 ${id}`, id);
    await assertShell(`主题 ${id}`);
    const evidence = await dom(id => {
      const root = getComputedStyle(document.documentElement);
      const sample = getComputedStyle(document.querySelector(`.theme-option[data-theme="${id}"] .theme-sample`));
      const props = ['--bg', '--panel', '--border', '--radius', '--shadow-sm'];
      return { values: props.map(key => root.getPropertyValue(key).trim()), preview: props.map(key => sample.getPropertyValue(key).trim()),
        selected: document.querySelector(`.theme-option[data-theme="${id}"]`).getAttribute('aria-checked'), saved: localStorage.getItem('agentskillhub.appearance'),
        border: getComputedStyle(document.querySelector('.theme-gallery')).borderTopWidth, shadow: getComputedStyle(document.querySelector('.theme-gallery')).boxShadow };
    }, id);
    assert.deepEqual(evidence.values, evidence.preview, `主题缩略图应使用真实主题变量 ${id}`);
    assert.equal(evidence.selected, 'true');
    assert.equal(evidence.saved, id);
    assert.notEqual(evidence.border, '0px'); assert.notEqual(evidence.shadow, 'none');
    themeSignatures.add(JSON.stringify(evidence.values));
    await dom(() => document.querySelector('.main').scrollTo({ top: 0, behavior: 'instant' }));
    const shot = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.resolve(`_tmp/ui-theme-${id}.png`), Buffer.from(shot.data, 'base64'));
  }
  assert.equal(themeSignatures.size, 10, '十套主题应在表面、边框、圆角和阴影上各有差异');
  await setField('#settings-appearance', 'oled');
  await evaluate('setTimeout(() => location.reload(), 50), true');
  await pause(1800);
  await wait(() => document.documentElement.dataset.appearance === 'oled' && !!document.querySelector('#settings-appearance'), '重启页面后应保留主题选择');
  await setField('#settings-appearance', 'fluent');
  assert((await invoke("default_skills_root")).replace(/\\/g, "/").endsWith("/.agents/skills"));
  await click("大");
  await wait(() => document.documentElement.style.zoom === "1.08", "界面字号未应用");
  await assertShell('大字号');
  assert(await dom(() => ['.nav-settings', '.workspace-location'].every(selector => { const element = document.querySelector(selector); const rect = element.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.height > 0; })), "大字号时设置或中央仓库入口被裁切");
  await click("标准");
  await wait(() => document.documentElement.style.zoom === "1" || document.documentElement.style.zoom === "", "字号未恢复");
  assert(await dom(() => document.body.innerText.includes("系统托盘") && [...document.querySelectorAll("button")].some(b => b.textContent.includes("点击开启"))));
  await click("关于");
  await wait(() => document.body.innerText.includes("GitHub 开源仓库") && document.body.innerText.includes("MIT"), "关于页缺少仓库/协议");
  await cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  try {
    await click('开源许可与第三方声明（离线）');
    await wait(() => !!document.querySelector('.license-notices[open] pre'), '离线许可展开后应挂载全文');
    const notices = await dom(() => document.querySelector('.license-notices[open] pre')?.textContent || '');
    for (const required of ['Copyright (c) 2026 fysh1010', 'Copyright (c) 2023 LobeHub', 'Copyright (c) 2026 yetone', 'cargo:tauri@', 'npm:vue@', 'Unmodified upstream source:']) assert(notices.includes(required), `离线许可缺少 ${required}`);
    await click('开源许可与第三方声明（离线）');
  } finally {
    await cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  }
  await dom(() => {
    window.fixtureProjectLinks = [];
    window.fixtureOriginalFetch = window.fetch;
    window.fetch = (input, options, ...rest) => {
      const url = String(input);
      if (/^https?:\/\/ipc\.localhost\/open_(market|update)_link$/.test(url)) {
        const command = url.split('/').at(-1), args = JSON.parse(options.body);
        window.fixtureProjectLinks.push({command, url:args.url});
        return Promise.resolve(new Response('null', {headers:{'Content-Type':'application/json','Tauri-Response':'ok'}}));
      }
      return window.fixtureOriginalFetch(input, options, ...rest);
    };
  });
  try {
    await click('GitHub 开源仓库 ↗');
    await click('开源协议：MIT ↗');
    await click('版权与资源来源 ↗');
    const links = await dom(() => window.fixtureProjectLinks);
    assert.deepEqual(links, ['', '/blob/main/LICENSE', '/blob/main/COPYRIGHT.md'].map(suffix => ({ command:'open_market_link', url:'https://github.com/fysh1010/AgentSkillHub' + suffix })), '关于页链接应使用允许普通 HTTPS 页面的接口并指向相应文档');
  } finally { await dom(() => { window.fetch = window.fixtureOriginalFetch; delete window.fixtureOriginalFetch; delete window.fixtureProjectLinks; }); }
  checks.push('关于页离线显示本项目、图标及依赖许可与源码地址；仓库、MIT、版权按钮分别指向正确页面');
  await writeFile(path.resolve('_tmp/ui-license-about.png'), Buffer.from((await cdp('Page.captureScreenshot', {format:'png'})).data, 'base64'));
  await click("通用");
  checks.push("十种主题实景预览与实际变量一致，卡片/下拉/侧栏同步且刷新后保留；字号和托盘可用，大字号不裁切设置/仓库入口");

  // 市场是独立的组织页
  await navigation("市场");
  await wait(() => document.querySelector("h1")?.textContent === "安装技能", "市场页未打开");
  assert(await dom(() => !!document.querySelector(".sources")), "市场页缺少多渠道来源");
  await wait(() => [...document.querySelectorAll('.source-pill')].some(b => b.textContent.includes('skills.sh')), '技能源应显示本周趋势入口');
  await dom(() => [...document.querySelectorAll('.source-pill')].find(b => b.textContent.includes('SkillsMP')).click());
  await wait(() => !!document.querySelector('.skillsmp-access') && document.querySelector('.search-bar input')?.placeholder.includes('SkillsMP'), 'SkillsMP应提供应用内搜索与API访问设置');
  assert.equal(await dom(() => !!document.querySelector('.directory-source')), false, '内置 SkillsMP 不应降级成打开网站的目录入口');
  await click('+ 添加技能源');
  await setField('select[aria-label="技能源类型"]', 'directory');
  await setField('input[aria-label="技能源名称"]', '验证自定义目录');
  await setField('input[aria-label="技能源地址"]', 'https://example.org/skills');
  await click('保存来源');
  await wait(() => document.querySelector('.directory-source h3')?.textContent === '验证自定义目录', '保存后应选择自定义技能源');
  await click('编辑此源');
  await setField('input[aria-label="技能源名称"]', '验证目录已编辑');
  await click('保存来源');
  await wait(() => document.querySelector('.directory-source h3')?.textContent === '验证目录已编辑', '自定义技能源修改后未刷新');
  await click('移除此源');
  await wait(() => !!document.querySelector('.confirm-dialog'), '删除来源应显示确认');
  await click('确认');
  await wait(() => ![...document.querySelectorAll('.source-pill')].some(b => b.textContent.includes('验证目录')), '自定义源删除后仍存在');
  await navigation("技能库");
  checks.push("市场独立页面显示新增来源，目录站标注类型；自定义技能源可通过真实表单保存、编辑和移除");

  // 同名外部实体目录：分配必须被拒绝，用户内容保持原样（绝不被覆盖）。
  await mkdir(path.join(dirs.codex, "protected-demo"), { recursive: true });
  await writeFile(path.join(dirs.codex, "protected-demo", "private.txt"), "keep-me");
  await makeSkill(library, "protected-demo", "外部同名保护");
  const conflict = await dom(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke("apply_skill_assignments", { changes: [{ agent_id: "codex", skill_key: "protected-demo", enabled: true, deploy_mode: "" }], dryRun: false });
      return "created";
    } catch (e) { return String(e); }
  });
  assert.notEqual(conflict, "created", "外部同名目录不应被覆盖");
  assert.match(String(conflict), /其他工具|不会覆盖|拒绝/, `冲突错误不明确：${conflict}`);
  assert.equal(await readFile(path.join(dirs.codex, "protected-demo", "private.txt"), "utf8"), "keep-me");
  checks.push("Agent 目录里的同名实体技能受保护：分配被拒绝且文件原样保留");

  // 外观下拉与侧栏拖拽
  await dom(() => document.querySelector(".appearance-trigger").click());
  await wait(() => !!document.querySelector(".appearance-menu"), "主题下拉未打开");
  assert(await dom(() => { const rect = document.querySelector('.appearance-menu').getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight + 1; }), '主题菜单应在窗口内完整显示');
  await dom(() => document.querySelector('.appearance-menu button[data-theme="fluent"]').click());
  await wait(() => document.documentElement.dataset.appearance === "fluent", "主题未切换");
  assert(!await dom(() => !!document.querySelector(".appearance-menu")), "选择后下拉应关闭");
  const beforeWidth = await dom(() => document.querySelector(".sidebar").getBoundingClientRect().width);
  await dom(() => {
    const r = document.querySelector(".sidebar-resizer");
    r.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: r.getBoundingClientRect().left }));
    window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: r.getBoundingClientRect().left + 40 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: r.getBoundingClientRect().left + 40 }));
  });
  await wait(w => document.querySelector(".sidebar").getBoundingClientRect().width > w + 20, "侧栏拖动未调整宽度", beforeWidth);
  await assertShell('侧栏拖动后');
  checks.push("导航与正文保持连贯轻描边布局，十主题及大字号不裁切底部入口；主题菜单和侧栏拖拽保持可用");

  assert.equal(await dom(() => document.querySelectorAll(".resource-tabs,.trash-view,.skill-categories,.category-tabs,.folder-box,.skill-group .skill-group").length), 0, "不应保留旧标签/回收站或递归嵌套目录");
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  // 视觉检查使用更多隔离夹具，覆盖真实列表密度与 1080×720 最小窗口。
  const demoSkills = [
    ["01-开发工程/01-编码与工程流程", "code-review", "检查代码质量、边界情况和测试覆盖，给出清楚的修改建议。"],
    ["01-开发工程/02-前端与界面设计", "frontend-design", "构建清晰、易用的前端页面与组件，统一布局与交互。"],
    ["01-开发工程/01-编码与工程流程", "csharp-toolkit", "C# 与 .NET 开发：接口设计、日志分析和性能排查。"],
    ["01-开发工程/01-编码与工程流程", "test-runner", "组织单元测试与回归检查，定位失败原因。"],
    ["02-自动化/01-浏览器与流程", "browser-workflow", "通过浏览器完成重复任务，保留操作结果和证据。"],
    ["02-自动化/02-版本控制", "git-assistant", "查看变更、理解历史并整理可审查的提交内容。"],
    ["03-文档知识库/01-文档处理", "document-editor", "整理文档结构、表格与格式，让复杂内容易于阅读。"],
    ["03-文档知识库/02-知识检索", "knowledge-search", "搜索本地知识与项目资料，并记录来源。"],
    ["04-视觉设计/01-界面设计", "interface-audit", "检查页面层级、信息密度与可访问性，改进用户体验。"],
    ["05-视频与互动/01-视频制作", "video-explainer", "把主题和资料组织为带旁白的讲解视频。"],
    ["06-数据分析/01-电子表格", "spreadsheet-tools", "整理电子表格、公式和图表，核对关键数据。"],
    ["07-搜索研究/01-研究笔记", "research-notes", "对比公开资料并记录结论、限制与参考来源。"],
    ["08-写作运营/01-内容创作", "writing-helper", "润色文章与产品说明，保留清晰的观点和语气。"],
  ];
  for (const [category,name,description] of demoSkills) await makeSkill(path.join(library,category),name,description);
  await evaluate("setTimeout(() => location.reload(), 50), true");
  await pause(1800);
  await navigation("技能库");
  await wait(() => document.querySelectorAll(".skill-row").length >= 12, "视觉夹具列表未刷新");
  await cdp("Emulation.setDeviceMetricsOverride", {width:1320,height:840,deviceScaleFactor:1,mobile:false});
  await dom(() => document.querySelector(".sidebar-resizer").dispatchEvent(new MouseEvent("dblclick",{bubbles:true})));
  await dom(() => document.querySelector(".appearance-trigger").click());
  await dom(() => document.querySelector('.appearance-menu button[data-theme="fluent"]').click());
  await pause(180);
  const captures = {};
  const geometryEvidence = { pages: [], backups: [], settings: [], shell: shellEvidence };
  const capture = async (name, prefix="ui-refresh") => { await pause(350); const shot=await cdp("Page.captureScreenshot",{format:"png"}); const file=path.resolve("_tmp/"+prefix+"-"+name+".png"); await writeFile(file,Buffer.from(shot.data,"base64")); captures[name]=file; };
  const assertFit = async name => { const fit=await dom(()=>{ const m=document.querySelector(".main"); return {width:m.clientWidth,scroll:m.scrollWidth,body:document.body.scrollWidth,window:innerWidth}; }); assert(fit.scroll<=fit.width+2 && fit.body<=fit.window+2, name+" 横向溢出 "+JSON.stringify(fit)); };
  const assertPageGeometry = async (name, selector, contentSelector) => {
    await wait(selector => !!document.querySelector(selector)?.getClientRects().length, `${name} 内容未显示`, selector);
    await dom(() => document.querySelector(".main").scrollTo({ left: 0, top: 0, behavior: "instant" }));
    await assertFit(name);
    const evidence = await dom((selector, contentSelector) => {
      const main = document.querySelector(".main");
      const bounds = main.getBoundingClientRect();
      const style = getComputedStyle(main);
      const rect = element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
      return {
        viewport: { width: innerWidth, height: innerHeight }, theme: document.documentElement.dataset.appearance,
        contentLeft: bounds.left + main.clientLeft + parseFloat(style.paddingLeft),
        contentRight: bounds.left + main.clientLeft + main.clientWidth - parseFloat(style.paddingRight),
        page: rect(document.querySelector(selector)), content: rect(document.querySelector(contentSelector)),
      };
    }, selector, contentSelector);
    for (const [part, bounds] of [["页面", evidence.page], ["主内容", evidence.content]]) {
      assert(bounds.width > 0 && Math.abs(bounds.left - evidence.contentLeft) <= 2 && Math.abs(bounds.right - evidence.contentRight) <= 2,
        `${name} ${part}未使用可用宽度或越过左右边界 ${JSON.stringify(evidence)}`);
    }
    geometryEvidence.pages.push({ name, ...evidence });
  };
  const assertBackupLayout = async (name, twoColumns) => {
    await wait(() => !!document.querySelector(".backup-layout > .backup-setup") && !!document.querySelector(".backup-layout > .backup-versions"), `${name} 备份分区未显示`);
    const evidence = await dom(() => {
      const layout = document.querySelector(".backup-layout");
      const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
      return { viewport: { width: innerWidth, height: innerHeight }, columns: getComputedStyle(layout).gridTemplateColumns, layout: rect(".backup-layout"), setup: rect(".backup-setup"), versions: rect(".backup-versions"), width: layout.clientWidth, scroll: layout.scrollWidth };
    });
    assert(evidence.scroll <= evidence.width + 2 && evidence.setup.width > 0 && evidence.versions.width > 0, `${name} 备份分区溢出 ${JSON.stringify(evidence)}`);
    assert(evidence.versions.right <= evidence.layout.right + 2, `${name} 历史分区越过右边界 ${JSON.stringify(evidence)}`);
    if (twoColumns) {
      assert(Math.abs(evidence.setup.top - evidence.versions.top) <= 2 && evidence.versions.left >= evidence.setup.right + 16,
        `${name} 应左右并列显示备份与历史 ${JSON.stringify(evidence)}`);
    } else {
      assert(Math.abs(evidence.setup.left - evidence.versions.left) <= 2 && evidence.versions.top >= evidence.setup.bottom - 2,
        `${name} 应单列显示备份与历史 ${JSON.stringify(evidence)}`);
    }
    geometryEvidence.backups.push({ name, twoColumns, ...evidence });
  };
  const assertSettingsColumns = async name => {
    const evidence = await dom(() => {
      const section = document.querySelector(".settings-section");
      return { viewport: { width: innerWidth, height: innerHeight }, columns: getComputedStyle(section).gridTemplateColumns, blocks: [...section.querySelectorAll(":scope > .block")].slice(0, 2).map(block => { const r = block.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width }; }) };
    });
    assert(evidence.blocks.length === 2 && evidence.blocks.every(block => block.width > 0) && Math.abs(evidence.blocks[0].top - evidence.blocks[1].top) <= 2 && evidence.blocks[1].left >= evidence.blocks[0].right + 12,
      `${name} 通用设置应按两列组织 ${JSON.stringify(evidence)}`);
    geometryEvidence.settings.push({ name, ...evidence });
  };
  assert.equal(await dom(() => getComputedStyle(document.body).backgroundImage), "none", "不应保留极光背景");
  await assertFit("技能库");
  await assertShell('1320×840');
  await click('列表布局');
  const rowHeights = await dom(() => [...document.querySelectorAll('.skill-row')].map(row => row.getBoundingClientRect().height));
  assert(rowHeights.length >= 12 && rowHeights.every(height => height >= 59 && height <= 72), "技能列表未保持紧凑行高 " + JSON.stringify(rowHeights));
  await capture("skills");
  await navigation("Agents");
  await assertFit("Agents");
  assert.equal(await dom(() => !!document.querySelector(".attention-list")), false, "提醒应默认收起");
  await capture("agents");
  assert.equal(await dom(() => !!document.querySelector(".agent-assignment-drawer,.assign-card")), false, "Agent 总览截图不应常驻技能列表");
  await openAssignment("codex");
  await assertDrawerFit("1320×840 技能分配");
  assert(await dom(() => [...document.querySelectorAll('.assign-row')].every(row => row.querySelector('.skill-icon') && row.querySelector('input.toggle-input[role="switch"]'))), '技能分配应显示技能图标和可访问滑动开关');
  const fixedToolbarBefore = await dom(() => document.querySelector('.assign-toolbar').getBoundingClientRect().top);
  await dom(() => { document.querySelector('.assignment-body').scrollTop = 400; });
  await pause(120);
  const fixedToolbarAfter = await dom(() => {
    const body = document.querySelector('.assignment-body');
    const toolbar = document.querySelector('.assign-toolbar').getBoundingClientRect();
    return { top: toolbar.top, bottom: toolbar.bottom, bodyTop: body.getBoundingClientRect().top, scroll: body.scrollTop, visible: document.elementFromPoint(toolbar.left + 30, toolbar.top + 30)?.closest('.assign-toolbar') !== null };
  });
  assert(fixedToolbarAfter.scroll > 100 && Math.abs(fixedToolbarAfter.top - fixedToolbarBefore) <= 1 && fixedToolbarAfter.visible, '滚动时搜索、分类和批量选择栏应保持固定可见 ' + JSON.stringify(fixedToolbarAfter));
  await capture('drawer-skills-scrolled', 'ui-agent');
  await dom(() => { document.querySelector('.assignment-body').scrollTop = 0; });
  await capture("drawer-skills", "ui-agent");
  if (await dom(() => CSS.supports('appearance', 'base-select'))) {
    assert.equal(await dom(() => getComputedStyle(document.querySelector('.assign-category')).appearance), 'base-select', '下拉框应使用统一的原生可定制菜单');
    await cdp('Runtime.evaluate', { expression: 'document.querySelector(".assign-category").showPicker()', userGesture: true });
    await wait(() => document.querySelector('.assign-category').matches(':open'), '统一下拉菜单未打开');
    await capture('category-picker', 'ui-agent');
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await wait(() => !!document.querySelector('.agent-assignment-drawer') && !document.querySelector('.assign-category').matches(':open'), 'Esc 应只关闭下拉菜单，保留分配抽屉');
  }
  checks.push('技能分配使用图标和滑动开关；列表滚动时筛选/批量栏固定，统一下拉菜单可打开且Esc只收起菜单');
  await assignmentTab("MCP 服务");
  await wait(() => document.querySelector('.mcp-workspace.is-embedded')?.dataset.agentId === "codex", "视觉检查的 MCP 目标未恢复为 Codex");
  await assertDrawerFit("1320×840 MCP 分配");
  await capture("drawer-mcp", "ui-agent");
  await assignmentTab("配置");
  await wait(() => !!document.querySelector(".agent-assignment-drawer .settings-details"), "配置页签未显示原配置能力");
  await assertDrawerFit("1320×840 Agent 配置");
  await capture("drawer-settings", "ui-agent");
  await closeAssignment("codex");
  await navigation("工作区");
  await dom(() => document.querySelector(".project-item")?.click());
  await capture("projects");
  await openProjectAssignment('claude');
  await assertProjectWorkspacePane('1320×840 项目分配');
  await capture('project-drawer', 'ui-agent');
  const projectToolbarFit = await dom(() => {
    const body = document.querySelector('.project-assignment-inline .project-assignment-drawer .drawer-body');
    const toolbar = body.querySelector('.assign-toolbar');
    const top = toolbar.getBoundingClientRect().top;
    body.scrollTop = body.scrollHeight;
    return { top, maxScroll: body.scrollHeight - body.clientHeight };
  });
  await pause(100);
  assert(await dom(top => Math.abs(document.querySelector('.project-assignment-inline .project-assignment-drawer .assign-toolbar').getBoundingClientRect().top - top) <= 1, projectToolbarFit.top), '项目列表滚动时搜索、分类和批量栏应保持固定');
  if (await dom(() => CSS.supports('appearance', 'base-select'))) {
    await cdp('Runtime.evaluate', { expression: 'document.querySelector(".project-assignment-inline .project-assignment-drawer .assign-tools select").showPicker()', userGesture: true });
    await wait(() => document.querySelector('.project-assignment-inline .project-assignment-drawer .assign-tools select').matches(':open'), '项目分类下拉未打开');
    await pressEscape();
    await wait(() => !!document.querySelector('.project-assignment-inline .project-assignment-drawer') && !document.querySelector('.project-assignment-inline .project-assignment-drawer .assign-tools select').matches(':open'), 'Esc 应只收起项目分类菜单，保留分配抽屉');
  }
  await closeProjectAssignment('claude');
  await navigation("备份与同步");
  await assertPageGeometry("1320×840 备份与同步", ".backups", ".primary-backup .skill-backup");
  await assertBackupLayout("1320×840", false);
  await capture("backups");
  await navigation("技能库");
  await cdp("Emulation.setDeviceMetricsOverride", {width:1080,height:720,deviceScaleFactor:1,mobile:false});
  await assertShell('1080×720');
  await assertFit("1080×720 技能库");
  await capture("skills-1080");
  await navigation("Agents");
  await openAssignment("codex");
  await assertDrawerFit("1080×720 技能分配");
  await capture("drawer-skills-1080", "ui-agent");
  await assignmentTab("MCP 服务");
  await wait(() => document.querySelector('.mcp-workspace.is-embedded')?.dataset.agentId === "codex", "最小窗口 MCP 目标错误");
  await assertDrawerFit("1080×720 MCP 分配");
  await capture("drawer-mcp-1080", "ui-agent");
  await closeAssignment("codex");
  await navigation("工作区");
  await dom(() => document.querySelector(".project-item")?.click());
  await assertFit("1080×720 项目工作区");
  await capture("projects-1080");
  await openProjectAssignment('claude');
  await assertProjectWorkspacePane('1080×720 项目分配');
  await capture('project-drawer-1080', 'ui-agent');
  await closeProjectAssignment('claude');
  await navigation('设置');
  await click('通用');
  await click('大');
  await wait(() => document.documentElement.style.zoom === '1.08', '项目大字号检查未启用');
  await navigation('工作区');
  await openProjectAssignment('claude');
  await assertProjectWorkspacePane('1080×720 大字号项目分配');
  assert(await dom(() => {
    const drawer = document.querySelector('.project-assignment-inline .project-assignment-drawer');
    const panel = drawer.getBoundingClientRect();
    const controls = [...drawer.querySelectorAll('.drawer-head,.assign-toolbar,.drawer-footer')].map(control => control.getBoundingClientRect());
    return controls.every(rect => rect.top >= panel.top - 1 && rect.bottom <= panel.bottom + 1 && rect.left >= panel.left - 1 && rect.right <= panel.right + 1);
  }), '大字号项目抽屉的标题、固定工具栏与完成按钮应在窗口内');
  await capture('project-drawer-large-1080', 'ui-agent');
  await closeProjectAssignment('claude');
  await navigation('设置');
  await click('通用');
  await click('标准');
  await wait(() => document.documentElement.style.zoom === '1' || document.documentElement.style.zoom === '', '项目字号检查未恢复标准');
  checks.push('项目与Agent只保留一个分配区；快速切换Agent可直接勾选技能/场景包，面板与筛选栏在窗口和大字号下可用');
  await navigation("备份与同步");
  await assertPageGeometry("1080×720 备份与同步", ".backups", ".primary-backup .skill-backup");
  await assertBackupLayout("1080×720", false);
  await capture("backups-1080");
  await navigation("技能库");
  await dom(() => document.querySelector(".appearance-trigger").click());
  await dom(() => document.querySelector('.appearance-menu button[data-theme="oled"]').click());
  await assertFit("1080×720 深色技能库");
  await capture("skills-dark");
  checks.push("浅色/深色与1080×720最小窗口无横向溢出；Agent 总览收起分配内容，三类抽屉在窗口内显示");

  // 最大化窗口：检查真正的内容左右边界，避免只有页面根变宽而业务区仍固定在左边。
  const widePages = [
    { nav: "仪表盘", name: "dashboard", root: ".dashboard", content: ".stat-grid" },
    { nav: "技能库", name: "skills", root: ".skills-page", content: ".skill-list" },
    { nav: "Agents", name: "agents", root: ".agents-page", content: ".agent-overview" },
    { nav: "工作区", name: "projects", root: ".workspaces", content: ".project-panel" },
    { nav: "备份与同步", name: "backups", root: ".backups", content: ".primary-backup .skill-backup" },
    { nav: "设置", name: "settings", root: ".settings", content: ".settings-section" },
    { nav: "场景包", name: "presets", root: ".presets-page", content: ".library-panel" },
  ];
  const captureWidePage = async (page, width, height, theme) => {
    await navigation(page.nav);
    if (page.name === "settings") await click("通用");
    if (page.name === "projects") await dom(() => document.querySelector(".project-item")?.click());
    if (page.name === "backups") await click("本地备份");
    const label = `${width}×${height} ${theme} ${page.nav}`;
    if (page.name === 'dashboard') await assertShell(label);
    await assertPageGeometry(label, page.root, page.content);
    if (page.name === "backups") await assertBackupLayout(label, true);
    if (page.name === "settings") await assertSettingsColumns(label);
    await capture(`${page.name}-${width}-${theme}`, "ui-fullscreen");
  };
  await dom(() => document.querySelector(".appearance-trigger").click());
  await dom(() => document.querySelector('.appearance-menu button[data-theme="fluent"]').click());
  await wait(() => document.documentElement.dataset.appearance === "fluent", "宽屏浅色主题未应用");
  for (const [width, height] of [[1920, 1080], [2560, 1440]]) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    for (const page of widePages) await captureWidePage(page, width, height, "light");
  }
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await dom(() => document.querySelector(".appearance-trigger").click());
  await dom(() => document.querySelector('.appearance-menu button[data-theme="oled"]').click());
  await wait(() => document.documentElement.dataset.appearance === "oled", "宽屏深色主题未应用");
  for (const page of widePages.filter(page => ["skills", "agents", "backups", "settings"].includes(page.name))) {
    await captureWidePage(page, 1920, 1080, "dark");
  }
  checks.push("1920×1080、2560×1440 七个主页面及主要深色页面填满内容宽度且无横向溢出；宽屏备份/设置为双列，1080/1320备份保持单列");
  await navigation('技能库');
  await click('更多');
  await dom(() => [...document.querySelectorAll('.library-menu-items button')].find(button => button.querySelector('b')?.textContent === '新建技能').click());
  await wait(() => !!document.querySelector('.create-skill-modal'), '新建技能未显示正文编辑器');
  assert.equal(await dom(() => document.activeElement?.getAttribute('aria-label')), '新技能名称');
  await setField('input[aria-label="新技能名称"]', '中文正文测试');
  await setField('input[aria-label="新技能描述"]', '完整创建中文 Markdown 技能');
  await setField('select[aria-label="新技能分类"]', '__custom__');
  await setField('input[aria-label="新技能分类路径"]', '05-文档知识库');
  assert(await dom(() => !!document.querySelector('input[aria-label="新技能分类路径"]')), '自定义路径经过已有父分类时不得收起输入框');
  await setField('input[aria-label="新技能分类路径"]', '新建测试/正文流程');
  assert(await dom(() => [...document.querySelectorAll('.create-skill-modal .modal-foot button')].find(b => b.textContent.trim() === '创建').disabled), '空正文不得创建空技能');
  const newBody = '# 中文正文\n\n## 执行步骤\n\n1. 保留 **格式**。\n2. 完整写入文件。\n\n```ts\nconst value = "正文";\n```\n';
  await setField('textarea[aria-label="新技能正文"]', newBody);
  await click('预览正文');
  assert.equal(await dom(() => document.querySelector('.create-preview h1')?.textContent), '中文正文');
  assert.equal(await dom(() => document.querySelector('.create-preview strong')?.textContent), '格式');
  await capture('create-content-preview', 'ui-revision');
  await click('继续编辑');
  assert.equal(await dom(() => document.querySelector('#new-skill-content').value), newBody, '切换预览不应丢失正文');
  await click('创建');
  await wait(() => !document.querySelector('.create-skill-modal') && document.querySelector('.drawer-title b')?.textContent === '中文正文测试', '技能未成功创建并打开详情');
  const newKey = '新建测试/正文流程/中文正文测试';
  const newFile = path.join(library, newKey, 'SKILL.md');
  const createdContent = await readFile(newFile, 'utf8');
  assert(createdContent.endsWith(newBody), 'SKILL.md 必须保留完整中文正文、格式和换行');
  assert.equal(await invoke('read_skill_content', { key: newKey }), createdContent);
  await dom(() => document.querySelector('.drawer-head button[aria-label="关闭"]').click());
  await setField('input[aria-label="搜索技能"]', '中文正文测试');
  await wait(() => document.querySelectorAll('.skill-row').length === 1, '新建技能未出现在库中');
  await click('全选');
  await wait(() => !!document.querySelector('[aria-label="技能分配预览"] .preview-row'), '应用到全部 Agent 未预览');
  assert.equal((await invoke('get_sync_data')).config.agent_configs.codex.enabled_skills.includes(newKey), false, '全选预览不得提前写入');
  await click('确认应用');
  await wait(() => !document.querySelector('[aria-label="技能分配预览"]'), '全部 Agent 启用未完成');
  for (const id of Object.keys(dirs)) assert((await lstat(path.join(dirs[id], '中文正文测试'))).isSymbolicLink(), `${id} 未实际分配新技能`);
  await invoke('toggle_skill', { agentId: 'claude', skillKey: newKey, enabled: false });
  await rm(path.join(dirs.codex, '中文正文测试'));
  await cdp('Page.reload');
  await wait(() => document.querySelector('.skill-row .skill-title')?.textContent === '中文正文测试', '配置漂移后技能库未重新加载');
  await click('全选');
  await wait(() => !!document.querySelector('[aria-label="技能分配预览"] .preview-row'), '配置/部署漂移时全部应用不得跳过');
  await click('确认应用');
  await wait(() => !document.querySelector('[aria-label="技能分配预览"]'), '全部应用未修复配置和链接漂移');
  for (const id of Object.keys(dirs)) {
    assert((await invoke('get_sync_data')).config.agent_configs[id].enabled_skills.includes(newKey), `${id} 配置漂移未修复`);
    assert((await lstat(path.join(dirs[id], '中文正文测试'))).isSymbolicLink(), `${id} 部署漂移未修复`);
  }
  await rm(path.join(dirs.codex, '中文正文测试'));
  await cdp('Page.reload');
  await wait(() => document.querySelector('.skill-row .skill-title')?.textContent === '中文正文测试', '缺失链接后技能库未重新加载');
  await click('全不选');
  await wait(() => !!document.querySelector('[aria-label="技能分配预览"] .preview-row'), '全部取消未预览');
  await click('确认应用');
  await wait(() => !document.querySelector('[aria-label="技能分配预览"]'), '全部取消未完成');
  for (const id of Object.keys(dirs)) {
    assert(await lstat(path.join(dirs[id], '中文正文测试')).then(() => false, () => true), `${id} 残留新技能分配`);
    assert.equal((await invoke('get_sync_data')).config.agent_configs[id].enabled_skills.includes(newKey), false, `${id} 缺失链接的已启用配置也必须取消`);
  }
  assert.equal(await readFile(newFile, 'utf8'), createdContent, '分配操作不得改写技能源正文');
  checks.push('新建技能支持分类选择、自定义两级路径、中文Markdown编辑与预览，正文原样落盘；全局全部Agent应用/取消经预览后真实部署，修复配置/链接漂移并保护源文件');

  // 删除入口位于技能行；取消零写入，确认后同时清理全局与项目的托管链接。
  await invoke('apply_skill_assignments', { changes: [{ agent_id: 'claude', skill_key: newKey, enabled: true }], dryRun: false });
  await invoke('apply_project_assignments', { projectId, agentId: 'codex', changes: [{ agent_id: 'codex', skill_key: newKey, enabled: true }], dryRun: false });
  const globalDeleteLink = path.join(dirs.claude, '中文正文测试');
  const projectDeleteLink = path.join(projectDir, '.codex/skills/中文正文测试');
  assert((await lstat(globalDeleteLink)).isSymbolicLink());
  assert((await lstat(projectDeleteLink)).isSymbolicLink());
  const unrelatedFile = path.join(library, 'dev-assistant/SKILL.md');
  const unrelatedContent = await readFile(unrelatedFile, 'utf8');
  await cdp('Page.reload');
  await wait(() => document.querySelector('.skill-row .skill-title')?.textContent === '中文正文测试', '删除测试重载后未恢复目标技能');
  const openDelete = async () => {
    assert(await dom(() => {
      const row = [...document.querySelectorAll('.skill-row')].find(row => row.querySelector('.skill-title')?.textContent === '中文正文测试');
      const button = [...(row?.querySelectorAll('button') || [])].find(button => /删除/.test(button.getAttribute('aria-label') || button.getAttribute('title') || button.textContent));
      if (!button || button.disabled) return false;
      button.focus(); button.click(); return true;
    }), '技能行应提供独立可访问的删除入口');
    await wait(() => !!document.querySelector('.del-title'), '技能行删除未打开确认');
  };
  const beforeDeleteCancel = (await invoke('get_sync_data')).config;
  await openDelete();
  assert(await dom(() => document.querySelector('.del-title')?.textContent.includes('中文正文测试')), '删除确认应明确技能名称');
  await click('取消');
  await wait(() => !document.querySelector('.del-title'), '取消删除未关闭确认');
  const afterDeleteCancel = (await invoke('get_sync_data')).config;
  assert.deepEqual(afterDeleteCancel.agent_configs, beforeDeleteCancel.agent_configs, '取消删除不得改写全局分配');
  assert.deepEqual(afterDeleteCancel.projects, beforeDeleteCancel.projects, '取消删除不得改写项目分配');
  assert.equal(await readFile(newFile, 'utf8'), createdContent, '取消删除必须保留原正文');
  assert((await lstat(globalDeleteLink)).isSymbolicLink() && (await lstat(projectDeleteLink)).isSymbolicLink(), '取消删除应保留全部托管链接');
  await openDelete();
  await capture('delete-confirm', 'ui-skill-actions');
  await click('确认删除');
  await wait(() => !document.querySelector('.del-title') && !document.querySelector('.skill-row'), '确认删除后目标技能仍在列表或确认未关闭');
  const afterDelete = await invoke('get_sync_data');
  assert(!afterDelete.skills.some(skill => skill.key === newKey), '删除后扫描仍含目标技能');
  assert(Object.values(afterDelete.config.agent_configs).every(config => !config.enabled_skills.includes(newKey)), '删除后全局配置仍含目标技能');
  assert(afterDelete.config.projects.every(project => project.agents.every(agent => !agent.enabled_skills.includes(newKey))), '删除后项目配置仍含目标技能');
  for (const file of [newFile, globalDeleteLink, projectDeleteLink]) assert(await lstat(file).then(() => false, () => true), `删除后原路径或托管链接残留 ${file}`);
  assert.equal(await readFile(unrelatedFile, 'utf8'), unrelatedContent, '删除一个技能不得改动其他技能');
  const recycled = (await invoke('list_trash')).find(item => item.key === newKey);
  assert(recycled, '实体技能删除后应进入可恢复回收站');
  assert.equal(await readFile(path.join(recycled.path, 'SKILL.md'), 'utf8'), createdContent, '回收站必须保留完整中文正文');
  await click('还原技能');
  await waitLink(newFile, true);
  assert.equal(await readFile(newFile, 'utf8'), createdContent, '还原后技能必须回到原分类且正文原样保留');
  assert(!(await invoke('list_trash')).some(item => item.key === newKey), '还原后回收站不应残留原条目');
  const restoredConfig = (await invoke('get_sync_data')).config;
  assert(Object.values(restoredConfig.agent_configs).every(config => !config.enabled_skills.includes(newKey))
    && restoredConfig.projects.every(project => project.agents.every(agent => !agent.enabled_skills.includes(newKey))), '还原技能不应擅自重新启用已取消的全局或项目分配');
  await cdp('Page.reload');
  await wait(() => document.querySelector('.skill-row .skill-title')?.textContent === '中文正文测试', '还原后技能未重新出现');
  checks.push('技能行可删除：取消保留正文和全部链接；确认清理全局/项目分配与真实Junction，实体技能入回收站且可按原分类完整还原，其他技能源不变');

  // 更多菜单使用一致的图标、菜单材质和键盘关闭，不留下无提示操作层。
  await dom(() => { const summary = document.querySelector('.library-menu summary'); summary.focus(); summary.click(); });
  await wait(() => document.querySelector('.library-menu')?.open, '更多菜单未打开');
  const menuGeometry = await dom(() => {
    const menu = document.querySelector('.library-menu-items'), r = menu.getBoundingClientRect(), style = getComputedStyle(menu);
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight,
      radius: parseFloat(style.borderTopLeftRadius), border: parseFloat(style.borderTopWidth), shadow: style.boxShadow,
      items: [...menu.querySelectorAll('button')].map(button => ({ label: button.getAttribute('aria-label') || button.textContent.trim(), icon: !!button.querySelector('svg') })) };
  });
  assert(menuGeometry.items.length === 2 && menuGeometry.items.every(item => item.icon), '更多菜单每项应有语义图标');
  assert(menuGeometry.left >= 0 && menuGeometry.right <= menuGeometry.width + 1 && menuGeometry.top >= 0 && menuGeometry.bottom <= menuGeometry.height + 1, '更多菜单不得越过窗口');
  assert(menuGeometry.radius >= 6 && menuGeometry.border > 0 && menuGeometry.shadow !== 'none', '更多菜单应使用圆角、边框和层级阴影');
  await capture('more-menu-dark', 'ui-skill-actions');
  const menuKey = async (key, code) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
  };
  await menuKey('ArrowDown', 40);
  assert.equal(await dom(() => document.activeElement?.querySelector('b')?.textContent), '新建技能', '更多菜单向下键应聚焦首项');
  await menuKey('End', 35);
  assert.equal(await dom(() => document.activeElement?.querySelector('b')?.textContent), '新建分类', '更多菜单End应聚焦末项');
  await menuKey('Home', 36);
  assert.equal(await dom(() => document.activeElement?.querySelector('b')?.textContent), '新建技能', '更多菜单Home应聚焦首项');
  await pressEscape();
  await wait(() => !document.querySelector('.library-menu')?.open, 'Esc未收起更多菜单');
  assert(await dom(() => document.activeElement === document.querySelector('.library-menu summary')), '菜单Esc关闭后焦点应返回更多入口');
  await click('更多');
  await dom(() => document.querySelector('.skills-page h1').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await wait(() => !document.querySelector('.library-menu')?.open, '点击菜单外部应收起更多菜单');
  checks.push('技能库更多菜单含图标、圆角描边与层级阴影；深色菜单完整可见，Esc归还入口焦点，点击外部收起');
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  console.log(JSON.stringify({visualCaptures:captures}));
  const screenshot = await cdp("Page.captureScreenshot", { format: "png" });
  await writeFile(output, Buffer.from(screenshot.data, "base64"));
  console.log(JSON.stringify({ ok: true, checks, screenshot: output, fixture: root, geometryEvidence }, null, 2));
  }
} catch (error) {
  // 失败也保留界面证据；仅截取本脚本启动的独立验证实例。
  try {
    if (socket?.readyState === WebSocket.OPEN) {
      const id = 990001;
      const screenshot = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("失败截图超时")), 1500);
        const listener = event => {
          const result = JSON.parse(event.data);
          if (result.id !== id) return;
          clearTimeout(timer);
          socket.removeEventListener("message", listener);
          result.error ? reject(new Error(result.error.message)) : resolve(result.result);
        };
        socket.addEventListener("message", listener);
        socket.send(JSON.stringify({ id, method: "Page.captureScreenshot", params: { format: "png" } }));
      });
      await writeFile(path.resolve("_tmp/ui-refresh-failure.png"), Buffer.from(screenshot.data, "base64"));
    }
  } catch { /* 不覆盖原始断言错误。 */ }
  throw error;
} finally {
  socket?.close();
  // 结束整个进程树并等待 PID 退出，避免残留进程占用 exe 导致下一次 cargo build 失败。
  try { execFileSync("taskkill", ["/F", "/T", "/PID", String(pid)], { windowsHide: true, stdio: "ignore" }); } catch { /* 已自行退出 */ }
  for (let i = 0; i < 50; i++) {
    try { process.kill(pid, 0); } catch { break; }
    await pause(100);
  }
}
