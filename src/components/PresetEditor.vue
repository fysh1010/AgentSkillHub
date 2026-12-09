<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { savePreset } from '../api/tauri';
import { store, toast, skillIcon } from '../store';
import { categoryLabel, inSkillCategory, ROOT_CATEGORY, skillCategories } from '../utils/skillCategories';
import { presetSkills } from '../utils/presets';
import type { SkillInfo, SkillPreset } from '../types';
import SkillReadOnlyDrawer from './SkillReadOnlyDrawer.vue';
import PresetIcon from './PresetIcon.vue';
import SkillIcon from './SkillIcon.vue';
import { useEsc } from '../composables/useEsc';

const props = defineProps<{ preset?: SkillPreset }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const name = ref(props.preset?.name || '');
// 旧版分类组合转为当前明确成员；保留暂时缺失的显式 key。
const keys = ref([...new Set([...(props.preset?.skills || []), ...(props.preset ? presetSkills(props.preset, store.skills).map(s => s.key) : [])])]);
const category = ref('');
const keyword = ref('');
const busy = ref(false);
const error = ref('');
const detail = ref<SkillInfo | null>(null);
const onlySelected = ref(false);
const panel = ref<HTMLElement>();
let opener: HTMLElement | null = null;
const options = computed(() => skillCategories(store.skills));
const draft = computed<SkillPreset>(() => ({ id: props.preset?.id || '', name: name.value.trim(), skills: keys.value, categories: [], updated_ts: 0 }));
const members = computed(() => presetSkills(draft.value, store.skills));
const effective = computed(() => new Set(members.value.map(s => s.key)));
const missing = computed(() => keys.value.filter(key => !store.skills.some(s => s.key === key)));
const visible = computed(() => store.skills.filter(s => inSkillCategory(s.category, category.value) && (!onlySelected.value || effective.value.has(s.key)) && `${s.name} ${s.key} ${s.description}`.toLowerCase().includes(keyword.value.trim().toLowerCase())));
function select(mode: 'all' | 'none' | 'invert') {
  const next = new Set(keys.value);
  for (const skill of visible.value) {
    if (mode === 'none' || mode === 'invert' && next.has(skill.key)) next.delete(skill.key);
    else next.add(skill.key);
  }
  keys.value = [...next];
}
function toggle(key: string) { keys.value = keys.value.includes(key) ? keys.value.filter(k => k !== key) : [...keys.value, key]; }
function close() { if (!busy.value && !detail.value) emit('close'); }
async function save() {
  if (busy.value) return;
  if (!name.value.trim() || !members.value.length) { error.value = '请填写名称，并勾选至少一个有效技能'; return; }
  busy.value = true; error.value = '';
  try {
    store.config = await savePreset(draft.value.id, draft.value.name, [...keys.value], []);
    toast(props.preset ? '场景包已更新，已分配项目可预览补齐新增技能' : '场景包已创建', 'success');
    emit('saved');
  } catch (e) { error.value = String(e); }
  finally { busy.value = false; }
}
useEsc(close);
onMounted(async () => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  await nextTick();
  panel.value?.querySelector<HTMLInputElement>('input[aria-label="场景包名称"]')?.focus();
});
onUnmounted(() => { if (opener?.isConnected) opener.focus(); });
</script>
<template>
 <Teleport to="body"><div class="modal-mask preset-editor-mask" @click.self="close">
  <section ref="panel" class="modal preset-editor" role="dialog" aria-modal="true" aria-labelledby="preset-editor-title" :inert="!!detail" :aria-hidden="detail ? 'true' : undefined">
   <header class="editor-hero">
    <PresetIcon :size="64" />
    <div class="editor-title"><span class="eyebrow">场景包工作台</span><b id="preset-editor-title">{{ preset ? '查看 / 编辑场景包' : '新建场景包' }}</b><small>把常用能力收进一个包，随时分配给项目 Agent</small></div>
    <button class="btn ghost" :disabled="busy" aria-label="关闭场景包编辑" @click="close">✕</button>
   </header>
   <div class="editor-layout">
   <aside class="editor-settings">
    <label class="field"><span>名称</span><input v-model="name" class="input" aria-label="场景包名称" :disabled="busy" placeholder="例如：项目开发套件" /></label>
    <div class="selection-summary"><strong>{{ members.length }}</strong><span>个技能已加入场景包<small>只保存你明确勾选的技能</small></span></div>
    <p class="hint">在右侧按分类筛选，再勾选需要的技能。切换分类会保留其他分类中已勾选的技能。</p>
    <div v-if="missing.length" class="missing"><p>暂不可用的技能 · {{ missing.length }}</p><div v-for="key in missing" :key="key"><span>{{ key }}</span><button :disabled="busy" @click="toggle(key)">移出此包</button></div></div>
    <p class="settings-note">保存后可应用到全局 Agent，或指定项目中的 Agent。</p>
   </aside>
   <div class="modal-body editor-catalog">
    <div class="catalog-heading"><h2>选择技能</h2><label class="selected-filter"><input v-model="onlySelected" type="checkbox" />只看已选</label></div>
    <div class="pick-head"><b>当前筛选 {{ visible.length }} 项 · 已选 {{ members.length }} 项</b><div role="group" aria-label="选择当前筛选技能"><button :disabled="busy || !visible.length" @click="select('all')">全选</button><button :disabled="busy || !visible.length" @click="select('none')">全不选</button><button :disabled="busy || !visible.length" @click="select('invert')">反选</button></div></div>
    <div class="catalog-filters"><input v-model="keyword" class="input" aria-label="搜索场景包技能" placeholder="搜索名称、描述或路径…" /><select v-model="category" class="input" aria-label="按场景包技能分类筛选"><option value="">全部分类</option><option :value="ROOT_CATEGORY">未分类</option><option v-for="item in options" :key="item" :value="item">{{ categoryLabel(item) }}</option></select></div>
    <div class="pick-rows"><div v-for="skill in visible" :key="skill.key" class="pick-row" :class="{ on: effective.has(skill.key) }">
     <input type="checkbox" :checked="effective.has(skill.key)" :disabled="busy" :aria-label="'包含技能 ' + skill.name" @change="toggle(skill.key)" />
     <SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" />
     <div><b>{{ skill.name }}</b><small>{{ skill.key }}</small><p>{{ skill.description }}</p></div>
     <button :aria-label="'查看场景包技能 ' + skill.name" @click="detail = skill">查看</button>
    </div><div v-if="!visible.length" class="catalog-empty">{{ onlySelected ? '没有匹配的已选技能，可关闭「只看已选」继续添加。' : '没有匹配的技能，请调整搜索条件。' }}</div></div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
   </div>
   </div>
   <footer class="modal-foot"><span class="footer-summary">{{ members.length }} 个技能 · 保存组合后可在多个项目复用</span><button class="btn" :disabled="busy" @click="close">取消</button><button class="btn primary" :disabled="busy" @click="save">{{ busy ? '保存中…' : '保存场景包' }}</button></footer>
  </section>
 </div></Teleport>
 <SkillReadOnlyDrawer :skill="detail" :context="name || '场景包'" :layer="120" @close="detail = null" />
</template>
<style scoped>
.preset-editor-mask { z-index: 110; }
.preset-editor { display: flex; flex-direction: column; width: min(1180px, calc(100vw - 48px)); max-width: none; height: min(820px, 90vh); max-height: 94vh; border-radius: 20px; overflow: hidden; }
.editor-hero { display: flex; align-items: center; gap: 18px; flex-shrink: 0; padding: 22px 26px; border-bottom: 1px solid var(--border-soft); background: linear-gradient(120deg, var(--accent-soft), var(--panel-solid) 75%); }
.editor-title { display: grid; flex: 1; gap: 5px; min-width: 0; }
.eyebrow { color: var(--accent); font-size: 10px; font-weight: 650; letter-spacing: .12em; }
.editor-title > b { font-size: 22px; }
.editor-title small { color: var(--muted); font-size: 12px; }
.editor-layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); flex: 1; min-height: 0; }
.editor-settings { overflow: auto; padding: 24px; border-right: 1px solid var(--border-soft); background: var(--bg-soft); }
.field { display: grid; gap: 9px; font-size: 12px; font-weight: 600; }
.field .input { width: 100%; min-width: 0; font-size: 13px; font-weight: 400; }
.selection-summary { display: flex; align-items: center; gap: 12px; margin: 22px 0; padding: 18px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--panel-solid); }
.selection-summary strong { color: var(--accent); font-size: 34px; line-height: 1; }
.selection-summary span { color: var(--text); font-size: 12px; }
.selection-summary small { display: block; margin-top: 6px; color: var(--muted); font-size: 10px; line-height: 1.6; }
.category-picker { margin: 18px 0 12px; font-size: 12px; }
.category-picker summary { cursor: pointer; line-height: 1.8; }
.category-picker summary span { display: block; padding-left: 15px; color: var(--muted); font-size: 11px; }
.category-picker > div { display: grid; gap: 12px; padding: 16px 0; }
.category-picker label { display: flex; align-items: flex-start; gap: 7px; overflow-wrap: anywhere; line-height: 1.5; }
.category-picker input { margin-top: 2px; flex-shrink: 0; }
.hint, .settings-note { color: var(--muted); font-size: 11px; line-height: 1.8; }
.settings-note { margin-top: 24px; padding-top: 18px; border-top: 1px solid var(--border); }
.editor-catalog { display: flex; flex-direction: column; min-height: 0; min-width: 0; padding: 24px; overflow: hidden; }
.catalog-heading, .pick-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; flex-shrink: 0; }
.catalog-heading h2 { font-size: 16px; }
.selected-filter { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
.pick-head { margin: 16px 0 12px; font-size: 11px; color: var(--muted); }
.pick-head > div { display: flex; gap: 14px; }
.editor-catalog > .input { flex-shrink: 0; font-size: 12px; }
.catalog-filters { display: flex; flex-shrink: 0; gap: 9px; }
.catalog-filters input { flex: 1; min-width: 0; }
.catalog-filters select { width: 190px; min-width: 0; }
button:not(.btn) { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; cursor: pointer; }
button:disabled { opacity: .5; cursor: not-allowed; }
.pick-rows { flex: 1; min-height: 80px; overflow: auto; margin-top: 14px; border: 1px solid var(--border); border-radius: 12px; }
.pick-row { display: flex; align-items: center; gap: 13px; min-height: 90px; padding: 15px; border-bottom: 1px solid var(--border-soft); }
.pick-row:last-child { border-bottom: 0; }
.pick-row.on { background: color-mix(in srgb, var(--accent-soft) 60%, var(--panel-solid)); }
.pick-row > input { width: 16px; height: 16px; flex-shrink: 0; }
.pick-row > div { flex: 1; min-width: 0; }
.pick-row b { font-size: 13px; }
.pick-row small { display: block; margin-top: 4px; color: var(--faint); font-size: 10px; overflow-wrap: anywhere; }
.pick-row p { display: -webkit-box; margin: 5px 0 0; overflow: hidden; color: var(--muted); font-size: 12px; line-height: 1.65; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.pick-row > button { flex-shrink: 0; padding: 5px 8px; }
.catalog-empty { padding: 36px 20px; color: var(--muted); font-size: 12px; line-height: 1.8; text-align: center; }
.missing { margin-top: 16px; color: var(--amber); font-size: 11px; overflow-wrap: anywhere; }
.missing > div { display: flex; justify-content: space-between; gap: 8px; margin-top: 9px; }
.missing span { min-width: 0; }
.missing button { white-space: nowrap; }
.error { margin-top: 10px; color: var(--red); font-size: 12px; white-space: pre-wrap; }
.modal-foot { flex-shrink: 0; gap: 10px; padding: 16px 24px; }
.footer-summary { flex: 1; color: var(--muted); font-size: 11px; }
input[type=checkbox] { accent-color: var(--accent); }
@media (max-width: 780px) {
  .preset-editor { width: calc(100vw - 24px); height: 94vh; }
  .editor-layout { grid-template-columns: 220px minmax(0, 1fr); }
  .editor-settings, .editor-catalog { padding: 16px; }
  .editor-hero { gap: 12px; padding: 16px; }
  .editor-title > b { font-size: 18px; }
  .footer-summary { display: none; }
}
@media (max-width: 560px) {
  .editor-layout { display: flex; flex-direction: column; overflow: auto; }
  .editor-settings { overflow: visible; border-right: 0; border-bottom: 1px solid var(--border); }
  .selection-summary { margin: 12px 0; padding: 12px; }
  .selection-summary strong { font-size: 26px; }
  .settings-note { display: none; }
  .editor-catalog { min-height: 420px; overflow: visible; }
  .pick-rows { min-height: 240px; }
  .editor-title small { font-size: 10px; }
}
</style>
