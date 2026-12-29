import type { PageId } from "../navigation";
import type { AgentTab, SettingsTab } from "../stores/state";

/**
 * 地址栏路由（#/page/param?query）的纯解析与格式化。
 * 页面、Agent、设置页签、MCP 页签、技能库筛选与定位参数都可从地址恢复。
 */
export interface AppRoute {
  page: PageId;
  agentId?: string;
  agentTab?: AgentTab;
  settingsTab?: SettingsTab;
  mcpTab?: string;
  skillsUnassigned?: boolean;
  skillKey?: string;
  category?: string;
}

function withQuery(base: string, query: URLSearchParams): string {
  const text = query.toString();
  return text ? `${base}?${text}` : base;
}

export function formatRoute(route: AppRoute): string {
  const query = new URLSearchParams();
  switch (route.page) {
    case "agents": {
      const base = route.agentId ? `#/agents/${encodeURIComponent(route.agentId)}` : "#/agents";
      const tab = route.agentTab ?? "deploy";
      if (tab !== "deploy") query.set("tab", tab);
      return withQuery(base, query);
    }
    case "settings":
      return `#/settings/${route.settingsTab ?? "general"}`;
    case "mcp": {
      if (route.mcpTab === "mine" || route.mcpTab === "agents" || route.mcpTab === "market") query.set("tab", route.mcpTab);
      return withQuery("#/mcp", query);
    }
    case "skills": {
      if (route.skillsUnassigned) query.set("unassigned", "1");
      if (route.category) query.set("category", route.category);
      if (route.skillKey) query.set("skill", route.skillKey);
      return withQuery("#/skills", query);
    }
    default:
      return `#/${route.page}`;
  }
}

/** 解析地址栏 hash；无法识别时返回 null（保持当前界面状态）。 */
export function parseRoute(hash: string): AppRoute | null {
  const raw = String(hash || "").replace(/^#\/?/, "");
  if (!raw) return null;
  const [path, search = ""] = raw.split("?");
  const segments = path.split("/").filter(Boolean).map(segment => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
  const page = segments[0] || "";
  const param = segments[1] || "";
  const query = new URLSearchParams(search);

  if (page === "agents") {
    const tab = query.get("tab");
    return {
      page: "agents",
      agentId: param || undefined,
      agentTab: tab === "tools" || tab === "owned" || tab === "deploy" ? tab : "deploy",
    };
  }
  if (page === "settings") {
    const tab = param === "about" ? "about" : param === "backups" ? "backups" : "general";
    return { page: "settings", settingsTab: tab };
  }
  if (page === "install" || page === "market") {
    return { page: "install" };
  }
  if (page === "skills") {
    if (param === "install") return { page: "install" };
    const route: AppRoute = { page: "skills" };
    if (query.get("unassigned") === "1") route.skillsUnassigned = true;
    const category = query.get("category");
    if (category) route.category = category;
    const skill = query.get("skill");
    if (skill) route.skillKey = skill;
    return route;
  }
  if (page === "backups") {
    return { page: "settings", settingsTab: "backups" };
  }
  if (page === "dashboard" || page === "workspaces") {
    return { page };
  }
  if (page === "mcp") {
    const tab = query.get("tab");
    return { page: "mcp", mcpTab: tab === "mine" || tab === "agents" || tab === "market" ? tab : "" };
  }
  return null;
}
