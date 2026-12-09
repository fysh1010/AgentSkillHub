import { computed, markRaw, reactive, watch } from "vue";
import * as api from "./api/tauri";
import { prefs } from "./composables/usePreferences";
import { friendlyError } from "./utils/errors";
import { createTranslationQueue } from "./utils/translationQueue";
import type { PageId } from "./navigation";
import type {
  AppConfig,
  SkillInfo,
  AgentStatus,
  DeployResult,
  DeleteResult,
  AgentTokenStats,
  MachineInventory,
  AgentOwnedSkill,
  SkillAssignment,
  Project,
} from "./types";

// ---------- 英文描述翻译（全局缓存，后端另有一份磁盘缓存） ----------

/** 原文 → 译文 的内存缓存（响应式，译完卡片即刷新） */
export const transMap = reactive<Record<string, string>>(Object.create(null));
const MAX_TRANSLATIONS = 512;
const translationQueue = createTranslationQueue({
  enabled: prefs.autoTranslate,
  translate: api.translateText,
  onTranslated(text, translation) {
    const keys = Object.keys(transMap);
    if (keys.length >= MAX_TRANSLATIONS) delete transMap[keys[0]];
    transMap[text] = translation;
  },
});
watch(() => prefs.autoTranslate, translationQueue.setEnabled, { flush: "sync" });

/** 中文占比低于 30% 视为需要翻译 */
export function needsTranslation(text: string): boolean {
  if (!text || text.length < 8) return false;
  const cjk = (text.match(/[一-鿿]/g) || []).length;
  return cjk < text.length * 0.3;
}

/** 取译文（已译返回译文；否则后台发起翻译，返回当前最佳展示文本） */
export function ensureTranslate(text: string): string {
  if (!prefs.autoTranslate || !needsTranslation(text)) return text;
  if (transMap[text]) return transMap[text];
  translationQueue.request(text);
  return text; // 译好前先显示原文
}

export interface ToastItem {
  id: number;
  type: "success" | "error" | "info";
  text: string;
  /** 可选操作（如删除后的「撤销」） */
  action?: { label: string; run: () => void };
}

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

export type SettingsTab = "general" | "about";
export type AgentTab = "deploy" | "tools" | "owned";

function initialSettingsTab(): SettingsTab {
  try {
    const saved = localStorage.getItem("ash.settingsTab");
    if (saved === "general" || saved === "about") return saved;
  } catch { /* 本地存储不可用时使用默认值。 */ }
  return "general";
}

function initialSetting(key: string, fallback: string): string {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

/** 全局 UI 状态（跨页面跳转用） */
export const ui = reactive({
  /** 当前页：dashboard / skills / install / agents / mcp / workspaces / presets / backups / settings */
  page: "dashboard" as PageId,
  settingsTab: initialSettingsTab() as SettingsTab,
  /** 技能库视图（兼容旧路由；新界面只展示技能库） */
  skillsResource: "library" as "library" | "owned" | "trash",
  /** 分配范围：全局或某个项目 */
  scope: "global" as "global" | "project",
  /** 当前项目 ID（scope=project 时生效） */
  projectId: initialSetting("ash.projectId", ""),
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
  /** 中央仓库通过侧栏独立配置，保留当前页面。 */
  librarySettingsOpen: false,
  /** 技能市场抽屉（从技能库的「安装技能」打开） */
  installOpen: false,
  /** Agent 工具与路径弹层（Agents 页齿轮） */
  agentToolsOpen: false,
  /** MCP 当前页签：mine / agents / market */
  mcpTab: "",
  /** 命令面板请求定位的 MCP 服务名 */
  mcpQuery: "",
  /** 后台安装任务的继续编辑或分配入口。 */
  mcpInstallationId: "",
  presetId: "",
  projectPresetId: "",
});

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
 * 旧地址（dashboard / market / audit / settings 的 agents、builtin）会重定向到新结构。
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
  if (page === "dashboard" || page === "workspaces" || page === "presets" || page === "backups") {
    ui.page = page;
    return;
  }
  // 旧一级页重定向
  if (page === "audit") {
    ui.page = "settings";
    ui.settingsTab = "general";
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

export const discovery = reactive({
  inventory: null as MachineInventory | null,
  loading: false,
  error: "",
});

let discoveryRequest: Promise<void> | null = null;
export function discoverMachine(refreshSkills = true, silent = false): Promise<void> {
  if (discoveryRequest) return discoveryRequest;
  discoveryRequest = runDiscovery(refreshSkills, silent).finally(() => { discoveryRequest = null; });
  return discoveryRequest;
}

async function runDiscovery(refreshSkills: boolean, silent: boolean): Promise<void> {
  discovery.loading = true;
  discovery.error = "";
  try {
    discovery.inventory = await api.refreshDiscovery();
    if (refreshSkills || !store.config) {
      await loadAll(silent);
    } else {
      const request = syncRequest;
      const agents = await api.refreshStatus();
      if (request === syncRequest) {
        store.agents = markRaw(agents);
      }
    }
  } catch (e) {
    discovery.error = String(e);
    toast(`本机发现失败：${e}`, "error");
  } finally {
    discovery.loading = false;
  }
}

/** 技能 key → 安全级别（high/medium/low/none），后台扫描汇总填充 */
export const secLevels = reactive<Record<string, string>>({});

export async function loadSecuritySummary(): Promise<void> {
  try {
    const items = await api.scanSecuritySummary();
    for (const k of Object.keys(secLevels)) delete secLevels[k];
    for (const it of items) secLevels[it.skill_key] = it.level;
  } catch (e) {
    console.warn("安全扫描汇总失败", e);
  }
}

/** agentId → token 统计 */
export const tokenStats = reactive<Record<string, AgentTokenStats>>({});

export async function refreshTokenStats(): Promise<void> {
  try {
    const list = await api.tokenStats();
    for (const k of Object.keys(tokenStats)) delete tokenStats[k];
    for (const s of list) tokenStats[s.agent_id] = s;
  } catch (e) {
    console.warn("token 统计失败", e);
  }
}

/** 某技能的用户标注（收藏/标签），无记录时返回默认值 */
export function skillMeta(key: string): { starred: boolean; tags: string[] } {
  const m = store.config?.skill_meta?.[key];
  return { starred: m?.starred ?? false, tags: m?.tags ?? [] };
}

/** 更新收藏/标签（写后端持久化） */
export async function updateSkillMeta(
  key: string,
  starred: boolean,
  tags: string[]
): Promise<void> {
  try {
    store.config = markRaw(await api.setSkillMeta(key, starred, tags));
  } catch (e) {
    toast(String(e), "error");
  }
}

let toastId = 0;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
export function toast(text: string, type: ToastItem["type"] = "info", action?: ToastItem["action"]) {
  const id = ++toastId;
  store.toasts.push({ id, type, text: type === "error" ? friendlyError(text) : text, action });
  toastTimers.set(id, setTimeout(() => removeToast(id), action ? 8000 : 3600));
}

export function removeToast(id: number) {
  const timer = toastTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    toastTimers.delete(id);
  }
  const i = store.toasts.findIndex((t) => t.id === id);
  if (i >= 0) store.toasts.splice(i, 1);
}

// 预建 O(1) 响应式索引，避免每个技能卡片/列表行在渲染时线性扫描 agents 与 ownedSkills
const enabledIndex = computed(() => {
  const map = new Map<string, Set<string>>();
  const configs = store.config?.agent_configs;
  if (configs) {
    for (const [id, ac] of Object.entries(configs)) {
      map.set(id, new Set(ac.enabled_skills));
    }
  }
  return map;
});

const assignedIndex = computed(() => {
  const map = new Map<string, Set<string>>();
  for (const a of store.agents) {
    map.set(a.agent.id, new Set(a.assigned_skills || []));
  }
  return map;
});

const assignedModeIndex = computed(() => {
  const map = new Map<string, Record<string, "junction" | "copy">>();
  for (const a of store.agents) {
    if (a.assigned_modes) map.set(a.agent.id, a.assigned_modes);
  }
  return map;
});

const externalIndex = computed(() => {
  const set = new Set<string>();
  for (const s of store.ownedSkills) {
    if (s.library_key) set.add(`${s.agent_id}\0${s.library_key}`);
  }
  return set;
});

let syncRequest = 0;
export async function loadAll(silent = false): Promise<void> {
  const request = ++syncRequest;
  if (!silent) store.loading = true;
  try {
    const data = await api.getSyncData();
    if (request !== syncRequest) return;
    // 后端快照整体替换、不就地修改；markRaw 避免 Vue 为每条技能/审计/图标创建深层 Proxy 占用堆内存
    store.skills = markRaw(data.skills);
    store.agents = markRaw(data.agents);
    store.config = markRaw(data.config);
    const managed = new Set(data.agents.map(a => a.agent.id));
    store.ownedSkills = markRaw((data.owned_skills || []).filter(s => managed.has(s.agent_id)));
    store.revision++;
    // 上下文预算统计由后端按 mtime 缓存估算，刷新失败不影响主流程。
    void refreshTokenStats();
  } catch (e) {
    toast(String(e), "error");
  } finally {
    if (request === syncRequest) store.loading = false;
  }
}

export function isEnabled(agentId: string, skillKey: string): boolean {
  return enabledIndex.value.get(agentId)?.has(skillKey) ?? false;
}

export function isAssigned(agentId: string, skillKey: string): boolean {
  return assignedIndex.value.get(agentId)?.has(skillKey) ?? false;
}

export function assignedMode(agentId: string, skillKey: string): "junction" | "copy" | null {
  return assignedModeIndex.value.get(agentId)?.[skillKey] ?? null;
}

export function hasExternalSkill(agentId: string, skillKey: string): boolean {
  return externalIndex.value.has(`${agentId}\0${skillKey}`);
}

/** 所有即时开关复用同一个批次入口，后端只落盘指定技能。 */
export async function assignSkills(changes: SkillAssignment[]): Promise<boolean> {
  if (store.assigning || !changes.length) return false;
  store.assigning = true;
  ++syncRequest; // 丢弃写入前启动的后台读取。
  try {
    const result = await api.applySkillAssignments(changes);
    toast(result.summary, "success");
    return true;
  } catch (e) {
    toast(String(e), "error");
    return false;
  } finally {
    await loadAll(true);
    store.assigning = false;
  }
}

export async function toggleSkill(agentId: string, skillKey: string, enabled: boolean) {
  try {
    store.config = markRaw(await api.toggleSkill(agentId, skillKey, enabled));
  } catch (e) {
    toast(String(e), "error");
  }
}

export async function deploy(agentId: string, dryRun: boolean): Promise<DeployResult | null> {
  try {
    const r = await api.deployAgent(agentId, dryRun);
    await loadAll();
    return r;
  } catch (e) {
    toast(String(e), "error");
    return null;
  }
}

export async function rollback(agentId: string): Promise<DeployResult | null> {
  try {
    const r = await api.rollbackAgent(agentId);
    await loadAll();
    return r;
  } catch (e) {
    toast(String(e), "error");
    return null;
  }
}

/** 顺序复用单项删除与审计；整批完成后只刷新一次，避免每项都全量扫描。 */
export async function deleteSkills(keys: string[], onProgress?: (done: number) => void): Promise<{
  results: DeleteResult[];
  failures: { key: string; error: string }[];
}> {
  const results: DeleteResult[] = [];
  const failures: { key: string; error: string }[] = [];
  if (store.assigning) return { results, failures: keys.map(key => ({ key, error: "其他分配操作正在进行，请稍后重试" })) };
  store.assigning = true;
  try {
    for (const key of new Set(keys)) {
      try { results.push(await api.deleteSkill(key)); }
      catch (error) { failures.push({ key, error: friendlyError(String(error)) }); }
      onProgress?.(results.length + failures.length);
    }
    return { results, failures };
  } finally {
    await loadAll(true);
    store.assigning = false;
  }
}
