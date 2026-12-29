// UI 架构优化的截图验收：用 Edge headless + Vite preview + 模拟 Tauri IPC 运行真实前端。
// 先执行 npm run build，再运行 node scripts/verify-ui-architecture.mjs。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const port = 4173;
const debugPort = 9333;
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const evidenceDir = path.resolve("docs/screenshots/ui-architecture");
const profile = await mkdtemp(path.join(tmpdir(), "agentskillhub-ui-shots-"));
await mkdir(evidenceDir, { recursive: true });

const skills = [
  { name: "dev-assistant", category: "01-软件开发/01-编码", key: "dev-assistant", path: "C:/Users/demo/skills-library/01-软件开发/01-编码/dev-assistant", description: "开发助手，代码审查与工程实践", has_scripts: true, size_bytes: 4200, modified_ts: 1766900000, healthy: true, icon_b64: "", version: "1.2.0" },
  { name: "design-helper", category: "01-软件开发/01-编码/前端", key: "design-helper", path: "C:/Users/demo/skills-library/01-软件开发/01-编码/前端/design-helper", description: "前端设计，打磨界面细节与交互", has_scripts: false, size_bytes: 2100, modified_ts: 1766800000, healthy: true, icon_b64: "", version: "0.9.0" },
  { name: "data-analysis", category: "02-数据/分析", key: "data-analysis", path: "C:/Users/demo/skills-library/02-数据/分析/data-analysis", description: "数据分析，整理并解释表格数据", has_scripts: true, size_bytes: 3300, modified_ts: 1766700000, healthy: true, icon_b64: "", version: "1.0.0" },
  { name: "doc-writer", category: "03-文档", key: "doc-writer", path: "C:/Users/demo/skills-library/03-文档/doc-writer", description: "把会议记录整理为结构化文档", has_scripts: false, size_bytes: 1800, modified_ts: 1766600000, healthy: true, icon_b64: "", version: "1.1.0" },
];
const agentDefs = [
  { id: "codex", name: "Codex", skills_dir: "C:/Users/demo/.codex/skills", builtin: true },
  { id: "claude-code", name: "Claude Code", skills_dir: "C:/Users/demo/.claude/skills", builtin: true },
];
const agentStatuses = agentDefs.map(def => ({
  agent: def,
  assigned_skills: [],
  assigned_modes: {},
  dir_ok: true,
  is_parent_link: false,
  enabled_count: 0,
  linked_count: 0,
  parent_visible: 0,
  external_count: 0,
  drift: false,
  message: "",
  deploy_mode: def.id === "codex" ? "copy" : "junction",
}));
const config = {
  skills_root: "C:/Users/demo/skills-library",
  agents: agentDefs,
  agent_preferences: {
    codex: { enabled: true, executable_path: "C:/Tools/codex.exe", manual_confirmed: true, deploy_mode: "copy" },
    "claude-code": { enabled: true, executable_path: "C:/Tools/claude.exe", manual_confirmed: true, deploy_mode: "" },
  },
  agent_configs: { codex: { enabled_skills: [] }, "claude-code": { enabled_skills: [] } },
  projects: [
    {
      id: "project-doc",
      name: "文档转换工作区",
      path: "C:/Users/demo/projects/文档转换工作区",
      agents: [{ agent_id: "codex", skills_subdir: ".codex/skills", deploy_mode: "copy", enabled_skills: ["dev-assistant"], disabled_skills: [] }],
    },
  ],
  default_deploy_mode: "junction",
  tray_enabled: false,
  skill_meta: { "data-analysis": { starred: true, tags: ["常用"] } },
};
const inventory = {
  home_dir: "C:/Users/demo",
  agents: [
    { id: "codex", name: "Codex", skills_dir: agentDefs[0].skills_dir, resolved_dir: agentDefs[0].skills_dir, path_links: [], dir_exists: true, registered: true, known: true, shared: false, confidence: "confirmed", install_dir: "C:/Users/demo/.codex", evidence: [{ kind: "config", path: "C:/Users/demo/.codex" }], installed: true, management_enabled: true, executable_path: "C:/Tools/codex.exe", custom: false, deploy_mode: "copy" },
    { id: "claude-code", name: "Claude Code", skills_dir: agentDefs[1].skills_dir, resolved_dir: agentDefs[1].skills_dir, path_links: [], dir_exists: true, registered: true, known: true, shared: false, confidence: "confirmed", install_dir: "C:/Users/demo/.claude", evidence: [{ kind: "config", path: "C:/Users/demo/.claude" }], installed: true, management_enabled: true, executable_path: "C:/Tools/claude.exe", custom: false, deploy_mode: "junction" },
    { id: "amp", name: "Amp", skills_dir: "C:/Users/demo/.amp/skills", resolved_dir: "", path_links: [], dir_exists: false, registered: false, known: true, shared: false, confidence: "possible", install_dir: "", evidence: [], installed: true, management_enabled: false, executable_path: "", custom: false },
  ],
  sources: [],
  warnings: [],
  scanned_at: 1766900000,
  catalog_count: 76,
};
const manifestPath = "C:/Users/demo/AppData/Roaming/AgentSkillHub/agentskillhub-manifest-20261228-101500.json";

const mockSource = `(() => {
  const skills = ${JSON.stringify(skills)};
  const agentStatuses = ${JSON.stringify(agentStatuses)};
  const initialConfig = ${JSON.stringify(config)};
  const inventory = ${JSON.stringify(inventory)};
  const manifestPath = ${JSON.stringify(manifestPath)};
  let config = JSON.parse(JSON.stringify(initialConfig));
  const buildSyncData = () => ({ skills, agents: agentStatuses, config, owned_skills: [] });
  const globalMode = () => (config.default_deploy_mode === "copy" ? "copy" : "junction");
  const effectiveMode = agentId => {
    const pref = config.agent_preferences && config.agent_preferences[agentId] && config.agent_preferences[agentId].deploy_mode;
    return pref === "copy" || pref === "junction" ? pref : globalMode();
  };
  const handlers = {
    get_startup_sync_data: () => null,
    get_sync_data: () => buildSyncData(),
    refresh_discovery: () => inventory,
    refresh_status: () => agentStatuses,
    set_default_deploy_mode: (args) => {
      config = { ...config, default_deploy_mode: args.mode === "copy" ? "copy" : "junction" };
      return config;
    },
    reset_agent_deploy_modes: () => {
      const prefs = {};
      for (const [id, pref] of Object.entries(config.agent_preferences || {})) prefs[id] = { ...pref, deploy_mode: "" };
      config = { ...config, agent_preferences: prefs };
      return config;
    },
    set_agent_deploy_mode: (args) => {
      const existing = (config.agent_preferences && config.agent_preferences[args.agentId]) || {};
      config = { ...config, agent_preferences: { ...(config.agent_preferences || {}), [args.agentId]: { ...existing, deploy_mode: args.mode || "" } } };
      return config;
    },
    workspace_stamp: () => "stamp-ui-arch-001",
    token_stats: () => [],
    scan_security_summary: () => [],
    skill_icons: () => ({}),
    update_settings: () => ({ check_on_start: false }),
    save_update_settings: () => null,
    check_app_update: () => ({ current_version: "2.5.1", latest_version: "2.5.1", available: false, release_url: "", download_url: "", notes: "", checked_at: 0 }),
    mcp_inventory: () => ({ servers: [{ name: "filesystem", config: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "C:/Users/demo"] } }], sources: [], targets: [], warnings: [], guides: [] }),
    mcp_market_sources: () => [],
    market_sources: () => [],
    skill_backup_target: () => ({ location: "C:/Users/demo/backups", username: "", webdav: false }),
    latest_manifest: () => manifestPath,
    export_manifest: () => manifestPath,
    import_manifest: () => ({ ok: true, message: "已导入配置清单：更新 2 个 Agent 分配、合并 1 个项目配置", missing_skills: 1, skipped_projects: 1 }),
    apply_skill_assignments: (args) => {
      const changes = (args && args.changes) || [];
      const dryRun = !!(args && args.dryRun);
      const modeFor = c => (c.deploy_mode === "copy" || c.deploy_mode === "junction" ? c.deploy_mode : effectiveMode(c.agent_id));
      const result = {
        ok: true,
        summary: dryRun ? "将应用 " + changes.length + " 项分配变更" : "已应用 " + changes.length + " 项分配变更",
        actions: changes.map(c => {
          const mode = modeFor(c);
          const kind = c.enabled ? (mode === "copy" ? "copy_skill" : "create_link") : "remove_link";
          return {
            kind,
            skill_key: c.skill_key,
            link_path: "C:/Users/demo/." + c.agent_id + "/skills/" + c.skill_key,
            target: "C:/Users/demo/skills-library/" + c.skill_key,
            ok: true,
            message: c.enabled
              ? (mode === "copy" ? "将启用技能并直接复制到 Agent 目录" : "将启用技能并建立软连接")
              : "将停用技能并移除链接",
          };
        }),
      };
      if (!dryRun) {
        const nextConfigs = { ...(config.agent_configs || {}) };
        for (const c of changes) {
          const set = new Set(nextConfigs[c.agent_id]?.enabled_skills || []);
          if (c.enabled) set.add(c.skill_key); else set.delete(c.skill_key);
          nextConfigs[c.agent_id] = { enabled_skills: [...set] };
        }
        config = { ...config, agent_configs: nextConfigs };
        window.__lastAssignment = result;
      }
      return result;
    },
    compute_diff_cmd: (args) => (args && args.agentId === "codex")
      ? [{ kind: "missing_link", skill_key: "dev-assistant", link_path: "C:/Users/demo/.codex/skills/dev-assistant", current_target: null, expected_target: "C:/Users/demo/skills-library/01-软件开发/01-编码/dev-assistant" }]
      : [],
    compute_project_diff: () => [],
    project_assignments: () => ["dev-assistant"],
    detect_project_agents: () => [],
    project_agent_dirs: () => [{ agent_id: "codex", dir_name: ".codex", skills_subdir: ".codex/skills", dir_exists: true, skills_dir_exists: true, skill_count: 1 }],
    check_project_directory: () => null,
    list_trash: () => [],
    read_skill_detail: () => ({ key: "", content: "", files: [], risks: [] }),
    scan_skill_security: () => ({ skill_key: "", level: "none", findings: [], scanned_files: 0 }),
  };
  window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      const handler = handlers[cmd];
      if (handler) return handler(args || {});
      return cmd.startsWith("plugin:") ? null : [];
    },
    transformCallback: (callback) => {
      const id = Math.floor(Math.random() * 1e9);
      window["_" + id] = callback;
      return id;
    },
  };
})();`;

const server = spawn(process.execPath, [path.resolve("node_modules/vite/bin/vite.js"), "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], { windowsHide: true, stdio: "pipe" });
let serverLog = "";
server.stdout?.on("data", chunk => { serverLog += chunk; });
server.stderr?.on("data", chunk => { serverLog += chunk; });
server.on("exit", code => { if (code) console.error(`vite preview exited ${code}\n${serverLog}`); });
let browser;
let socket;
const checks = [];
const shots = [];
let seq = 0;
const pending = new Map();
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
};
const dom = (fn, ...args) => evaluate(`(${fn.toString()})(${args.map(a => JSON.stringify(a)).join(",")})`);
const waitFor = async (fn, message, ...args) => {
  for (let i = 0; i < 160; i++) {
    if (await dom(fn, ...args)) return;
    await pause(150);
  }
  const text = await evaluate("document.body.innerText.slice(0, 1600)");
  throw new Error(`等待超时：${message}\n${text}`);
};
const shot = async name => {
  await pause(220);
  const result = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(evidenceDir, `${name}.png`);
  await writeFile(file, Buffer.from(result.data, "base64"));
  shots.push(path.basename(file));
  console.log(`SHOT ${name}.png`);
};
const check = message => {
  checks.push(message);
  console.log(`PASS ${message}`);
};
const clickSelector = async selector => {
  const ok = await dom(selector => {
    const el = document.querySelector(selector);
    if (!el || el.disabled) return false;
    el.click();
    return true;
  }, selector);
  assert(ok, `无法点击：${selector}`);
  await pause(250);
};
const clickText = async (label, selector = "button, summary") => {
  const ok = await dom((label, selector) => {
    const candidates = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && !el.disabled);
    const target = candidates.find(el => (el.textContent || "").trim() === label || el.getAttribute("aria-label") === label)
      || candidates.find(el => (el.textContent || "").includes(label) || (el.getAttribute("aria-label") || "").includes(label));
    if (!target) return false;
    target.click();
    return true;
  }, label, selector);
  assert(ok, `无法点击：${label}`);
  await pause(250);
};
const setInput = async (selector, value) => {
  const ok = await dom((selector, value) => {
    const input = document.querySelector(selector);
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }, selector, value);
  assert(ok, `无法输入：${selector}`);
  await pause(250);
};
const route = async hash => {
  await evaluate(`location.hash = ${JSON.stringify(hash)}; window.dispatchEvent(new HashChangeEvent("hashchange"));`);
  await pause(500);
};
const pressEscape = async () => {
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }))`);
  await pause(300);
};

try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) { ready = true; break; }
    } catch { /* preview server still starting */ }
    await pause(150);
  }
  assert(ready, `Vite preview 未就绪\n${serverLog}`);

  browser = spawn(edge, [
    "--headless=new",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--window-size=1440,900",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ], { windowsHide: true, stdio: "ignore" });

  let page;
  for (let i = 0; i < 100; i++) {
    try {
      page = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(1000) })).json()).find(p => p.type === "page" && p.webSocketDebuggerUrl);
    } catch { /* Edge still starting */ }
    if (page) break;
    await pause(200);
  }
  assert(page, "Edge headless 调试端口未就绪");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    const op = pending.get(message.id);
    if (!op) return;
    pending.delete(message.id);
    message.error ? op.reject(new Error(message.error.message)) : op.resolve(message.result);
  };
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: mockSource });
  await cdp("Page.navigate", { url: `http://127.0.0.1:${port}/` });

  await waitFor(() => !!document.querySelector(".app-shell") && document.querySelectorAll(".setup-step").length === 5, "仪表盘首次使用引导渲染");
  const dash = await dom(() => ({
    progress: document.querySelector(".setup-block .muted")?.textContent?.trim() || "",
    steps: [...document.querySelectorAll(".setup-step")].map(el => ({
      label: el.querySelector("b")?.textContent || "",
      done: el.classList.contains("done"),
      current: el.classList.contains("current"),
      optional: el.textContent.includes("可选"),
    })),
  }));
  assert.equal(dash.steps.length, 5);
  assert.equal(dash.progress, "3 / 4 必做步骤");
  assert(dash.steps.find(step => step.label.includes("把技能部署到 Agent"))?.current);
  assert(dash.steps.find(step => step.label.includes("添加项目工作区"))?.optional);
  check("仪表盘首次使用引导：5 个步骤、3/4 必做完成、当前步骤与可选项目正确");
  await shot("01-dashboard-setup-checklist");

  await clickText("技能库", ".nav-item");
  await waitFor(() => location.hash === "#/skills" && document.querySelectorAll(".skill-row").length === 4, "技能库加载 4 个技能");
  check("侧栏进入技能库并渲染 4 个技能");
  await shot("02-skills-library");

  const toggled = await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"));
    const chip = row?.querySelector('.agent-chip[data-agent="codex"]');
    if (!chip) return false;
    chip.click();
    return true;
  });
  assert(toggled, "未找到 data-analysis 的 codex 分配按钮");
  await waitFor(() => {
    const chip = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"))?.querySelector('.agent-chip[data-agent="codex"]');
    return chip?.getAttribute("aria-pressed") === "true" && !document.querySelector(".pending-bar");
  }, "直接分配生效");
  const directState = await dom(() => ({
    pressed: [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"))?.querySelector('.agent-chip[data-agent="codex"]')?.getAttribute("aria-pressed"),
    pendingBar: !!document.querySelector(".pending-bar"),
    previewOpen: !!document.querySelector('.modal[aria-label="技能分配预览"]'),
    kind: window.__lastAssignment?.actions?.[0]?.kind || "",
  }));
  assert.equal(directState.pressed, "true");
  assert.equal(directState.pendingBar, false);
  assert.equal(directState.previewOpen, false);
  assert.equal(directState.kind, "copy_skill");
  check("点击技能行分配直接应用，无待应用条/预览弹窗，并沿用 Codex 单独部署方式");
  await shot("03-skills-direct-assign");
  await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"));
    row?.querySelector('.agent-chip[data-agent="codex"]')?.click();
    return true;
  });
  await waitFor(() => [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("data-analysis"))?.querySelector('.agent-chip[data-agent="codex"]')?.getAttribute("aria-pressed") === "false", "再次点击直接停用");
  check("再次点击已分配技能直接停用并恢复未分配状态");

  await route("#/skills?unassigned=1");
  await waitFor(() => document.querySelector(".active-filter")?.textContent?.includes("未分配") && document.querySelectorAll(".skill-row").length === 3, "未分配筛选渲染 3 个技能");
  const unassignedState = await dom(() => ({
    hash: location.hash,
    names: [...document.querySelectorAll(".skill-row .skill-title")].map(el => el.textContent.trim()),
  }));
  assert.equal(unassignedState.hash, "#/skills?unassigned=1");
  assert(!unassignedState.names.includes("dev-assistant"));
  check("深链 #/skills?unassigned=1 恢复未分配筛选，并排除项目已配置的 dev-assistant");
  await shot("06-skills-unassigned-route");

  await setInput(".search-field input", "文档");
  await waitFor(() => document.querySelectorAll(".skill-row").length === 1, "关键词与未分配组合筛选");
  const combined = await dom(() => ({
    hash: location.hash,
    names: [...document.querySelectorAll(".skill-row .skill-title")].map(el => el.textContent.trim()),
    filters: [...document.querySelectorAll(".active-filter")].map(el => el.textContent.trim()),
  }));
  assert.deepEqual(combined.names, ["doc-writer"]);
  assert.equal(combined.hash, "#/skills?unassigned=1");
  assert(combined.filters.some(label => label.includes("搜索：文档")));
  check("关键词“文档”与未分配筛选组合后仅命中 doc-writer，地址栏保留未分配参数");
  await shot("07-skills-filter-combined");

  await clickText("清除全部", ".clear-filters");
  await waitFor(() => document.querySelectorAll(".skill-row").length === 4, "清除筛选后技能库恢复 4 个技能");
  const brandState = await dom(() => {
    const logo = document.querySelector(".sidebar .sidebar-head .logo");
    const trigger = document.querySelector(".sidebar .sidebar-head .palette-trigger");
    const logoRect = logo?.getBoundingClientRect();
    const triggerRect = trigger?.getBoundingClientRect();
    return {
      sidebarLogo: !!logo,
      sidebarBrandText: !!logo?.textContent?.includes("AgentSkillHub") && !!logo?.textContent?.includes("技能管理工具"),
      logoOnTop: !!logoRect && logoRect.top < (document.querySelector(".sidebar-navigation")?.getBoundingClientRect().top || 0),
      searchIconOnly: !!trigger && !!trigger.querySelector("svg") && trigger.textContent.trim() === "" && !trigger.querySelector("kbd"),
      searchRightOfLogo: !!triggerRect && !!logoRect && triggerRect.left >= logoRect.right - 1,
      titlebarLogos: document.querySelectorAll(".window-titlebar img").length,
      titlebarMenus: [...document.querySelectorAll(".titlebar-menu-trigger")].map(el => el.textContent.trim()),
      titlebarControls: !!document.querySelector(".window-controls button[aria-label='最小化']") && !!document.querySelector(".window-controls .window-close"),
    };
  });
  assert.equal(brandState.sidebarLogo, true, "侧栏顶部缺少品牌 logo 块");
  assert.equal(brandState.sidebarBrandText, true, "侧栏品牌名称或副标题缺失");
  assert.equal(brandState.logoOnTop, true, "品牌 logo 未位于侧栏导航上方");
  assert.equal(brandState.searchIconOnly, true, "搜索入口应为纯放大镜图标按钮");
  assert.equal(brandState.searchRightOfLogo, true, "搜索按钮未位于 logo 右侧");
  assert.equal(brandState.titlebarLogos, 0, "顶部标题栏不应再出现 logo");
  assert.deepEqual(brandState.titlebarMenus, ["编辑(E)", "窗口(W)", "帮助(H)", "关于(A)"], "顶部菜单应参考 WorkBuddy 排列");
  assert.equal(brandState.titlebarControls, true, "顶部标题栏缺少最小化/关闭按钮");
  check("品牌只在侧栏顶部出现一次，搜索为 logo 右侧放大镜；顶部菜单为编辑/窗口/帮助/关于，不再显示第二个 logo");
  await shot("21-sidebar-brand-search");

  const hoverState = async (selector, props) => {
    const rect = await dom(selector => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector);
    assert(rect, `未找到悬停测试元素：${selector}`);
    const read = () => dom((selector, props) => {
      const style = getComputedStyle(document.querySelector(selector));
      return Object.fromEntries(props.map(prop => [prop, style[prop]]));
    }, selector, props);
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
    await pause(120);
    const before = await read();
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
    await pause(220);
    const after = await read();
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
    await pause(120);
    return { before, after };
  };
  const cardHover = await hoverState(".skill-row.skill-card", ["transform", "boxShadow", "borderColor", "backgroundColor"]);
  assert.equal(cardHover.after.transform, "none", "技能卡片悬停仍产生位移");
  assert.equal(cardHover.after.boxShadow, cardHover.before.boxShadow, "技能卡片悬停仍改变阴影");
  assert.equal(cardHover.after.borderColor, cardHover.before.borderColor, "技能卡片悬停仍改变描边");
  assert.equal(cardHover.after.backgroundColor, cardHover.before.backgroundColor, "技能卡片悬停仍改变底色");
  const buttonHover = await hoverState(".head-actions .btn.primary", ["transform", "boxShadow"]);
  assert.equal(buttonHover.after.transform, "none", "主按钮悬停仍产生位移");
  assert.equal(buttonHover.after.boxShadow, buttonHover.before.boxShadow, "主按钮悬停仍改变阴影");
  check("大块技能卡片悬停无位移/阴影/描边/底色变化，主按钮悬停无抬升与阴影");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 480, deviceScaleFactor: 1, mobile: false });
  await pause(250);
  await evaluate(`document.querySelector(".main").scrollTop = 320`);
  await pause(300);
  const stickyState = await dom(() => {
    const main = document.querySelector(".main");
    const head = document.querySelector(".skills-head");
    const title = document.querySelector(".skills-head .page-head h1");
    const toolbar = document.querySelector(".skills-head .library-toolbar");
    const chips = document.querySelector(".category-chips");
    const group = document.querySelector(".skill-group");
    return {
      scrollTop: main.scrollTop,
      mainTop: main.getBoundingClientRect().top,
      paddingTop: parseFloat(getComputedStyle(main).paddingTop),
      headTop: head.getBoundingClientRect().top,
      headBottom: head.getBoundingClientRect().bottom,
      titleTop: title.getBoundingClientRect().top,
      toolbarTop: toolbar.getBoundingClientRect().top,
      toolbarBottom: toolbar.getBoundingClientRect().bottom,
      chipsTop: chips.getBoundingClientRect().top,
      chipsBottom: chips.getBoundingClientRect().bottom,
      groupTop: group.getBoundingClientRect().top,
    };
  });
  assert(stickyState.scrollTop > 0, "技能库页面未产生滚动");
  const stickyExpected = stickyState.mainTop;
  assert(Math.abs(stickyState.headTop - stickyExpected) < 2, `技能库头部未吸附在顶部：headTop=${stickyState.headTop}, expected=${stickyExpected}`);
  assert(stickyState.titleTop >= stickyState.mainTop, "页面标题在滚动时被裁切");
  assert(stickyState.toolbarTop >= stickyState.mainTop && stickyState.toolbarBottom <= stickyState.headBottom + 1, "搜索工具栏未随头部固定在可视区域");
  assert(stickyState.chipsTop > stickyState.toolbarBottom - 1 && stickyState.chipsBottom <= stickyState.headBottom + 1, "分类筛选条未随头部固定在可视区域");
  assert(stickyState.chipsBottom > stickyState.chipsTop + 20, "分类条高度异常");
  assert(stickyState.headBottom > stickyState.chipsBottom - 1, "吸顶头部未完整包住分类条");
  check("技能列表滚动时页头、搜索工具栏与分类筛选整体吸附在滚动容器顶部不动");
  await shot("19-skills-sticky-category");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector(".main").scrollTop = 0`);
  await pause(250);

  await route("#/agents/codex?tab=tools");
  await waitFor(() => document.querySelectorAll('.agent-tabs [role="tab"]').length === 3
    && document.querySelector("#agent-tab-tools")?.getAttribute("aria-selected") === "true"
    && !!document.querySelector('#agent-panel-tools[role="tabpanel"]'), "Agents 页签 ARIA 与 tools 面板");
  const a11yState = await dom(() => ({
    tablist: document.querySelector(".agent-tabs")?.getAttribute("role"),
    tabs: [...document.querySelectorAll('.agent-tabs [role="tab"]')].map(el => ({
      id: el.id,
      selected: el.getAttribute("aria-selected"),
      controls: el.getAttribute("aria-controls"),
      tabindex: el.getAttribute("tabindex"),
    })),
    panel: document.querySelector("#agent-panel-tools")?.getAttribute("aria-labelledby"),
  }));
  assert.equal(a11yState.tablist, "tablist");
  assert.equal(a11yState.tabs.length, 3);
  assert.equal(a11yState.tabs.find(tab => tab.id === "agent-tab-tools").selected, "true");
  assert.equal(a11yState.tabs.find(tab => tab.id === "agent-tab-tools").tabindex, "0");
  assert.equal(a11yState.tabs.find(tab => tab.id === "agent-tab-deploy").tabindex, "-1");
  assert.equal(a11yState.tabs.find(tab => tab.id === "agent-tab-tools").controls, "agent-panel-tools");
  assert.equal(a11yState.panel, "agent-tab-tools");
  check("Agents 页签具备 tablist/tab/tabpanel 角色、aria-selected 与 roving tabindex");
  await shot("08-agents-tabs-a11y");

  await clickSelector("#agent-tab-deploy");
  await waitFor(() => location.hash === "#/agents/codex" && document.querySelector("#agent-tab-deploy")?.getAttribute("aria-selected") === "true", "切回部署同步并回写路由");
  check("切换 Agents 页签后地址栏同步为 #/agents/codex");

  await clickText("全部部署", ".head-actions button");
  await waitFor(() => !!document.querySelector(".deploy-all") && !!document.querySelector(".deploy-row .deploy-state.warn"), "全部部署弹窗差异计算");
  const deployAllState = await dom(() => ({
    rows: [...document.querySelectorAll(".deploy-row")].map(el => el.innerText.replace(/\s+/g, " ").trim()),
    total: document.querySelector(".deploy-total")?.textContent?.replace(/\s+/g, " ").trim() || "",
  }));
  assert(deployAllState.rows.some(row => row.includes("Codex") && row.includes("1 项变更")));
  assert(deployAllState.rows.some(row => row.includes("Claude Code") && row.includes("已同步")));
  assert(deployAllState.total.includes("1 个 Agent 待部署"));
  check("全部部署弹窗显示 Codex 1 项变更、Claude Code 已同步、共 1 个 Agent 待部署");
  await shot("09-agents-deploy-all");
  await pressEscape();
  await waitFor(() => !document.querySelector(".deploy-all"), "Esc 关闭全部部署弹窗");
  check("Esc 关闭全部部署弹窗");

  await clickSelector(".palette-trigger");
  await waitFor(() => !!document.querySelector(".command-panel"), "命令面板打开");
  await setInput(".command-input", "新建");
  await waitFor(() => [...document.querySelectorAll(".command-item")].some(el => el.textContent.includes("新建技能")), "命令面板出现新建技能");
  check("命令面板搜索“新建”出现“新建技能”动作");
  await shot("10-command-palette-new-skill-action");
  await clickText("新建技能", ".command-item");
  await waitFor(() => location.hash.startsWith("#/skills") && !!document.querySelector(".create-skill-modal"), "命令面板打开新建技能弹窗");
  check("命令面板「新建技能」跨页进入技能库并打开新建弹窗");
  await shot("11-command-palette-new-skill-modal");
  await pressEscape();
  await waitFor(() => !document.querySelector(".create-skill-modal"), "Esc 关闭新建技能弹窗");
  check("Esc 关闭新建技能弹窗");

  await clickSelector(".palette-trigger");
  await waitFor(() => !!document.querySelector(".command-panel"), "命令面板打开");
  await setInput(".command-input", "切换");
  await waitFor(() => [...document.querySelectorAll(".command-item")].some(el => el.textContent.includes("切换项目")), "命令面板出现项目切换");
  await shot("12-command-palette-project-switch");
  await clickText("切换项目：文档转换工作区", ".command-item");
  await waitFor(() => location.hash === "#/workspaces" && !!document.querySelector(".workspaces .project-bar"), "切换到项目工作区");
  const workspaceState = await dom(() => ({
    hash: location.hash,
    project: document.querySelector(".project-bar")?.innerText.replace(/\s+/g, " ").trim() || "",
  }));
  assert(workspaceState.project.includes("文档转换工作区"));
  check("命令面板切换项目后进入项目工作区并选中“文档转换工作区”");
  await shot("13-project-workspace-switch");

  await clickSelector(".workspace-link");
  await waitFor(() => document.querySelector(".workspace-link")?.getAttribute("aria-expanded") === "false"
    && !document.querySelector("#sidebar-project-list")?.getClientRects().length, "点击项目工作区收起项目列表");
  check("点击侧栏“项目工作区”收起项目列表，aria-expanded 同步为 false");
  await shot("20-sidebar-workspace-collapsed");
  await clickSelector(".workspace-link");
  await waitFor(() => document.querySelector(".workspace-link")?.getAttribute("aria-expanded") === "true"
    && !!document.querySelector("#sidebar-project-list")?.getClientRects().length, "再次点击项目工作区展开项目列表");
  check("再次点击侧栏“项目工作区”展开项目列表");
  await clickSelector(".sidebar-project-item");
  await waitFor(() => location.hash === "#/workspaces" && !!document.querySelector(".workspaces .project-bar"), "展开后点击项目仍可进入项目工作区");
  check("展开项目列表后点击项目仍可进入项目工作区");

  await clickSelector(".palette-trigger");
  await waitFor(() => !!document.querySelector(".command-panel"), "命令面板打开");
  await setInput(".command-input", "设置：通用");
  await waitFor(() => [...document.querySelectorAll(".command-item")].some(el => el.textContent.includes("设置：通用")), "命令面板出现设置通用");
  await clickText("设置：通用", ".command-item");
  await waitFor(() => location.hash === "#/settings/general" && !!document.querySelector(".settings"), "设置通用页签");
  check("命令面板「设置：通用」直达 #/settings/general");
  await waitFor(() => !!document.querySelector(".deploy-overrides"), "设置页部署方式覆盖提示");
  const settingsDeployState = await dom(() => ({
    radios: [...document.querySelectorAll(".deploy-segmented button")].map(el => ({ text: el.textContent.trim(), checked: el.getAttribute("aria-checked") })),
    overrides: document.querySelector(".deploy-overrides")?.innerText.replace(/\s+/g, " ").trim() || "",
  }));
  assert.equal(settingsDeployState.radios.find(b => b.text.includes("软连接"))?.checked, "true");
  assert.equal(settingsDeployState.radios.find(b => b.text.includes("直接复制"))?.checked, "false");
  assert(settingsDeployState.overrides.includes("1 个 Agent 单独设置了部署方式"));
  assert(settingsDeployState.overrides.includes("Codex（直接复制）"));
  assert(settingsDeployState.overrides.includes("全部改为跟随全局默认"));
  check("设置页全局默认显示软连接，并明确提示 Codex 单独覆盖为直接复制且提供一键重置");
  await shot("14-settings-general");

  await clickText("直接复制（Copy）", ".deploy-segmented button");
  await waitFor(() => !!document.querySelector('.deploy-confirm-modal[role="alertdialog"]'), "切换全局默认前的覆盖确认弹窗");
  const deployConfirm = await dom(() => ({
    modal: document.querySelector(".deploy-confirm-modal")?.getAttribute("aria-modal"),
    text: document.querySelector(".deploy-confirm-modal")?.innerText.replace(/\s+/g, " ").trim() || "",
    buttons: [...document.querySelectorAll(".deploy-confirm-modal .modal-foot button")].map(el => el.textContent.trim()),
  }));
  assert.equal(deployConfirm.modal, "true");
  assert(deployConfirm.text.includes("Codex（直接复制）"));
  assert(deployConfirm.text.includes("直接复制"));
  assert.deepEqual(deployConfirm.buttons, ["只改全局默认", "同时重置这些 Agent"]);
  check("存在单独覆盖时切换全局默认弹出 alertdialog 确认，列出 Codex 并提供“只改全局默认/同时重置”两种选择");
  await shot("22-settings-deploy-override-confirm");

  await clickText("同时重置这些 Agent", ".deploy-confirm-modal button");
  await waitFor(() => !document.querySelector(".deploy-confirm-modal") && !document.querySelector(".deploy-overrides")
    && [...document.querySelectorAll(".deploy-segmented button")].find(el => el.textContent.includes("直接复制"))?.getAttribute("aria-checked") === "true", "同时重置后覆盖提示消失且全局默认为直接复制");
  const resetState = await dom(() => ({
    overrides: !!document.querySelector(".deploy-overrides"),
    junctionChecked: [...document.querySelectorAll(".deploy-segmented button")].find(el => el.textContent.includes("软连接"))?.getAttribute("aria-checked"),
    copyChecked: [...document.querySelectorAll(".deploy-segmented button")].find(el => el.textContent.includes("直接复制"))?.getAttribute("aria-checked"),
    hint: document.querySelector(".deploy-hint")?.textContent?.trim() || "",
  }));
  assert.equal(resetState.overrides, false);
  assert.equal(resetState.junctionChecked, "false");
  assert.equal(resetState.copyChecked, "true");
  assert(resetState.hint.includes("直接复制（Copy）"));
  check("确认“同时重置这些 Agent”后全局默认切为直接复制、Codex 覆盖被清除并重新跟随全局");
  await shot("23-settings-deploy-reset");

  await route("#/skills");
  await waitFor(() => document.querySelectorAll(".skill-row").length === 4, "重置覆盖后回到技能库");
  const toggledCopy = await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"));
    const chip = row?.querySelector('.agent-chip[data-agent="codex"]');
    if (!chip) return false;
    chip.click();
    return true;
  });
  assert(toggledCopy, "未找到 doc-writer 的 codex 分配按钮");
  await waitFor(() => window.__lastAssignment?.actions?.[0]?.kind === "copy_skill" && [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"))?.querySelector('.agent-chip[data-agent="codex"]')?.getAttribute("aria-pressed") === "true", "全局直接复制分配生效");
  assert.equal(await dom(() => !!document.querySelector('.modal[aria-label="技能分配预览"]') || !!document.querySelector(".pending-bar")), false);
  check("重置覆盖后全局默认=直接复制，点击分配直接按默认落地为 copy_skill（直接复制）且无预览弹窗");
  await shot("24-deploy-follows-global-copy");
  await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"));
    row?.querySelector('.agent-chip[data-agent="codex"]')?.click();
    return true;
  });
  await waitFor(() => [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"))?.querySelector('.agent-chip[data-agent="codex"]')?.getAttribute("aria-pressed") === "false", "再次点击直接停用（全局直接复制）");

  await route("#/settings/general");
  await waitFor(() => !!document.querySelector(".deploy-segmented"), "回到设置通用页");
  await clickText("软连接（Junction）", ".deploy-segmented button");
  await waitFor(() => !document.querySelector(".deploy-confirm-modal")
    && [...document.querySelectorAll(".deploy-segmented button")].find(el => el.textContent.includes("软连接"))?.getAttribute("aria-checked") === "true", "无覆盖时切换全局默认为软连接直接生效");
  assert.equal(await dom(() => !!document.querySelector(".deploy-overrides")), false);
  check("没有 Agent 覆盖时切换全局默认为软连接直接生效，不弹确认");
  await route("#/skills");
  await waitFor(() => document.querySelectorAll(".skill-row").length === 4, "回到技能库（全局软连接）");
  const toggledJunction = await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"));
    const chip = row?.querySelector('.agent-chip[data-agent="claude-code"]');
    if (!chip) return false;
    chip.click();
    return true;
  });
  assert(toggledJunction, "未找到 doc-writer 的 claude-code 分配按钮");
  await waitFor(() => window.__lastAssignment?.actions?.[0]?.kind === "create_link" && [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"))?.querySelector('.agent-chip[data-agent="claude-code"]')?.getAttribute("aria-pressed") === "true", "全局软连接分配生效");
  assert.equal(await dom(() => !!document.querySelector('.modal[aria-label="技能分配预览"]') || !!document.querySelector(".pending-bar")), false);
  check("全局默认=软连接时，未覆盖的 Claude Code 点击分配直接落地为 create_link（软连接）");
  await shot("25-deploy-follows-global-junction");
  await dom(() => {
    const row = [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"));
    row?.querySelector('.agent-chip[data-agent="claude-code"]')?.click();
    return true;
  });
  await waitFor(() => [...document.querySelectorAll(".skill-row")].find(el => el.textContent.includes("doc-writer"))?.querySelector('.agent-chip[data-agent="claude-code"]')?.getAttribute("aria-pressed") === "false", "再次点击直接停用（全局软连接）");

  await route("#/settings/backups");
  await waitFor(() => !!document.querySelector(".backups .task-tabs"), "备份与同步页");
  await clickText("配置清单", ".task-tabs button");
  await waitFor(() => !!document.querySelector(".manifest-block") && (document.querySelector(".manifest-path-field input")?.value || "").length > 0, "配置清单页签与最近清单路径");
  const manifestState = await dom(() => ({
    hash: location.hash,
    path: document.querySelector(".manifest-path-field input")?.value || "",
    importDisabled: document.querySelectorAll(".manifest-actions button")[1]?.disabled,
  }));
  assert.equal(manifestState.hash, "#/settings/backups");
  assert(manifestState.path.endsWith("agentskillhub-manifest-20261228-101500.json"));
  assert.equal(manifestState.importDisabled, false);
  check("设置 → 备份与同步 → 配置清单：自动填入最近清单路径并启用导入按钮");
  await shot("15-backups-manifest");

  await clickText("导出配置清单", ".manifest-actions button");
  await waitFor(() => (document.querySelector(".manifest-result")?.textContent || "").includes("已导出到"), "配置清单导出结果");
  check("配置清单导出后展示导出路径");
  await shot("16-backups-manifest-export");

  await clickText("导入此清单", ".manifest-actions button");
  await waitFor(() => !!document.querySelector('.confirm-dialog[role="alertdialog"]'), "导入确认弹窗");
  const confirmState = await dom(() => ({
    title: document.querySelector(".confirm-dialog .modal-head b")?.textContent?.trim(),
    modal: document.querySelector(".confirm-dialog")?.getAttribute("aria-modal"),
    text: document.querySelector(".confirm-dialog")?.innerText.replace(/\s+/g, " ").trim() || "",
  }));
  assert.equal(confirmState.title, "导入配置清单");
  assert.equal(confirmState.modal, "true");
  assert(confirmState.text.includes(manifestPath));
  check("导入配置清单先弹出 alertdialog 确认，文案包含清单路径");
  await shot("17-backups-import-confirm");
  await pressEscape();
  await waitFor(() => !document.querySelector('.confirm-dialog[role="alertdialog"]'), "Esc 关闭导入确认");
  assert(await dom(() => !!document.querySelector(".manifest-block")));
  check("Esc 关闭导入确认弹窗，配置清单页签保持不变");

  await clickText("导入此清单", ".manifest-actions button");
  await waitFor(() => !!document.querySelector('.confirm-dialog[role="alertdialog"]'), "导入确认弹窗再次打开");
  await clickText("确认导入", ".confirm-dialog button");
  await waitFor(() => (document.querySelector(".manifest-result")?.textContent || "").includes("已导入配置清单"), "配置清单导入结果");
  const importResult = await dom(() => document.querySelector(".manifest-result")?.innerText.replace(/\s+/g, " ").trim() || "");
  assert(importResult.includes("缺失技能的分配 1 条"));
  assert(importResult.includes("跳过不存在路径的项目 1 个"));
  check("确认导入后展示导入结果、缺失技能数与跳过项目数");
  await shot("18-backups-import-result");

  console.log(JSON.stringify({ passed: checks.length, screenshots: shots.length, evidenceDir: path.relative(process.cwd(), evidenceDir), shots }, null, 2));
} finally {
  try { socket?.close(); } catch { /* ignore */ }
  try { browser?.kill(); } catch { /* ignore */ }
  try { server.kill(); } catch { /* ignore */ }
  await pause(300);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
