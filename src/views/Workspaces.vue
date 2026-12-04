<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { activeProject, loadAll, navigate, openSkillAllocation, selectScope, store, toast, ui } from "../store";
import { applyProjectAssignments, removeProject, saveProject, saveProjectAgent, removeProjectAgent, revealPath, pickFolder } from "../api/tauri";
import { useEsc } from "../composables/useEsc";
import { inSkillCategory } from "../utils/skillCategories";
import { agentDisplayStatus } from "../utils/agentStatus";
import type { DeployResult, Project, SkillAssignment } from "../types";
import AgentIcon from "../components/AgentIcon.vue";
import ProjectSkillDrawer from "../components/ProjectSkillDrawer.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

const projects = computed<Project[]>(() => store.config?.projects ?? []);
const project = computed(() => activeProject.value);
// 工作区不提供全局编辑；进入时恢复上次项目，失效时选中第一个有效项目。
watch([() => projects.value.map(p => p.id).join("|"), () => ui.page, () => ui.projectId, () => ui.scope], () => {
  if (ui.page !== "workspaces") return;
  const selected = projects.value.find(p => p.id === ui.projectId) ?? projects.value[0];
  if (selected && (ui.scope !== "project" || ui.projectId !== selected.id)) selectScope(selected.id);
  else if (!selected && ui.projectId) selectScope("");
}, { immediate: true });

function displayPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}
async function openProjectFolder() {
  if (!project.value) return;
  try { await revealPath(project.value.path); } catch (e) { toast(String(e), "error"); }
}
async function copyProjectPath() {
  if (!project.value) return;
  try { await navigator.clipboard.writeText(displayPath(project.value.path)); toast("项目路径已复制", "success"); }
  catch { toast("复制失败，请手动选择项目路径", "error"); }
}

// ---------- 添加项目 ----------
const addOpen = ref(false);
const addName = ref("");
const addPath = ref("");
const savingProject = ref(false);
const pickingFolder = ref(false);
const folderButton = ref<HTMLButtonElement | null>(null);
const projectFormBusy = computed(() => savingProject.value || pickingFolder.value);
function openAdd() {
  if (projectFormBusy.value) return;
  addName.value = "";
  addPath.value = "";
  addOpen.value = true;
}
async function chooseProjectFolder() {
  if (projectFormBusy.value) return;
  pickingFolder.value = true;
  try {
    const path = await pickFolder();
    if (path) addPath.value = displayPath(path);
  } catch (e) { toast(String(e), "error"); }
  finally {
    pickingFolder.value = false;
    void nextTick(() => folderButton.value?.focus());
  }
}
async function createProject() {
  if (projectFormBusy.value) return;
  const path = addPath.value.trim();
  if (!path) { toast("请填写项目文件夹路径", "error"); return; }
  savingProject.value = true;
  try {
    const before = new Set(projects.value.map(p => p.id));
    store.config = await saveProject({ id: "", name: addName.value.trim(), path, agents: [] });
    const created = (store.config?.projects ?? []).find(p => !before.has(p.id));
    if (created) selectScope(created.id);
    addOpen.value = false;
    toast("项目已添加", "success");
  } catch (e) { toast(String(e), "error"); }
  finally { savingProject.value = false; }
}

// ---------- 移除项目 ----------
const removing = ref<Project | null>(null);
const removeBusy = ref(false);
async function confirmRemove() {
  if (!removing.value || removeBusy.value || store.assigning) return;
  removeBusy.value = true;
  try {
    store.config = await removeProject(removing.value.id);
    if (ui.projectId === removing.value.id) selectScope("");
    removing.value = null;
    toast("项目已移除，已清理本工具创建的项目链接", "success");
  } catch (e) { toast(String(e), "error"); }
  finally { removeBusy.value = false; }
}

// ---------- 项目 Agent ----------
const newAgentId = ref("");
const newSubdir = ref("");
const newMode = ref<"" | "junction" | "copy">("");
const agentSaving = ref(false);
const agentAddOpen = ref(false);
const available = computed(() => store.agents.filter(a => !(project.value?.agents ?? []).some(pa => pa.agent_id === a.agent.id)));
const showAgentForm = computed(() => !project.value?.agents.length || agentAddOpen.value);
watch(() => ui.projectId, () => {
  agentAddOpen.value = false;
  newAgentId.value = "";
  newSubdir.value = "";
  newMode.value = "";
});

async function addAgent() {
  if (!project.value || !newAgentId.value || agentSaving.value || store.assigning) return;
  agentSaving.value = true;
  try {
    store.config = await saveProjectAgent(project.value.id, {
      agent_id: newAgentId.value,
      skills_subdir: newSubdir.value.trim(),
      deploy_mode: newMode.value,
      enabled_skills: [],
    });
    await loadAll(true);
    newAgentId.value = "";
    newSubdir.value = "";
    newMode.value = "";
    agentAddOpen.value = false;
    toast("项目 Agent 已添加", "success");
  } catch (e) { toast(String(e), "error"); }
  finally { agentSaving.value = false; }
}
async function removeAgent(agentId: string) {
  if (!project.value || store.assigning) return;
  try {
    store.config = await removeProjectAgent(project.value.id, agentId);
    await loadAll(true);
    toast("项目 Agent 已移除", "success");
  } catch (e) { toast(String(e), "error"); }
}
async function setMode(agentId: string, value: string) {
  if (!project.value || store.assigning) return;
  const pa = project.value.agents.find(a => a.agent_id === agentId);
  if (!pa) return;
  try {
    store.config = await saveProjectAgent(project.value.id, { ...pa, deploy_mode: value as "" | "junction" | "copy" });
    await loadAll(true);
    toast("部署方式已更新", "success");
  } catch (e) { toast(String(e), "error"); }
}

// ---------- 项目 Agent → 技能分配 ----------
const assignmentAgentId = ref("");
watch(() => project.value?.id, () => { assignmentAgentId.value = ""; });
const agentOptions = computed(() => (project.value?.agents ?? []).map(pa => ({
  id: pa.agent_id,
  name: store.agents.find(a => a.agent.id === pa.agent_id)?.agent.name
    ?? store.config?.agents.find(a => a.id === pa.agent_id)?.name
    ?? pa.agent_id,
})));

// 场景包只补齐未分配的技能，预览和应用复用现有项目分配接口。
const presets = computed(() => store.config?.presets ?? []);
const presetOpen = ref(false);
const presetProjectId = ref("");
const presetId = ref("");
const presetTargets = ref<string[]>([]);
const presetBusy = ref(false);
const presetError = ref("");
type PresetPlan = { agentId: string; name: string; changes: SkillAssignment[]; result: DeployResult };
const presetPlan = ref<PresetPlan[] | null>(null);
const presetPlanSignature = ref("");
const presetProject = computed(() => projects.value.find(p => p.id === presetProjectId.value));
const selectedPreset = computed(() => presets.value.find(p => p.id === presetId.value));
const presetKeys = computed(() => {
  const preset = selectedPreset.value;
  if (!preset) return [];
  return store.skills.filter(s => preset.skills.includes(s.key) || preset.categories.some(c => inSkillCategory(s.category, c))).map(s => s.key);
});
const presetAgentOptions = computed(() => (presetProject.value?.agents ?? []).map(a => ({
  id: a.agent_id,
  name: store.config?.agents.find(def => def.id === a.agent_id)?.name ?? a.agent_id,
})));
const presetChanges = computed(() => (presetProject.value?.agents ?? [])
  .filter(a => presetTargets.value.includes(a.agent_id))
  .map(a => ({
    agentId: a.agent_id,
    name: presetAgentOptions.value.find(o => o.id === a.agent_id)?.name ?? a.agent_id,
    changes: presetKeys.value.filter(key => !a.enabled_skills.includes(key)).map(skill_key => ({ agent_id: a.agent_id, skill_key, enabled: true })),
  })));
const presetChangeCount = computed(() => presetChanges.value.reduce((sum, row) => sum + row.changes.length, 0));
const presetSignature = computed(() => JSON.stringify([presetProject.value, selectedPreset.value, presetKeys.value, presetTargets.value, store.config?.skills_root, store.config?.default_deploy_mode]));
watch(presetSignature, () => { presetPlan.value = null; });

function openPreset() {
  if (!project.value) return;
  presetProjectId.value = project.value.id;
  presetId.value = presets.value[0]?.id ?? "";
  presetTargets.value = project.value.agents.map(a => a.agent_id);
  presetPlan.value = null;
  presetError.value = "";
  presetOpen.value = true;
}
async function previewPreset() {
  if (presetBusy.value || !presetChangeCount.value) return;
  presetBusy.value = true;
  presetError.value = "";
  presetPlan.value = null;
  const signature = presetSignature.value;
  const projectId = presetProjectId.value;
  const rows = presetChanges.value.filter(row => row.changes.length);
  try {
    const plan: PresetPlan[] = [];
    for (const row of rows) {
      const result = await applyProjectAssignments(projectId, row.agentId, row.changes, true);
      if (!result.ok || result.actions.some(a => !a.ok)) throw new Error(result.summary);
      plan.push({ ...row, result });
    }
    if (signature === presetSignature.value) {
      presetPlan.value = plan;
      presetPlanSignature.value = signature;
    } else presetError.value = "项目或场景包已更新，请重新预览。";
  } catch (e) { presetError.value = String(e); }
  finally { presetBusy.value = false; }
}
async function applyPreset() {
  if (presetBusy.value || !presetPlan.value?.length) return;
  if (presetPlanSignature.value !== presetSignature.value) {
    presetPlan.value = null;
    presetError.value = "项目、场景包或部署设置已更新，请重新预览。";
    return;
  }
  presetBusy.value = true;
  presetError.value = "";
  const plan = presetPlan.value;
  const projectId = presetProjectId.value;
  let completed = 0;
  try {
    for (const row of plan) {
      const result = await applyProjectAssignments(projectId, row.agentId, row.changes);
      if (!result.ok || result.actions.some(a => !a.ok)) throw new Error(result.summary);
      completed++;
    }
    presetOpen.value = false;
    toast(`场景包已应用到 ${completed} 个项目 Agent，其他技能保持不变`, "success");
  } catch (e) {
    presetPlan.value = null;
    presetError.value = `${completed ? `已完成 ${completed} 个 Agent，剩余操作已停止。` : ""}${String(e)} 请重新预览后继续。`;
  } finally {
    await loadAll(true);
    presetBusy.value = false;
  }
}
useEsc(() => {
  if (presetBusy.value || projectFormBusy.value) return;
  if (presetOpen.value) presetOpen.value = false;
  else addOpen.value = false;
});

function goGlobal() {
  selectScope("");
  navigate("skills");
}
function goAgents() { navigate("agents"); }
</script>

<template>
  <div class="workspaces">
    <header class="page-head">
      <div>
        <h1>项目工作区</h1>
        <p class="sub">为每个项目单独配置 Agent 和技能，不影响全局分配。</p>
      </div>
      <div class="head-actions">
        <button class="btn" type="button" @click="goGlobal">全局技能分配</button>
        <button class="btn primary" type="button" @click="openAdd">＋ 添加项目文件夹</button>
      </div>
    </header>

    <details class="global-panel">
      <summary>全局分配概览 <span>{{ store.agents.length }} 个 Agent · 在所有项目中生效</span></summary>
      <div class="hint-card">
        <b>全局分配在技能库完成</b>
        <p>在技能库选择一个 Agent 即可逐项分配，写入该 Agent 的用户技能目录（如 <code>~/.claude/skills</code>）。这里只展示结果。</p>
        <button class="btn" type="button" @click="goGlobal">打开技能库 →</button>
      </div>
      <div class="global-agents">
        <button v-for="a in store.agents" :key="a.agent.id" class="global-agent" type="button" @click="openSkillAllocation(a.agent.id, agentDisplayStatus(a).needsAttention ? 'settings' : 'skills')">
          <AgentIcon :id="a.agent.id" :name="a.agent.name" :size="22" />
          <span class="ga-copy"><b>{{ a.agent.name }}</b><small>{{ a.agent.skills_dir }}</small></span>
          <span class="ga-count">{{ a.assigned_skills.length }}</span>
          <span class="status-pill" :class="agentDisplayStatus(a).tone">{{ agentDisplayStatus(a).label }}</span>
        </button>
        <p v-if="!store.agents.length" class="empty-hint">还没有开启的 Agent。<button class="link-btn" @click="goAgents">去 Agents 页发现本机工具</button></p>
      </div>
    </details>

    <!-- 项目 -->
    <section class="project-panel" :class="{ 'without-projects': !projects.length }">
      <aside v-if="projects.length" class="project-list" aria-label="项目列表">
        <div class="project-list-heading"><b>项目</b><span>{{ projects.length }}</span></div>
        <button v-for="p in projects" :key="p.id" class="project-item" :class="{ active: ui.projectId === p.id && ui.scope === 'project' }" type="button" @click="selectScope(p.id)">
          <span class="pj-name" :title="p.name || displayPath(p.path)">{{ p.name || displayPath(p.path) }}</span>
          <span class="pj-meta">{{ p.agents.length }} 个 Agent</span>
          <span class="pj-remove" role="button" tabindex="0" title="移除项目" aria-label="移除项目" @click.stop="removing = p" @keyup.enter.stop="removing = p">✕</span>
        </button>
        <p v-if="!projects.length" class="empty-hint">还没有项目。点右上角「添加项目文件夹」开始。</p>
      </aside>

      <div class="project-main">
        <template v-if="project">
          <header class="project-head">
            <div class="project-title">
              <h2>{{ project.name || displayPath(project.path) }}</h2>
              <div class="project-location">
                <code class="project-path" :title="project.path">{{ displayPath(project.path) }}</code>
                <div class="project-path-actions">
                  <button class="link-btn" type="button" aria-label="复制项目路径" @click="copyProjectPath">复制路径</button>
                  <button class="link-btn" type="button" aria-label="打开项目目录" @click="openProjectFolder">打开目录 ↗</button>
                </div>
              </div>
            </div>
            <button class="btn" type="button" :disabled="!project.agents.length" @click="openPreset">应用场景包</button>
          </header>

          <div class="agent-config">
            <div class="agent-config-head">
              <b>项目 Agent</b>
              <div class="agent-config-actions">
                <span>选择 Agent，为它分配项目技能</span>
                <button v-if="project.agents.length && (available.length || agentAddOpen)" class="btn agent-add-toggle" type="button" :aria-expanded="showAgentForm" aria-controls="project-add-agent" :disabled="agentSaving" @click="agentAddOpen = !agentAddOpen">{{ showAgentForm ? '收起' : '＋ 添加 Agent' }}</button>
              </div>
            </div>
            <div v-if="project.agents.length" class="project-agent-list">
              <div v-for="pa in project.agents" :key="pa.agent_id" class="project-agent-line">
                <AgentIcon :id="pa.agent_id" :name="agentOptions.find(o => o.id === pa.agent_id)?.name || pa.agent_id" :size="28" />
                <span class="pa-name">{{ agentOptions.find(o => o.id === pa.agent_id)?.name || pa.agent_id }}</span>
                <code class="pa-dir" :title="pa.skills_subdir">{{ pa.skills_subdir || "默认目录" }}</code>
                <span class="pa-count">{{ pa.enabled_skills.length }} 个技能</span>
                <select class="input pa-mode" :value="pa.deploy_mode" :disabled="store.assigning" aria-label="部署方式" @change="setMode(pa.agent_id, ($event.target as HTMLSelectElement).value)">
                  <option value="">跟随全局</option>
                  <option value="junction">软连接</option>
                  <option value="copy">直接复制</option>
                </select>
                <button class="btn pa-assign" type="button" :disabled="store.assigning || agentSaving" :aria-label="`为项目 Agent ${agentOptions.find(o => o.id === pa.agent_id)?.name || pa.agent_id} 分配技能`" @click="assignmentAgentId = pa.agent_id">分配技能 <span aria-hidden="true">→</span></button>
                <button class="pa-remove" type="button" :disabled="store.assigning" title="移除该项目 Agent" aria-label="移除该项目 Agent" @click="removeAgent(pa.agent_id)">✕</button>
              </div>
            </div>
            <p v-else class="agent-start-hint">先选择这个项目使用的 Agent，再为它分配技能。</p>

            <div v-if="showAgentForm && available.length" id="project-add-agent">
              <div class="add-agent-row">
                <select v-model="newAgentId" class="input" aria-label="选择 Agent">
                  <option value="">选择 Agent…</option>
                  <option v-for="agent in available" :key="agent.agent.id" :value="agent.agent.id">{{ agent.agent.name }}</option>
                </select>
                <input v-model="newSubdir" class="input" aria-label="项目内技能目录" placeholder="项目内目录，留空用默认（如 .claude/skills）" />
                <select v-model="newMode" class="input" aria-label="新 Agent 部署方式">
                  <option value="">跟随全局默认</option>
                  <option value="junction">软连接</option>
                  <option value="copy">直接复制</option>
                </select>
                <button class="btn primary" type="button" :disabled="!newAgentId || agentSaving || store.assigning" @click="addAgent">{{ agentSaving ? "添加中…" : "添加" }}</button>
              </div>
              <p class="note">Google 系 Agent（Gemini / Antigravity）通常不支持软连接，请选择「直接复制」。</p>
            </div>
            <p v-else-if="showAgentForm" class="note">还没有可添加的 Agent。<button class="link-btn" type="button" @click="goAgents">去 Agents 页发现并启用工具 →</button></p>
          </div>

        </template>
        <div v-else class="project-empty">
          <svg class="empty-folder" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10H3Z"/><path d="M3 10h18"/></svg>
          <h2>为项目配置专属技能</h2>
          <p>添加已有项目文件夹，选择它使用的 Agent，再分配需要的技能。</p>
          <ol class="workspace-steps"><li>添加项目文件夹</li><li>选择项目 Agent</li><li>分配项目技能</li></ol>
          <button class="btn primary" type="button" @click="openAdd">＋ 添加项目文件夹</button>
          <small>只管理项目内的技能目录，不会新建或移动项目文件。</small>
        </div>
      </div>
    </section>

    <div v-if="presetOpen" class="modal-mask" @click.self="!presetBusy && (presetOpen = false)">
      <div class="modal preset-modal" role="dialog" aria-modal="true" aria-labelledby="project-preset-title">
        <div class="modal-head">
          <b id="project-preset-title">应用场景包到「{{ presetProject?.name || '项目' }}」</b>
          <button class="btn ghost" :disabled="presetBusy" aria-label="关闭场景包应用" @click="presetOpen = false">✕</button>
        </div>
        <div class="modal-body">
          <p class="preset-note">只补齐未分配的技能，保留项目已有的其他技能；不会修改全局分配。</p>
          <template v-if="presets.length">
            <label class="field"><span>场景包</span>
              <select v-model="presetId" class="input" :disabled="presetBusy"><option v-for="p in presets" :key="p.id" :value="p.id">{{ p.name }}</option></select>
            </label>
            <div class="preset-target-head"><b>项目 Agent</b><span>{{ presetKeys.length }} 个有效技能</span></div>
            <div class="preset-targets">
              <label v-for="a in presetAgentOptions" :key="a.id"><input v-model="presetTargets" type="checkbox" :value="a.id" :disabled="presetBusy" />{{ a.name }}</label>
            </div>
            <p class="preset-note">将补齐 {{ presetChangeCount }} 项分配；已经分配的技能保持不变。</p>
            <div v-if="presetPlan" class="preset-preview" role="status">
              <b>预览完成 · 尚未写入项目</b>
              <div v-for="row in presetPlan" :key="row.agentId" class="preset-preview-row">
                <b>{{ row.name }} · 补齐 {{ row.changes.length }} 项</b>
                <span>{{ row.changes.map(c => c.skill_key).join('、') }}</span>
                <small v-for="action in row.result.actions" :key="action.link_path">{{ action.link_path }}</small>
              </div>
              <p class="preset-note">确认后按 Agent 依次应用；某项失败时停止，已完成项保留。</p>
            </div>
            <p v-else-if="!presetChangeCount" class="preset-note">{{ !presetTargets.length ? '请选择目标 Agent。' : !presetKeys.length ? '此场景包没有当前技能库中可用的技能。' : '所选 Agent 已包含这些技能，无需变更。' }}</p>
          </template>
          <div v-else class="empty-hint">还没有场景包。<button class="link-btn" @click="navigate('presets')">去创建场景包 →</button></div>
          <p v-if="presetError" class="preset-error" role="alert">{{ presetError }}</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="presetBusy" @click="presetOpen = false">取消</button>
          <button v-if="presetPlan?.length" class="btn primary" :disabled="presetBusy" @click="applyPreset">{{ presetBusy ? '应用中…' : '确认应用' }}</button>
          <button v-else class="btn primary" :disabled="presetBusy || !presetChangeCount" @click="previewPreset">{{ presetBusy ? '预览中…' : '预览变更' }}</button>
        </div>
      </div>
    </div>

    <!-- 添加项目 -->
    <div v-if="addOpen" class="modal-mask" @click.self="!projectFormBusy && (addOpen = false)">
      <div class="modal" style="max-width: 520px">
        <div class="modal-head">
          <b style="font-size: 15px">添加项目文件夹</b>
          <button class="btn ghost" :disabled="projectFormBusy" aria-label="关闭" @click="addOpen = false">✕</button>
        </div>
        <div class="modal-body">
          <label class="field"><span>项目名称（可留空）</span><input v-model="addName" class="input" :disabled="projectFormBusy" aria-label="项目名称" placeholder="例如：我的网站" @keyup.enter="createProject()" /></label>
          <div class="field"><label for="project-folder-path">项目文件夹绝对路径</label><div class="project-folder-input"><input id="project-folder-path" v-model="addPath" class="input" :disabled="projectFormBusy" aria-label="项目文件夹绝对路径" placeholder="选择文件夹或填写绝对路径" @keyup.enter="createProject()" /><button ref="folderButton" class="btn" type="button" :disabled="projectFormBusy" @click="chooseProjectFolder">{{ pickingFolder ? '选择中…' : '选择文件夹' }}</button></div></div>
          <p class="field-hint">项目技能只链接或复制到项目自己的 Agent 目录，不写入全局配置。</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="projectFormBusy" @click="addOpen = false">取消</button>
          <button class="btn primary" :disabled="projectFormBusy" @click="createProject()">{{ savingProject ? "添加中…" : "添加项目" }}</button>
        </div>
      </div>
    </div>

    <ProjectSkillDrawer v-if="assignmentAgentId && project" :key="`${project.id}:${assignmentAgentId}`" :project-id="project.id" :agent-id="assignmentAgentId" @close="assignmentAgentId = ''" />

    <ConfirmDialog
      :open="!!removing"
      title="移除项目"
      :message="`将移除「${removing?.name || ''}」的项目配置，并清理本工具在项目中创建的链接；项目本身文件不会被删除。`"
      confirm-text="移除项目"
      danger
      :busy="removeBusy || store.assigning"
      @confirm="confirmRemove()"
      @cancel="removing = null"
    />
  </div>
</template>

<style scoped>
.workspaces { width: 100%; min-width: 0; }
.project-folder-input { display: flex; align-items: center; gap: 8px; }
.project-folder-input .input { flex: 1; min-width: 0; }
.project-folder-input .btn { flex-shrink: 0; }
.page-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 16px; margin-bottom: 16px; }
.page-head > div:first-child { flex: 1 1 340px; min-width: 0; }
h1 { font-size: 22px; font-weight: 650; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; line-height: 1.7; }
.head-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.head-actions .btn, .project-head > .btn { white-space: nowrap; }
.global-panel { margin-bottom: 18px; border-bottom: 1px solid var(--border); padding-bottom: 12px; }
.global-panel > summary { color: var(--muted); cursor: pointer; font-size: 12px; }
.global-panel > summary span { margin-left: 8px; color: var(--faint); font-size: 11px; }
.hint-card { padding: 12px 0; margin-bottom: 4px; }
.hint-card b { font-size: 13.5px; }
.hint-card p { margin: 6px 0 12px; color: var(--muted); font-size: 12px; line-height: 1.7; }
.hint-card code { font: 11px "Consolas", monospace; }
.global-agents { display: grid; gap: 4px; }
.global-agent { display: flex; align-items: center; gap: 11px; padding: 8px 6px; border: 0; border-bottom: 1px solid var(--border-soft); border-radius: 0; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.global-agent:hover { background: var(--bg-soft); }
.ga-copy { display: grid; gap: 1px; min-width: 0; flex: 1; }
.ga-copy b { font-size: 12.5px; font-weight: 600; }
.ga-copy small { color: var(--faint); font: 10px "Consolas", monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ga-count { min-width: 24px; padding: 0 7px; border-radius: 999px; background: var(--bg-soft); color: var(--faint); font-size: 10.5px; text-align: center; }
.status-pill { padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 600; }
.status-pill.green { background: var(--bg-soft); color: var(--muted); }
.status-pill.amber { background: var(--amber-soft); color: var(--amber); }
.status-pill.red { background: var(--red-soft); color: var(--red); }
.status-pill.gray { background: var(--bg-soft); color: var(--muted); }

.project-panel { display: grid; grid-template-columns: 208px minmax(0, 1fr); gap: 20px; align-items: start; }
.project-panel.without-projects { grid-template-columns: minmax(0, 1fr); }
.project-list { display: grid; gap: 4px; padding-right: 12px; border-right: 1px solid var(--border); }
.project-list-heading { display: flex; align-items: center; gap: 8px; padding: 0 10px 8px; color: var(--muted); font-size: 11px; }
.project-list-heading b { font-weight: 500; }
.project-list-heading span { color: var(--faint); }
.project-item { position: relative; display: grid; gap: 2px; width: 100%; padding: 9px 26px 9px 10px; border: 1px solid transparent; border-radius: 8px; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.project-item:hover { background: var(--panel-2); }
.project-item.active { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 30%, var(--border)); }
.pj-name { font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
.pj-meta { color: var(--faint); font-size: 10.5px; }
.pj-remove { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 18px; height: 18px; display: grid; place-items: center; border-radius: 5px; color: var(--faint); font-size: 10px; cursor: pointer; opacity: 0; }
.project-item:hover .pj-remove, .project-item:focus-within .pj-remove { opacity: 1; }
.pj-remove:hover { background: var(--red-soft); color: var(--red); }

.project-main { min-width: 0; display: grid; gap: 16px; }
.project-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.project-title { min-width: 0; }
.project-head h2 { font-size: 17px; font-weight: 650; overflow-wrap: anywhere; }
.project-location { display: grid; gap: 6px; margin-top: 5px; }
.project-path { display: block; color: var(--muted); font: 11.5px/1.6 "Consolas", "Microsoft YaHei UI", monospace; overflow-wrap: anywhere; user-select: text; }
.project-path-actions { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; }
.agent-config { padding: 12px 0 0; border-top: 1px solid var(--border); }
.agent-config-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 7px 12px; margin-bottom: 12px; }
.agent-config-head b { font-size: 13.5px; white-space: nowrap; }
.agent-config-head span { color: var(--faint); font-size: 11px; }
.agent-config-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.agent-add-toggle { padding: 3px 8px; font-size: 11px; }
.project-agent-list { display: grid; gap: 5px; margin-bottom: 12px; }
.project-agent-line { display: grid; grid-template-columns: 28px minmax(110px, auto) minmax(0, 1fr) auto 108px auto 24px; align-items: center; gap: 12px; padding: 16px 0; border-bottom: 1px solid var(--border-soft); }
.pa-name { font-size: 12.5px; font-weight: 600; white-space: nowrap; }
.pa-dir { min-width: 0; color: var(--faint); font: 11px/1.6 "Consolas", "Microsoft YaHei UI", monospace; overflow-wrap: anywhere; }
.pa-count { min-width: 20px; padding: 0 6px; border-radius: 999px; background: var(--bg-soft); color: var(--faint); font-size: 10px; text-align: center; }
.pa-mode { width: 108px; padding: 5px 8px; font-size: 11px; }
.pa-assign { gap: 14px; white-space: nowrap; font-size: 12px; }
.pa-assign span { color: var(--faint); }
.pa-remove { width: 20px; height: 20px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--faint); font-size: 10px; cursor: pointer; }
.pa-remove:hover { background: var(--red-soft); color: var(--red); }
.add-agent-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) 140px auto; gap: 8px; align-items: center; }
.note { margin: 8px 0 0; color: var(--muted); font-size: 11px; }
.empty-hint { margin: 6px 2px; color: var(--faint); font-size: 12px; }
.link-btn { border: 0; background: none; color: var(--accent); font: inherit; font-size: inherit; cursor: pointer; padding: 0; }
.project-empty { display: grid; gap: 14px; justify-items: center; padding: 42px 24px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); color: var(--muted); font-size: 12.5px; text-align: center; }
.empty-folder { width: 38px; height: 38px; color: var(--accent); }
.project-empty h2 { color: var(--text); font-size: 18px; font-weight: 600; }
.project-empty p { max-width: 460px; line-height: 1.8; }
.project-empty small { color: var(--faint); font-size: 11px; line-height: 1.7; }
.workspace-steps { display: flex; flex-wrap: wrap; gap: 10px 36px; padding-left: 18px; margin: 2px 0 6px; font-size: 12px; line-height: 1.7; }
.agent-start-hint { margin: 4px 0 12px; color: var(--muted); font-size: 12px; line-height: 1.7; }
.preset-modal { max-width: 620px; border-radius: 8px; }
.preset-note { margin: 0 0 12px; color: var(--muted); font-size: 12px; line-height: 1.65; }
.preset-target-head { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }
.preset-target-head span { color: var(--faint); }
.preset-targets { display: flex; flex-wrap: wrap; gap: 10px 16px; margin: 10px 0 14px; }
.preset-targets label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
.preset-targets input { accent-color: var(--accent); }
.preset-preview { border-top: 1px solid var(--border); padding-top: 12px; font-size: 12px; }
.preset-preview > b { color: var(--accent); font-weight: 600; }
.preset-preview-row { display: grid; gap: 5px; margin: 10px 0; padding: 8px 0; border-bottom: 1px solid var(--border-soft); }
.preset-preview-row span, .preset-preview-row small { color: var(--muted); overflow-wrap: anywhere; }
.preset-preview-row small { font: 10px "Consolas", monospace; }
.preset-error { color: var(--red); font-size: 12px; line-height: 1.65; overflow-wrap: anywhere; }
@media (max-width: 1180px) { .add-agent-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .add-agent-row > .input:nth-child(2) { grid-column: 1 / -1; grid-row: 2; } }
@media (max-width: 980px) { .project-panel { grid-template-columns: 1fr; } .project-list { grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); padding: 0 0 12px; border-right: 0; border-bottom: 1px solid var(--border); } .project-list-heading { grid-column: 1 / -1; } .project-head { flex-wrap: wrap; } }
@media (max-width: 1180px) { .project-agent-line { grid-template-columns: 28px minmax(0, 1fr) auto auto 24px; } .pa-dir { grid-column: 2 / 4; grid-row: 2; } .pa-count { grid-column: 3; grid-row: 1; } .pa-mode { grid-column: 4; grid-row: 2; } .pa-assign { grid-column: 4; grid-row: 1; } .pa-remove { grid-column: 5; grid-row: 1; } }
@media (max-width: 720px) { .project-agent-line { gap: 8px; } .pa-count { font-size: 10px; } .pa-assign { padding: 5px 8px; gap: 7px; } .pa-name { white-space: normal; overflow-wrap: anywhere; } .workspace-steps { flex-direction: column; text-align: left; gap: 8px; } }
</style>
