<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { applyProjectAssignments, revealPath } from "../api/tauri";
import { ensureTranslate, loadAll, store, toast, ui } from "../store";
import { categoryLabel, inSkillCategory, ROOT_CATEGORY, skillCategories } from "../utils/skillCategories";
import type { DeployResult, SkillAssignment, SkillInfo } from "../types";
import AgentIcon from "./AgentIcon.vue";
import SkillIcon from "./SkillIcon.vue";
import SkillReadOnlyDrawer from "./SkillReadOnlyDrawer.vue";
import PresetGroups from "./PresetGroups.vue";

const props = defineProps<{ projectId: string; agentId: string; embedded?: boolean; blocked?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const drawer = ref<HTMLElement | null>(null);
const keyword = ref("");
const category = ref("");
const onlyAssigned = ref(false);
const saving = ref(false);
const saveError = ref("");
const detailSkill = ref<SkillInfo | null>(null);
const detailOpen = ref(false);
const resource = ref<'skills' | 'presets'>('skills');
const project = computed(() => store.config?.projects?.find(p => p.id === props.projectId));
const agent = computed(() => project.value?.agents.find(a => a.agent_id === props.agentId));
const name = computed(() => store.config?.agents.find(a => a.id === props.agentId)?.name || props.agentId);
const busy = computed(() => saving.value || store.assigning || props.blocked === true);
const categories = computed(() => skillCategories(store.skills));
const enabledKeys = computed(() => new Set(agent.value?.enabled_skills ?? []));
const mode = computed(() => (agent.value?.deploy_mode || store.config?.default_deploy_mode) === "copy" ? "直接复制" : "软连接");
// 与 projects::default_project_subdir 对齐；兼容早期配置中留空的项目目录。
const defaultDirectories: Record<string, string> = {
  claude: ".claude/skills", codex: ".codex/skills", cursor: ".cursor/skills",
  qwen: ".qwen/skills", qwenworkcn: ".qwen/skills", gemini: ".gemini/skills",
  workbuddy: ".workbuddy/skills", doubao: ".doubao/skills", "trae-cn": ".trae/skills", trae: ".trae/skills",
  "qoder-cn": ".qoder/skills", qoderCN: ".qoder/skills", "qoder-cli": ".qoder/skills",
  zcode: ".zcode/skills", copilot: ".github/skills",
};
const targetPath = computed(() => {
  if (!project.value || !agent.value) return "";
  const subdir = agent.value.skills_subdir.trim() || defaultDirectories[props.agentId] || ".agents/skills";
  return `${project.value.path.replace(/[\\/]+$/, "")}\\${subdir.replace(/\//g, "\\")}`
    .replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
});
const skills = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return store.skills.filter(skill => inSkillCategory(skill.category, category.value)
    && (!kw || `${skill.name} ${skill.description} ${skill.key}`.toLowerCase().includes(kw))
    && (!onlyAssigned.value || enabledKeys.value.has(skill.key)))
    .sort((a, b) => Number(enabledKeys.value.has(b.key)) - Number(enabledKeys.value.has(a.key)) || a.name.localeCompare(b.name, "zh"));
});
const selectedCount = computed(() => skills.value.filter(skill => enabledKeys.value.has(skill.key)).length);
watch(categories, values => { if (category.value && category.value !== ROOT_CATEGORY && !values.includes(category.value)) category.value = ""; });
watch(agent, value => { if (!value) emit("close"); }, { immediate: true });
watch(() => store.skills.find(skill => skill.key === detailSkill.value?.key), skill => {
  if (detailSkill.value) detailSkill.value = skill ?? null;
});
watch(detailSkill, async value => {
  if (!value) { detailOpen.value = false; return; }
  // 先让详情抽屉记录触发按钮，再屏蔽后方分配面板，关闭时可返回原入口。
  await nextTick();
  detailOpen.value = !!detailSkill.value;
});

async function copyPath() {
  try { await navigator.clipboard.writeText(targetPath.value); toast("项目技能目录已复制", "success"); }
  catch { toast("复制失败，请手动选择目录路径", "error"); }
}
async function openFolder() {
  try { await revealPath(targetPath.value); }
  catch (e) { toast(String(e), "error"); }
}
function close() { if (!busy.value) emit("close"); }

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

const background = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();
let opener: HTMLElement | null = null;
function handleKey(event: KeyboardEvent) {
  if (ui.paletteOpen || detailSkill.value) return;
  if (event.key === "Escape" && CSS.supports("selector(select:open)") && drawer.value?.querySelector("select:open")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
    return;
  }
  if (event.key !== "Tab") return;
  const items = [...(drawer.value?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]') ?? [])]
    .filter(element => element.getClientRects().length);
  const first = items[0], last = items[items.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && (document.activeElement === first || !drawer.value?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || !drawer.value?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
}
onMounted(async () => {
  if (props.embedded) return;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.addEventListener("keydown", handleKey, true);
  await nextTick();
  drawer.value?.querySelector<HTMLElement>('[aria-label="关闭项目技能分配"]')?.focus();
  for (const element of document.querySelectorAll<HTMLElement>(".layout > .sidebar, .layout > .main")) {
    background.set(element, { inert: element.inert, ariaHidden: element.getAttribute("aria-hidden") });
    element.inert = true;
    element.setAttribute("aria-hidden", "true");
  }
});
onUnmounted(() => {
  document.removeEventListener("keydown", handleKey, true);
  for (const [element, state] of background) {
    element.inert = state.inert;
    if (state.ariaHidden === null) element.removeAttribute("aria-hidden");
    else element.setAttribute("aria-hidden", state.ariaHidden);
  }
  if (opener?.isConnected) opener.focus();
});
</script>

<template>
  <Teleport to="body" :disabled="embedded">
    <div :class="embedded ? 'project-assignment-inline' : 'project-assignment-mask'" @click.self="!embedded && close()">
      <aside ref="drawer" class="project-assignment-drawer" :class="{ embedded }" :role="embedded ? 'region' : 'dialog'" :aria-modal="embedded ? undefined : true" :aria-labelledby="embedded ? undefined : 'project-assignment-title'" :aria-label="embedded ? `${name} 的项目技能与场景包` : undefined" :data-project-id="projectId" :data-agent-id="agentId" :inert="detailOpen" :aria-hidden="detailOpen ? 'true' : undefined" tabindex="-1">
        <header v-if="!embedded" class="drawer-head">
          <AgentIcon :id="agentId" :name="name" :size="36" />
          <div class="drawer-title"><span class="drawer-context">项目技能 · {{ project?.name || '项目' }}</span><h2 id="project-assignment-title">{{ name }}</h2><p>{{ agent?.enabled_skills.length ?? 0 }} 个已分配技能 · {{ mode }}</p></div>
          <button v-if="!embedded" class="drawer-close" type="button" aria-label="关闭项目技能分配" :disabled="busy" @click="close">×</button>
        </header>
        <div v-if="!embedded" class="drawer-location">
          <code :title="targetPath">{{ targetPath }}</code><div><button type="button" @click="copyPath">复制路径</button><button type="button" @click="openFolder">打开目录 ↗</button></div>
        </div>
        <div class="drawer-body">
          <section class="assign-toolbar">
            <div class="resource-tabs" role="group" aria-label="分配资源类型"><button type="button" :aria-pressed="resource === 'skills'" :disabled="busy" @click="resource = 'skills'">单项技能</button><button type="button" :aria-pressed="resource === 'presets'" :disabled="busy" @click="resource = 'presets'">场景包</button></div>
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
            <label v-for="skill in skills" :key="skill.key" class="assign-row" :class="{ assigned: enabledKeys.has(skill.key) }">
              <SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skill.icon_b64" />
              <span class="skill-copy"><button class="skill-name" type="button" :title="skill.key" :aria-label="`查看项目技能详情 ${skill.name}`" :disabled="busy" @click.stop.prevent="detailSkill = skill">{{ skill.name }}</button><span class="skill-description" :title="skill.description">{{ ensureTranslate(skill.description) || '暂无描述' }}</span></span>
              <input class="toggle-input" type="checkbox" role="switch" :checked="enabledKeys.has(skill.key)" :disabled="busy" :aria-label="`为 ${name} ${enabledKeys.has(skill.key) ? '取消分配' : '分配'}项目技能 ${skill.name}`" @change="toggle(skill.key, $event)" />
            </label>
            <p v-if="!skills.length" class="empty-message">{{ store.skills.length ? '没有匹配的技能，请调整分类或搜索条件。' : '技能库为空，请先安装或导入技能。' }}</p>
          </div>
        </div>
        <footer class="drawer-footer"><span aria-live="polite">{{ blocked ? '项目目录不可用，请先重新定位' : busy ? '正在保存，请稍候…' : '勾选后立即保存到此项目 Agent' }}</span><button v-if="!embedded" class="btn" type="button" :disabled="busy" @click="close">完成</button></footer>
      </aside>
    </div>
  </Teleport>
  <SkillReadOnlyDrawer :skill="detailSkill" :context="project?.name || project?.path" @close="detailSkill = null" />
</template>

<style scoped>
.project-assignment-inline { min-width: 0; height: 100%; }
.project-assignment-drawer.embedded { width: 100%; height: 100%; min-height: 0; border: 1px solid var(--border); border-radius: 9px; box-shadow: none; animation: none; }
.embedded .drawer-body { padding: 0 14px 12px; }
.embedded .assign-toolbar { margin: 0 -14px 8px; padding: 9px 14px 7px; }
.embedded .resource-tabs { gap: 5px; padding-bottom: 8px; }
.embedded .resource-tabs button { padding: 5px 10px; border-radius: 6px; font-size: 10px; }
.embedded .assign-heading b { font-size: 11px; }
.embedded .assign-heading>span,.embedded .selection-bar,.embedded .assigned-filter { font-size: 9px; }
.embedded .assign-tools { gap: 6px; margin: 8px 0 6px; }
.embedded .assign-tools .input { min-height: 29px; padding: 5px 8px; font-size: 10px; }
.embedded .assign-tools select { width: 155px; }
.embedded .selection-actions .btn { padding: 2px 6px; font-size: 9px; }
.embedded .assigned-filter { margin-top: 6px; }
.embedded .assign-row { min-height: 58px; gap: 9px; padding: 8px; }
.embedded .skill-name { font-size: 11px; }
.embedded .skill-description { font-size: 10px; line-height: 1.45; }
.embedded .drawer-footer { padding: 7px 14px; }
.embedded .drawer-footer>span { font-size: 9px; }
.embedded .drawer-footer .btn { min-height: 27px; padding: 4px 9px; font-size: 10px; }
.embedded .drawer-head { padding: 16px 20px 10px; }
.embedded .drawer-location { padding: 0 20px 12px; }
.embedded .drawer-title h2 { font-size: 18px; }
.resource-tabs { display: flex; gap: 6px; padding: 0 0 14px; }
.resource-tabs button { padding: 7px 15px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel-solid); color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.resource-tabs button[aria-pressed=true] { color: var(--accent); border-color: var(--accent-ring); background: var(--accent-soft); }
.project-assignment-mask { position: fixed; inset: 0; z-index: 80; display: flex; justify-content: flex-end; background: rgba(15, 23, 42, .25); }
.project-assignment-drawer { display: flex; flex-direction: column; width: min(900px, 85vw); height: 100%; min-width: 0; background: var(--panel-solid); color: var(--text); border-left: var(--border-width) solid var(--border); border-radius: var(--drawer-radius) 0 0 var(--drawer-radius); box-shadow: var(--shadow-drawer); outline: none; overflow: hidden; animation: project-drawer-in .2s ease-out; }
.drawer-head { display: flex; align-items: center; flex-shrink: 0; gap: 12px; padding: 22px 24px 14px; }
.drawer-title { min-width: 0; flex: 1; }
.drawer-context { color: var(--faint); font-size: 10.5px; }
.drawer-title h2 { margin: 4px 0; font-size: 21px; font-weight: 650; overflow-wrap: anywhere; }
.drawer-title p { color: var(--muted); font-size: 11.5px; }
.drawer-close { width: 30px; height: 30px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--muted); font-size: 23px; cursor: pointer; }
.drawer-close:hover { background: var(--bg-soft); color: var(--text); }
.drawer-location { display: grid; gap: 5px; padding: 0 24px 16px; border-bottom: 1px solid var(--border); }
.drawer-location code { color: var(--muted); font: 11px/1.6 "Consolas", "Microsoft YaHei UI", monospace; overflow-wrap: anywhere; user-select: text; }
.drawer-location > div { display: flex; gap: 12px; }
.drawer-location button { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; cursor: pointer; }
.drawer-body { flex: 1; min-height: 0; min-width: 0; overflow: auto; padding: 0 24px 20px; }
.assign-toolbar { position: sticky; top: 0; z-index: 3; margin: 0 -24px 12px; padding: 16px 24px 12px; background: var(--panel-solid); border-bottom: 1px solid var(--border-soft); }
.assign-heading { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 8px; }
.assign-heading b { font-size: 13px; }
.assign-heading > span { color: var(--faint); font-size: 11px; }
.assign-tools { display: flex; gap: 8px; margin: 14px 0 9px; }
.assign-tools .input { min-width: 0; font-size: 12px; }
.assign-tools input { flex: 1; }
.assign-tools select { width: 180px; flex-shrink: 0; }
.selection-bar { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 7px 12px; color: var(--muted); font-size: 11px; }
.selection-actions { display: flex; gap: 5px; }
.selection-actions .btn { padding: 3px 8px; font-size: 11px; }
.assigned-filter { display: inline-flex; align-items: center; gap: 5px; margin-top: 10px; color: var(--muted); font-size: 11px; }
.assigned-filter input { accent-color: var(--accent); }
.save-error { color: var(--red); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; margin-top: 10px; }
.assign-list { border: var(--border-width) solid var(--border-soft); border-radius: var(--radius); overflow: hidden; }
.assign-row { display: flex; align-items: center; gap: 12px; min-height: 74px; padding: 12px; border-bottom: 1px solid var(--border-soft); cursor: pointer; }
.assign-row:last-of-type { border-bottom: 0; }
.assign-row:hover { background: var(--bg-soft); }
.assign-row.assigned { background: color-mix(in srgb, var(--accent-soft) 45%, var(--panel-solid)); }
.assign-row:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
.assign-row:has(input:disabled) { cursor: wait; }
.skill-copy { display: grid; gap: 4px; min-width: 0; flex: 1; }
.skill-name { padding: 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 12.5px; font-weight: 600; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
.skill-name:hover { color: var(--accent); text-decoration: underline; }
.skill-description { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; color: var(--muted); font-size: 11.5px; line-height: 1.6; }
.empty-message { padding: 24px 18px; color: var(--muted); font-size: 12px; text-align: center; }
.drawer-footer { display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; gap: 12px; padding: 13px 24px; border-top: 1px solid var(--border); }
.drawer-footer > span { color: var(--faint); font-size: 11px; }
.drawer-footer .btn { min-width: 76px; }
@keyframes project-drawer-in { from { transform: translateX(100%); } to { transform: translateX(0); } }
@media (max-width: 560px) { .drawer-head { padding: 18px; } .drawer-location { padding: 0 18px 14px; } .drawer-body { padding: 0 18px 18px; } .assign-toolbar { margin-left: -18px; margin-right: -18px; padding-left: 18px; padding-right: 18px; } .assign-tools { flex-wrap: wrap; } .assign-tools input { flex-basis: 100%; } .assign-tools select { width: 100%; } .drawer-footer { padding: 13px 18px; } }
@media (prefers-reduced-motion: reduce) { .project-assignment-drawer { animation: none; } }
</style>
