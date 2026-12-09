/**
 * 页面导航注册表：导航、命令面板、深链共用同一份定义。
 * 四个入口：工作台 / 资源中心 / 部署管理 / 设置。
 * 场景包只做组合模板管理；项目与项目 Agent 的资源分配只在工作区完成。
 */
export interface PageDef {
  id: PageId;
  name: string;
  icon: string;
  keywords: string[];
}

export type PageId = "dashboard" | "skills" | "install" | "agents" | "mcp" | "workspaces" | "presets" | "audit" | "backups" | "settings";

export const PAGES: PageDef[] = [
  {
    id: "dashboard",
    name: "仪表盘",
    icon: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    keywords: ["仪表盘", "总览", "dashboard", "统计", "健康"],
  },
  {
    id: "skills",
    name: "技能库",
    icon: "m12 3 9 5-9 5-9-5 9-5ZM3 8v9l9 5 9-5V8 M12 13v9",
    keywords: ["技能", "skill", "分类", "标签", "收藏", "分配", "部署"],
  },
  {
    id: "mcp",
    name: "MCP 服务",
    icon: "M8 3v4 M16 3v4 M5 7h14v4a7 7 0 0 1-14 0V7 M12 18v4",
    keywords: ["mcp", "服务", "工具", "server", "连接", "市场"],
  },
  {
    id: "agents",
    name: "Agents",
    icon: "M12 3v3 M6 9h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z M8 13h.01 M16 13h.01 M9 17h6",
    keywords: ["agent", "工具", "配置", "部署", "路径", "claude", "codex", "cursor"],
  },
  {
    id: "workspaces",
    name: "项目工作区",
    icon: "M3 7V5h6l2 2h10v13H3V7Z M8 12h9 M8 16h6",
    keywords: ["工作区", "workspace", "全局", "项目", "项目文件夹", "分配"],
  },
  {
    id: "presets",
    name: "场景包",
    icon: "M4 7h16v13H4z M4 7l2-4h12l2 4 M9 12h6",
    keywords: ["场景包", "preset", "组合", "批量"],
  },
  {
    id: "install",
    name: "技能市场",
    icon: "M3 10h18 M5 10v11h14V10 M3 10l2-7h14l2 7 M9 21v-7h6v7",
    keywords: ["市场", "market", "安装", "clawhub", "skillhub", "github", "下载", "导入"],
  },
  {
    id: "backups",
    name: "备份与同步",
    icon: "M4 7c0-2 4-3 8-3s8 1 8 3-4 3-8 3-8-1-8-3ZM4 7v10c0 2 4 3 8 3s8-1 8-3V7 M4 12c0 2 4 3 8 3s8-1 8-3",
    keywords: ["备份", "同步", "Git", "快照", "清单", "导出", "导入"],
  },
  {
    id: "audit",
    name: "部署记录",
    icon: "M6 3h9l4 4v14H6z M9 12h7 M9 16h7 M9 8h3",
    keywords: ["部署", "记录", "审计", "audit", "回滚", "历史", "明细"],
  },
  {
    id: "settings",
    name: "设置",
    icon: "m9 3-1 3-3 1-2 4 2 2v3l3 3h3l2 2 4-2 1-3 3-1V9l-3-1-1-3-4-2-2 2H9Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
    keywords: ["设置", "settings", "外观", "主题", "字号", "托盘"],
  },
];

export const NAV_GROUPS: { name: string; pages: PageDef[] }[] = [
  { name: "工作台", pages: PAGES.filter(p => p.id === "dashboard") },
  { name: "资源中心", pages: ["skills", "presets", "mcp", "install"].map(id => PAGES.find(p => p.id === id)!) },
  { name: "部署管理", pages: ["agents", "workspaces", "audit", "backups"].map(id => PAGES.find(p => p.id === id)!) },
];

export const SETTINGS_PAGES: PageDef = PAGES.find((p) => p.id === "settings")!;

export function pageDef(id: string): PageDef | undefined {
  return PAGES.find((p) => p.id === id);
}

export function pageName(id: string): string {
  return pageDef(id)?.name || "仪表盘";
}
