<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { deletePreset } from '../api/tauri';
import { store, toast, ui, skillIcon } from '../store';
import { presetSkills, presetUsage, presetUsageTargets } from '../utils/presets';
import type { SkillPreset } from '../types';
import PresetEditor from '../components/PresetEditor.vue';
import PresetIcon from '../components/PresetIcon.vue';
import SkillIcon from '../components/SkillIcon.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

const keyword = ref('');
const editing = ref<SkillPreset | null>(null);
const creating = ref(false);
const deleting = ref<SkillPreset | null>(null);
const deleteBusy = ref(false);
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

// 场景包只做组合模板管理：引用统计跨全局与所有项目，只读展示，不在这里分配。
const allTargets = computed(() => presetUsageTargets(store.agents, store.config));
function usageTitle(usage: ReturnType<typeof presetUsage>) {
  if (!usage.referenced.length) return '还没有任何全局或项目 Agent 引用这个场景包';
  return usage.referenced.map(target => `${target.context} · ${target.name} ${target.coverage.count}/${target.coverage.total}`).join('\n');
}

const rows = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase();
  return presets.value.map((preset, index) => {
    const members = presetSkills(preset, store.skills);
    const skills = members.map(skill => skill.key);
    const matches = !query || `${preset.name} ${preset.categories.join(' ')} ${members.map(skill => `${skill.name} ${skill.key} ${skill.description}`).join(' ')}`.toLocaleLowerCase().includes(query);
    return { preset, members, usage: presetUsage(skills, allTargets.value), tone: (['violet', 'blue', 'mint'] as const)[index % 3], matches };
  }).filter(row => row.matches);
});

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
          <p>组合常用技能；到 Agents 或项目工作区的 Agent 面板中勾选应用。</p>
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
            <div class="card-title"><h2>{{ row.preset.name }}</h2><span class="card-sub"><i>{{ row.members.length }} 个有效技能</i><b class="usage-badge" :class="{ none: !row.usage.referenced.length }" :title="usageTitle(row.usage)">{{ row.usage.referenced.length ? `已引用 ${row.usage.referenced.length}` : '未被引用' }}</b></span></div>
            <div class="preset-menu"><button :id="`preset-menu-${row.preset.id}`" class="more-button" type="button" :aria-label="`场景包菜单 ${row.preset.name}`" aria-haspopup="menu" :aria-expanded="menu === row.preset.id" @click="menu = menu === row.preset.id ? '' : row.preset.id">•••</button><div v-if="menu === row.preset.id" class="preset-menu-panel" role="menu"><button role="menuitem" type="button" @click="edit(row.preset)">查看 / 编辑</button><button role="menuitem" class="danger-item" type="button" @click="deleting = row.preset; closeMenu()">删除场景包</button></div></div>
          </div>
          <div class="member-icons" :aria-label="`${row.members.length} 个场景包技能`">
            <SkillIcon v-for="skill in row.members.slice(0, 5)" :key="skill.key" :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" />
            <span v-if="row.members.length > 5" class="more-skills">+{{ row.members.length - 5 }}</span>
            <span v-if="!row.members.length" class="no-members">当前技能库没有匹配成员</span>
          </div>
          <p class="card-summary" :title="row.members[0]?.description || '按分类自动收纳技能，方便在项目 Agent 之间复用。'">{{ row.members[0]?.description || '按分类自动收纳技能，方便在项目 Agent 之间复用。' }}</p>
          <div class="card-tags"><span v-for="category in row.preset.categories.slice(0, 3)" :key="category">{{ category }}</span><span v-if="row.preset.categories.length > 3">+{{ row.preset.categories.length - 3 }}</span></div>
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
.card-title .card-sub { display:flex; align-items:center; gap:6px; min-width:0; margin-top:3px; }
.card-sub i { overflow:hidden; font-style:normal; text-overflow:ellipsis; white-space:nowrap; }
.usage-badge { flex-shrink:0; padding:1px 6px; border:1px solid var(--border-soft); border-radius:999px; background:var(--bg-soft); color:var(--green); font-size:9px; font-weight:600; white-space:nowrap; }
.usage-badge.none { color:var(--faint); }
.more-button { width:26px; height:26px; border:1px solid var(--border); border-radius:7px; background:var(--panel); color:var(--muted); letter-spacing:1px; cursor:pointer; }
.member-icons { display:flex; align-items:center; gap:4px; min-height:26px; margin-top:8px; }
.member-icons :deep(.skill-icon) { width:22px; height:22px; border-radius:6px; }
.more-skills { display:grid; place-items:center; width:22px; height:22px; border-radius:6px; background:var(--bg-soft); color:var(--muted); font-size:9px; }
.no-members { color:var(--faint); font-size:10px; }
.card-summary { display:-webkit-box; min-height:29px; margin:7px 0 5px; color:var(--muted); font-size:10px; line-height:1.45; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
.card-tags { display:flex; gap:4px; flex-wrap:wrap; min-height:17px; margin-top:auto; }
.card-tags span { padding:2px 6px; border:1px solid var(--border-soft); border-radius:999px; background:var(--bg-soft); color:var(--muted); font-size:8.5px; }
.empty-state { display:grid; justify-items:center; gap:8px; padding:36px 16px; text-align:center; }
.empty-state h2 { margin-top:4px; font-size:15px; }.empty-state p { max-width:460px; color:var(--muted); font-size:11px; line-height:1.7; }
.empty-state .btn { margin-top:5px; }
@media(min-width:1700px) { .preset-grid { grid-template-columns:repeat(5,minmax(0,1fr)); } }
@media(max-width:1150px) { .preset-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media(max-width:820px) { .preset-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:620px) { .presets-hero { padding:10px 12px; }.hero-copy { gap:8px; }.presets-hero :deep(.preset-icon) { width:34px!important; height:34px!important; }.presets-hero p { font-size:10px; }.library-panel { padding:9px; }.preset-grid { grid-template-columns:minmax(0,1fr); } }
</style>
