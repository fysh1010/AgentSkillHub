<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { activeProject, loadAll, navigate, openSkillAllocation, selectScope, skillIcon, store, toast, ui } from "../store";
import { checkProjectDirectory, computeProjectDiff, deployProject, detectProjectAgents, projectAgentDirs, pruneProjectMissingSkills, removeProjectAgent, removeProjectSkill, revealPath, saveProjectAgent, setProjectAgentPaused, setProjectSkillPaused } from "../api/tauri";
import { useEsc } from "../composables/useEsc";
import { projectAgentSubdir, projectAgentTargetPath } from "../utils/projectAgents";
import { categoryLabel } from "../utils/skillCategories";
import { isProjectSkillActive, isProjectSkillPaused, projectAgentsForSkill, projectSkillCounts } from "../utils/selectors";
import { matchesSkillKeyword } from "../utils/skillFilter";
import type { DiffItem, Project, ProjectAgentCandidate, ProjectAgent, ProjectAgentDirState, SkillInfo } from "../types";
import AgentIcon from "../components/AgentIcon.vue";
import LayersIcon from "../components/LayersIcon.vue";
import ProjectAddSkillsSheet from "../components/ProjectAddSkillsSheet.vue";
import ProjectSkillAgents from "../components/ProjectSkillAgents.vue";
import DeployPreviewDialog from "../components/DeployPreviewDialog.vue";
import SkillIcon from "../components/SkillIcon.vue";
import SkillReadOnlyDrawer from "../components/SkillReadOnlyDrawer.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

const projects = computed<Project[]>(() => store.config?.projects ?? []);
const project = computed(() => activeProject.value);
const skillKeyword = ref("");
const skillFilter = ref<"all" | "enabled" | "paused">("all");

const manageableIds = computed(() => new Set(store.agents.map(agent => agent.agent.id)));
function agentName(id: string) {
  return store.config?.agents.find(agent => agent.id === id)?.name || store.agents.find(agent => agent.agent.id === id)?.agent.name || id;
}
function displayPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}
// 工作区不提供全局编辑；进入时恢复上次项目，失效时选中第一个有效项目。
watch([() => projects.value.map(p => p.id).join("|"), () => ui.page, () => ui.projectId, () => ui.scope], () => {
  if (ui.page !== "workspaces") return;
  const selected = projects.value.find(p => p.id === ui.projectId) ?? projects.value[0];
  if (selected && (ui.scope !== "project" || ui.projectId !== selected.id)) selectScope(selected.id);
  else if (!selected && ui.projectId) selectScope("");
}, { immediate: true });

async function openProjectFolder() {
  if (!project.value) return;
  try { await revealPath(project.value.path); } catch (e) { toast(String(e), "error"); }
}
async function copyProjectPath() {
  if (!project.value) return;
  try { await navigator.clipboard.writeText(displayPath(project.value.path)); toast("项目路径已复制", "success"); }
  catch { toast("复制失败，请手动选择项目路径", "error"); }
}

// ---------- 项目内已安装技能 ----------
function enabledAgents(skillKey: string): ProjectAgent[] {
  return projectAgentsForSkill(project.value?.agents ?? [], skillKey);
}
function isPaused(pa: ProjectAgent, skillKey: string) {
  return isProjectSkillPaused(pa, skillKey);
}
/** 该 Agent 对这个技能是否实际生效：Agent 本身未停用，且技能未被停用。 */
function isSkillActive(pa: ProjectAgent, skillKey: string) {
  return isProjectSkillActive(pa, skillKey);
}
/** 已登记 Agent 的目录存在性（后端只读核对磁盘）。目录被手动删除时，配置仍在但技能并未生效。 */
const dirStates = ref<ProjectAgentDirState[]>([]);
const dirStateMap = computed(() => new Map(dirStates.value.map(state => [state.agent_id, state])));
/** 已登记 Agent 存在未停用的已分配技能，但项目里的技能目录已不在磁盘上。已停用的 Agent 不参与部署，不算缺失。 */
function isAgentDirMissing(pa: ProjectAgent): boolean {
  if (pa.paused) return false;
  if (!pa.enabled_skills.some(key => !isPaused(pa, key))) return false;
  const state = dirStateMap.value.get(pa.agent_id);
  return !!state && !state.skills_dir_exists;
}
function activeCount(skillKey: string) {
  return projectSkillCounts(project.value?.agents ?? [], skillKey).active;
}
/** 已分配该技能但整个 Agent 被停用（或技能被停用）的 Agent 数量。 */
function pausedAgentCount(skillKey: string) {
  return enabledAgents(skillKey).filter(pa => pa.paused).length;
}
function allAssignedAgentsPaused(skillKey: string) {
  const assigned = enabledAgents(skillKey);
  return assigned.length > 0 && assigned.every(pa => pa.paused);
}
/** 已启用该技能、但 Agent 技能目录缺失导致实际未生效的条目。 */
function missingAgentsForSkill(skillKey: string): ProjectAgent[] {
  return enabledAgents(skillKey).filter(pa => isSkillActive(pa, skillKey) && isAgentDirMissing(pa));
}
/** 实际生效的 Agent 数：排除停用项和目录缺失的 Agent。 */
function effectiveCount(skillKey: string): number {
  return Math.max(0, activeCount(skillKey) - missingAgentsForSkill(skillKey).length);
}
const missingProjectAgents = computed(() => (project.value?.agents ?? []).filter(pa => isAgentDirMissing(pa)));
const installedSkills = computed(() => {
  if (!project.value) return [];
  const kw = skillKeyword.value.trim().toLowerCase();
  return store.skills
    .filter(skill => enabledAgents(skill.key).length > 0)
    .filter(skill => {
      const active = activeCount(skill.key);
      if (skillFilter.value === "enabled" && active === 0) return false;
      if (skillFilter.value === "paused" && active > 0) return false;
      if (kw && !matchesSkillKeyword(skill, kw)) return false;
      return true;
    })
    .sort((a, b) => Number(activeCount(b.key) > 0) - Number(activeCount(a.key) > 0) || a.name.localeCompare(b.name, "zh"));
});
const allInstalled = computed(() => (project.value?.agents ?? []).flatMap(pa => pa.enabled_skills));
const existingSkillKeys = computed(() => new Set(store.skills.map(skill => skill.key)));
const installedKeys = computed(() => [...new Set(allInstalled.value)].filter(key => existingSkillKeys.value.has(key)));
const staleKeys = computed(() => [...new Set(allInstalled.value)].filter(key => !existingSkillKeys.value.has(key)));
const installedTotal = computed(() => installedKeys.value.length);
const activeTotal = computed(() => installedKeys.value.filter(key => activeCount(key) > 0).length);
const pausedTotal = computed(() => installedTotal.value - activeTotal.value);
let prunedSignature = "";
const pruningMissing = ref(false);
watch([() => project.value?.id, staleKeys, () => store.loading, () => store.assigning, () => ui.page], async ([id, stale, loading, assigning, page]) => {
  if (!id || id !== project.value?.id || !stale.length) { prunedSignature = ""; return; }
  if (page !== "workspaces" || loading || assigning || pruningMissing.value) return;
  const signature = `${id}:${stale.join("|")}`;
  if (signature === prunedSignature) return;
  prunedSignature = signature;
  pruningMissing.value = true;
  try {
    store.config = await pruneProjectMissingSkills(id);
    toast(`已识别并清理 ${stale.length} 个在技能库中已不存在的项目技能`, "success");
  } catch (e) {
    prunedSignature = "";
    toast(String(e), "error");
  } finally {
    pruningMissing.value = false;
  }
}, { immediate: true });
const pausedBusyKey = ref("");
const agentPausedBusy = ref("");
const detailSkill = ref<SkillInfo | null>(null);
const addSkillOpen = ref(false);
const addSkillFocusAgent = ref("");
let addSkillOpener: HTMLElement | null = null;
function openAddSkill() {
  if (!project.value || store.assigning || checkingDirectory.value || directoryError.value) return;
  const active = document.activeElement;
  addSkillOpener = active instanceof HTMLElement && active !== document.body ? active : null;
  addSkillFocusAgent.value = "";
  addSkillOpen.value = true;
}
/** 从某个 Agent 直接进入「只给它分配」模式：关掉管理弹层，复用同一个添加 Skill 抽屉。 */
function openAddSkillForAgent(agentId: string) {
  if (!project.value || store.assigning || checkingDirectory.value || directoryError.value) return;
  const tile = document.querySelector<HTMLElement>(`.agent-tile[data-agent-id="${agentId}"] .agent-tile-main`);
  addSkillOpener = tile;
  selectedAgentId.value = "";
  manageOpener = null;
  addSkillFocusAgent.value = agentId;
  addSkillOpen.value = true;
}
/** 关闭抽屉即彻底卸载；未保存的计划加入与勾选全部丢弃，并把焦点还给打开它的按钮。 */
function closeAddSkill(unsaved = false) {
  if (!addSkillOpen.value) return;
  addSkillOpen.value = false;
  addSkillFocusAgent.value = "";
  const opener = addSkillOpener;
  addSkillOpener = null;
  if (unsaved) toast("已关闭添加 Skill，未保存的更改已放弃", "info");
  void nextTick(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
}
const agentStepRef = ref<HTMLElement | null>(null);
function focusAgentStep() {
  agentStepRef.value?.scrollIntoView({ behavior: "smooth", block: "center" });
  agentStepRef.value?.querySelector<HTMLButtonElement>(".agent-tile:not(.in-project) .agent-tile-main")?.focus({ preventScroll: true });
}
async function togglePause(skill: SkillInfo) {
  if (!project.value || pausedBusyKey.value || store.assigning || checkingDirectory.value || directoryError.value) return;
  if (allAssignedAgentsPaused(skill.key)) return;
  const paused = activeCount(skill.key) > 0;
  const affected = paused
    ? activeCount(skill.key)
    : enabledAgents(skill.key).filter(pa => !pa.paused).length;
  pausedBusyKey.value = skill.key;
  try {
    store.config = await setProjectSkillPaused(project.value.id, skill.key, paused);
    toast(paused ? `已停用「${skill.name}」，已从 ${affected} 个 Agent 目录移除` : `已恢复「${skill.name}」，已重新部署到 ${affected} 个 Agent 目录`, "success");
    await loadAll(true);
  } catch (e) { toast(String(e), "error"); }
  finally { pausedBusyKey.value = ""; }
}
/** 关掉 / 启用整个项目 Agent：关掉会移除项目目录里的受管链接与副本并清理空目录，分配清单保留。 */
async function toggleAgentPaused(agentId: string, paused: boolean) {
  if (!project.value || store.assigning || agentPausedBusy.value || deployBusy.value || checkingDirectory.value || directoryError.value) return;
  const name = agentName(agentId);
  agentPausedBusy.value = agentId;
  try {
    store.config = await setProjectAgentPaused(project.value.id, agentId, paused);
    toast(paused
      ? `已停用 ${name}：已移出项目目录里的技能链接与受管副本（保留分配清单，可随时再启用）`
      : `已启用 ${name}：已按分配清单重新部署到项目目录`, "success");
    await loadAll(true);
    await detectAgents();
    if (selectedAgentId.value === agentId) await refreshProjectDiff();
  } catch (e) { toast(String(e), "error"); }
  finally { agentPausedBusy.value = ""; }
}

// ---------- 移除项目技能（取消所有 Agent 分配，清理项目目录里的受管链接/副本与空目录；中央仓库保留） ----------
const removeSkillKey = ref("");
const removeSkillBusy = ref(false);
const removeSkillTarget = computed(() => store.skills.find(skill => skill.key === removeSkillKey.value) ?? null);
const removeSkillAgents = computed(() => removeSkillKey.value ? enabledAgents(removeSkillKey.value) : []);
function askRemoveSkill(skill: SkillInfo) {
  if (!project.value || store.assigning || pausedBusyKey.value || removeSkillBusy.value) return;
  removeSkillKey.value = skill.key;
}
async function confirmRemoveSkill() {
  const key = removeSkillKey.value;
  if (!project.value || !key || removeSkillBusy.value) return;
  const name = removeSkillTarget.value?.name || key;
  removeSkillBusy.value = true;
  try {
    store.config = await removeProjectSkill(project.value.id, key);
    removeSkillKey.value = "";
    await loadAll(true);
    await detectAgents();
    toast(`已从项目移除「${name}」，并清理了项目目录中本工具创建的链接与受管副本`, "success");
  } catch (e) { toast(String(e), "error"); }
  finally { removeSkillBusy.value = false; }
}

// ---------- 已有 Agent 目录检测 ----------
const directoryError = ref("");
const checkingDirectory = ref(false);
let directoryRequest = 0;
const candidates = ref<ProjectAgentCandidate[]>([]);
const detecting = ref(false);
let detectRequest = 0;
// 在「添加 Skill」抽屉里新增 Agent 后，项目 Agent 列表会先刷新；及时收起已登记的待添加提示。
watch(() => [project.value?.id, project.value?.agents.map(agent => agent.agent_id).join("|")], () => {
  const installed = new Set(project.value?.agents.map(agent => agent.agent_id) ?? []);
  candidates.value = candidates.value.filter(candidate => !installed.has(candidate.agent_id));
});
async function detectAgents() {
  const id = project.value?.id;
  const request = ++detectRequest;
  if (!id) { candidates.value = []; dirStates.value = []; return; }
  detecting.value = true;
  try {
    const [found, states] = await Promise.all([detectProjectAgents(id), projectAgentDirs(id)]);
    if (request !== detectRequest) return;
    // 保留全部检测结果：Agent 列表可能在本机发现完成前为空，按 store.agents 过滤会在启动时丢掉全部候选。
    candidates.value = found;
    dirStates.value = states;
  } catch { if (request === detectRequest) { candidates.value = []; dirStates.value = []; } }
  finally { if (request === detectRequest) detecting.value = false; }
}
async function checkDirectory() {
  const id = project.value?.id;
  const request = ++directoryRequest;
  directoryError.value = "";
  checkingDirectory.value = !!id;
  if (!id) { candidates.value = []; dirStates.value = []; return; }
  try {
    await checkProjectDirectory(id);
    if (request === directoryRequest) void detectAgents();
  } catch (e) { if (request === directoryRequest) { directoryError.value = String(e); candidates.value = []; dirStates.value = []; } }
  finally { if (request === directoryRequest) checkingDirectory.value = false; }
}
// 只在项目身份或路径真正变化时重查目录；配置刷新不应把已渲染的卡片卸载成加载态。
watch([() => project.value?.id, () => project.value?.path], checkDirectory, { immediate: true });
// 实时刷新（含项目目录指纹变更）会递增 revision；据此重新核对目录缺失与新发现目录，无需手动刷新。
watch(() => store.revision, () => {
  if (ui.page !== "workspaces" || !project.value || checkingDirectory.value || directoryError.value) return;
  void detectAgents();
});

// ---------- ① 选择项目 Agent：全部已启用的 Agent 以图标 + 名称列出，暗色的点一下加入本项目 ----------
interface ListedAgent {
  id: string;
  name: string;
  inProject: boolean;
  paused: boolean;
  manageable: boolean;
  skills: number;
  subdir: string;
  detected: boolean;
  missing: boolean;
}
const projectAgentMap = computed(() => new Map((project.value?.agents ?? []).map(pa => [pa.agent_id, pa])));
const candidateMap = computed(() => new Map(candidates.value.map(candidate => [candidate.agent_id, candidate])));
const listedAgents = computed<ListedAgent[]>(() => {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const agent of store.agents) { seen.add(agent.agent.id); ids.push(agent.agent.id); }
  for (const pa of project.value?.agents ?? []) if (!seen.has(pa.agent_id)) { seen.add(pa.agent_id); ids.push(pa.agent_id); }
  return ids.map(id => {
    const global = store.agents.find(agent => agent.agent.id === id);
    const pa = projectAgentMap.value.get(id);
    const candidate = candidateMap.value.get(id);
    return {
      id,
      name: global?.agent.name || agentName(id),
      inProject: !!pa,
      paused: !!pa?.paused,
      manageable: !!global,
      skills: pa?.enabled_skills.length ?? 0,
      subdir: pa ? projectAgentSubdir(id, pa.skills_subdir) : "",
      detected: !!candidate,
      missing: !!pa && isAgentDirMissing(pa),
    };
  });
});
const unmanagedCandidates = computed(() => candidates.value.filter(candidate => !manageableIds.value.has(candidate.agent_id)));
const addingAgentId = ref("");
const addError = ref("");
function clickListedAgent(agent: ListedAgent) {
  if (addingAgentId.value || store.assigning) return;
  if (agent.inProject) { openAgentManage(agent.id); return; }
  void addListedAgent(agent);
}
async function addListedAgent(agent: ListedAgent) {
  if (!project.value || !agent.manageable || addingAgentId.value || store.assigning) return;
  if (checkingDirectory.value || directoryError.value) return;
  addError.value = "";
  addingAgentId.value = agent.id;
  store.assigning = true;
  try {
    // 项目中已检测到该 Agent 的目录时沿用它，否则由后端补齐默认目录与部署方式。
    const candidate = candidateMap.value.get(agent.id);
    await saveProjectAgent(project.value.id, {
      agent_id: agent.id,
      skills_subdir: candidate?.skills_subdir || "",
      deploy_mode: "",
      enabled_skills: [],
      disabled_skills: [],
    } as ProjectAgent);
    await loadAll(true);
    await detectAgents();
    toast(`已把 ${agent.name} 加入本项目，现在可以在下方为它分配技能`, "success");
  } catch (e) {
    addError.value = String(e);
    toast(String(e), "error");
  } finally {
    addingAgentId.value = "";
    store.assigning = false;
  }
}

// ---------- 移除项目 Agent（二次确认，清理受管链接但保留磁盘文件） ----------
const removeTargetId = ref("");
const removeBusy = ref(false);
const removeTargetName = computed(() => removeTargetId.value ? agentName(removeTargetId.value) : "");
function askRemoveAgent(agentId: string) {
  if (!project.value || store.assigning) return;
  removeTargetId.value = agentId;
}
async function confirmRemoveAgent() {
  const id = removeTargetId.value;
  if (!project.value || !id || removeBusy.value) return;
  removeBusy.value = true;
  try {
    await removeProjectAgent(project.value.id, id);
    const manageWasOpen = selectedAgentId.value === id;
    if (manageWasOpen) { selectedAgentId.value = ""; manageOpener = null; }
    removeTargetId.value = "";
    await loadAll(true);
    await detectAgents();
    if (manageWasOpen) {
      await nextTick();
      document.querySelector<HTMLElement>(`.agent-tile[data-agent-id="${id}"] .agent-tile-main`)?.focus({ preventScroll: true });
    }
    toast("已从本项目移除该 Agent，并清理了项目 Agent 目录里本工具创建的链接、受管副本与空目录；项目里其它文件未删除", "success");
  } catch (e) { toast(String(e), "error"); }
  finally { removeBusy.value = false; }
}

// ---------- 单个 Agent 的设置（部署设置 / MCP / 停用 / 移除）；技能分配统一在「添加 Skill」抽屉里完成 ----------
const selectedAgentId = ref("");
const selectedProjectAgent = computed(() => project.value?.agents.find(a => a.agent_id === selectedAgentId.value));
const agentTab = ref<"settings" | "mcp">("settings");
watch(() => project.value?.id, () => { selectedAgentId.value = ""; });
watch(() => [project.value?.id, project.value?.agents.map(a => a.agent_id).join("|")], () => {
  if (selectedAgentId.value && !project.value?.agents.some(a => a.agent_id === selectedAgentId.value)) selectedAgentId.value = "";
});
watch(selectedAgentId, id => { agentTab.value = "settings"; if (id) void refreshProjectDiff(); });
watch(agentTab, tab => { if (tab === "settings" && selectedProjectAgent.value) void refreshProjectDiff(); });
let manageOpener: HTMLElement | null = null;
function openAgentManage(agentId: string) {
  if (store.assigning) return;
  const active = document.activeElement;
  manageOpener = active instanceof HTMLElement && active !== document.body ? active : null;
  selectedAgentId.value = agentId;
}
/** 关闭管理浮层即卸载，并把焦点还给打开它的 Agent 入口。 */
function closeAgentManage() {
  if (deployBusy.value) return;
  const had = !!selectedAgentId.value;
  selectedAgentId.value = "";
  const opener = manageOpener;
  manageOpener = null;
  if (!had) return;
  void nextTick(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
}
async function setMode(agentId: string, value: string) {
  if (!project.value || store.assigning) return;
  const pa = project.value.agents.find(a => a.agent_id === agentId);
  if (!pa) return;
  try {
    await saveProjectAgent(project.value.id, { ...pa, deploy_mode: value as "" | "junction" | "copy" });
    await loadAll(true);
    toast("部署方式已更新", "success");
  } catch (e) { toast(String(e), "error"); }
}
const selectedTargetPath = computed(() => project.value && selectedProjectAgent.value ? projectAgentTargetPath(project.value, selectedProjectAgent.value) : "");
const isManagedAgent = computed(() => store.agents.some(agent => agent.agent.id === selectedAgentId.value));
async function copyAgentPath() {
  if (!selectedTargetPath.value) return;
  try { await navigator.clipboard.writeText(selectedTargetPath.value); toast("项目技能目录已复制", "success"); }
  catch { toast("复制失败，请手动选择目录路径", "error"); }
}
async function openAgentFolder() {
  if (!selectedTargetPath.value) return;
  try { await revealPath(selectedTargetPath.value); } catch (e) { toast(String(e), "error"); }
}
function goAgentMcp() {
  if (!selectedAgentId.value || !isManagedAgent.value) return;
  const id = selectedAgentId.value;
  selectedAgentId.value = "";
  openSkillAllocation(id, "mcp");
}

// ---------- 项目 Agent 的部署差异与部署 ----------
const projectDiff = ref<DiffItem[]>([]);
const diffLoading = ref(false);
const deployBusy = ref(false);
const deployResult = ref<{ ok: boolean; summary: string } | null>(null);
const showDeployPreview = ref(false);
let diffRequest = 0;
const projectDiffSummary = computed(() => {
  const create = projectDiff.value.filter(item => item.kind === "to_create" || item.kind === "to_replace").length;
  const remove = projectDiff.value.filter(item => item.kind === "to_remove").length;
  const expand = projectDiff.value.filter(item => item.kind === "expand_parent_link").length;
  const conflicts = projectDiff.value.filter(item => item.kind === "conflict").length;
  const parts: string[] = [];
  if (create) parts.push(`新增 ${create}`);
  if (remove) parts.push(`移除 ${remove}`);
  if (expand) parts.push("迁移整目录链接");
  if (conflicts) parts.push(`冲突 ${conflicts}`);
  return parts.length ? parts.join(" · ") : "已同步";
});
async function refreshProjectDiff() {
  const projectId = project.value?.id;
  const agentId = selectedAgentId.value;
  const request = ++diffRequest;
  if (!projectId || !agentId || directoryError.value) { projectDiff.value = []; return; }
  diffLoading.value = true;
  try {
    const result = await computeProjectDiff(projectId, agentId);
    if (request === diffRequest) projectDiff.value = result;
  } catch { if (request === diffRequest) projectDiff.value = []; }
  finally { if (request === diffRequest) diffLoading.value = false; }
}
async function runProjectDeploy(dryRun: boolean) {
  if (!project.value || !selectedAgentId.value || deployBusy.value || store.assigning) return;
  deployBusy.value = true;
  deployResult.value = null;
  try {
    const result = await deployProject(project.value.id, selectedAgentId.value, dryRun);
    deployResult.value = { ok: result.ok, summary: result.summary };
    showDeployPreview.value = false;
  } catch (e) { toast(String(e), "error"); }
  finally {
    deployBusy.value = false;
    await loadAll(true);
    await refreshProjectDiff();
    await detectAgents();
  }
}

// ---------- 目录缺失后的恢复：重新部署重建目录并恢复技能，或从项目移除 ----------
const selectedAgentMissing = computed(() => !!selectedProjectAgent.value && isAgentDirMissing(selectedProjectAgent.value));
async function redeploySelectedAgent() {
  if (!project.value || !selectedAgentId.value || deployBusy.value || store.assigning) return;
  const agentId = selectedAgentId.value;
  deployBusy.value = true;
  try {
    const result = await deployProject(project.value.id, agentId, false);
    toast(result.summary, result.ok ? "success" : "error");
    await loadAll(true);
    await detectAgents();
    await refreshProjectDiff();
  } catch (e) { toast(String(e), "error"); }
  finally { deployBusy.value = false; }
}
/** 重新部署所有技能目录已缺失的已加入 Agent：只补齐受管链接 / 副本并重建缺失目录。 */
async function redeployMissingAgents() {
  if (!project.value || deployBusy.value || store.assigning || checkingDirectory.value || directoryError.value) return;
  const targets = missingProjectAgents.value.map(pa => pa.agent_id);
  if (!targets.length) return;
  deployBusy.value = true;
  let restored = 0;
  let firstError = "";
  try {
    for (const agentId of targets) {
      try {
        const result = await deployProject(project.value.id, agentId, false);
        if (result.ok) restored++;
        else firstError = result.summary;
      } catch (e) { firstError = String(e); }
    }
    await loadAll(true);
    await detectAgents();
    if (firstError) toast(`已恢复 ${restored} 个 Agent 目录；部分失败：${firstError}`, "error");
    else toast(`已重新部署并恢复 ${restored} 个 Agent 目录`, "success");
  } catch (e) { toast(String(e), "error"); }
  finally { deployBusy.value = false; }
}
function goAgents() { navigate("agents"); }
function goGlobal() { selectScope(""); navigate("skills"); }
function openProjectDialog() {
  ui.projectDialogId = "";
  ui.projectDialogOpen = true;
}
useEsc(() => {
  if (removeTargetId.value) { if (removeBusy.value) return false; removeTargetId.value = ""; return true; }
  if (removeSkillKey.value) { if (removeSkillBusy.value) return false; removeSkillKey.value = ""; return true; }
  if (showDeployPreview.value) { showDeployPreview.value = false; return true; }
  if (selectedAgentId.value) { closeAgentManage(); return true; }
  return false;
});
</script>

<template>
  <div class="workspaces">
    <div v-if="!project" class="project-empty">
      <div class="empty-art"><LayersIcon :size="52" /></div>
      <h2>为项目配置专属技能</h2>
      <p>把项目文件夹添加到左侧栏，选择要参与的 Agent，再一键分配技能；全局技能库保持干净。</p>
      <div class="empty-actions"><button class="btn primary" type="button" @click="openProjectDialog">＋ 新建项目</button><button class="btn" type="button" @click="goGlobal">逛逛全局技能库</button></div>
      <div class="empty-steps"><span><b>1</b> 新建或打开项目</span><i>→</i><span><b>2</b> 选择目标 Agent</span><i>→</i><span><b>3</b> 批量添加 Skill</span></div>
    </div>

    <template v-else>
      <!-- 项目信息与操作 -->
      <section class="project-bar" aria-label="项目信息和操作">
        <div class="project-bar-row">
          <div class="project-id">
            <h2 class="project-name" :title="project.name || displayPath(project.path)">{{ project.name || displayPath(project.path) }}</h2>
            <span class="project-count-badge">{{ project.agents.length }} 个 Agent</span>
            <button class="project-path" type="button" title="点击复制项目路径" :aria-label="`复制项目路径 ${displayPath(project.path)}`" @click="copyProjectPath">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 7V5h6l2 2h10v13H3V7Z" /></svg>
              <code>{{ displayPath(project.path) }}</code>
            </button>
          </div>
          <div class="project-bar-actions">
            <button class="icon-btn" type="button" title="复制路径" aria-label="复制项目路径" @click="copyProjectPath"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg></button>
            <button class="icon-btn" type="button" title="打开目录" aria-label="打开项目目录" @click="openProjectFolder"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></svg></button>
            <button class="icon-btn" type="button" title="项目设置" aria-label="项目设置" @click="ui.projectDialogId = project.id; ui.projectDialogOpen = true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg></button>
          </div>
        </div>
      </section>

      <div v-if="directoryError" class="project-directory-error" role="alert">
        <div class="error-icon">!</div>
        <div><b>项目文件夹暂时不可用</b><p>{{ directoryError }}</p><small>项目被移动或重命名后，在左侧栏点该项目旁的铅笔，重新选择文件夹即可继续，原有技能清单会保留。</small></div>
        <button class="btn primary" type="button" @click="ui.projectDialogId = project.id; ui.projectDialogOpen = true">重新定位文件夹</button>
        <button class="btn" type="button" :disabled="checkingDirectory" @click="checkDirectory">重新检查</button>
      </div>

      <!-- ① 选择项目 Agent：全部已启用的 Agent 都以图标 + 名称列出，暗色的点一下加入（点亮） -->
      <section ref="agentStepRef" class="step-card agent-step" aria-labelledby="step-agents-title">
        <header class="step-head">
          <span class="step-num" aria-hidden="true">1</span>
          <div class="step-copy">
            <h3 id="step-agents-title">选择项目 Agent</h3>
            <p>暗色的 Agent 点一下即可加入本项目（点亮）。已加入的 Agent 可随时停用（保留分配，可再启用）或移除；点名称可设置部署方式与 MCP，或单独为它分配技能。</p>
          </div>
          <div class="step-meta">
            <span class="step-count">已加入 <b>{{ project.agents.length }}</b> / {{ listedAgents.length }}</span>
            <button class="link-btn" type="button" @click="goAgents">管理全局 Agent</button>
          </div>
        </header>

        <div v-if="listedAgents.length" class="agent-tiles" role="list" aria-label="已启用的 Agent">
          <div v-for="agent in listedAgents" :key="agent.id" class="agent-tile" :class="{ 'in-project': agent.inProject, detected: agent.detected, missing: agent.missing, paused: agent.inProject && agent.paused, 'read-only': !agent.manageable }" role="listitem" :data-agent-id="agent.id">
            <button
              type="button"
              class="agent-tile-main"
              :disabled="addingAgentId === agent.id || (!agent.inProject && (!!addingAgentId || store.assigning || checkingDirectory || !!directoryError))"
              :aria-label="agent.inProject ? (agent.paused ? `管理 ${agent.name}（已停用，点击查看设置或启用）` : agent.missing ? `管理 ${agent.name}（已加入本项目，但项目内技能目录已被删除）` : `管理 ${agent.name}（已加入本项目）`) : `把 ${agent.name} 加入本项目`"
              :aria-pressed="agent.inProject"
              :title="agent.inProject ? (agent.paused ? `已停用 · ${agent.subdir} · ${agent.skills} 个技能（分配清单保留）；点击管理或启用` : agent.missing ? `技能目录缺失：项目内 ${agent.subdir} 已被删除，已分配的 ${agent.skills} 个技能暂未生效；点击管理并重新部署` : `已加入本项目 · ${agent.subdir} · ${agent.skills} 个技能；点击管理设置或分配技能`) : agent.detected ? `点击加入本项目（项目中已有 ${candidateMap.get(agent.id)?.dir_name} 目录）` : '点击加入本项目'"
              @click="clickListedAgent(agent)"
            >
              <span class="tile-icon"><AgentIcon :id="agent.id" :name="agent.name" :size="16" :muted="!agent.inProject || agent.paused" /></span>
              <span class="tile-name">{{ agent.name }}</span>
              <span v-if="agent.inProject && agent.paused" class="tile-paused-tag" aria-hidden="true">已停用</span>
              <span v-if="agent.missing" class="tile-missing" aria-hidden="true">!</span>
              <span v-if="addingAgentId === agent.id" class="tile-spinner" aria-hidden="true"></span>
            </button>
            <button
              v-if="agent.inProject"
              type="button"
              class="agent-tile-pause"
              :class="{ paused: agent.paused }"
              :disabled="store.assigning || !!agentPausedBusy || removeBusy || deployBusy || checkingDirectory || !!directoryError"
              :aria-label="agent.paused ? `启用 ${agent.name}` : `停用 ${agent.name}`"
              :aria-pressed="agent.paused"
              :title="agent.paused ? `启用 ${agent.name}：按分配清单重新部署到项目目录` : `停用 ${agent.name}：移出项目目录里的技能链接与受管副本（保留分配清单，可随时再启用）`"
              @click.stop="toggleAgentPaused(agent.id, !agent.paused)"
            >
              <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M12 3.5v8" /><path d="M6.7 6.9a8 8 0 1 0 10.6 0" /></svg>
            </button>
            <button v-if="agent.inProject" type="button" class="agent-tile-remove" :disabled="store.assigning || removeBusy || !!agentPausedBusy" :aria-label="`从本项目移除 ${agent.name}`" :title="`从本项目移除 ${agent.name}（一并清理项目目录里的受管技能与空目录）`" @click="askRemoveAgent(agent.id)">
              <svg viewBox="0 0 12 12" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m2 2 8 8m0-8-8 8" /></svg>
            </button>
          </div>
        </div>
        <div v-else class="agent-step-empty">
          <span>还没有在全局启用任何 Agent，所以这里暂时没有可选的 Agent。</span>
          <button class="btn" type="button" @click="goAgents">去 Agents 页发现并启用 →</button>
        </div>
        <p v-if="unmanagedCandidates.length && !directoryError" class="step-note">
          项目中还发现 {{ unmanagedCandidates.length }} 个未启用全局管理的 Agent 目录（{{ unmanagedCandidates.map(candidate => candidate.agent_name).join("、") }}）。
          <button class="link-btn" type="button" @click="goAgents">去 Agents 页启用 →</button>
        </p>
        <p v-if="addError" class="step-error" role="alert">{{ addError }}</p>
      </section>

      <!-- ② 为上面已加入的项目 Agent 分配技能 -->
      <section class="step-card skills-step" aria-labelledby="step-skills-title">
        <header class="step-head">
          <span class="step-num" aria-hidden="true">2</span>
          <div class="step-copy">
            <h3 id="step-skills-title">为项目 Agent 分配技能</h3>
            <p>点「添加 Skill」统一为多个或单个 Agent 分配技能；卡片开关可停用 / 恢复技能，「移除」会清理所有 Agent 目录。底部图标显示这个技能分配给了哪些 Agent。</p>
          </div>
          <div class="step-meta">
            <span class="step-count">已安装 <b>{{ installedTotal }}</b> 个技能</span>
            <button class="btn primary add-skill-btn" type="button" :disabled="store.assigning || checkingDirectory || !!directoryError || !project.agents.length" :title="!project.agents.length ? '请先在①中选择至少一个项目 Agent' : '选择一个或多个 Agent 并批量添加技能'" @click="openAddSkill">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>添加 Skill
            </button>
          </div>
        </header>

        <div class="skills-toolbar">
          <div class="segment-tabs" role="tablist" aria-label="按状态筛选项目技能">
            <button type="button" role="tab" :aria-selected="skillFilter === 'all'" :class="{ active: skillFilter === 'all' }" @click="skillFilter = 'all'">全部 <span>{{ installedTotal }}</span></button>
            <button type="button" role="tab" :aria-selected="skillFilter === 'enabled'" :class="{ active: skillFilter === 'enabled' }" @click="skillFilter = 'enabled'"><i class="status-dot on"></i>已启用 <span>{{ activeTotal }}</span></button>
            <button type="button" role="tab" :aria-selected="skillFilter === 'paused'" :class="{ active: skillFilter === 'paused' }" @click="skillFilter = 'paused'"><i class="status-dot off"></i>已停用 <span>{{ pausedTotal }}</span></button>
          </div>
          <label class="compact-search">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
            <input v-model="skillKeyword" type="search" placeholder="搜索已安装技能" aria-label="搜索项目已安装技能" />
          </label>
        </div>

        <div v-if="missingProjectAgents.length && !directoryError" class="missing-agents-alert" role="alert">
          <span class="missing-icon" aria-hidden="true">!</span>
          <p><b>{{ missingProjectAgents.length }} 个 Agent 的技能目录已被删除</b>（{{ missingProjectAgents.map(pa => agentName(pa.agent_id)).join("、") }}），对应的技能目前没有生效。重新部署会重建目录并恢复已分配的技能。</p>
          <button class="btn primary" type="button" :disabled="deployBusy || store.assigning || checkingDirectory || !!directoryError" @click="redeployMissingAgents">{{ deployBusy ? "正在恢复…" : "重新部署恢复" }}</button>
        </div>

        <div class="overview-area" aria-label="项目已安装技能">
          <div v-if="checkingDirectory" class="overview-loading"><span class="spinner"></span>正在检查项目与已安装技能…</div>
          <div v-else-if="!project.agents.length" class="overview-empty">
            <div class="empty-art small"><AgentIcon id="" name="Agent" :size="44" /></div>
            <h3>先选择这个项目的 Agent</h3>
            <p>在上方「① 选择项目 Agent」点亮至少一个 Agent（暗色的点一下即可加入），然后再回来为它们添加技能。</p>
            <button class="btn primary" type="button" :disabled="!listedAgents.length" @click="focusAgentStep">↑ 去选择 Agent</button>
          </div>
          <div v-else-if="!installedTotal" class="overview-empty">
            <div class="empty-art small"><LayersIcon :size="44" /></div>
            <h3>还没有为项目分配技能</h3>
            <p>点「添加 Skill」，在抽屉里确认要接收技能的 Agent，再一次性勾选多个技能并完成分配。</p>
            <button class="btn primary" type="button" :disabled="store.assigning || checkingDirectory || !!directoryError" @click="openAddSkill">＋ 添加 Skill</button>

            <p v-if="!project.agents.some(pa => manageableIds.has(pa.agent_id))" class="empty-note">项目里的 Agent 还没有启用全局配置。请先 <button class="link-btn" type="button" @click="goAgents">去 Agents 页启用 →</button></p>
          </div>
        <div v-else-if="!installedSkills.length" class="overview-empty compact">
          <h3>没有符合条件的已安装技能</h3>
          <p>{{ skillKeyword ? `没有找到包含「${skillKeyword}」的技能，试着换个关键词。` : skillFilter === 'paused' ? '当前没有停用的项目技能，所有已安装技能都在生效。' : '当前没有已启用的技能，可以在「已停用」里恢复暂停项。' }}</p>
          <button class="btn" type="button" @click="skillKeyword = ''; skillFilter = 'all'">清除筛选</button>
        </div>

        <div v-else class="installed-grid">
          <article v-for="skill in installedSkills" :key="skill.key" class="installed-card" :class="{ paused: activeCount(skill.key) === 0, missing: activeCount(skill.key) > 0 && missingAgentsForSkill(skill.key).length > 0, partial: activeCount(skill.key) > 0 && activeCount(skill.key) < enabledAgents(skill.key).length }">
            <header class="card-top">
              <button class="card-identity" type="button" :aria-label="`查看技能详情 ${skill.name}`" @click="detailSkill = skill">
                <span class="card-icon" :class="{ 'has-image': skillIcon(skill.path) }"><SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" /></span>
                <span class="card-heading"><b>{{ skill.name }}</b><small v-if="skill.category">{{ categoryLabel(skill.category) }}</small><small v-else>未分类</small></span>
              </button>
              <button type="button" class="pause-switch" :class="{ on: activeCount(skill.key) > 0, busy: pausedBusyKey === skill.key }" role="switch" :aria-checked="activeCount(skill.key) > 0" :aria-label="`${activeCount(skill.key) > 0 ? '停用' : '恢复'} ${skill.name}`" :title="allAssignedAgentsPaused(skill.key) ? '关联的 Agent 都已停用；启用 Agent 后技能会自动恢复' : activeCount(skill.key) > 0 ? `停用：从 ${activeCount(skill.key)} 个 Agent 目录移除这个技能（可随时恢复）` : `恢复：重新部署到 ${enabledAgents(skill.key).filter(pa => !pa.paused).length} 个 Agent 目录`" :disabled="allAssignedAgentsPaused(skill.key) || !!pausedBusyKey || store.assigning || checkingDirectory || !!directoryError || removeSkillBusy" @click="togglePause(skill)">
                <span class="switch-knob"></span>
              </button>
            </header>
            <button class="card-description" type="button" @click="detailSkill = skill">{{ skill.description || '暂无描述。点击查看完整技能说明。' }}</button>
            <div class="card-status-line">
              <span v-if="activeCount(skill.key) === 0" class="card-state paused" :title="allAssignedAgentsPaused(skill.key) ? '关联的 Agent 已停用，技能已从项目目录移除；启用 Agent 后会自动恢复' : '技能已从这些 Agent 的项目目录移除，打开开关即可恢复'"><i class="status-dot off"></i>{{ allAssignedAgentsPaused(skill.key) ? 'Agent 已停用' : '已停用' }} · 已从 {{ enabledAgents(skill.key).length }} 个 Agent 目录移除</span>
              <span v-else-if="missingAgentsForSkill(skill.key).length" class="card-state missing" :title="`${missingAgentsForSkill(skill.key).length} 个 Agent 的技能目录已被删除，技能暂未生效；点上方「重新部署恢复」重建目录`"><i class="status-dot warn"></i>目录缺失 · {{ effectiveCount(skill.key) }}/{{ activeCount(skill.key) }} 个生效</span>
              <span v-else-if="activeCount(skill.key) < enabledAgents(skill.key).length" class="card-state partial"><i class="status-dot on"></i>已启用 {{ activeCount(skill.key) }}/{{ enabledAgents(skill.key).length }} 个 Agent</span>
              <span v-else class="card-state on"><i class="status-dot on"></i>已启用 · {{ activeCount(skill.key) }} 个 Agent</span>
              <button class="card-detail-link" type="button" @click="detailSkill = skill">查看说明 <span>↗</span></button>
            </div>
            <footer class="card-agents">
              <ProjectSkillAgents :project="project" :skill-key="skill.key" :skill-name="skill.name" />
              <span class="card-foot-actions">
                <span class="card-agent-count">{{ enabledAgents(skill.key).length }} 个 Agent<template v-if="pausedAgentCount(skill.key)"> · {{ pausedAgentCount(skill.key) }} 个已停用</template></span>
                <button class="link-btn danger card-remove" type="button" :disabled="store.assigning || !!pausedBusyKey || removeSkillBusy || !!agentPausedBusy" :aria-label="`从项目移除技能 ${skill.name}`" :title="`从项目移除「${skill.name}」：取消所有 Agent 分配，并清理项目目录里本工具创建的受管副本与链接（中央仓库保留，可再次添加）`" @click="askRemoveSkill(skill)">移除</button>
              </span>
            </footer>
          </article>
        </div>
        </div>
      </section>
    </template>

    <!-- 添加 Skill：右侧抽屉从右向左滑入；顶部点亮目标 Agent（可点齿轮只给单个 Agent 分配），统一完成分配与取消分配 -->
    <ProjectAddSkillsSheet v-if="addSkillOpen && project" :project-id="project.id" :focus-agent-id="addSkillFocusAgent" :blocked="!!directoryError || checkingDirectory" :esc-blocked="showDeployPreview || !!removeSkillKey" @close="closeAddSkill" @applied="closeAddSkill()" />

    <!-- 单个 Agent 设置：部署设置 / MCP 入口 / 停用 / 移除；技能分配统一走上面的「添加 Skill」抽屉 -->
    <Teleport to="body">
      <div v-if="selectedProjectAgent" class="manage-layer" @click.self="closeAgentManage">
        <section class="manage-modal" role="dialog" aria-modal="true" :aria-label="`管理项目 Agent ${agentName(selectedAgentId)}`">
          <header class="manage-head">
            <div class="manage-title"><span class="manage-avatar"><AgentIcon :id="selectedAgentId" :name="agentName(selectedAgentId)" :size="30" :muted="!!selectedProjectAgent.paused" /></span><div><small>项目 Agent · {{ project?.name }}</small><b>{{ agentName(selectedAgentId) }}</b></div><span class="manage-count" :class="{ paused: selectedProjectAgent.paused }">{{ selectedProjectAgent.paused ? '已停用' : (selectedProjectAgent.disabled_skills?.length ?? 0) ? `${selectedProjectAgent.enabled_skills.length - selectedProjectAgent.disabled_skills.length} 启用 / ${selectedProjectAgent.disabled_skills.length} 停用` : `${selectedProjectAgent.enabled_skills.length} 项技能` }}</span></div>
            <div class="manage-head-actions">
              <button class="btn small manage-assign" type="button" :disabled="store.assigning || checkingDirectory || !!directoryError" title="只为这个 Agent 分配或取消技能（复用添加 Skill 抽屉）" @click="openAddSkillForAgent(selectedAgentId)">分配技能</button>
              <button v-if="!selectedProjectAgent.paused" class="btn small manage-pause" type="button" :disabled="store.assigning || !!agentPausedBusy || deployBusy || checkingDirectory || !!directoryError" title="停用：移出项目目录里的技能链接与受管副本，保留分配清单，可再启用" @click="toggleAgentPaused(selectedAgentId, true)">停用 Agent</button>
              <button class="link-btn danger" type="button" :disabled="store.assigning" @click="askRemoveAgent(selectedAgentId)">移除 Agent</button>
              <button class="sheet-close" type="button" aria-label="关闭" :disabled="deployBusy || !!agentPausedBusy" @click="closeAgentManage">×</button>
            </div>
          </header>
          <div class="resource-tabs" role="tablist" aria-label="项目 Agent 资源">
            <button type="button" role="tab" :aria-selected="agentTab === 'settings'" :class="{ active: agentTab === 'settings' }" @click="agentTab = 'settings'">部署设置</button>
            <button type="button" role="tab" :aria-selected="agentTab === 'mcp'" :class="{ active: agentTab === 'mcp' }" @click="agentTab = 'mcp'">MCP 入口</button>
          </div>
          <div class="manage-body">
            <div v-if="selectedProjectAgent.paused" class="manage-paused" role="status">
              <div>
                <b>此 Agent 已停用</b>
                <p>项目目录 <code>{{ selectedTargetPath }}</code> 里本工具创建的技能链接与受管副本已移出，分配清单仍保留；启用后会按清单重新部署。</p>
              </div>
              <button class="btn primary" type="button" :disabled="deployBusy || !!agentPausedBusy || store.assigning || checkingDirectory || !!directoryError" @click="toggleAgentPaused(selectedAgentId, false)">{{ agentPausedBusy === selectedAgentId ? "正在启用…" : "启用 Agent" }}</button>
            </div>
            <div v-else-if="selectedAgentMissing" class="manage-missing" role="alert">
              <div>
                <b>技能目录已不存在</b>
                <p>项目里的 <code>{{ selectedTargetPath }}</code> 已被手动删除，该 Agent 已分配的技能目前没有生效。重新部署会重建目录并恢复这些技能；也可以在右上角移除该 Agent。</p>
              </div>
              <button class="btn primary" type="button" :disabled="deployBusy || store.assigning || checkingDirectory || !!directoryError" @click="redeploySelectedAgent">{{ deployBusy ? "正在恢复…" : "重新部署恢复目录" }}</button>
            </div>
            <section v-if="agentTab === 'mcp'" class="agent-side-panel">
              <div class="side-copy"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v6M12 15v6M3 12h6M15 12h6" /><circle cx="12" cy="12" r="3" /></svg><b>MCP 服务跟随 Agent 的全局配置</b><p>MCP 写在 {{ agentName(selectedAgentId) }} 自己的配置文件里，对所有项目生效；这里不提供项目级 MCP，避免同一工具出现两套互相覆盖的配置。</p></div>
              <div><button v-if="isManagedAgent" class="btn primary" type="button" @click="goAgentMcp">前往 Agents 管理 MCP →</button><p v-else class="note">该 Agent 尚未启用全局管理。<button class="link-btn" type="button" @click="selectedAgentId = ''; goAgents()">去 Agents 页开启 →</button></p></div>
            </section>
            <section v-else class="agent-side-panel settings-panel">
              <div class="setting-row"><span class="setting-label">项目内技能目录</span><code class="setting-path" :title="selectedTargetPath">{{ selectedTargetPath }}</code><span class="setting-actions"><button class="link-btn" type="button" @click="copyAgentPath">复制路径</button><button class="link-btn" type="button" @click="openAgentFolder">打开目录 ↗</button></span></div>
              <label class="setting-row"><span class="setting-label">部署方式</span><select class="input pa-mode" :value="selectedProjectAgent.deploy_mode" aria-label="部署方式" :disabled="store.assigning || !!directoryError || checkingDirectory" @change="setMode(selectedAgentId, ($event.target as HTMLSelectElement).value)"><option value="">跟随全局默认</option><option value="junction">软连接</option><option value="copy">直接复制</option></select></label>
              <p class="note">Google 系 Agent（Gemini / Antigravity）通常不支持软连接，请选择「直接复制」。</p>
              <div class="diff-bar" :class="{ dirty: projectDiffSummary !== '已同步' }"><span class="diff-label">配置与磁盘的实际差异</span><b>{{ diffLoading ? "计算中…" : projectDiffSummary }}</b><button class="btn" type="button" :disabled="deployBusy || store.assigning || !!directoryError || checkingDirectory || selectedProjectAgent.paused" @click="showDeployPreview = true">预览并部署</button></div>
              <p v-if="deployResult" class="deploy-result" :class="deployResult.ok ? 'ok' : 'err'" role="status">{{ deployResult.summary }}</p>
            </section>
          </div>
        </section>
      </div>
    </Teleport>

    <DeployPreviewDialog
      class="deploy-preview-layer"
      :open="showDeployPreview"
      :title="`部署预览 · ${agentName(selectedAgentId)}`"
      :diff="projectDiff"
      :busy="deployBusy || store.assigning"
      :mode="(selectedProjectAgent?.deploy_mode || store.config?.default_deploy_mode) === 'copy' ? 'copy' : 'junction'"
      @close="showDeployPreview = false"
      @dry-run="runProjectDeploy(true)"
      @deploy="runProjectDeploy(false)"
    />

    <SkillReadOnlyDrawer :skill="detailSkill" :context="project?.name || project?.path" @close="detailSkill = null" />

    <ConfirmDialog
      :open="!!removeTargetId"
      title="移除项目 Agent"
      :message="`将从「${project?.name || ''}」中移除 ${removeTargetName}，取消其项目技能分配，并移除项目内 .claude / .codebuddy 等目录里本工具创建的受管副本与链接（空目录一并清理）；项目里其它已有文件不会删除。`"
      confirm-text="移除 Agent"
      danger
      :busy="removeBusy || store.assigning"
      :z-index="1700"
      @confirm="confirmRemoveAgent()"
      @cancel="removeTargetId = ''"
    />

    <ConfirmDialog
      :open="!!removeSkillKey"
      title="移除项目技能"
      :message="`将从「${project?.name || ''}」中移除「${removeSkillTarget?.name || removeSkillKey}」，取消 ${removeSkillAgents.length} 个 Agent 的分配，并移除项目内 .claude / .codebuddy 等目录里本工具创建的受管副本与链接（空目录一并清理）；中央仓库里的技能仍会保留，可随时再次添加。`"
      confirm-text="移除技能"
      danger
      :busy="removeSkillBusy || store.assigning"
      :z-index="1700"
      @confirm="confirmRemoveSkill()"
      @cancel="removeSkillKey = ''"
    />
  </div>
</template>

<style scoped>
.workspaces { display:flex; flex-direction:column; gap:16px; max-width:1240px; margin:0 auto; }
.workspace-toolbar { display:flex; justify-content:space-between; align-items:flex-end; }
.workspace-toolbar h1 { margin:0 0 3px; font-size:22px; font-weight:650; letter-spacing:-.3px; }
.workspace-toolbar p { margin:0; font-size:12px; color:var(--muted); }
.btn.small { display:inline-flex; align-items:center; gap:5px; height:29px; padding:0 10px; font-size:11px; }

.project-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:9px; min-height:460px; padding:34px 24px; border:1px solid var(--border-soft); border-radius:14px; background:radial-gradient(ellipse at top,color-mix(in srgb,var(--accent) 8%,transparent),transparent 62%),var(--panel); text-align:center; }
.empty-art { display:grid; place-items:center; width:88px; height:88px; margin-bottom:4px; border:1px solid color-mix(in srgb,var(--accent) 22%,var(--border)); border-radius:24px; background:linear-gradient(145deg,var(--accent-soft),var(--panel)); color:var(--accent); box-shadow:0 12px 30px color-mix(in srgb,var(--accent) 12%,transparent); }
.empty-art.small { width:76px; height:76px; border-radius:20px; }
.project-empty h2 { margin:3px 0 0; font-size:19px; font-weight:650; }
.project-empty > p { margin:0; max-width:450px; color:var(--muted); font-size:13px; line-height:1.7; }
.empty-actions { display:flex; gap:8px; margin-top:10px; }
.empty-steps { display:flex; align-items:center; gap:10px; margin-top:22px; padding:9px 14px; border:1px solid var(--border-soft); border-radius:10px; background:var(--bg-soft); color:var(--muted); font-size:11px; }
.empty-steps span { display:flex; align-items:center; gap:5px; }
.empty-steps b { display:grid; place-items:center; width:17px; height:17px; border-radius:50%; background:var(--accent-soft); color:var(--accent-deep); font:600 10px/1 "Consolas",monospace; }
.empty-steps i { color:var(--faint); font-style:normal; }

/* 顶部项目信息栏 */
.project-bar { display:flex; flex-direction:column; gap:10px; padding:12px 16px 11px; border:1px solid var(--border-soft); border-radius:12px; background:linear-gradient(118deg,var(--panel) 0%,color-mix(in srgb,var(--accent) 5%,var(--panel)) 100%); box-shadow:0 1px 2px rgba(15,23,42,.03); }
.project-bar-row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 14px; min-width:0; }
.project-id { display:flex; align-items:center; flex-wrap:wrap; gap:6px 9px; min-width:0; flex:1; }
.project-name { margin:0; font-size:16px; font-weight:650; letter-spacing:-.15px; line-height:1.35; overflow-wrap:anywhere; }
.project-count-badge { flex-shrink:0; padding:2px 8px; border:1px solid color-mix(in srgb,var(--accent) 20%,transparent); border-radius:20px; background:var(--accent-soft); color:var(--accent-deep); font-size:10.5px; font-weight:550; white-space:nowrap; }
.project-path { display:inline-flex; align-items:center; gap:5px; min-width:0; max-width:100%; padding:2px 6px; margin-left:-2px; border:1px solid transparent; border-radius:6px; background:transparent; color:var(--faint); cursor:pointer; transition:.15s; }
.project-path:hover { color:var(--accent-deep); background:var(--panel); border-color:var(--border-soft); }
.project-path svg { flex-shrink:0; }
.project-path code { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font:10.5px/1.6 "Consolas","Microsoft YaHei UI",monospace; color:inherit; }
.project-bar-actions { display:flex; align-items:center; gap:2px; flex-shrink:0; }
.icon-btn { display:grid; place-items:center; width:30px; height:30px; padding:0; border:1px solid transparent; border-radius:7px; background:transparent; color:var(--muted); cursor:pointer; transition:.15s; }
.icon-btn:hover { color:var(--accent-deep); background:var(--panel); border-color:var(--border-soft); }

.project-directory-error { display:flex; align-items:center; gap:12px; padding:13px 16px; border:1px solid rgba(220,38,38,.25); border-radius:10px; background:rgba(254,242,242,.72); color:#991b1b; }
.error-icon { display:grid; place-items:center; flex:0 0 26px; width:26px; height:26px; border-radius:50%; background:rgba(220,38,38,.12); font:700 14px/1 Georgia,serif; }
.project-directory-error > div:nth-child(2) { flex:1; min-width:0; }
.project-directory-error b { font-size:12.5px; }
.project-directory-error p { margin:2px 0; font-size:11.5px; line-height:1.55; overflow-wrap:anywhere; }
.project-directory-error small { font-size:11px; opacity:.8; line-height:1.5; }
/* 两步式工作区：① 选择项目 Agent，② 分配技能 */
.step-card { display:flex; flex-direction:column; gap:12px; min-width:0; padding:14px 16px 16px; border:1px solid var(--border-soft); border-radius:12px; background:var(--panel); box-shadow:0 1px 2px rgba(15,23,42,.02); }
.step-head { display:flex; align-items:flex-start; gap:10px; flex-wrap:wrap; min-width:0; }
.step-num { display:grid; place-items:center; flex:0 0 24px; width:24px; height:24px; border:1px solid color-mix(in srgb,var(--accent) 26%,transparent); border-radius:50%; background:var(--accent-soft); color:var(--accent-deep); font:700 11px/1 "Consolas",monospace; }
.step-copy { flex:1; min-width:200px; }
.step-copy h3 { margin:1px 0 0; color:var(--text); font-size:14px; font-weight:650; letter-spacing:-.1px; line-height:1.4; }
.step-copy p { margin:3px 0 0; color:var(--muted); font-size:11.5px; line-height:1.65; }
.step-meta { display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px; flex-shrink:0; margin-left:auto; }
.step-count { color:var(--muted); font-size:11px; white-space:nowrap; }
.step-count b { color:var(--accent-deep); font-weight:650; }
.step-note { margin:0; color:var(--faint); font-size:11px; line-height:1.6; }
.step-error { margin:0; color:#b91c1c; font-size:11px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }

.agent-tiles { display:flex; flex-wrap:wrap; gap:6px; }
.agent-tile { display:inline-flex; align-items:center; min-width:0; border:1px dashed var(--border); border-radius:7px; background:color-mix(in srgb,var(--bg-soft) 72%,var(--panel)); opacity:.66; transition:opacity .15s; }
.agent-tile.in-project { border-style:solid; border-color:color-mix(in srgb,var(--accent) 36%,var(--border)); background:color-mix(in srgb,var(--accent) 8%,var(--panel)); opacity:1; box-shadow:0 1px 2px color-mix(in srgb,var(--accent) 10%,transparent); }
.agent-tile.detected:not(.in-project) { border-color:color-mix(in srgb,var(--accent) 36%,var(--border)); }
.agent-tile.in-project.missing { border-style:dashed; border-color:rgba(217,119,6,.55); background:color-mix(in srgb,#f59e0b 9%,var(--panel)); box-shadow:none; }
.agent-tile.in-project.paused { border-style:dashed; border-color:var(--border); background:color-mix(in srgb,var(--bg-soft) 78%,var(--panel)); box-shadow:none; opacity:.86; }
.agent-tile.in-project.paused .tile-icon { filter:grayscale(1); opacity:.55; }
.agent-tile.in-project.paused .tile-name { color:var(--muted); }
.tile-paused-tag { flex-shrink:0; padding:1px 4px; border:1px solid var(--border-soft); border-radius:4px; background:var(--panel); color:var(--muted); font-size:9px; line-height:1.4; white-space:nowrap; }
.tile-missing { display:grid; place-items:center; flex:0 0 13px; width:13px; height:13px; border-radius:50%; background:#f59e0b; color:#fff; font:700 9px/1 "Consolas",monospace; }
.agent-tile-main { display:inline-flex; align-items:center; gap:5px; height:27px; padding:0 7px 0 6px; border:0; border-radius:7px; background:transparent; color:inherit; cursor:pointer; }
.agent-tile-main:disabled { opacity:.55; cursor:default; }
.agent-tile:not(.in-project) .tile-icon { filter:grayscale(1); opacity:.6; }
.tile-icon { display:grid; place-items:center; flex:0 0 16px; width:16px; height:16px; overflow:hidden; }
.tile-name { max-width:150px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text); font-size:11px; font-weight:550; line-height:1; }
.agent-tile:not(.in-project) .tile-name { color:var(--muted); }
.tile-spinner { flex:0 0 10px; width:10px; height:10px; border:1.5px solid color-mix(in srgb,var(--accent) 30%,transparent); border-top-color:var(--accent); border-radius:50%; animation:spin .8s linear infinite; }
.agent-tile-remove { display:grid; place-items:center; flex:0 0 16px; width:16px; height:16px; margin-right:4px; padding:0; border:0; border-radius:4px; background:transparent; color:var(--faint); opacity:0; cursor:pointer; transition:opacity .15s,color .15s,background-color .15s; }
.agent-tile.in-project .agent-tile-remove { opacity:.5; }
.agent-tile:hover .agent-tile-remove, .agent-tile:focus-within .agent-tile-remove { opacity:.85; }
.agent-tile-remove:hover:not(:disabled) { opacity:1; color:#b91c1c; background:rgba(220,38,38,.09); }
.agent-tile-remove:disabled { opacity:.3; cursor:default; }
.agent-tile-pause { display:grid; place-items:center; flex:0 0 18px; width:18px; height:18px; margin-left:2px; padding:0; border:0; border-radius:4px; background:transparent; color:var(--muted); opacity:.62; cursor:pointer; transition:opacity .15s,color .15s,background-color .15s; }
.agent-tile:hover .agent-tile-pause, .agent-tile:focus-within .agent-tile-pause { opacity:.9; }
.agent-tile-pause:hover:not(:disabled) { opacity:1; color:var(--accent-deep); background:color-mix(in srgb,var(--accent) 12%,transparent); }
.agent-tile-pause.paused { color:var(--accent-deep); background:var(--accent-soft); opacity:1; }
.agent-tile-pause:disabled { opacity:.3; cursor:default; }
.agent-step-empty { display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px; padding:12px 14px; border:1px dashed var(--border); border-radius:10px; background:var(--bg-soft); color:var(--muted); font-size:11.5px; line-height:1.6; }
.agent-step-empty .btn { height:29px; padding:0 11px; font-size:11px; }

.skills-toolbar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 12px; }
.overview-area { display:flex; flex-direction:column; gap:12px; }
.segment-tabs { display:inline-flex; padding:3px; border:1px solid var(--border-soft); border-radius:9px; background:var(--bg-soft); gap:2px; }
.segment-tabs button { display:inline-flex; align-items:center; gap:5px; height:29px; padding:0 11px; border:1px solid transparent; border-radius:6px; background:transparent; color:var(--muted); font-size:11.5px; font-weight:500; cursor:pointer; white-space:nowrap; transition:.15s; }
.segment-tabs button:hover { color:var(--text); background:color-mix(in srgb,var(--panel) 65%,transparent); }
.segment-tabs button.active { color:var(--accent-deep); background:var(--panel); border-color:var(--border-soft); box-shadow:0 1px 3px rgba(15,23,42,.08); font-weight:600; }
.segment-tabs button span { padding:1px 5px; border-radius:6px; background:color-mix(in srgb,currentColor 8%,transparent); font:10px/1.5 "Consolas",monospace; }
.status-dot { display:inline-block; flex:0 0 6px; width:6px; height:6px; border-radius:50%; }
.status-dot.on { background:#22c55e; box-shadow:0 0 0 2px rgba(34,197,94,.12); } .status-dot.off { background:#94a3b8; } .status-dot.warn { background:#f59e0b; box-shadow:0 0 0 2px rgba(245,158,11,.14); }
.missing-agents-alert { display:flex; align-items:center; gap:10px; padding:10px 12px; border:1px solid rgba(217,119,6,.36); border-radius:9px; background:rgba(254,243,199,.42); color:#92400e; }
.missing-icon { display:grid; place-items:center; flex:0 0 22px; width:22px; height:22px; border-radius:50%; background:rgba(217,119,6,.18); font:700 12px/1 Georgia,serif; }
.missing-agents-alert p { flex:1; min-width:0; margin:0; font-size:11.5px; line-height:1.6; overflow-wrap:anywhere; }
.missing-agents-alert b { font-weight:650; }
.missing-agents-alert .btn { flex-shrink:0; height:29px; padding:0 11px; font-size:11px; }
.compact-search { display:flex; align-items:center; gap:6px; width:210px; height:34px; padding:0 10px; border:1px solid var(--border); border-radius:8px; background:var(--panel); color:var(--faint); transition:.15s; }
.compact-search:focus-within { border-color:var(--accent); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 12%,transparent); }
.compact-search input { flex:1; min-width:0; border:0; background:transparent; outline:0; color:var(--text); font-family:inherit; font-size:11.5px; line-height:1.5; } .compact-search input::placeholder { color:var(--faint); }
.add-skill-btn { display:inline-flex; align-items:center; gap:5px; height:34px; padding:0 14px; font-size:12px; font-weight:550; box-shadow:0 2px 6px color-mix(in srgb,var(--accent) 22%,transparent); }

.overview-loading { display:flex; align-items:center; justify-content:center; gap:9px; min-height:180px; border:1px solid var(--border-soft); border-radius:12px; background:var(--panel); color:var(--muted); font-size:12px; }
.spinner { width:14px; height:14px; border:2px solid var(--border); border-top-color:var(--accent); border-radius:50%; animation:spin .8s linear infinite; }
@keyframes spin { to { transform:rotate(360deg); } }
.overview-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:7px; min-height:260px; padding:28px 20px; border:1px solid var(--border-soft); border-radius:12px; background:var(--panel); text-align:center; }
.overview-empty.compact { min-height:180px; }
.overview-empty h3 { margin:3px 0 0; font-size:15px; font-weight:600; }
.overview-empty p { margin:0; max-width:420px; color:var(--muted); font-size:12px; line-height:1.65; }
.overview-empty .btn { margin-top:6px; }
.empty-note { font-size:11px !important; color:var(--faint) !important; }

.installed-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(278px,1fr)); gap:11px; align-items:stretch; }
.installed-card { display:flex; flex-direction:column; min-width:0; padding:13px 14px 11px; border:1px solid var(--border-soft); border-radius:11px; background:var(--panel); box-shadow:0 1px 2px rgba(15,23,42,.02); content-visibility:auto; contain-intrinsic-size:auto 176px; }
.installed-card.paused { border-style:dashed; border-color:var(--border); background:color-mix(in srgb,var(--bg-soft) 78%,var(--panel)); box-shadow:none; }
.installed-card.missing { border-color:rgba(217,119,6,.42); box-shadow:0 0 0 1px rgba(217,119,6,.06); }
.installed-card.paused .card-icon { filter:grayscale(1); opacity:.5; }
.installed-card.paused .card-heading b { color:var(--muted); }
.installed-card.paused .card-description { opacity:.62; }
.card-top { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.card-identity { display:flex; align-items:center; gap:10px; flex:1; min-width:0; padding:0; border:0; background:transparent; text-align:left; cursor:pointer; }
.card-icon { display:grid; place-items:center; flex:0 0 40px; width:40px; height:40px; border:1px solid var(--border-soft); border-radius:10px; background:var(--bg-soft); overflow:hidden; }
.card-icon.has-image { border-color:transparent; background:transparent; } .card-icon :deep(> *) { width:100%; height:100%; }
.card-heading { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1; }
.card-heading b { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text); font-size:13px; font-weight:620; line-height:1.35; }
.card-heading small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--faint); font-size:10px; line-height:1.4; }
.pause-switch { position:relative; flex:0 0 30px; width:30px; height:17px; margin-top:2px; padding:0; border:0; border-radius:10px; background:var(--border); cursor:pointer; transition:background-color .16s; }
.pause-switch:not(:disabled):hover { filter:brightness(.96); }
.switch-knob { position:absolute; top:2px; left:2px; width:13px; height:13px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(15,23,42,.25); transition:transform .16s ease; }
.pause-switch.on { background:#22a85b; } .pause-switch.on .switch-knob { transform:translateX(13px); }
.pause-switch.busy { opacity:.55; } .pause-switch:disabled { cursor:default; opacity:.55; }
.card-description { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; margin:10px 0 0; padding:0; border:0; background:transparent; text-align:left; color:var(--muted); font-family:inherit; font-size:11.5px; line-height:1.65; cursor:pointer; min-height:34px; }
.card-status-line { display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:9px; }
.card-state { display:inline-flex; align-items:center; gap:5px; font-size:10.5px; font-weight:500; line-height:1.5; }
.card-state.on { color:#15803d; } .card-state.partial { color:#a16207; } .card-state.paused { color:#64748b; } .card-state.missing { color:#b45309; }
.card-detail-link { padding:0; border:0; background:transparent; color:var(--faint); font-size:10.5px; cursor:pointer; white-space:nowrap; } .card-detail-link:hover { color:var(--accent-deep); } .card-detail-link span { font-size:11px; }
.link-btn { padding:0; border:0; background:transparent; color:var(--accent-deep); font-size:11px; cursor:pointer; }
.link-btn:hover:not(:disabled) { text-decoration:underline; }
.link-btn:disabled { opacity:.5; cursor:default; }
.link-btn.quiet { color:var(--muted); }
.link-btn.danger { color:#b91c1c; }
.card-agents { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:9px; padding-top:9px; border-top:1px solid var(--border-soft); min-width:0; }
.card-foot-actions { display:inline-flex; align-items:center; gap:8px; flex-shrink:0; }
.card-agent-count { color:var(--faint); font-size:10px; white-space:nowrap; }
.card-remove { font-size:10px; white-space:nowrap; }
.card-remove:hover:not(:disabled) { text-decoration:underline; }
.card-remove:disabled { opacity:.45; cursor:default; }

/* 单个 Agent 管理浮层 */
.manage-layer { position:fixed; inset:0; z-index:1400; display:flex; align-items:center; justify-content:center; padding:28px 34px; background:rgba(15,23,42,.28); backdrop-filter:blur(2px); }
.deploy-preview-layer { z-index:1500; }
.manage-modal { display:flex; flex-direction:column; width:min(880px,100%); max-height:calc(100vh - 56px); border:1px solid var(--border); border-radius:13px; background:var(--panel); box-shadow:0 24px 65px rgba(15,23,42,.24); overflow:hidden; animation:manageIn .18s ease; }
@keyframes manageIn { from { opacity:.4; transform:translateY(8px) scale(.985); } }
.manage-head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 18px; border-bottom:1px solid var(--border-soft); background:linear-gradient(180deg,var(--panel),var(--bg-soft)); }
.manage-title { display:flex; align-items:center; gap:10px; min-width:0; }
.manage-avatar { display:grid; place-items:center; width:34px; height:34px; border-radius:9px; overflow:hidden; }
.manage-title div { display:flex; flex-direction:column; gap:1px; min-width:0; } .manage-title small { color:var(--faint); font-size:10px; } .manage-title b { font-size:13px; font-weight:620; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.manage-count { padding:2px 8px; border-radius:6px; background:var(--accent-soft); color:var(--accent-deep); font-size:10px; white-space:nowrap; }
.manage-count.paused { background:var(--bg-soft); border:1px solid var(--border-soft); color:var(--muted); }
.manage-head-actions { display:flex; align-items:center; gap:8px; flex-shrink:0; }
.manage-head-actions .btn.small { height:28px; padding:0 9px; font-size:11px; white-space:nowrap; }
.manage-head-actions .link-btn { white-space:nowrap; }
.sheet-close { display:grid; place-items:center; width:28px; height:28px; border:1px solid transparent; border-radius:7px; background:transparent; color:var(--muted); font-size:21px; line-height:1; cursor:pointer; } .sheet-close:hover:not(:disabled) { background:var(--panel-hover); border-color:var(--border); color:var(--text); }
.resource-tabs { display:flex; gap:22px; padding:0 20px; border-bottom:1px solid var(--border-soft); background:var(--panel); }
.resource-tabs button { position:relative; padding:11px 1px 10px; border:0; background:transparent; color:var(--muted); font-size:12px; cursor:pointer; } .resource-tabs button:hover { color:var(--text); } .resource-tabs button.active { color:var(--accent-deep); font-weight:600; } .resource-tabs button.active::after { content:""; position:absolute; left:0; right:0; bottom:-1px; height:2px; border-radius:2px 2px 0 0; background:var(--accent); }
.manage-body { flex:1; min-height:0; overflow-y:auto; padding:16px 18px 18px; background:var(--panel); }
.manage-missing { display:flex; align-items:center; gap:12px; margin-bottom:12px; padding:11px 12px; border:1px solid rgba(217,119,6,.36); border-radius:9px; background:rgba(254,243,199,.35); color:#92400e; }
.manage-paused { display:flex; align-items:center; gap:12px; margin-bottom:12px; padding:11px 12px; border:1px dashed var(--border); border-radius:9px; background:var(--bg-soft); color:var(--muted); }
.manage-paused > div { flex:1; min-width:0; }
.manage-paused b { color:var(--text); font-size:12px; }
.manage-paused p { margin:3px 0 0; font-size:11.5px; line-height:1.6; }
.manage-paused code { padding:1px 4px; border-radius:4px; background:var(--panel); border:1px solid var(--border-soft); color:var(--text); font:10.5px/1.5 "Consolas",monospace; overflow-wrap:anywhere; }
.manage-paused .btn { flex-shrink:0; height:30px; padding:0 12px; font-size:11px; }
.manage-missing > div, .manage-paused > div { flex:1; min-width:0; }
.manage-missing b { font-size:12px; }
.manage-missing p { margin:3px 0 0; font-size:11.5px; line-height:1.6; }
.manage-missing code { padding:1px 4px; border-radius:4px; background:rgba(217,119,6,.12); font:10.5px/1.5 "Consolas",monospace; overflow-wrap:anywhere; }
.manage-missing .btn { flex-shrink:0; height:30px; padding:0 12px; font-size:11px; }
.agent-side-panel { display:flex; flex-direction:column; align-items:flex-start; gap:15px; padding:8px 4px; }
.agent-side-panel.settings-panel { align-items:stretch; gap:12px; }
.side-copy { display:flex; flex-direction:column; align-items:flex-start; gap:5px; } .side-copy svg { color:var(--accent); margin-bottom:3px; } .side-copy b { font-size:13px; } .side-copy p { margin:0; max-width:620px; color:var(--muted); font-size:12px; line-height:1.7; }
.setting-row { display:flex; align-items:center; flex-wrap:wrap; gap:9px; } .setting-label { flex:0 0 108px; color:var(--muted); font-size:11.5px; } .setting-path { flex:1; min-width:0; padding:7px 9px; border:1px solid var(--border-soft); border-radius:6px; background:var(--bg-soft); color:var(--text); font:10.5px/1.5 "Consolas",monospace; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .setting-actions { display:flex; gap:9px; } .pa-mode { width:190px; height:32px; font-size:11.5px; }
.note { margin:0; color:var(--faint); font-size:11px; line-height:1.6; }
.diff-bar { display:flex; align-items:center; gap:10px; padding:11px 12px; border:1px solid var(--border-soft); border-radius:9px; background:var(--bg-soft); } .diff-bar.dirty { border-color:color-mix(in srgb,var(--accent) 30%,var(--border)); background:color-mix(in srgb,var(--accent) 5%,var(--panel)); } .diff-label { color:var(--muted); font-size:11px; } .diff-bar b { flex:1; color:var(--text); font-size:11.5px; font-weight:600; } .diff-bar .btn { height:29px; padding:0 11px; font-size:11px; }
.deploy-result { margin:0; padding:8px 10px; border-radius:6px; font-size:11px; line-height:1.6; } .deploy-result.ok { background:rgba(34,197,94,.09); color:#15803d; } .deploy-result.err { background:rgba(220,38,38,.08); color:#b91c1c; }

@media (max-width:820px) {
  .compact-search { width:100%; }
  .skills-toolbar .compact-search { flex:1; width:auto; min-width:140px; }
  .installed-grid { grid-template-columns:repeat(auto-fill,minmax(245px,1fr)); }
}
@media (max-width:600px) {
  .step-card { padding:12px 12px 14px; }
  .step-meta { width:100%; margin-left:34px; justify-content:space-between; }
  .segment-tabs { width:100%; justify-content:space-between; } .segment-tabs button { flex:1; justify-content:center; }
  .skills-toolbar { flex-direction:column; align-items:stretch; }
  .installed-grid { grid-template-columns:1fr; }
  .manage-layer { padding:10px; } .manage-modal { max-height:calc(100vh - 20px); }
  .setting-label { flex-basis:100%; }
}
</style>
