import { computed } from "vue";
import { store, ui, type AgentTab, type SettingsTab } from "./state";
import type { PageId } from "../navigation";
import type { Project } from "../types";
import { formatRoute, parseRoute, type AppRoute } from "../utils/route";
import { writeStored } from "../utils/storage";

function currentRoute(): AppRoute {
  return {
    page: ui.page,
    agentId: ui.agentId || undefined,
    agentTab: ui.agentTab,
    settingsTab: ui.settingsTab,
    mcpTab: ui.mcpTab,
    skillsUnassigned: ui.skillsUnassigned,
    skillKey: ui.skillKey || undefined,
    category: ui.skillCategory || undefined,
  };
}

/** 把当前界面状态写回地址栏（仅 replaceState，不产生历史记录）。 */
export function writeRouteHash() {
  if (typeof window === "undefined") return;
  try {
    const next = formatRoute(currentRoute());
    if (window.location.hash !== next) window.history.replaceState(null, "", next);
  } catch { /* 非浏览器环境忽略。 */ }
}

/** 统一跳转入口：页面、Agent、设置页签、技能定位都从 hash 中可恢复。 */
export function navigate(
  page: PageId,
  opts: {
    agentId?: string;
    agentTab?: AgentTab;
    settingsTab?: SettingsTab;
    skillKey?: string;
    category?: string;
    skillsUnassigned?: boolean;
  } = {}
) {
  if (opts.agentId !== undefined) ui.agentId = opts.agentId;
  if (page === "agents" && opts.agentTab) ui.agentTab = opts.agentTab;
  if (opts.skillKey !== undefined) ui.skillKey = opts.skillKey;
  if (opts.category !== undefined) ui.skillCategory = opts.category;
  if (opts.skillsUnassigned !== undefined) ui.skillsUnassigned = opts.skillsUnassigned;
  if (page === "agents" && !ui.agentId && store.agents.length) ui.agentId = store.agents[0].agent.id;
  if (page === "settings" && opts.settingsTab) ui.settingsTab = opts.settingsTab;
  ui.page = page;
  writeRouteHash();
}

/** 切换全局 / 项目作用域；项目为空时回退到全局。 */
export function selectScope(projectId = "") {
  const exists = !!projectId && !!store.config?.projects?.some(p => p.id === projectId);
  ui.scope = exists ? "project" : "global";
  ui.projectId = exists ? projectId : "";
  writeStored("ash.projectId", ui.projectId);
}

export const activeProject = computed<Project | null>(() =>
  ui.scope === "project" ? store.config?.projects?.find(p => p.id === ui.projectId) ?? null : null
);

/**
 * 从地址栏恢复路由（启动和手动改 hash 时调用）。
 * 旧地址（market / backups / skills/install 等）由 parseRoute 统一重定向到新结构。
 */
export function applyRouteFromHash() {
  if (typeof window === "undefined") return;
  const route = parseRoute(window.location.hash);
  if (!route) return;
  ui.page = route.page;
  if (route.page === "agents") {
    if (route.agentId) ui.agentId = route.agentId;
    ui.agentTab = route.agentTab ?? "deploy";
  } else if (route.page === "settings") {
    ui.settingsTab = route.settingsTab ?? "general";
  } else if (route.page === "skills") {
    ui.skillsUnassigned = !!route.skillsUnassigned;
    if (route.category) ui.skillCategory = route.category;
    if (route.skillKey) ui.skillKey = route.skillKey;
  } else if (route.page === "mcp") {
    ui.mcpTab = route.mcpTab ?? "";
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
