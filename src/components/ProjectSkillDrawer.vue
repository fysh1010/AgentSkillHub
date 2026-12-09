<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { applyProjectAssignments } from "../api/tauri";
import { ensureTranslate, loadAll, skillIcon, store, toast } from "../store";
import { categoryLabel, inSkillCategory, ROOT_CATEGORY, skillCategories } from "../utils/skillCategories";
import { usePagination } from "../composables/usePagination";
import type { DeployResult, SkillAssignment, SkillInfo } from "../types";
import SkillIcon from "./SkillIcon.vue";
import SkillReadOnlyDrawer from "./SkillReadOnlyDrawer.vue";
import PresetGroups from "./PresetGroups.vue";

/** 项目 Agent 的资源面板：技能与场景包两类资源，页签由工作区统一控制。 */
const props = defineProps<{ projectId: string; agentId: string; resource?: "skills" | "presets"; blocked?: boolean }>();
const keyword = ref("");
const category = ref("");
const onlyAssigned = ref(false);
const saving = ref(false);
const saveError = ref("");
const detailSkill = ref<SkillInfo | null>(null);
const detailOpen = ref(false);
const resource = computed(() => props.resource ?? "skills");
const project = computed(() => store.config?.projects?.find(p => p.id === props.projectId));
const agent = computed(() => project.value?.agents.find(a => a.agent_id === props.agentId));
const name = computed(() => store.config?.agents.find(a => a.id === props.agentId)?.name || props.agentId);
const busy = computed(() => saving.value || store.assigning || props.blocked === true);
const categories = computed(() => skillCategories(store.skills));
const enabledKeys = computed(() => new Set(agent.value?.enabled_skills ?? []));
const skills = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return store.skills.filter(skill => inSkillCategory(skill.category, category.value)
    && (!kw || `${skill.name} ${skill.description} ${skill.key}`.toLowerCase().includes(kw))
    && (!onlyAssigned.value || enabledKeys.value.has(skill.key)))
    .sort((a, b) => Number(enabledKeys.value.has(b.key)) - Number(enabledKeys.value.has(a.key)) || a.name.localeCompare(b.name, "zh"));
});
const selectedCount = computed(() => skills.value.filter(skill => enabledKeys.value.has(skill.key)).length);
const PAGE_SIZE = 60;
const { page, pageCount, paged } = usePagination(skills, PAGE_SIZE);
function goPage(target: number) {
  page.value = Math.min(Math.max(1, target), pageCount.value);
}
watch(categories, values => { if (category.value && category.value !== ROOT_CATEGORY && !values.includes(category.value)) category.value = ""; });
watch(() => store.skills.find(skill => skill.key === detailSkill.value?.key), skill => {
  if (detailSkill.value) detailSkill.value = skill ?? null;
});
watch(detailSkill, async value => {
  if (!value) { detailOpen.value = false; return; }
  // 先让详情抽屉记录触发按钮，再屏蔽后方分配面板，关闭时可返回原入口。
  await nextTick();
  detailOpen.value = !!detailSkill.value;
});

async function saveChanges(changes: SkillAssignment[]) {
  if (busy.value || !agent.value || !changes.length) return;
  saving.value = true;
  store.assigning = true;
  saveError.value = "";
  try {
    // 复用项目分配的目录与同名冲突保护；先整体干跑，再落地同一批变更。
    const preview = await applyProjectAssignments(props.projectId, props.agentId, changes, true);
    checkResult(preview);
    const result = await applyProjectAssignments(props.projectId, props.agentId, changes);
    checkResult(result);
    toast(`已更新 ${name.value} 的 ${changes.length} 项项目技能分配`, "success");
  } catch (e) { saveError.value = String(e); }
  finally {
    try { await loadAll(true); }
    catch (e) { saveError.value = [saveError.value, `刷新项目状态失败：${String(e)}`].filter(Boolean).join("\n"); }
    finally { store.assigning = false; saving.value = false; }
  }
}
function checkResult(result: DeployResult) {
  const failed = result.actions.filter(action => !action.ok);
  if (!result.ok || failed.length) throw new Error([result.summary, ...failed.map(action => `${action.skill_key}：${action.message}`)].join("\n"));
}
function toggle(key: string, event: Event) {
  // 保存成功前保持已确认状态；目录冲突等失败时不留下浏览器原生勾选的假象。
  (event.target as HTMLInputElement).checked = enabledKeys.value.has(key);
  void saveChanges([{ agent_id: props.agentId, skill_key: key, enabled: !enabledKeys.value.has(key) }]);
}
function select(mode: "all" | "none" | "invert") {
  const changes = skills.value.flatMap(skill => {
    const current = enabledKeys.value.has(skill.key);
    const enabled = mode === "invert" ? !current : mode === "all";
    return enabled === current ? [] : [{ agent_id: props.agentId, skill_key: skill.key, enabled }];
  });
  void saveChanges(changes);
}
</script>

<template>
  <section class="project-assignment-inline" :aria-label="`${name} 的项目技能与场景包`">
    <div class="project-assignment-drawer" :data-project-id="projectId" :data-agent-id="agentId" :inert="detailOpen" :aria-hidden="detailOpen ? 'true' : undefined">
      <div class="drawer-body">
        <section class="assign-toolbar">
          <div class="assign-heading"><b>{{ resource === 'skills' ? '为此 Agent 选择技能' : '为此 Agent 勾选场景包' }}</b><span>仅作用于当前项目</span></div>
          <div class="assign-tools">
            <input v-model="keyword" class="input" placeholder="搜索技能名称 / 标识 / 描述…" aria-label="搜索项目 Agent 技能" :disabled="busy" />
            <select v-if="resource === 'skills'" v-model="category" class="input" aria-label="按项目技能分类筛选" :disabled="busy"><option value="">全部分类</option><option :value="ROOT_CATEGORY">未分类</option><option v-for="item in categories" :key="item" :value="item">{{ categoryLabel(item) }}</option></select>
          </div>
          <div v-if="resource === 'skills'" class="selection-bar"><span aria-live="polite">当前筛选 {{ skills.length }} 项 · 已选 {{ selectedCount }} 项</span><div class="selection-actions" role="group" aria-label="批量分配当前项目 Agent 的筛选技能"><button class="btn" type="button" :disabled="busy || !skills.length || selectedCount === skills.length" @click="select('all')">全选</button><button class="btn" type="button" :disabled="busy || !selectedCount" @click="select('none')">全不选</button><button class="btn" type="button" :disabled="busy || !skills.length" @click="select('invert')">反选</button></div></div>
          <label v-if="resource === 'skills'" class="assigned-filter"><input v-model="onlyAssigned" type="checkbox" :disabled="busy" />只看已分配</label>
          <p v-if="saveError" class="save-error" role="alert">{{ saveError }}</p>
        </section>
        <PresetGroups v-show="resource === 'presets'" :agent-id="agentId" :project-id="projectId" :keyword="keyword" :busy="busy" @detail="detailSkill = $event" @assign="saveChanges" />
        <div v-show="resource === 'skills'" class="assign-list" :aria-busy="busy">
          <label v-for="skill in paged" :key="skill.key" class="assign-row" :class="{ assigned: enabledKeys.has(skill.key) }">
            <SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" />
            <span class="skill-copy"><button class="skill-name" type="button" :title="skill.key" :aria-label="`查看项目技能详情 ${skill.name}`" :disabled="busy" @click.stop.prevent="detailSkill = skill">{{ skill.name }}</button><span class="skill-description" :title="skill.description">{{ ensureTranslate(skill.description) || '暂无描述' }}</span></span>
            <input class="toggle-input" type="checkbox" role="switch" :checked="enabledKeys.has(skill.key)" :disabled="busy" :aria-label="`为 ${name} ${enabledKeys.has(skill.key) ? '取消分配' : '分配'}项目技能 ${skill.name}`" @change="toggle(skill.key, $event)" />
          </label>
          <p v-if="!skills.length" class="empty-message">{{ store.skills.length ? '没有匹配的技能，请调整分类或搜索条件。' : '技能库为空，请先安装或导入技能。' }}</p>
        </div>
        <nav v-if="pageCount > 1" class="assign-pagination" aria-label="项目技能分页">
          <span>第 {{ (page - 1) * PAGE_SIZE + 1 }}–{{ Math.min(page * PAGE_SIZE, skills.length) }} 项，共 {{ skills.length }} 个</span>
          <button class="btn" type="button" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
          <span aria-live="polite">{{ page }} / {{ pageCount }}</span>
          <button class="btn" type="button" :disabled="page >= pageCount" @click="goPage(page + 1)">下一页</button>
        </nav>
      </div>
      <footer class="drawer-footer"><span aria-live="polite">{{ blocked ? '项目目录不可用，请先重新定位' : busy ? '正在保存，请稍候…' : '勾选后立即保存到此项目 Agent' }}</span></footer>
    </div>
  </section>
  <SkillReadOnlyDrawer :skill="detailSkill" :context="project?.name || project?.path" @close="detailSkill = null" />
</template>

<style scoped>
/* 高度由项目工作区统一控制，保证技能/场景包面板占满右侧可用空间。 */
.project-assignment-inline { min-width: 0; }
.project-assignment-drawer { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; min-width: 0; overflow: hidden; border: 1px solid var(--border); border-radius: 9px; background: var(--panel-solid); color: var(--text); }
.drawer-body { flex: 1; min-height: 0; min-width: 0; overflow: auto; padding: 0 14px 12px; }
.assign-toolbar { position: sticky; top: 0; z-index: 3; margin: 0 -14px 8px; padding: 9px 14px 7px; border-bottom: 1px solid var(--border-soft); background: var(--panel-solid); }
.assign-heading { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 8px; }
.assign-heading b { font-size: 13px; }
.assign-heading > span { color: var(--faint); font-size: 11px; }
.assign-tools { display: flex; gap: 6px; margin: 8px 0 6px; }
.assign-tools .input { min-width: 0; min-height: 33px; padding: 6px 9px; font-size: 12px; }
.assign-tools input { flex: 1; }
.assign-tools select { width: 180px; flex-shrink: 0; }
.selection-bar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 7px 12px; color: var(--muted); font-size: 11px; }
.selection-actions { display: flex; gap: 5px; }
.selection-actions .btn { padding: 3px 8px; font-size: 11px; }
.assigned-filter { display: inline-flex; align-items: center; gap: 5px; margin-top: 6px; color: var(--muted); font-size: 11px; }
.assigned-filter input { accent-color: var(--accent); }
.save-error { margin-top: 10px; color: var(--red); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.assign-list { border: var(--border-width) solid var(--border-soft); border-radius: var(--radius); overflow: hidden; }
.assign-row { display: flex; align-items: center; gap: 10px; min-height: 66px; padding: 9px; border-bottom: 1px solid var(--border-soft); cursor: pointer; }
.assign-row:last-of-type { border-bottom: 0; }
.assign-row:hover { background: var(--bg-soft); }
.assign-row.assigned { background: color-mix(in srgb, var(--accent-soft) 45%, var(--panel-solid)); }
.assign-row:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
.assign-row:has(input:disabled) { cursor: wait; }
.skill-copy { display: grid; gap: 4px; min-width: 0; flex: 1; }
.skill-name { padding: 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 13px; font-weight: 600; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
.skill-name:hover { color: var(--accent); text-decoration: underline; }
.skill-description { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; color: var(--muted); font-size: 12px; line-height: 1.55; }
.empty-message { padding: 24px 18px; color: var(--muted); font-size: 12px; text-align: center; }
.assign-pagination { display: flex; align-items: center; justify-content: flex-end; gap: 12px; padding: 10px 2px 2px; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.assign-pagination > span:first-child { margin-right: auto; }
.drawer-footer { display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; gap: 12px; padding: 7px 14px; border-top: 1px solid var(--border); }
.drawer-footer > span { color: var(--faint); font-size: 11px; }
/* 内嵌场景包分组跟随项目工作区字号；不改动 PresetGroups 自身，避免影响 Agents 页。 */
:deep(.preset-groups h3) { font-size: 13px; }
:deep(.preset-groups h3 small) { font-size: 11px; }
:deep(.preset-groups summary) { padding: 9px 10px; font-size: 12px; }
:deep(.preset-groups summary small) { font-size: 11px; }
:deep(.preset-groups .group-body) { font-size: 11.5px; }
@media (max-width: 560px) { .drawer-body { padding: 0 12px 12px; } .assign-toolbar { margin-left: -12px; margin-right: -12px; padding-left: 12px; padding-right: 12px; } .assign-tools { flex-wrap: wrap; } .assign-tools input { flex-basis: 100%; } .assign-tools select { width: 100%; } }
</style>
