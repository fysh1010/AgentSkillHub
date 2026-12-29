import { invoke } from "@tauri-apps/api/core";
import type {
  AgentDef,
  AppConfig,
  DeleteResult,
  DeployResult,
  DiffItem,
  RelocateResult,
  SkillSearchHit,
  SkillDetail,
  SyncResult,
  AgentStatus,
  MarketSource,
  MarketSkill,
  MarketSkillDetail,
  ExternalSkill,
  TrashItem,
  SecurityReport,
  SecuritySummaryItem,
  AgentTokenStats,
  ManifestImportResult,
  MachineInventory,
  CustomBuiltinSource,
  SkillAssignment,
  Project,
  ProjectAgent,
  ProjectAgentCandidate,
  ProjectAgentDirState,
} from "../types";

export function getSyncData(): Promise<SyncResult> {
  return invoke("get_sync_data");
}

/** 仅启动首帧使用的磁盘快照；不存在或已失效时返回 null。 */
export function getStartupSyncData(): Promise<SyncResult | null> {
  return invoke("get_startup_sync_data");
}

export function workspaceStamp(): Promise<string> {
  return invoke("workspace_stamp");
}

export function applySkillAssignments(changes: SkillAssignment[], dryRun = false): Promise<DeployResult> {
  return invoke("apply_skill_assignments", { changes, dryRun });
}

export function adoptAgentSkill(agentId: string, skillKey: string): Promise<string> {
  return invoke("adopt_agent_skill", { agentId, skillKey });
}

export function setSkillsRoot(root: string): Promise<AppConfig> {
  return invoke("set_skills_root", { root });
}

export function defaultSkillsRoot(): Promise<string> {
  return invoke("default_skills_root");
}

export function setTrayEnabled(enabled: boolean): Promise<AppConfig> {
  return invoke("set_tray_enabled", { enabled });
}

export function saveProject(project: Project): Promise<AppConfig> {
  return invoke("save_project", { project });
}

export function checkProjectDirectory(projectId: string): Promise<void> {
  return invoke("check_project_directory", { projectId });
}

export function pickFolder(): Promise<string> {
  return invoke("pick_folder");
}

export function removeProject(id: string): Promise<AppConfig> {
  return invoke("remove_project", { id });
}

export function saveProjectAgent(projectId: string, agent: ProjectAgent): Promise<AppConfig> {
  return invoke("save_project_agent", { projectId, agent });
}

export function removeProjectAgent(projectId: string, agentId: string): Promise<AppConfig> {
  return invoke("remove_project_agent", { projectId, agentId });
}

/** 关掉 / 启用项目 Agent：保留分配清单，同步移除 / 恢复项目目录里的受管链接与副本 */
export function setProjectAgentPaused(projectId: string, agentId: string, paused: boolean): Promise<AppConfig> {
  return invoke("set_project_agent_paused", { projectId, agentId, paused });
}

/** 从项目中整体移除技能：清理所有项目 Agent 目录里的受管链接 / 副本与空目录 */
export function removeProjectSkill(projectId: string, skillKey: string): Promise<AppConfig> {
  return invoke("remove_project_skill", { projectId, skillKey });
}

export function pruneProjectMissingSkills(projectId: string): Promise<AppConfig> {
  return invoke("prune_project_missing_skills", { projectId });
}

export function applyProjectAssignments(
  projectId: string,
  agentId: string,
  changes: SkillAssignment[],
  dryRun = false
): Promise<DeployResult> {
  return invoke("apply_project_assignments", { projectId, agentId, changes, dryRun });
}
export function setProjectSkillPaused(projectId: string, skillKey: string, paused: boolean): Promise<AppConfig> {
  return invoke("set_project_skill_paused", { projectId, skillKey, paused });
}

export function projectAssignments(projectId: string, agentId: string): Promise<string[]> {
  return invoke("project_assignments", { projectId, agentId });
}

/** 识别项目根目录下已存在但未登记的 Agent 目录（只读，不写配置） */
export function detectProjectAgents(projectId: string): Promise<ProjectAgentCandidate[]> {
  return invoke("detect_project_agents", { projectId });
}

/** 核对已登记项目 Agent 的目录是否仍存在于磁盘（只读，不写配置） */
export function projectAgentDirs(projectId: string): Promise<ProjectAgentDirState[]> {
  return invoke("project_agent_dirs", { projectId });
}



export function setAgentManagement(agentId: string, enabled: boolean): Promise<AppConfig> {
  return invoke("set_agent_management", { agentId, enabled });
}

export function setAgentDeployMode(agentId: string, mode: "" | "junction" | "copy"): Promise<AppConfig> {
  return invoke("set_agent_deploy_mode", { agentId, mode });
}

export function setDefaultDeployMode(mode: "junction" | "copy"): Promise<AppConfig> {
  return invoke("set_default_deploy_mode", { mode });
}

export function resetAgentDeployModes(): Promise<AppConfig> {
  return invoke("reset_agent_deploy_modes");
}

export function convertAgentDeployMode(
  agentId: string,
  mode: "junction" | "copy",
  skillKey?: string
): Promise<DeployResult> {
  return invoke("convert_agent_deploy_mode", {
    agentId,
    mode,
    skillKey: skillKey || null,
  });
}

export function saveCustomAgent(agent: AgentDef, executablePath: string, enabled: boolean): Promise<AppConfig> {
  return invoke("save_custom_agent", { agent, executablePath, enabled });
}

export function toggleSkill(agentId: string, skillKey: string, enabled: boolean): Promise<AppConfig> {
  return invoke("toggle_skill", { agentId, skillKey, enabled });
}

export function computeDiff(agentId: string): Promise<DiffItem[]> {
  return invoke("compute_diff_cmd", { agentId });
}

export function deployAgent(agentId: string, dryRun: boolean): Promise<DeployResult> {
  return invoke("deploy_cmd", { agentId, dryRun });
}

/** 项目内某个 Agent 的部署差异（配置 vs 实际链接）。 */
export function computeProjectDiff(projectId: string, agentId: string): Promise<DiffItem[]> {
  return invoke("compute_project_diff", { projectId, agentId });
}

/** 按项目分配清单同步项目内 Agent 目录（dryRun 仅预览）。 */
export function deployProject(projectId: string, agentId: string, dryRun: boolean): Promise<DeployResult> {
  return invoke("deploy_project", { projectId, agentId, dryRun });
}

/** 按需批量读取技能图标（data URL），键为技能 key 或目录绝对路径 */
export function skillIcons(ids: string[]): Promise<Record<string, string>> {
  return invoke("skill_icons", { ids });
}

/** 从技能库删除技能（移入应用内回收站） */
export function deleteSkill(key: string): Promise<DeleteResult> {
  return invoke("delete_skill", { key });
}

// ===== 技能新建 / 编辑 / 移动 / 正文搜索 =====

export function createSkill(name: string, category: string, description: string, content?: string): Promise<string> {
  return invoke("create_skill", { name, category, description, content });
}

export function createSkillCategory(category: string): Promise<string> {
  return invoke("create_skill_category", { category });
}

export function readSkillContent(key: string): Promise<string> {
  return invoke("read_skill_content", { key });
}

export function writeSkillContent(key: string, content: string): Promise<string> {
  return invoke("write_skill_content", { key, content });
}

export function relocateSkill(key: string, newName: string | null, category: string | null): Promise<RelocateResult> {
  return invoke("relocate_skill", { key, newName, category });
}

export function searchSkillContent(query: string): Promise<SkillSearchHit[]> {
  return invoke("search_skill_content", { query });
}

// ===== 详情 / 回收站 / 收藏标签 / Git 备份 =====

export function readSkillDetail(key: string): Promise<SkillDetail> {
  return invoke("read_skill_detail", { key });
}

export function listTrash(): Promise<TrashItem[]> {
  return invoke("list_trash");
}

export function restoreTrash(name: string): Promise<string> {
  return invoke("restore_trash", { name });
}

export function purgeTrash(name: string): Promise<void> {
  return invoke("purge_trash", { name });
}

export function setSkillMeta(key: string, starred: boolean, tags: string[]): Promise<AppConfig> {
  return invoke("set_skill_meta", { key, starred, tags });
}

export function gitBackup(message: string): Promise<string> {
  return invoke("git_backup", { message });
}

export function refreshStatus(): Promise<AgentStatus[]> {
  return invoke("refresh_status");
}

export function importExistingLinks(agentId: string): Promise<AppConfig> {
  return invoke("import_existing_links", { agentId });
}

export function refreshDiscovery(): Promise<MachineInventory> {
  return invoke("refresh_discovery");
}

// ===== 技能市场 =====

export function marketSources(): Promise<MarketSource[]> {
  return invoke("market_sources");
}

export function marketSaveSource(source: MarketSource): Promise<AppConfig> {
  return invoke("market_save_source", { source });
}

export function openMarketLink(url: string): Promise<void> {
  return invoke("open_market_link", { url });
}

export interface SkillsmpPage { skills: MarketSkill[]; page: number; has_more: boolean }
export const skillsmpSearch = (query: string, page = 1) => invoke<SkillsmpPage>("market_skillsmp_search", { query, page });
export const skillsmpAccess = () => invoke<boolean>("market_skillsmp_access");
export const setSkillsmpKey = (apiKey: string) => invoke<boolean>("market_set_skillsmp_key", { apiKey });

export function marketAddSource(name: string, repo: string, subpath: string): Promise<AppConfig> {
  return invoke("market_add_source", { name, repo, subpath });
}

export function marketRemoveSource(id: string): Promise<AppConfig> {
  return invoke("market_remove_source", { id });
}

export function marketList(sourceId: string, query: string, page = 1): Promise<MarketSkill[]> {
  return invoke("market_list_ex", { sourceId, query, page });
}

export function marketSkillDetail(slug: string, namespace?: string): Promise<MarketSkillDetail> {
  return invoke("market_skill_detail", { slug, namespace });
}

export function marketInstall(
  sourceId: string,
  reference: string,
  owner: string,
  iconUrl = "",
  force = false,
  category = ""
): Promise<string> {
  return invoke("market_install", { sourceId, reference, owner, iconUrl, force, category });
}

/** 给已安装技能补官方图标（下载落盘为 _icon.*） */
export function ensureSkillIcon(slug: string, iconUrl: string): Promise<string> {
  return invoke("ensure_skill_icon", { slug, iconUrl });
}

// ===== 工具内置技能来源（只读）=====

export function saveBuiltinSource(source: CustomBuiltinSource): Promise<AppConfig> {
  return invoke("save_builtin_source", { source });
}

export function removeBuiltinSource(id: string): Promise<AppConfig> {
  return invoke("remove_builtin_source", { id });
}

export function builtinSourceSkills(sourceId: string): Promise<ExternalSkill[]> {
  return invoke("builtin_source_skills", { sourceId });
}

export function adoptBuiltinSkill(sourceId: string, dirName: string): Promise<string> {
  return invoke("adopt_builtin_skill", { sourceId, dirName });
}

// ===== 安全扫描 =====

export function scanSkillSecurity(key: string): Promise<SecurityReport> {
  return invoke("scan_skill_security", { key });
}

export function scanSecuritySummary(): Promise<SecuritySummaryItem[]> {
  return invoke("scan_security_summary");
}

// ===== Token 上下文预算 =====

export function tokenStats(): Promise<AgentTokenStats[]> {
  return invoke("token_stats");
}

export function setTokenBudget(budget: number): Promise<AppConfig> {
  return invoke("set_token_budget", { budget });
}

// ===== 环境清单导出/导入 =====

export function exportManifest(): Promise<string> {
  return invoke("export_manifest");
}

export function importManifest(path: string): Promise<ManifestImportResult> {
  return invoke("import_manifest", { path });
}

export function latestManifest(): Promise<string | null> {
  return invoke("latest_manifest");
}

export function revealPath(path: string): Promise<void> {
  return invoke("reveal_path", { path });
}

export function openProjectHome(): Promise<void> {
  return invoke("open_project_home");
}

// ===== 翻译 =====

export function translateText(text: string): Promise<string> {
  return invoke("translate_text", { text });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatTs(ts: number): string {
  const d = new Date(ts * 1000);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
