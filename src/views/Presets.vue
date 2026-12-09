<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { applyProjectAssignments, applySkillAssignments, checkProjectDirectory, deletePreset } from '../api/tauri';
import { activeProject, hasExternalSkill, isAssigned, loadAll, store, toast, ui } from '../store';
import { presetCoverage, presetSkills } from '../utils/presets';
import type { SkillPreset } from '../types';
import PresetEditor from '../components/PresetEditor.vue';
import PresetIcon from '../components/PresetIcon.vue';
import SkillIcon from '../components/SkillIcon.vue';
import AgentIcon from '../components/AgentIcon.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import PresetApplyDialog from '../components/PresetApplyDialog.vue';

const keyword = ref('');
const editing = ref<SkillPreset | null>(null);
const creating = ref(false);
const deleting = ref<SkillPreset | null>(null);
const deleteBusy = ref(false);
const applying = ref('');
const assigningTarget = ref('');
const menu = ref('');
function closeMenu(focus = false) {
  const id = menu.value; menu.value = '';
  if (focus) void nextTick(() => document.getElementById(`preset-menu-${id}`)?.focus());
}
function outside(event: PointerEvent) { if (!(event.target as Element).closest('.preset-menu')) closeMenu(); }
function keydown(event: KeyboardEvent) { if (event.key === 'Escape' && menu.value) { event.preventDefault(); closeMenu(true); } }
onMounted(() => { document.addEventListener('pointerdown', outside); document.addEventListener('keydown', keydown); });
onUnmounted(() => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keydown); });
const presets = computed(() => store.config?.presets ?? []);
const targetScope = computed(() => ui.scope === 'project' && activeProject.value ? 'project' as const : 'global' as const);
const targetAgents = computed(() => targetScope.value === 'project'
  ? (activeProject.value?.agents || []).map(agent => ({
      id: agent.agent_id,
      name: store.config?.agents.find(def => def.id === agent.agent_id)?.name || agent.agent_id,
      skills: agent.enabled_skills,
      projectId: activeProject.value?.id || '',
      context: activeProject.value?.name || '当前项目',
    }))
  : store.agents.map(agent => ({
      id: agent.agent.id,
      name: agent.agent.name,
      skills: agent.assigned_skills,
      projectId: '',
      context: '全局',
    })));

const rows = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase();
  return presets.value.map((preset, index) => {
    const members = presetSkills(preset, store.skills);
    const skills = members.map(skill => skill.key);
    const targets = targetAgents.value.map(agent => ({
      id: agent.id, agentId: agent.id, name: agent.name, context: agent.context, projectId: agent.projectId,
      coverage: presetCoverage(skills, agent.skills),
    }));
    const matches = !query || `${preset.name} ${preset.categories.join(' ')} ${members.map(skill => `${skill.name} ${skill.key} ${skill.description}`).join(' ')}`.toLocaleLowerCase().includes(query);
    return { preset, members, targets, tone: (['violet', 'blue', 'mint'] as const)[index % 3], matches };
  }).filter(row => row.matches);
});


function checkResult(result: Awaited<ReturnType<typeof applySkillAssignments>>) {
  if (!result.ok || result.actions.some(action => !action.ok)) {
    throw new Error([result.summary, ...result.actions.filter(action => !action.ok).map(action => action.message)].join('\n'));
  }
}

async function toggleTarget(preset: SkillPreset, target: { agentId: string; projectId: string; name: string; coverage: { full: boolean } }) {
  const lock = [preset.id, target.projectId, target.agentId].join(':');
  if (store.assigning || assigningTarget.value) return;
  const enabled = !target.coverage.full;
  const changes = presetSkills(preset, store.skills).flatMap(skill => {
    const current = target.projectId
      ? store.config?.projects?.find(project => project.id === target.projectId)?.agents.find(agent => agent.agent_id === target.agentId)?.enabled_skills.includes(skill.key) || false
      : isAssigned(target.agentId, skill.key);
    if (current === enabled || !target.projectId && enabled && hasExternalSkill(target.agentId, skill.key)) return [];
    return [{ agent_id: target.agentId, skill_key: skill.key, enabled }];
  });
  if (!changes.length) { toast(enabled ? '当前没有可分配的技能' : '该 Agent 尚未分配此场景包'); return; }
  assigningTarget.value = lock;
  store.assigning = true;
  try {
    if (target.projectId) {
      await checkProjectDirectory(target.projectId);
      checkResult(await applyProjectAssignments(target.projectId, target.agentId, changes, true));
      checkResult(await applyProjectAssignments(target.projectId, target.agentId, changes));
    } else {
      checkResult(await applySkillAssignments(changes, true));
      checkResult(await applySkillAssignments(changes));
    }
    toast('已为 ' + target.name + ' ' + (enabled ? '分配' : '取消') + '「' + preset.name + '」', 'success');
    await loadAll(true);
  } catch (error) { toast(String(error), 'error'); }
  finally { store.assigning = false; assigningTarget.value = ''; }
}

function edit(preset: SkillPreset) {
  closeMenu();
  editing.value = preset;
  creating.value = false;
}
function create() {
  editing.value = null;
  creating.value = true;
}
function closeEditor() {
  editing.value = null;
  creating.value = false;
  ui.presetId = '';
}
async function confirmDelete() {
  if (!deleting.value || deleteBusy.value) return;
  deleteBusy.value = true;
  try {
    store.config = await deletePreset(deleting.value.id);
    toast('场景包已删除；已分配的技能不会被移除', 'success');
    deleting.value = null;
  } catch (error) {
    toast(String(error), 'error');
  } finally {
    deleteBusy.value = false;
  }
}

watch(() => ui.presetId, id => {
  if (!id) return;
  const preset = presets.value.find(item => item.id === id);
  if (preset) edit(preset);
}, { immediate: true });
</script>

<template>
  <main class="presets-page">
    <header class="presets-hero">
      <div class="hero-copy">
        <PresetIcon :size="42" />
        <div>
          <div class="eyebrow">PROJECT TOOLKITS</div>
          <h1>场景包</h1>
          <p>组合常用技能，按需分配到全局或项目中的 Agent。</p>
        </div>
      </div>
      <button class="btn primary create-btn" type="button" @click="create">＋ 新建场景包</button>
    </header>

    <section class="library-panel" aria-label="场景包仓库">
      <div class="library-toolbar">
        <label class="search-box">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>
          <input v-model="keyword" class="input" aria-label="搜索场景包" placeholder="搜索场景包、技能名称或分类…" />
        </label>
        <span class="result-count">{{ rows.length }} 个场景包</span>
      </div>

      <div v-if="rows.length" class="preset-grid">
        <article v-for="row in rows" :key="row.preset.id" class="preset-card" :data-preset-id="row.preset.id">
          <div class="card-heading">
            <PresetIcon :size="38" :tone="row.tone" />
            <div class="card-title"><h2>{{ row.preset.name }}</h2><span>{{ row.members.length }} 个有效技能</span></div>
            <div class="preset-menu"><button :id="`preset-menu-${row.preset.id}`" class="more-button" type="button" :aria-label="`场景包菜单 ${row.preset.name}`" aria-haspopup="menu" :aria-expanded="menu === row.preset.id" @click="menu = menu === row.preset.id ? '' : row.preset.id">•••</button><div v-if="menu === row.preset.id" class="preset-menu-panel" role="menu"><button role="menuitem" type="button" @click="edit(row.preset)">查看 / 编辑</button><button role="menuitem" class="danger-item" type="button" @click="deleting = row.preset; closeMenu()">删除场景包</button></div></div>
          </div>
          <div class="member-icons" :aria-label="`${row.members.length} 个场景包技能`">
            <SkillIcon v-for="skill in row.members.slice(0, 5)" :key="skill.key" :name="skill.name" :identity="skill.key" :description="skill.description" :src="skill.icon_b64" />
            <span v-if="row.members.length > 5" class="more-skills">+{{ row.members.length - 5 }}</span>
            <span v-if="!row.members.length" class="no-members">当前技能库没有匹配成员</span>
          </div>
          <p class="card-summary" :title="row.members[0]?.description || '按分类自动收纳技能，方便在项目 Agent 之间复用。'">{{ row.members[0]?.description || '按分类自动收纳技能，方便在项目 Agent 之间复用。' }}</p>
          <div class="card-tags"><span v-for="category in row.preset.categories.slice(0, 3)" :key="category">{{ category }}</span><span v-if="row.preset.categories.length > 3">+{{ row.preset.categories.length - 3 }}</span></div>
          <div class="assigned-row">
            <div class='assigned-icons' aria-label='当前范围 Agent'>
              <button v-for='target in row.targets' :key='target.id' type='button' class='assigned-agent' :class="target.coverage.full ? 'complete' : target.coverage.partial ? 'partial' : 'empty'" :disabled='store.assigning || !row.members.length' :aria-label='target.name' :title='target.name + " · " + target.context + " · " + target.coverage.count + "/" + target.coverage.total' :aria-pressed='target.coverage.full' @click='toggleTarget(row.preset, target)'>
                <AgentIcon :id='target.agentId' :name='target.name' :size='21' />
                <i v-if='assigningTarget === row.preset.id + ":" + target.projectId + ":" + target.agentId' class='target-spinner' />
              </button>
              <span v-if='!row.targets.length' class='no-members'>此范围暂无可用 Agent</span>
            </div>
            <span>{{ row.targets.filter(target => target.coverage.count).length }}/{{ row.targets.length }} 个目标已分配 · {{ targetScope === 'project' ? activeProject?.name : '全局' }}</span>
          </div>
          <footer class="card-actions">
            <button class="btn primary" type="button" @click="applying = row.preset.id">更多应用选项 →</button>
          </footer>
        </article>
      </div>
      <div v-else class="empty-state">
        <PresetIcon :size="68" />
        <h2>{{ keyword ? '没有匹配的场景包' : '创建第一个场景包' }}</h2>
        <p>{{ keyword ? '换个关键词搜索技能名称或分类。' : '按分类筛选并勾选技能，保存后可分配给全局或项目 Agent。' }}</p>
        <button v-if="!keyword" class="btn primary" type="button" @click="create">＋ 新建场景包</button>
      </div>
    </section>

    <PresetEditor v-if="creating || editing" :preset="editing || undefined" @close="closeEditor" @saved="closeEditor" />
    <PresetApplyDialog v-if="applying" :preset-id="applying" @close="applying = ''" />
    <ConfirmDialog
      :open="!!deleting"
      title="删除场景包"
      :message="`确定删除「${deleting?.name || ''}」吗？已经分配给 Agent 的技能会保留。`"
      confirm-text="删除场景包"
      danger
      :busy="deleteBusy"
      @confirm="confirmDelete"
      @cancel="deleting = null"
    />
  </main>
</template>

<style scoped>
.preset-menu { position: relative; }
.preset-menu-panel { position: absolute; z-index: 10; top: calc(100% + 7px); right: 0; display: grid; gap: 3px; min-width: 150px; padding: 6px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel-solid); box-shadow: var(--shadow-modal); }
.preset-menu-panel button { padding: 9px 12px; border: 0; border-radius: 6px; background: none; color: var(--text); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.preset-menu-panel button:hover { background: var(--bg-soft); }
.preset-menu-panel .danger-item { color: var(--red); }
.presets-page { display:grid; gap:12px; min-width:0; }
.presets-hero { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:12px 16px; border:1px solid var(--glass-rim); border-radius:12px; background:linear-gradient(115deg,color-mix(in srgb,var(--accent-soft) 58%,var(--panel-solid)),var(--panel-solid) 70%); box-shadow:var(--glass-highlight); }
.hero-copy { display:flex; align-items:center; gap:12px; min-width:0; }
.eyebrow { margin-bottom:2px; color:var(--accent); font-size:9px; font-weight:700; letter-spacing:.12em; }
.presets-hero h1 { font-size:19px; font-weight:700; line-height:1.25; }
.presets-hero p { margin:3px 0 0; color:var(--muted); font-size:11px; line-height:1.5; }
.create-btn { min-height:30px; padding:5px 10px; font-size:11px; white-space:nowrap; }
.library-panel { padding:12px; border:1px solid var(--border); border-radius:12px; background:var(--panel); box-shadow:var(--glass-highlight); }
.library-toolbar { display:flex; align-items:center; gap:10px; margin-bottom:10px; }
.search-box { display:flex; align-items:center; gap:8px; flex:1; min-width:0; padding:0 9px; border:1px solid var(--border); border-radius:8px; background:var(--panel-solid); }
.search-box svg { width:15px; height:15px; fill:none; stroke:var(--muted); stroke-width:1.7; stroke-linecap:round; }
.search-box .input { min-width:0; min-height:30px; padding:5px 0; border:0; background:transparent; box-shadow:none; font-size:11px; }
.result-count { color:var(--muted); font-size:10px; white-space:nowrap; }
.preset-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
.preset-card { display:flex; flex-direction:column; min-width:0; min-height:218px; padding:12px; border:1px solid var(--border); border-radius:12px; background:linear-gradient(155deg,var(--panel-solid),var(--panel)); box-shadow:var(--glass-highlight),0 5px 16px color-mix(in srgb,var(--text) 3%,transparent); transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease; }
.preset-card:hover { transform:translateY(-1px); border-color:color-mix(in srgb,var(--accent) 36%,var(--border)); box-shadow:var(--glass-highlight),0 9px 22px color-mix(in srgb,var(--accent) 8%,transparent); }
.card-heading { display:flex; align-items:center; gap:9px; }
.card-title { flex:1; min-width:0; }
.card-title h2 { overflow:hidden; color:var(--text); font-size:12px; font-weight:650; text-overflow:ellipsis; white-space:nowrap; }
.card-title span { display:block; margin-top:2px; color:var(--muted); font-size:9.5px; }
.more-button { width:26px; height:26px; border:1px solid var(--border); border-radius:7px; background:var(--panel); color:var(--muted); letter-spacing:1px; cursor:pointer; }
.member-icons { display:flex; align-items:center; gap:4px; min-height:26px; margin-top:8px; }
.member-icons :deep(.skill-icon) { width:22px; height:22px; border-radius:6px; }
.more-skills,.assigned-overflow { display:grid; place-items:center; width:22px; height:22px; border-radius:6px; background:var(--bg-soft); color:var(--muted); font-size:9px; }
.no-members { color:var(--faint); font-size:10px; }
.card-summary { display:-webkit-box; min-height:29px; margin:7px 0 5px; color:var(--muted); font-size:10px; line-height:1.45; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.card-tags { display:flex; gap:4px; flex-wrap:wrap; min-height:17px; }
.card-tags span { padding:2px 6px; border:1px solid var(--border-soft); border-radius:999px; background:var(--bg-soft); color:var(--muted); font-size:8.5px; }
.assigned-row { display:flex; align-items:center; justify-content:space-between; gap:6px; margin-top:auto; padding:8px 0 6px; border-top:1px solid var(--border-soft); color:var(--muted); font-size:9px; }
.assigned-icons { display:flex; align-items:center; gap:2px; }
.assigned-agent { position:relative; display:inline-grid; place-items:center; width:23px; height:23px; padding:0; border:1px solid var(--border); border-radius:7px; background:var(--panel-solid); cursor:pointer; transition:transform .15s,border-color .15s,background-color .15s; }
.assigned-agent:hover:not(:disabled) { transform:translateY(-1px); border-color:var(--accent); background:var(--accent-soft); }
.assigned-agent:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.assigned-agent:disabled { cursor:not-allowed; opacity:.55; }
.assigned-agent:after { position:absolute; right:-2px; bottom:-2px; width:6px; height:6px; border:1px solid var(--panel-solid); border-radius:50%; background:var(--green); content:""; }
.assigned-agent.partial:after { background:var(--amber); }.assigned-agent.empty:after { background:var(--faint); }
.target-spinner { position:absolute; inset:-2px; border:2px solid var(--accent); border-right-color:transparent; border-radius:9px; animation:target-spin .7s linear infinite; }
@keyframes target-spin { to { transform:rotate(360deg); } }
.card-actions { display:flex; justify-content:flex-end; gap:6px; }
.card-actions .btn { min-height:26px; padding:4px 8px; font-size:9.5px; }
.empty-state { display:grid; justify-items:center; gap:8px; padding:36px 16px; text-align:center; }
.empty-state h2 { margin-top:4px; font-size:15px; }.empty-state p { max-width:460px; color:var(--muted); font-size:11px; line-height:1.7; }
.empty-state .btn { margin-top:5px; }
@media(min-width:1700px) { .preset-grid { grid-template-columns:repeat(5,minmax(0,1fr)); } }
@media(max-width:1150px) { .preset-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media(max-width:820px) { .preset-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:620px) { .presets-hero { padding:10px 12px; }.hero-copy { gap:8px; }.presets-hero :deep(.preset-icon) { width:34px!important; height:34px!important; }.presets-hero p { font-size:10px; }.library-panel { padding:9px; }.preset-grid { grid-template-columns:minmax(0,1fr); }.card-actions { justify-content:stretch; }.card-actions .btn { flex:1; padding:5px; } }
</style>
