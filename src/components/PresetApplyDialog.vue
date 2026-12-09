<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { applyProjectAssignments, applySkillAssignments, checkProjectDirectory } from '../api/tauri';
import { hasExternalSkill, isAssigned, loadAll, store, toast } from '../store';
import { presetSkills } from '../utils/presets';
import { useEsc } from '../composables/useEsc';
import type { DeployResult, SkillAssignment } from '../types';
import AgentIcon from './AgentIcon.vue';
import PresetIcon from './PresetIcon.vue';

const props = defineProps<{ presetId: string; projectId?: string; agentId?: string }>();
const emit = defineEmits<{ close: [] }>();
const scope = ref<'global' | 'project'>(props.projectId ? 'project' : 'global');
const projectId = ref(props.projectId || store.config?.projects?.[0]?.id || '');
const presetId = ref(props.presetId);
const selected = ref<string[]>(props.agentId ? [props.agentId] : []);
const busy = ref(false);
const error = ref('');
const panel = ref<HTMLElement>();
let opener: HTMLElement | null = null;
const background = new Map<HTMLElement, boolean>();
const projects = computed(() => store.config?.projects || []);
const preset = computed(() => store.config?.presets?.find(p => p.id === presetId.value));
const project = computed(() => projects.value.find(p => p.id === projectId.value));
const members = computed(() => preset.value ? presetSkills(preset.value, store.skills) : []);
const agents = computed(() => scope.value === 'global'
  ? store.agents.map(a => ({ id: a.agent.id, name: a.agent.name }))
  : (project.value?.agents || []).filter(a => store.config?.agents.some(def => def.id === a.agent_id))
    .map(a => ({ id: a.agent_id, name: store.config?.agents.find(def => def.id === a.agent_id)?.name || a.agent_id })));
const projectDirectoryError = ref('');
const rows = computed(() => agents.value.filter(a => selected.value.includes(a.id)).map(agent => ({
  ...agent,
  changes: members.value.flatMap(skill => {
    const assigned = scope.value === 'global' ? isAssigned(agent.id, skill.key) : project.value?.agents.find(a => a.agent_id === agent.id)?.enabled_skills.includes(skill.key);
    if (assigned || scope.value === 'global' && hasExternalSkill(agent.id, skill.key)) return [];
    return [{ agent_id: agent.id, skill_key: skill.key, enabled: true }];
  }),
})));
const count = computed(() => rows.value.reduce((sum, row) => sum + row.changes.length, 0));
const skipped = computed(() => scope.value === 'global' ? rows.value.reduce((sum, row) => sum + members.value.filter(s => hasExternalSkill(row.id, s.key)).length, 0) : 0);
const signature = computed(() => JSON.stringify([scope.value, projectId.value, preset.value, selected.value, rows.value, store.config?.agent_configs, project.value, store.config?.agents, store.config?.skills_root, store.config?.default_deploy_mode]));
type Plan = { id: string; name: string; changes: SkillAssignment[]; result: DeployResult };
const plan = ref<Plan[] | null>(null);
let previewSignature = '';
watch(signature, () => { plan.value = null; error.value = ''; });
watch([scope, projectId], () => { selected.value = []; projectDirectoryError.value = ''; });
watch(agents, options => { selected.value = selected.value.filter(id => options.some(a => a.id === id)); });
function check(result: DeployResult) {
  if (!result.ok || result.actions.some(a => !a.ok)) throw new Error([result.summary, ...result.actions.filter(a => !a.ok).map(a => a.message)].join('\n'));
}
async function execute(agentId: string, changes: SkillAssignment[], dryRun: boolean) {
  return scope.value === 'global' ? applySkillAssignments(changes, dryRun) : applyProjectAssignments(projectId.value, agentId, changes, dryRun);
}
async function preview() {
  if (busy.value || store.assigning || !count.value) return;
  if (scope.value === 'project' && !project.value) { error.value = '请选择目标项目'; return; }
  if (scope.value === 'project') {
    try { await checkProjectDirectory(projectId.value); projectDirectoryError.value = ''; }
    catch (e) { projectDirectoryError.value = String(e); error.value = '项目路径不可用。请先到项目工作区重新定位该项目文件夹。'; return; }
  }
  busy.value = true; error.value = ''; plan.value = null;
  const stamp = signature.value;
  try {
    const next: Plan[] = [];
    for (const row of rows.value.filter(row => row.changes.length)) {
      const result = await execute(row.id, row.changes, true);
      check(result);
      next.push({ ...row, result });
    }
    if (stamp !== signature.value) throw new Error('目标或场景包已更新，请重新预览');
    previewSignature = stamp; plan.value = next;
  } catch (e) { error.value = String(e); }
  finally { busy.value = false; }
}
async function apply() {
  if (busy.value || store.assigning || !plan.value?.length) return;
  if (signature.value !== previewSignature) { plan.value = null; error.value = '配置已更新，请重新预览'; return; }
  busy.value = true; store.assigning = true; error.value = '';
  let completed = 0;
  try {
    for (const row of plan.value) { check(await execute(row.id, row.changes, false)); completed++; }
    toast(`场景包已应用到 ${scope.value === 'global' ? '全局' : project.value?.name || '项目'}的 ${completed} 个 Agent`, 'success');
    emit('close');
  } catch (e) { plan.value = null; error.value = `已完成 ${completed} 个 Agent，其余已停止。${String(e)} 请重新预览后继续。`; }
  finally {
    try { await loadAll(true); } catch (e) { toast(String(e), 'error'); }
    finally { store.assigning = false; busy.value = false; }
  }
}
function close() { if (!busy.value) emit('close'); }
useEsc(close);
onMounted(async () => {
  opener = document.activeElement as HTMLElement | null;
  await nextTick();
  panel.value?.querySelector<HTMLElement>('button')?.focus();
  for (const element of document.querySelectorAll<HTMLElement>('.layout > .main, .layout > .sidebar')) { background.set(element, element.inert); element.inert = true; }
});
onUnmounted(() => { for (const [element, inert] of background) element.inert = inert; if (opener?.isConnected) opener.focus(); });
</script>

<template>
  <Teleport to="body"><div class="modal-mask" @click.self="close">
    <section ref="panel" class="modal preset-apply-dialog" role="dialog" aria-modal="true" aria-labelledby="preset-apply-title">
      <header class="modal-head"><PresetIcon :size="40" /><div><h2 id="preset-apply-title">应用场景包</h2><p>选择范围与 Agent，预览后补齐技能</p></div><button class="btn ghost" aria-label="关闭场景包应用" :disabled="busy" @click="close">×</button></header>
      <div class="modal-body">
        <label class="field"><span>场景包</span><select v-model="presetId" class="input" aria-label="场景包" :disabled="busy"><option v-for="item in store.config?.presets || []" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
        <div class="scope-tabs" role="group" aria-label="场景包应用范围"><button class="btn" :class="{ active: scope === 'global' }" :aria-pressed="scope === 'global'" :disabled="busy" @click="scope = 'global'">全局</button><button class="btn" :class="{ active: scope === 'project' }" :aria-pressed="scope === 'project'" :disabled="busy" @click="scope = 'project'">项目</button></div>
        <label v-if="scope === 'project'" class="field"><span>目标项目</span><select v-model="projectId" class="input" aria-label="场景包目标项目" :disabled="busy"><option v-for="item in projects" :key="item.id" :value="item.id">{{ item.name || item.path }}</option></select><small v-if="!projects.length">还没有项目，请先到项目工作区添加。</small></label>
        <div class="target-heading"><b>目标 Agent</b><div><button type="button" :disabled="busy" @click="selected = agents.map(a => a.id)">全选</button><button type="button" :disabled="busy" @click="selected = []">全不选</button><button type="button" :disabled="busy" @click="selected = agents.filter(a => !selected.includes(a.id)).map(a => a.id)">反选</button></div></div>
        <div class="target-agents"><label v-for="agent in agents" :key="agent.id" :class="{ selected: selected.includes(agent.id) }"><input v-model="selected" type="checkbox" :value="agent.id" :disabled="busy" :aria-label="`应用到 ${agent.name}`" /><AgentIcon :id="agent.id" :name="agent.name" :size="25" /><span>{{ agent.name }}</span></label></div>
        <p v-if="!agents.length" class="note">{{ scope === 'project' ? '请先为此项目添加并启用 Agent。' : '请先在 Agents 页面启用工具管理。' }}</p>
        <p v-if="scope === 'project' && projectDirectoryError" class="error" role="alert">{{ projectDirectoryError }} · 请先重新定位项目目录。</p>
        <p class="note">{{ members.length }} 个有效技能 · 待补齐 {{ count }} 项{{ skipped ? ` · ${skipped} 项外部同名技能受保护，已跳过` : '' }}。保留已有其他技能。</p>
        <div v-if="plan" class="preset-preview" role="status"><b>预览完成 · 尚未写入</b><div v-for="row in plan" :key="row.id"><strong>{{ row.name }} · 补齐 {{ row.changes.length }} 项</strong><small v-for="action in row.result.actions" :key="action.link_path">{{ action.skill_key }} · {{ action.link_path }}</small></div></div>
        <p v-else-if="selected.length && !count" class="note">所选 Agent 已包含可分配的包内技能，无需变更。</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
      </div>
      <footer class="modal-foot"><button class="btn" :disabled="busy" @click="close">取消</button><button v-if="plan?.length" class="btn primary" :disabled="busy" @click="apply">{{ busy ? '应用中…' : '确认应用' }}</button><button v-else class="btn primary" :disabled="busy || store.assigning || !count" @click="preview">{{ busy ? '预览中…' : '预览变更' }}</button></footer>
    </section>
  </div></Teleport>
</template>

<style scoped>
.preset-apply-dialog { width: min(780px, calc(100vw - 40px)); max-width: none; border-radius: 16px; }
.modal-head { gap: 12px; }
.modal-head > div { flex: 1; }
h2 { font-size: 18px; }
.modal-head p, .note { margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 1.8; }
.scope-tabs { display: flex; gap: 8px; margin: 16px 0; }
.scope-tabs .active { border-color: var(--accent-ring); background: var(--accent-soft); color: var(--accent); }
.target-heading { display: flex; justify-content: space-between; align-items: center; margin: 18px 0 12px; font-size: 12px; }
.target-heading > div { display: flex; gap: 12px; }
.target-heading button { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; cursor: pointer; }
.target-agents { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 8px; }
.target-agents label { display: flex; align-items: center; gap: 9px; padding: 12px; border: 1px solid var(--border); border-radius: 9px; font-size: 12px; cursor: pointer; }
.target-agents .selected { border-color: var(--accent-ring); background: var(--accent-soft); }
input { accent-color: var(--accent); }
.preset-preview { margin-top: 16px; padding: 14px; border: 1px solid var(--border); border-radius: 10px; font-size: 12px; }
.preset-preview > b { color: var(--accent); }
.preset-preview > div { display: grid; gap: 6px; margin-top: 12px; }
.preset-preview small { color: var(--muted); font-size: 10px; overflow-wrap: anywhere; }
.error { margin-top: 12px; white-space: pre-wrap; color: var(--red); font-size: 12px; }
</style>
