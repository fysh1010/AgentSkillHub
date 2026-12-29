import { reactive } from "vue";
import type { PageId } from "../navigation";
import type { AppConfig, SkillInfo, AgentStatus, AgentOwnedSkill } from "../types";
import { readStored } from "../utils/storage";

export interface ToastItem {
  id: number;
  type: "success" | "error" | "info";
  text: string;
  /** 可选操作（如删除后的「撤销」） */
  action?: { label: string; run: () => void };
}

/** 全局数据快照：技能、Agent、配置与写入状态。 */
export const store = reactive({
  skills: [] as SkillInfo[],
  agents: [] as AgentStatus[],
  config: null as AppConfig | null,
  loading: false,
  ownedSkills: [] as AgentOwnedSkill[],
  assigning: false,
  revision: 0,
  toasts: [] as ToastItem[],
});

export type SettingsTab = "general" | "backups" | "about";
export type AgentTab = "deploy" | "tools" | "owned";

function initialSettingsTab(): SettingsTab {
  const saved = readStored("ash.settingsTab", "general");
  return saved === "general" || saved === "backups" || saved === "about" ? saved : "general";
}

/** 全局 UI 状态（跨页面跳转用） */
export const ui = reactive({
  /** 当前页：dashboard / skills / install / agents / mcp / workspaces / settings */
  page: "dashboard" as PageId,
  settingsTab: initialSettingsTab() as SettingsTab,
  /** 分配范围：全局或某个项目 */
  scope: "global" as "global" | "project",
  /** 当前项目 ID（scope=project 时生效） */
  projectId: readStored("ash.projectId", ""),
  /** 当前选中的 Agent（Agents 页与跳转共用） */
  agentId: "",
  /** Agents 页当前页签；设置入口跳转时可直接落到「本机工具」 */
  agentTab: "deploy" as AgentTab,
  /** 仅显式分配操作打开右侧抽屉，普通 Agents 导航保持总览。 */
  agentAssignment: null as { agentId: string; tab: "skills" | "mcp" | "settings" } | null,
  /** 命令面板请求打开的技能 key */
  skillKey: "",
  /** 命令面板请求定位的分类 */
  skillCategory: "",
  /** 从库存提示跳转时，只显示尚未分配到任何全局或项目 Agent 的技能。 */
  skillsUnassigned: false,
  /** 命令面板是否打开 */
  paletteOpen: false,
  /** 中央仓库在「设置 → 通用」中配置，打开弹窗时保留当前页面。 */
  librarySettingsOpen: false,
  /** 命令面板请求在技能库打开「新建技能」弹窗（一次性信号）。 */
  skillCreate: false,
  /** 命令面板 / 总览请求打开「全部部署」弹窗。 */
  deployAllOpen: false,
  /** 侧栏或项目页请求打开的项目设置弹窗；空 id 表示新建。 */
  projectDialogOpen: false,
  projectDialogId: "",
  /** MCP 当前页签：mine / agents / market */
  mcpTab: "",
  /** 命令面板请求定位的 MCP 服务名 */
  mcpQuery: "",
  /** 后台安装任务的继续编辑或分配入口。 */
  mcpInstallationId: "",
});
