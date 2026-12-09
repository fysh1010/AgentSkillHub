<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { activeProject, loadAll, navigate, selectScope, store, toast, ui } from "../store";
import { checkProjectDirectory, removeProject, saveProject, saveProjectAgent, removeProjectAgent, revealPath } from "../api/tauri";
import { useEsc } from "../composables/useEsc";
import type { Project } from "../types";
import AgentIcon from "../components/AgentIcon.vue";
import PresetIcon from "../components/PresetIcon.vue";
import ProjectSkillDrawer from "../components/ProjectSkillDrawer.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

const projects = computed<Project[]>(() => store.config?.projects ?? []);
const project = computed(() => activeProject.value);
const projectKeyword = ref("");
const filteredProjects = computed(() => projects.value.filter(p => `${p.name} ${displayPath(p.path)}`.toLowerCase().includes(projectKeyword.value.trim().toLowerCase())));
const expandedProjectIds = ref<string[]>([]);
const isExpanded = (id: string) => expandedProjectIds.value.includes(id);
function expandProject(id: string) {
  if (!isExpanded(id)) expandedProjectIds.value = [...expandedProjectIds.value, id];
}
function selectProject(id: string) {
  selectScope(id);
  expandProject(id);
}
function toggleProjectTree(id: string) {
  selectScope(id);
  expandedProjectIds.value = isExpanded(id)
    ? expandedProjectIds.value.filter(projectId => projectId !== id)
    : [...expandedProjectIds.value, id];
}
function agentName(id: string) {
  return store.config?.agents.find(agent => agent.id === id)?.name || id;
}
function selectTreeAgent(projectId: string, agentId: string) {
  const changedProject = ui.projectId !== projectId;
  selectProject(projectId);
  if (changedProject) void nextTick(() => { selectedAgentId.value = agentId; });
  else selectedAgentId.value = agentId;
}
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
const editingId = ref("");
const addName = ref("");
const addPath = ref("");
const savingProject = ref(false);
const projectFormBusy = computed(() => savingProject.value);
function openAdd() {
  if (projectFormBusy.value) return;
  addName.value = "";
  editingId.value = "";
  addPath.value = "";
  addOpen.value = true;
}
function editProject() {
  if (!project.value || projectFormBusy.value || store.assigning) return;
  editingId.value = project.value.id;
  addName.value = project.value.name;
  addPath.value = displayPath(project.value.path);
  addOpen.value = true;
}
async function createProject() {
  if (projectFormBusy.value) return;
  const path = addPath.value.trim();
  if (!path) { toast("请填写项目文件夹路径", "error"); return; }
  savingProject.value = true;
  try {
    const before = new Set(projects.value.map(p => p.id));
    store.config = await saveProject({ id: editingId.value, name: addName.value.trim(), path, agents: [] });
    const created = (store.config?.projects ?? []).find(p => !before.has(p.id));
    if (created) selectScope(created.id);
    addOpen.value = false;
    toast(editingId.value ? "项目位置已更新，原有分配清单已保留" : "项目已添加", "success");
    await checkDirectory();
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
function requestAddAgent(projectId: string) {
  selectProject(projectId);
  void nextTick(() => {
    newAgentId.value = "";
    newSubdir.value = "";
    newMode.value = "";
    agentAddOpen.value = true;
  });
}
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
    if (selectedAgentId.value === agentId) selectedAgentId.value = "";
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

// ---------- 当前项目与 Agent ----------
const selectedAgentId = ref("");
const selectedProjectAgent = computed(() => project.value?.agents.find(a => a.agent_id === selectedAgentId.value));
watch(() => project.value?.id, id => {
  selectedAgentId.value = "";
  if (id) expandProject(id);
}, { immediate: true });
watch(() => [project.value?.id, project.value?.agents.map(a => a.agent_id).join("|")], () => {
  if (!project.value?.agents.some(a => a.agent_id === selectedAgentId.value)) selectedAgentId.value = project.value?.agents[0]?.agent_id || "";
}, { immediate: true });
const directoryError = ref("");
const checkingDirectory = ref(false);
let directoryRequest = 0;
async function checkDirectory() {
  const id = project.value?.id;
  const request = ++directoryRequest;
  directoryError.value = "";
  checkingDirectory.value = !!id;
  if (!id) return;
  try { await checkProjectDirectory(id); }
  catch (e) { if (request === directoryRequest) directoryError.value = String(e); }
  finally { if (request === directoryRequest) checkingDirectory.value = false; }
}
watch(() => [project.value?.id, project.value?.path], checkDirectory, { immediate: true });
function goGlobal() { selectScope(""); navigate("skills"); }
function goAgents() { navigate("agents"); }
useEsc(() => { if (!projectFormBusy.value) { addOpen.value = false; agentAddOpen.value = false; } });
</script>

<template>
  <div class="workspaces">
    <header class="workspace-toolbar"><div><h1>项目工作区</h1><p>选择项目与 Agent，直接管理技能和场景包</p></div><div class="head-actions"><button class="btn" type="button" @click="goGlobal">全局技能</button><button class="btn primary" type="button" @click="openAdd">＋ 添加项目</button></div></header>
    <section class="project-panel" :class="{ 'without-projects': !projects.length }">
      <aside v-if="projects.length" class="workspace-context" aria-label="项目和 Agent">
        <section class="project-list" aria-label="项目列表">
          <div class="project-list-heading"><div><b>项目</b><span>{{ projects.length }}</span></div><button class="tree-add-project" type="button" aria-label="添加项目文件夹" title="添加项目文件夹" @click="openAdd">＋</button></div>
          <input v-model="projectKeyword" class="input project-search" aria-label="搜索项目" placeholder="搜索项目…" />
          <div v-for="p in filteredProjects" :key="p.id" class="project-entry">
            <div class="project-tree-row" :class="{ active: project?.id === p.id }">
              <button class="project-expand" type="button" :aria-label="`${isExpanded(p.id) ? '收起' : '展开'}项目 ${p.name || displayPath(p.path)}`" :aria-expanded="isExpanded(p.id)" :disabled="store.assigning" @click="toggleProjectTree(p.id)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 5 5-5 5" /></svg></button>
              <button class="project-item" :class="{ active: project?.id === p.id }" :aria-pressed="project?.id === p.id" :disabled="store.assigning" @click="selectProject(p.id)"><svg class="project-folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7V5h6l2 2h10v13H3V7Z"/></svg><span class="pj-copy"><b class="pj-name">{{ p.name || displayPath(p.path) }}</b><small class="pj-meta">{{ p.agents.length }} 个 Agent</small></span></button>
              <button class="project-add-agent" type="button" :disabled="store.assigning || !store.agents.some(agent => !p.agents.some(pa => pa.agent_id === agent.agent.id))" :aria-label="`为项目 ${p.name || displayPath(p.path)} 添加 Agent`" title="添加 Agent" @click.stop="requestAddAgent(p.id)">＋</button>
              <button class="pj-remove" type="button" :disabled="store.assigning" :aria-label="'移除项目 ' + p.name" title="移除项目" @click="removing = p">×</button>
            </div>
            <div v-if="isExpanded(p.id)" class="project-children">
              <div v-for="pa in p.agents" :key="pa.agent_id" class="project-agent-line" :class="{ selected: project?.id === p.id && selectedAgentId === pa.agent_id }" :data-agent-id="pa.agent_id">
                <button class="project-agent-select" type="button" :aria-pressed="project?.id === p.id && selectedAgentId === pa.agent_id" :disabled="store.assigning" :aria-label="'选择项目 Agent ' + agentName(pa.agent_id)" @click="selectTreeAgent(p.id, pa.agent_id)"><AgentIcon :id="pa.agent_id" :name="agentName(pa.agent_id)" :size="19" /><span class="pa-copy"><b class="pa-name">{{ agentName(pa.agent_id) }}</b><small>{{ pa.enabled_skills.length }} 项</small></span></button>
              </div>
              <button v-if="!p.agents.length" class="tree-empty-add" type="button" @click="requestAddAgent(p.id)">＋ 添加 Agent</button>
            </div>
          </div>
          <p v-if="!filteredProjects.length" class="note">没有匹配的项目</p>
        </section>
      </aside>
      <div v-if="project" class="project-main">
        <header class="project-head"><div class="project-identity"><span>当前项目</span><h2>{{ project.name || displayPath(project.path) }}</h2><code class="project-path" :title="displayPath(project.path)">{{ displayPath(project.path) }}</code></div><div class="project-path-actions"><button class="link-btn" aria-label="复制项目路径" title="复制项目路径" @click="copyProjectPath">复制路径</button><button class="link-btn" aria-label="打开项目目录" title="打开项目目录" @click="openProjectFolder">打开目录 ↗</button><button class="btn" :disabled="store.assigning" @click="editProject">设置</button></div></header>
        <div v-if="directoryError" class="project-directory-error" role="alert"><div><b>项目文件夹不可用</b><p>{{ directoryError }}</p><small>如果项目已移动，请选择它现在的位置，再继续分配。</small></div><button class="btn primary" @click="editProject">重新定位文件夹</button><button class="btn" :disabled="checkingDirectory" @click="checkDirectory">重新检查</button></div>
        <section v-if="showAgentForm" class="agent-form">
          <div v-if="available.length" id="project-add-agent">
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
                <button class="btn primary" type="button" :disabled="!newAgentId || agentSaving || store.assigning" @click="addAgent">{{ agentSaving ? "添加中…" : "添加 Agent" }}</button>
                <button v-if="agentAddOpen && project.agents.length" class="btn" type="button" :disabled="agentSaving" @click="agentAddOpen = false">取消</button>
              </div>
              <p class="note">Google 系 Agent（Gemini / Antigravity）通常不支持软连接，请选择「直接复制」。</p>
            </div>
            <p v-else class="note">还没有可添加的 Agent。<button class="link-btn" type="button" @click="goAgents">去 Agents 页发现并启用工具 →</button></p>
        </section>
        <div v-if="selectedProjectAgent" class="selected-agent-settings"><AgentIcon :id="selectedAgentId" :name="agentName(selectedAgentId)" :size="21" /><div class="current-agent"><b>{{ agentName(selectedAgentId) }}</b><small>{{ selectedProjectAgent.enabled_skills.length }} 项已分配 · 当前项目</small></div><select class="input pa-mode" :value="selectedProjectAgent.deploy_mode" aria-label="部署方式" :disabled="store.assigning || !!directoryError || checkingDirectory" @change="setMode(selectedAgentId, ($event.target as HTMLSelectElement).value)"><option value="">跟随全局</option><option value="junction">软连接</option><option value="copy">直接复制</option></select><button class="link-btn remove-agent" type="button" :disabled="store.assigning" @click="removeAgent(selectedAgentId)">移除</button></div>
        <div v-else-if="project.agents.length" class="agent-not-selected">从左侧选择一个 Agent，管理它在此项目中的技能和场景包。</div>
        <ProjectSkillDrawer v-if="selectedProjectAgent" :key="'inline:' + project.id + ':' + selectedAgentId" :project-id="project.id" :agent-id="selectedAgentId" :blocked="!!directoryError || checkingDirectory" embedded />
      </div>

      <div v-else class="project-empty"><PresetIcon :size="56" /><h2>为项目配置专属技能</h2><p>添加项目文件夹，选择 Agent，勾选技能或场景包。</p><button class="btn primary" @click="openAdd">＋ 添加项目文件夹</button></div>
    </section>
    <!-- 添加项目 -->
    <div v-if="addOpen" class="modal-mask" @click.self="!projectFormBusy && (addOpen = false)">
      <div class="modal project-form-modal" role="dialog" aria-modal="true" :aria-label="editingId ? '项目设置' : '添加项目文件夹'">
        <div class="modal-head">
          <b style="font-size: 15px">{{ editingId ? '项目设置 / 重新定位' : '添加项目文件夹' }}</b>
          <button class="btn ghost" :disabled="projectFormBusy" aria-label="关闭" @click="addOpen = false">✕</button>
        </div>
        <div class="modal-body">
          <label class="field"><span>项目名称（可留空）</span><input v-model="addName" class="input" :disabled="projectFormBusy" aria-label="项目名称" placeholder="例如：我的网站" @keyup.enter="createProject()" /></label>
          <div class="field"><label for="project-folder-path">项目文件夹路径</label><input id="project-folder-path" v-model="addPath" class="input project-path-input" :disabled="projectFormBusy" aria-label="项目文件夹绝对路径" placeholder="粘贴或输入完整路径，例如 D:\\Projects\\my-app" spellcheck="false" autocomplete="off" @keyup.enter="createProject()" /><small class="path-input-hint">支持直接粘贴 Windows 路径；项目文件夹需已存在。</small></div>
          <p class="field-hint">项目技能只链接或复制到项目自己的 Agent 目录，不写入全局配置。</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="projectFormBusy" @click="addOpen = false">取消</button>
          <button class="btn primary" :disabled="projectFormBusy" @click="createProject()">{{ savingProject ? "保存中…" : editingId ? "保存项目" : "添加项目" }}</button>
        </div>
      </div>
    </div>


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
.workspaces { width:100%; min-width:0; }
.workspace-toolbar { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
h1 { font-size:19px; font-weight:650; }
.workspace-toolbar p { margin-top:2px; color:var(--muted); font-size:11px; }
.head-actions { display:flex; gap:6px; }
.head-actions .btn { min-height:30px; padding:5px 10px; font-size:11px; }
.project-panel { display:grid; grid-template-columns:minmax(190px,220px) minmax(0,1fr); gap:14px; align-items:start; min-width:0; }
.project-panel.without-projects { grid-template-columns:1fr; }
.workspace-context { position:sticky; top:0; overflow:auto; max-height:calc(100vh - 112px); padding:8px; border:1px solid var(--border-soft); border-radius:10px; background:var(--panel); }
.project-list { min-width:0; }
.project-list-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:0 0 7px; font-size:11px; }
.project-list-heading>div { display:flex; align-items:center; gap:7px; }
.project-list-heading span { color:var(--muted); font-size:10px; }
.tree-add-project,.project-add-agent { display:grid; place-items:center; flex-shrink:0; width:22px; height:22px; border:1px solid transparent; border-radius:6px; background:transparent; color:var(--muted); cursor:pointer; }
.tree-add-project:hover,.project-add-agent:hover:not(:disabled) { border-color:var(--border); background:var(--panel-solid); color:var(--accent); }
.project-search { width:100%; min-width:0; margin-bottom:6px; padding:5px 8px; font-size:10.5px; }
.project-entry { min-width:0; }
.project-tree-row { display:grid; grid-template-columns:18px minmax(0,1fr) 22px 18px; align-items:center; gap:2px; min-width:0; min-height:32px; border-radius:7px; }
.project-tree-row.active { background:var(--accent-soft); }
.project-expand { display:grid; place-items:center; width:18px; height:24px; padding:0; border:0; border-radius:4px; background:none; color:var(--faint); cursor:pointer; }
.project-expand:hover { background:var(--panel-hover); color:var(--text); }
.project-expand svg { width:12px; height:12px; fill:none; stroke:currentColor; stroke-width:1.7; transition:transform .15s; }
.project-expand[aria-expanded=true] svg { transform:rotate(90deg); }
.project-item { display:flex; align-items:center; gap:7px; min-width:0; width:100%; height:30px; padding:3px 2px; text-align:left; border:0; border-radius:5px; background:none; color:var(--text); cursor:pointer; }
.project-item.active { color:var(--accent-strong); }
.project-folder-icon { width:16px; height:16px; flex-shrink:0; color:var(--accent); }
.pj-copy { display:grid; min-width:0; line-height:1.2; }
.pj-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:10.5px; font-weight:600; }
.pj-meta { margin-top:2px; color:var(--faint); font-size:9px; }
.project-add-agent { font-size:15px; }
.project-add-agent:disabled { opacity:.3; cursor:not-allowed; }
.pj-remove { width:18px; height:22px; border:0; border-radius:4px; background:none; color:var(--faint); font-size:15px; opacity:0; cursor:pointer; }
.project-tree-row:hover .pj-remove,.project-tree-row:focus-within .pj-remove { opacity:1; }
.project-children { margin:1px 0 5px 9px; padding-left:11px; border-left:1px solid var(--border); }
.project-agent-line { min-width:0; border-radius:5px; }
.project-agent-line.selected { background:var(--accent-soft); }
.project-agent-select { display:flex; align-items:center; gap:7px; width:100%; min-width:0; height:28px; padding:3px 5px; border:0; border-radius:5px; background:none; color:var(--muted); font:inherit; text-align:left; cursor:pointer; }
.project-agent-select:hover { background:var(--panel-hover); color:var(--text); }
.project-agent-line.selected .project-agent-select { color:var(--accent-strong); }
.pa-copy { display:flex; align-items:center; justify-content:space-between; gap:6px; flex:1; min-width:0; }
.pa-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:10px; font-weight:500; }
.pa-copy small { flex-shrink:0; color:var(--faint); font-size:9px; }
.tree-empty-add { margin:3px 0 2px 5px; padding:4px 6px; border:0; background:none; color:var(--accent); font:inherit; font-size:10px; cursor:pointer; }
.project-main { display:flex; flex-direction:column; min-width:0; gap:8px; }
.workspaces .project-head { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:0 0 8px; border:0; border-bottom:1px solid var(--border); border-radius:0; background:none; box-shadow:none; }
.project-identity { min-width:0; }
.project-identity>span { color:var(--faint); font-size:9px; }
.project-head h2 { overflow:hidden; margin:1px 0; font-size:15px; font-weight:650; text-overflow:ellipsis; white-space:nowrap; }
.project-path { display:block; max-width:100%; overflow:hidden; color:var(--muted); font:9px/1.4 Consolas,monospace; text-overflow:ellipsis; white-space:nowrap; }
.project-path-actions { display:flex; align-items:center; gap:9px; flex-shrink:0; font-size:10px; }
.project-path-actions .btn { min-height:28px; padding:4px 8px; font-size:10px; }
.selected-agent-settings { display:flex; align-items:center; gap:8px; min-height:30px; padding:0 2px; font-size:10px; }
.current-agent { display:grid; gap:1px; flex:1; min-width:90px; }
.current-agent b { font-size:11px; font-weight:600; }
.current-agent small { color:var(--muted); font-size:9px; }
.pa-mode { width:112px; min-height:27px; padding:4px 7px; font-size:10px; }
.remove-agent { color:var(--faint)!important; font-size:10px!important; }
.agent-not-selected { padding:8px 10px; border:1px dashed var(--border); border-radius:7px; color:var(--muted); font-size:10px; }
.project-main>:deep(.project-assignment-inline) { height:clamp(440px,calc(100vh - 185px),1300px); }
.agent-form { padding:9px 10px; border:1px solid var(--border); border-radius:8px; background:var(--panel); }
.add-agent-row { display:grid; grid-template-columns:140px minmax(0,1fr) 120px auto auto; gap:6px; }
.add-agent-row .input { min-width:0; min-height:29px; padding:4px 8px; font-size:10px; }
.add-agent-row .btn { min-height:29px; padding:4px 8px; font-size:10px; }
.note { margin-top:6px; color:var(--muted); font-size:9.5px; line-height:1.55; }
.link-btn { border:0; padding:0; background:none; color:var(--accent); font:inherit; cursor:pointer; }
button:disabled { opacity:.5; cursor:not-allowed; }
.project-empty { display:grid; justify-items:center; gap:10px; padding:38px 20px; border:1px solid var(--border); border-radius:10px; background:var(--panel); text-align:center; }
.project-empty h2 { font-size:16px; }.project-empty p { color:var(--muted); font-size:11px; }
.project-form-modal { width:min(480px,calc(100vw - 32px)); }
.project-path-input { width:100%; font:12px/1.5 Consolas,monospace; }
.path-input-hint { display:block; margin-top:5px; color:var(--faint); font-size:10px; }
.project-directory-error { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:9px 10px; border:1px solid var(--amber); border-radius:8px; background:var(--amber-soft); font-size:11px; }
.project-directory-error>div { flex:1; min-width:180px; }.project-directory-error p { margin:4px 0; overflow-wrap:anywhere; }.project-directory-error small { color:var(--muted); }
@media(max-width:1180px) { .project-panel { grid-template-columns:190px minmax(0,1fr); gap:10px; }.add-agent-row { grid-template-columns:1fr 1fr 1fr auto auto; } }
@media(max-width:760px) { .workspace-toolbar { flex-wrap:wrap; }.project-panel { grid-template-columns:1fr; }.workspace-context { position:static; max-height:none; }.project-children { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }.project-head { flex-wrap:wrap; }.project-main>:deep(.project-assignment-inline) { height:clamp(440px,calc(100vh - 230px),1000px); } }
@media(max-width:560px) { .add-agent-row { grid-template-columns:1fr; }.project-path-actions { flex-wrap:wrap; }.workspace-toolbar p { max-width:100%; } }
</style>
