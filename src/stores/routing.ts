import { computed } from "vue";
import { store, ui, type AgentTab, type SettingsTab } from "./state";
import type { PageId } from "../navigation";
import type { Project } from "../types";

function hashForRoute(): string {
  if (ui.page === "agents") {
    const base = ui.agentId ? `#/agents/${encodeURIComponent(ui.agentId)}` : "#/agents";
    return ui.agentTab === "deploy" ? base : `${base}?tab=${ui.agentTab}`;
  }
  if (ui.page === "settings") return `#/settings/${ui.settingsTab}`;
  return `#/${ui.page}`;
}

function writeHash() {
  if (typeof window === "undefined") return;
  try {
    const next = hashForRoute();
    if (window.location.hash !== next) window.history.replaceState(null, "", next);
  } catch { /* 非浏览器环境忽略。 */ }
}

/** 统一跳转入口：页面、Agent、设置 tab 都从 hash 中可恢复。 */
export function navigate(
  page: PageId,
  opts: {
    agentId?: string;
    agentTab?: AgentTab;
    settingsTab?: SettingsTab;
    skillKey?: string;
    category?: string;
    resource?: "library" | "owned" | "trash";
    skillsUnassigned?: boolean;
    install?: boolean;
  } = {}
) {
  if (opts.agentId !== undefined) ui.agentId = opts.agentId;
  if (page === "agents" && opts.agentTab) ui.agentTab = opts.agentTab;
  if (opts.skillKey !== undefined) ui.skillKey = opts.skillKey;
  if (opts.category !== undefined) ui.skillCategory = opts.category;
  if (opts.resource !== undefined) ui.skillsResource = opts.resource;
  if (opts.skillsUnassigned !== undefined) ui.skillsUnassigned = opts.skillsUnassigned;
  if (page === "agents" && !ui.agentId && store.agents.length) ui.agentId = store.agents[0].agent.id;
  if (page === "settings" && opts.settingsTab) ui.settingsTab = opts.settingsTab;
  if (page !== "agents") ui.agentToolsOpen = false;
  ui.page = page;
  ui.installOpen = false;
  writeHash();
}

/** 切换全局 / 项目作用域；项目为空时回退到全局。 */
export function selectScope(projectId = "") {
  const exists = !!projectId && !!store.config?.projects?.some(p => p.id === projectId);
  ui.scope = exists ? "project" : "global";
  ui.projectId = exists ? projectId : "";
  try { localStorage.setItem("ash.projectId", ui.projectId); } catch { /* 本地存储不可用时忽略。 */ }
}

export const activeProject = computed<Project | null>(() =>
  ui.scope === "project" ? store.config?.projects?.find(p => p.id === ui.projectId) ?? null : null
);

/**
 * 从地址栏恢复路由（启动和手动改 hash 时调用）。
 * 旧地址（market / settings 的 agents、builtin）会重定向到新结构。
 */
export function applyRouteFromHash() {
  if (typeof window === "undefined") return;
  const raw = window.location.hash.replace(/^#\/?/, "");
  if (!raw) return;
  const [path, search] = raw.split("?");
  const [page, param] = path.split("/").filter(Boolean);
  if (page === "agents") {
    ui.page = "agents";
    if (param) ui.agentId = decodeURIComponent(param);
    const tab = new URLSearchParams(search || "").get("tab");
    ui.agentTab = tab === "tools" || tab === "owned" || tab === "deploy" ? tab : "deploy";
    return;
  }
  if (page === "settings") {
    ui.page = "settings";
    ui.settingsTab = param === "about" ? "about" : "general";
    return;
  }
  if (page === "install" || page === "market") {
    ui.page = "install";
    return;
  }
  if (page === "skills") {
    ui.page = "skills";
    ui.skillsResource = "library";
    if (param === "install") ui.page = "install";
    return;
  }
  if (page === "dashboard" || page === "workspaces" || page === "presets" || page === "audit" || page === "backups") {
    ui.page = page;
    return;
  }
  if (page === "mcp") {
    ui.page = "mcp";
    if (search) ui.mcpTab = new URLSearchParams(search).get("tab") || "";
  }
}

/**
 * Agent 工具、路径与部署统一在「Agents」页管理。
 * 「管理路径 / 去开启 Agent」这类入口直接落到「本机工具」页签，避免用户落在部署同步后再找一次。
 */
export function openAgentSettings(agentId?: string, tab: AgentTab = "tools") {
  if (agentId) ui.agentId = agentId;
  navigate("agents", { agentId: agentId || undefined, agentTab: tab });
}

/** 打开某 Agent 的技能分配面板（部署同步页签）。 */
export function openSkillAllocation(agentId?: string, tab: "skills" | "mcp" | "settings" = "skills") {
  const id = agentId || ui.agentId || store.agents[0]?.agent.id;
  if (!id) { navigate("agents", { agentTab: "deploy" }); return; }
  ui.agentAssignment = { agentId: id, tab };
  navigate("agents", { agentId: id, agentTab: "deploy" });
}
