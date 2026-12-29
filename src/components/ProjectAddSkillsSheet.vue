<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { applyProjectAssignments, removeProjectAgent, saveProjectAgent } from "../api/tauri";
import { loadAll, navigate, skillIcon, store, toast } from "../store";
import { categoryLabel, inSkillCategory } from "../utils/skillCategories";
import { usePagination } from "../composables/usePagination";
import { useEsc } from "../composables/useEsc";
import type { DeployResult, ProjectAgent, SkillAssignment } from "../types";
import AgentIcon from "./AgentIcon.vue";
import SkillIcon from "./SkillIcon.vue";
import CategoryFilter from "./CategoryFilter.vue";

/** 项目级统一分配：先在顶部选目标 Agent（也可点齿轮只给单个 Agent 分配），再统一挑选要加入/取消的技能。 */
const props = withDefaults(defineProps<{ projectId: string; focusAgentId?: string; blocked?: boolean; escBlocked?: boolean }>(), { focusAgentId: "", blocked: false, escBlocked: false });
const emit = defineEmits<{ close: [unsaved?: boolean]; applied: [] }>();

const keyword = ref("");
const category = ref("");
const stateFilter = ref<"all" | "assigned" | "unassigned">("all");
const selectedAgentIds = ref<string[]>([]);
const intended = ref<Record<string, boolean>>({});
const saving = ref(false);
const saveError = ref("");
const sheetEl = ref<HTMLElement | null>(null);

// ---------- 顶部 Agent 区域：列出全部已启用的 Agent，点亮的参与本次分配 ----------
const project = computed(() => store.config?.projects?.find(item => item.id === props.projectId));
const projectAgents = computed(() => project.value?.agents ?? []);
const manageableIds = computed(() => new Set(store.agents.map(agent => agent.agent.id)));
function globalAgentName(id: string) {
  return store.agents.find(item => item.agent.id === id)?.agent.name
    || store.config?.agents.find(item => item.id === id)?.name
    || id;
}

interface ListedAgent { id: string; name: string; inProject: boolean }
/**
 * 全部已启用（已纳入全局管理）的 Agent；未加入本项目的以暗灰色展示。
 * 暗色的点一下只在本次分配里标记为「计划加入」，点「完成分配」时才真正写入项目；取消不产生副作用。
 */
const listedAgents = computed<ListedAgent[]>(() => store.agents.map(agent => ({
  id: agent.agent.id,
  name: agent.agent.name || agent.agent.id,
  inProject: projectAgents.value.some(item => item.agent_id === agent.agent.id),
})));
const pendingAddIds = ref<string[]>([]);
/** 单独给某个 Agent 分配：只保留它一个目标，点齿轮即进入，便于给新加入的 Agent 配技能。 */
const isolatedId = ref("");
interface TargetAgent { id: string; name: string; skills: string[]; inProject: boolean }
// 本次可写入的目标：项目已有且全局启用的 Agent + 本次计划加入的 Agent。
const availableAgents = computed<TargetAgent[]>(() => {
  const list: TargetAgent[] = [];
  for (const agent of projectAgents.value) {
    if (!manageableIds.value.has(agent.agent_id)) continue;
    list.push({ id: agent.agent_id, name: globalAgentName(agent.agent_id), skills: agent.enabled_skills, inProject: true });
  }
  for (const id of pendingAddIds.value) {
    if (list.some(item => item.id === id) || !manageableIds.value.has(id)) continue;
    list.push({ id, name: globalAgentName(id), skills: [], inProject: false });
  }
  return list;
});
const newAgentIds = computed(() => pendingAddIds.value.filter(id => !projectAgents.value.some(agent => agent.agent_id === id) && manageableIds.value.has(id)));
const unavailableCount = computed(() => projectAgents.value.filter(agent => !manageableIds.value.has(agent.agent_id)).length);
const selectedAgents = computed(() => availableAgents.value.filter(agent => selectedAgentIds.value.includes(agent.id)));
const isolatedAgent = computed(() => listedAgents.value.find(agent => agent.id === isolatedId.value) ?? null);
const busy = computed(() => saving.value || store.assigning || props.blocked === true);

function baseEnabled(agentId: string, key: string): boolean {
  return availableAgents.value.find(agent => agent.id === agentId)?.skills.includes(key) ?? false;
}
function effective(agentId: string, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(intended.value, key) ? intended.value[key] : baseEnabled(agentId, key);
}
function rowState(key: string): { enabled: number; total: number; all: boolean; some: boolean } {
  const total = selectedAgents.value.length;
  const enabled = selectedAgents.value.filter(agent => effective(agent.id, key)).length;
  return { enabled, total, all: total > 0 && enabled === total, some: enabled > 0 && enabled < total };
}
/** 当前目标 Agent 是否本来都已分配（用于区分「已分配」与「将分配」）。 */
function baseAll(key: string): boolean {
  return selectedAgents.value.length > 0 && selectedAgents.value.every(agent => agent.skills.includes(key));
}

const installed = computed(() => new Set((project.value?.agents ?? []).flatMap(agent => agent.enabled_skills)));
const projectInstalledCount = computed(() => store.skills.filter(skill => installed.value.has(skill.key)).length);

const changes = computed<SkillAssignment[]>(() => selectedAgents.value.flatMap(agent => store.skills.flatMap(skill => {
  const before = agent.skills.includes(skill.key);
  const after = effective(agent.id, skill.key);
  return before === after ? [] : [{ agent_id: agent.id, skill_key: skill.key, enabled: after }];
})));
const additions = computed(() => changes.value.filter(change => change.enabled).length);
const removals = computed(() => changes.value.length - additions.value);
const changedKeys = computed(() => new Set(changes.value.map(change => change.skill_key)).size);
const allAgentsSelected = computed(() => availableAgents.value.length > 0 && selectedAgents.value.length === availableAgents.value.length);
const hasPending = computed(() => changedKeys.value > 0 || newAgentIds.value.length > 0);

const skills = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return store.skills
    .filter(skill => {
      if (!inSkillCategory(skill.category, category.value)) return false;
      if (kw && !`${skill.name} ${skill.description} ${skill.key}`.toLowerCase().includes(kw)) return false;
      if (stateFilter.value === "assigned" && rowState(skill.key).enabled === 0) return false;
      if (stateFilter.value === "unassigned" && rowState(skill.key).enabled > 0) return false;
      return true;
    })
    .sort((a, b) => Number(installed.value.has(b.key)) - Number(installed.value.has(a.key)) || a.name.localeCompare(b.name, "zh"));
});
const PAGE_SIZE = 60;
const { page, pageCount, paged } = usePagination(skills, PAGE_SIZE);
watch([keyword, category, stateFilter, availableAgents, () => store.skills], () => { page.value = 1; });
watch(availableAgents, agents => {
  // 全局关闭管理或项目 Agent 被移出时，不保留指向已不可写目标的选择。
  // 仅在真的移除了条目时才写回，避免创建新数组再次触发自身依赖的 availableAgents。
  const ids = new Set(agents.map(agent => agent.id));
  const nextSelected = selectedAgentIds.value.filter(id => ids.has(id));
  if (nextSelected.length !== selectedAgentIds.value.length) selectedAgentIds.value = nextSelected;
  const nextPending = pendingAddIds.value.filter(id => ids.has(id));
  if (nextPending.length !== pendingAddIds.value.length) pendingAddIds.value = nextPending;
  if (isolatedId.value && !agents.some(agent => agent.id === isolatedId.value)) isolatedId.value = "";
});

function initialize() {
  saveError.value = "";
  intended.value = {};
  keyword.value = "";
  category.value = "";
  stateFilter.value = "all";
  page.value = 1;
  pendingAddIds.value = [];
  const focusId = props.focusAgentId;
  const focus = focusId ? listedAgents.value.find(agent => agent.id === focusId && (agent.inProject || manageableIds.value.has(agent.id))) : null;
  if (focus) {
    if (!focus.inProject) pendingAddIds.value = [focus.id];
    isolatedId.value = focus.id;
    selectedAgentIds.value = [focus.id];
  } else {
    isolatedId.value = "";
    // 项目已有的 Agent 默认点亮；其余已启用的 Agent 以暗灰色展示，点一下即计划加入并点亮。
    selectedAgentIds.value = availableAgents.value.map(agent => agent.id);
  }
}
onMounted(() => {
  initialize();
  void nextTick(() => sheetEl.value?.focus({ preventScroll: true }));
});
watch(() => props.projectId, initialize);

/** 关闭抽屉：× / 取消 / Esc / 点击遮罩统一走这里，未保存的计划与勾选全部丢弃并卸载组件。 */
function requestClose() {
  if (saving.value) return;
  emit("close", hasPending.value);
}

function toggleAgent(id: string) {
  if (busy.value) return;
  selectedAgentIds.value = selectedAgentIds.value.includes(id)
    ? selectedAgentIds.value.filter(item => item !== id)
    : [...selectedAgentIds.value, id];
}
function toggleAllAgents() {
  if (busy.value) return;
  isolatedId.value = "";
  selectedAgentIds.value = allAgentsSelected.value ? [] : availableAgents.value.map(agent => agent.id);
}
function goEnableAgents() {
  emit("close");
  navigate("agents");
}
function clickAgent(agent: ListedAgent) {
  if (busy.value) return;
  // 手动改选其它 Agent 时自动退出「只给单个 Agent 分配」。
  isolatedId.value = "";
  if (agent.inProject) {
    toggleAgent(agent.id);
    return;
  }
  // 未加入本项目的 Agent：在本次分配里先计划加入并点亮，取消不会写入项目。
  if (selectedAgentIds.value.includes(agent.id)) {
    pendingAddIds.value = pendingAddIds.value.filter(id => id !== agent.id);
    selectedAgentIds.value = selectedAgentIds.value.filter(id => id !== agent.id);
  } else {
    pendingAddIds.value = [...new Set([...pendingAddIds.value, agent.id])];
    selectedAgentIds.value = [...new Set([...selectedAgentIds.value, agent.id])];
  }
}
/** 齿轮：只给这个 Agent 分配技能（新计划加入的 Agent 也可用；完成分配时才写入项目）。 */
function focusAgent(id: string) {
  if (busy.value) return;
  if (isolatedId.value === id) { isolatedId.value = ""; return; }
  const agent = listedAgents.value.find(item => item.id === id);
  if (!agent || (!agent.inProject && !manageableIds.value.has(id))) return;
  if (!agent.inProject && !pendingAddIds.value.includes(id)) {
    pendingAddIds.value = [...new Set([...pendingAddIds.value, id])];
  }
  isolatedId.value = id;
  selectedAgentIds.value = [id];
}
function exitFocus() {
  if (busy.value) return;
  isolatedId.value = "";
}
function toggleSkill(key: string) {
  if (busy.value || !selectedAgents.value.length) return;
  intended.value = { ...intended.value, [key]: !rowState(key).all };
}
function clearIntent() {
  if (busy.value) return;
  intended.value = {};
}
function goPage(target: number) {
  page.value = Math.min(Math.max(1, target), pageCount.value);
}
function checkResult(result: DeployResult, agentName: string) {
  const failed = result.actions.filter(action => !action.ok);
  if (!result.ok || failed.length) {
    throw new Error([`${agentName}：${result.summary}`, ...failed.map(action => `${action.skill_key}：${action.message}`)].join("\n"));
  }
}

async function apply() {
  const addingIds = [...newAgentIds.value];
  if (busy.value || (!changes.value.length && !addingIds.length) || !selectedAgents.value.length) return;
  saving.value = true;
  store.assigning = true;
  saveError.value = "";
  try {
    const existingIds = new Set(projectAgents.value.map(agent => agent.agent_id));
    const batches = selectedAgents.value.map(agent => ({
      agent,
      changes: changes.value.filter(change => change.agent_id === agent.id),
    })).filter(batch => batch.changes.length);
    const existingBatches = batches.filter(batch => existingIds.has(batch.agent.id));
    const newBatches = batches.filter(batch => !existingIds.has(batch.agent.id));
    const pendingAdditions = additions.value;
    const pendingRemovals = removals.value;
    // 项目已有 Agent：先干跑同一批变更，确认全部通过后才动任何配置。
    for (const batch of existingBatches) {
      checkResult(await applyProjectAssignments(props.projectId, batch.agent.id, batch.changes, true), batch.agent.name);
    }
    if (addingIds.length) {
      const added: string[] = [];
      try {
        // 先登记计划加入的 Agent（默认目录与部署方式），再对它们干跑技能变更；
        // 任一步失败都回滚本次新加入的 Agent，取消或失败都不留下半成品。
        for (const id of addingIds) {
          store.config = await saveProjectAgent(props.projectId, {
            agent_id: id,
            skills_subdir: "",
            deploy_mode: "",
            enabled_skills: [],
            disabled_skills: [],
          } as ProjectAgent);
          added.push(id);
        }
        for (const batch of newBatches) {
          checkResult(await applyProjectAssignments(props.projectId, batch.agent.id, batch.changes, true), batch.agent.name);
        }
        pendingAddIds.value = pendingAddIds.value.filter(id => !added.includes(id));
      } catch (e) {
        for (const id of added) {
          try { store.config = await removeProjectAgent(props.projectId, id); } catch { /* 由 loadAll 兜底刷新 */ }
        }
        pendingAddIds.value = pendingAddIds.value.filter(id => !added.includes(id));
        selectedAgentIds.value = selectedAgentIds.value.filter(id => !added.includes(id));
        throw e;
      }
    }
    for (let index = 0; index < batches.length; index++) {
      const batch = batches[index];
      try {
        checkResult(await applyProjectAssignments(props.projectId, batch.agent.id, batch.changes), batch.agent.name);
      } catch (e) {
        throw new Error(`已完成 ${index}/${batches.length} 个 Agent；${batch.agent.name} 写入失败：${String(e)}`);
      }
    }
    if (batches.length) {
      toast(`已更新 ${new Set(batches.map(batch => batch.agent.id)).size} 个 Agent 的项目技能分配（${pendingAdditions ? `新增 ${pendingAdditions} 项` : ""}${pendingRemovals ? `${pendingAdditions ? "，" : ""}停用 ${pendingRemovals} 项` : ""}）`, "success");
    } else if (addingIds.length) {
      toast(`已把 ${addingIds.length} 个 Agent 加入本项目`, "success");
    }
    emit("applied");
  } catch (e) {
    saveError.value = String(e);
  } finally {
    try { await loadAll(true); }
    catch (e) { saveError.value = [saveError.value, `刷新项目状态失败：${String(e)}`].filter(Boolean).join("\n"); }
    finally { store.assigning = false; saving.value = false; }
  }
}
useEsc(() => {
  if (saving.value || props.escBlocked) return false;
  emit("close", hasPending.value);
  return true;
}, { element: () => sheetEl.value });
</script>

<template>
  <Teleport to="body">
    <div class="add-skill-layer" @click.self="requestClose">
      <div class="add-skill-backdrop" aria-hidden="true" @click="requestClose"></div>
      <section ref="sheetEl" class="add-skill-sheet" role="dialog" aria-modal="true" aria-labelledby="add-skill-title" tabindex="-1">
        <header class="sheet-head">
          <div class="head-copy">
            <span class="head-eyebrow">添加到项目</span>
            <h2 id="add-skill-title">添加 Skill <span class="project-chip">{{ project?.name || "未命名项目" }}</span></h2>
          </div>
          <button type="button" class="sheet-close" aria-label="关闭" :disabled="saving" @click="requestClose">×</button>
        </header>

        <!-- 横向 Agent 区域：全部已启用的 Agent 都以图标 + 名称列出；点亮参与本次分配，暗色点一下先计划加入，完成时才保存 -->
        <div class="agent-bar" aria-label="目标 Agent">
          <div class="agent-bar-head">
            <div class="bar-title">
              <b>目标 Agent</b>
              <span class="bar-count">{{ selectedAgents.length }}/{{ listedAgents.length }}</span>
              <small>点亮要接收技能的 Agent；暗色的点一下先计划加入本项目并点亮；点齿轮可只给某个 Agent 分配。只有点「完成分配」才会保存<template v-if="projectInstalledCount"> · 本项目已分配 {{ projectInstalledCount }} 个技能</template></small>
            </div>
            <div class="bar-actions">
              <button type="button" class="link-btn" :disabled="busy || !availableAgents.length" title="全选/取消全选当前可分配的项目 Agent" @click="toggleAllAgents">{{ allAgentsSelected ? "取消全选" : "全选已有" }}</button>
            </div>
          </div>

          <div v-if="isolatedAgent" class="focus-bar" role="status">
            <span><b>只给 {{ isolatedAgent.name }} 分配</b> · 其他 Agent 不参与本次{{ !isolatedAgent.inProject ? " · 点「完成分配」时才会把它加入本项目" : "" }}</span>
            <button type="button" class="link-btn" :disabled="busy" @click="exitFocus">返回多 Agent 选择</button>
          </div>

          <div v-if="listedAgents.length" class="agent-chips" role="group" aria-label="已启用的 Agent">
            <div v-for="agent in listedAgents" :key="agent.id" class="agent-chip" :data-agent-id="agent.id" :class="{ selected: selectedAgentIds.includes(agent.id), pending: !agent.inProject, planned: !agent.inProject && selectedAgentIds.includes(agent.id), isolated: isolatedId === agent.id }">
              <button
                type="button"
                class="chip-toggle"
                :class="{ selected: selectedAgentIds.includes(agent.id) }"
                :aria-pressed="selectedAgentIds.includes(agent.id)"
                :aria-label="`${agent.name}${selectedAgentIds.includes(agent.id) ? '（已点亮，点击熄灭）' : agent.inProject ? '（未点亮，点击点亮）' : '（未加入本项目，点击计划加入并点亮）'}`"
                :disabled="busy"
                :title="selectedAgentIds.includes(agent.id) ? `点击熄灭：本次不分配到 ${agent.name}` : agent.inProject ? `点击点亮：本次分配到 ${agent.name}` : `点击点亮：本次计划加入本项目并分配到 ${agent.name}（点完成分配时才保存）`"
                @click="clickAgent(agent)"
              >
                <span class="chip-check" aria-hidden="true"><svg v-if="selectedAgentIds.includes(agent.id)" viewBox="0 0 12 12" width="10" height="10"><path d="m2 6 2.6 2.7L10 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg></span>
                <AgentIcon :id="agent.id" :name="agent.name" :size="20" />
                <span class="chip-name">{{ agent.name }}</span>
                <span v-if="!agent.inProject && !selectedAgentIds.includes(agent.id)" class="chip-plus" aria-hidden="true"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></span>
                <span v-else-if="!agent.inProject" class="chip-new" title="完成分配时才会加入本项目">新</span>
              </button>
              <button
                type="button"
                class="chip-manage"
                :class="{ active: isolatedId === agent.id }"
                :disabled="saving || store.assigning || (!agent.inProject && !manageableIds.has(agent.id))"
                :aria-pressed="isolatedId === agent.id"
                :title="isolatedId === agent.id ? `取消单独分配 ${agent.name}，返回多 Agent 选择` : `只给 ${agent.name} 分配技能${agent.inProject ? '' : '（完成分配时把它加入本项目）'}`"
                :aria-label="isolatedId === agent.id ? `取消只给 ${agent.name} 分配` : `只给 ${agent.name} 分配技能`"
                @click="focusAgent(agent.id)"
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.08a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08a1.7 1.7 0 0 0 1.56 1.03h.09a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03Z" /></svg>
              </button>
            </div>
          </div>
          <div v-else class="agent-bar-empty">
            <span>还没有开启全局配置的 Agent，先在 Agents 页发现并启用，再回来点亮并分配技能。</span>
            <button type="button" class="link-btn" @click="goEnableAgents">去 Agents 页发现并启用 →</button>
          </div>
          <p v-if="unavailableCount > 0 && listedAgents.length" class="bar-note">另有 {{ unavailableCount }} 个项目 Agent 未在全局启用配置，本次不可写入。</p>
        </div>

        <main class="picker">
          <div class="picker-tools">
            <label class="search-box">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
              <input v-model="keyword" type="search" placeholder="搜索技能名称、描述或 key" aria-label="搜索技能" :disabled="saving" />
            </label>
            <CategoryFilter v-model="category" class="category-filter" label="按分类筛选" :disabled="saving" />
            <select v-model="stateFilter" class="filter-select" aria-label="按分配状态筛选" :disabled="saving">
              <option value="all">全部状态</option>
              <option value="assigned">已分配</option>
              <option value="unassigned">未分配</option>
            </select>
          </div>
          <div class="picker-status">
            <span v-if="selectedAgents.length"><strong>{{ skills.length }}</strong> 个技能符合条件{{ keyword || category || stateFilter !== "all" ? `（共 ${store.skills.length} 个）` : "" }}</span>
            <span v-else class="warn">请先在上方点亮至少一个目标 Agent（暗色 Agent 点一下会计划加入并点亮）。</span>
            <button v-if="changedKeys" type="button" class="link-btn" :disabled="busy" @click="clearIntent">撤销 {{ changedKeys }} 项待定更改</button>
          </div>

          <div v-if="!store.skills.length" class="picker-empty">
            <strong>技能库还是空的</strong>
            <span>先在「技能中心」添加或从 Git 仓库安装技能，再回来分配。</span>
          </div>
          <div v-else-if="!skills.length" class="picker-empty">
            <strong>没有符合条件的技能</strong>
            <span>换个关键词，或放宽分类与状态筛选。</span>
          </div>
          <div v-else class="skill-rows" :class="{ blocked: saving }">
            <div v-for="skill in paged" :key="skill.key" class="batch-row" :class="{ checked: rowState(skill.key).all, mixed: rowState(skill.key).some }">
              <label class="batch-check">
                <input type="checkbox" :checked="rowState(skill.key).all" :indeterminate="rowState(skill.key).some" :disabled="busy || !selectedAgents.length" :aria-label="`${rowState(skill.key).all ? '取消' : '选择'} ${skill.name}`" @change="toggleSkill(skill.key)" />
              </label>
              <span class="batch-icon" :class="{ 'has-image': skillIcon(skill.path) }"><SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" /></span>
              <div class="batch-copy">
                <div class="batch-title-line">
                  <strong :title="skill.name">{{ skill.name }}</strong>
                  <span v-if="rowState(skill.key).enabled === 0" class="state-pill unassigned">未分配</span>
                  <span v-else-if="rowState(skill.key).all" class="state-pill" :class="baseAll(skill.key) ? 'assigned' : 'staged'">{{ baseAll(skill.key) ? "已分配" : `将分配到全部 ${rowState(skill.key).total} 个` }}</span>
                  <span v-else class="state-pill partial">部分分配 {{ rowState(skill.key).enabled }}/{{ rowState(skill.key).total }}</span>
                  <span v-if="installed.has(skill.key) && rowState(skill.key).enabled === 0" class="state-pill other" title="项目内其它 Agent 已分配这个技能">其他 Agent 已分配</span>
                </div>
                <p :title="skill.description">{{ skill.description || "暂无描述" }}</p>
                <span class="batch-meta">{{ skill.category === "(根)" ? "未分类" : categoryLabel(skill.category) }}<template v-if="skill.key"> · {{ skill.key }}</template></span>
              </div>
              <button type="button" class="row-toggle" :class="{ on: rowState(skill.key).all }" :disabled="busy || !selectedAgents.length" :aria-label="`${skill.name} 分配到目标 Agent`" :aria-pressed="rowState(skill.key).all" @click="toggleSkill(skill.key)"><span></span></button>
            </div>
          </div>

          <footer v-if="pageCount > 1" class="picker-pages">
            <button type="button" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
            <span>{{ page }} / {{ pageCount }} 页</span>
            <button type="button" :disabled="page >= pageCount" @click="goPage(page + 1)">下一页</button>
          </footer>
        </main>

        <footer class="sheet-foot">
          <div class="foot-summary">
            <div v-if="saveError" class="save-error" role="alert">{{ saveError }}</div>
            <template v-else-if="selectedAgents.length">
              <span v-if="changedKeys || newAgentIds.length" class="changes">
                <template v-if="newAgentIds.length">新加入 <strong>{{ newAgentIds.length }}</strong> 个 Agent</template>
                <template v-if="newAgentIds.length && changedKeys"> · </template>
                <template v-if="changedKeys"><strong>{{ changedKeys }}</strong> 个技能待变 · <span class="plus">新增 {{ additions }} 项</span><template v-if="removals"> · <span class="minus">停用 {{ removals }} 项</span></template></template>
              </span>
              <span v-else class="hint">{{ isolatedAgent ? `只给 ${isolatedAgent.name} 分配：勾选下面的技能，再点「完成分配」。` : `勾选下面的技能，再点「完成分配」一次性应用到已点亮的 ${selectedAgents.length} 个 Agent。` }}</span>
              <small>{{ newAgentIds.length ? "新加入的 Agent 与技能变更先干跑预览，全部通过后才写入；点取消不会保存任何变更。" : "先对每个目标 Agent 干跑预览，全部通过后才逐个写入；预览失败不会写入任何 Agent。" }}</small>
            </template>
            <span v-else class="hint">请先在顶部点亮目标 Agent（暗色的点一下即可计划加入并点亮）。</span>
          </div>
          <div class="foot-actions">
            <button type="button" class="btn ghost" :disabled="saving" @click="requestClose">取消</button>
            <button type="button" class="btn primary" :disabled="busy || !selectedAgents.length || (!changes.length && !newAgentIds.length)" :title="!selectedAgents.length ? '请先点亮目标 Agent' : (!changes.length && !newAgentIds.length) ? '先勾选要变更的技能，或点亮暗色 Agent 计划加入' : ''" @click="apply">
              {{ saving ? "正在应用…" : selectedAgents.length ? `完成分配（${selectedAgents.length} 个 Agent）` : "完成分配" }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.add-skill-layer { position:fixed; inset:var(--titlebar-height) 0 0 0; z-index:1300; display:flex; justify-content:flex-end; }
.add-skill-sheet:focus { outline:none; }
.add-skill-backdrop { position:absolute; inset:0; background:rgba(15,23,42,.32); backdrop-filter:blur(2px); animation:fadeIn .18s ease; }
.add-skill-sheet { position:relative; z-index:1; display:flex; flex-direction:column; width:min(940px,calc(100vw - 56px)); height:100%; background:var(--panel); border-left:1px solid var(--border); box-shadow:-22px 0 60px rgba(15,23,42,.18); animation:sheetSlideIn .28s cubic-bezier(.2,.8,.2,1); color:var(--text); }
@keyframes fadeIn { from { opacity:0; } }
@keyframes sheetSlideIn { from { opacity:.35; transform:translateX(100%); } }
.sheet-head { display:flex; justify-content:space-between; align-items:center; gap:20px; flex-shrink:0; padding:15px 24px 13px; border-bottom:1px solid var(--border-soft); background:linear-gradient(180deg,var(--panel) 0%,var(--bg-soft) 100%); }
.head-copy { display:flex; flex-direction:column; gap:3px; min-width:0; }
.head-eyebrow { font-size:9.5px; font-weight:650; letter-spacing:1.1px; color:var(--accent-deep); text-transform:uppercase; }
.head-copy h2 { display:flex; align-items:center; gap:9px; margin:0; font-size:18px; font-weight:650; letter-spacing:-.2px; }
.project-chip { padding:2px 8px; border-radius:6px; background:var(--accent-soft); color:var(--accent-deep); font-size:11px; font-weight:550; max-width:320px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.sheet-close { display:grid; place-items:center; flex:0 0 30px; width:30px; height:30px; border:1px solid transparent; border-radius:8px; background:transparent; color:var(--muted); font-size:21px; line-height:1; cursor:pointer; transition:.15s; }
.sheet-close:hover:not(:disabled) { color:var(--text); background:var(--panel-hover); border-color:var(--border); }

/* 顶部横向 Agent 区域 */
.agent-bar { display:flex; flex-direction:column; gap:8px; flex-shrink:0; padding:11px 24px 10px; border-bottom:1px solid var(--border-soft); background:var(--bg-soft); max-height:46vh; overflow-y:auto; }
.agent-bar-head { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
.bar-title { display:flex; align-items:baseline; flex-wrap:wrap; gap:6px; min-width:0; }
.bar-title b { font-size:12px; font-weight:650; color:var(--text); white-space:nowrap; }
.bar-count { padding:1px 6px; border-radius:5px; background:var(--accent-soft); color:var(--accent-deep); font:600 10px/1.6 "Consolas",monospace; white-space:nowrap; }
.bar-title small { color:var(--faint); font-size:10.5px; line-height:1.5; }
.bar-actions { display:flex; align-items:center; gap:11px; flex-shrink:0; }
.link-btn { display:inline-flex; align-items:center; gap:3px; border:0; padding:2px 1px; background:transparent; color:var(--accent-deep); font-size:11px; cursor:pointer; white-space:nowrap; }
.link-btn:hover:not(:disabled) { text-decoration:underline; }
.link-btn:disabled { opacity:.45; cursor:default; }
.agent-chips { display:flex; flex-wrap:wrap; gap:6px; }
.agent-chip { display:inline-flex; align-items:stretch; max-width:100%; border:1px solid var(--border); border-radius:8px; background:var(--panel); color:var(--muted); overflow:hidden; transition:border-color .15s,background-color .15s,color .15s,box-shadow .15s,opacity .15s; }
.agent-chip:hover { border-color:color-mix(in srgb,var(--accent) 45%,var(--border)); color:var(--text); }
.agent-chip.selected { border-color:var(--accent); background:var(--accent-soft); color:var(--accent-deep); box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 18%,transparent); }
/* 未点亮的 Agent 以暗灰色展示；点一下即点亮 */
.agent-chip:not(.selected) { border-style:dashed; background:color-mix(in srgb,var(--bg-soft) 72%,var(--panel)); color:var(--faint); opacity:.64; }
.agent-chip:not(.selected):hover { opacity:1; color:var(--muted); background:var(--panel); }
.agent-chip:not(.selected) :deep(.agent-icon), .agent-chip:not(.selected) .chip-plus { filter:grayscale(1); opacity:.68; }
.agent-chip:not(.selected) .chip-check { border-style:dashed; background:transparent; }
.chip-new { display:grid; place-items:center; flex:0 0 auto; height:16px; padding:0 4px; border-radius:4px; background:var(--accent); color:#fff; font-size:9px; font-weight:650; line-height:1; }
.chip-toggle { display:inline-flex; align-items:center; gap:5px; min-height:32px; min-width:0; padding:4px 8px 4px 6px; border:0; background:transparent; color:inherit; font-size:11px; cursor:pointer; }
.chip-toggle:disabled { opacity:.5; cursor:default; }
.chip-check { display:grid; place-items:center; flex:0 0 15px; width:15px; height:15px; border:1px solid var(--border); border-radius:4px; background:var(--panel); color:var(--panel); }
.agent-chip.selected .chip-check { background:var(--accent); border-color:var(--accent); }
.chip-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:136px; }
.chip-plus { display:grid; place-items:center; flex:0 0 16px; width:16px; height:16px; border-radius:50%; background:color-mix(in srgb,var(--accent) 14%,transparent); color:var(--accent-deep); font-size:10px; line-height:1; }
.chip-plus.busy { background:transparent; color:var(--muted); }
.chip-manage { display:grid; place-items:center; flex:0 0 26px; width:26px; padding:0; border:0; border-left:1px solid color-mix(in srgb,currentColor 15%,transparent); background:transparent; color:inherit; opacity:.55; cursor:pointer; transition:.15s; }
.chip-manage:hover:not(:disabled) { opacity:1; background:color-mix(in srgb,var(--accent) 12%,transparent); }
.chip-manage.active { opacity:1; background:var(--accent-soft); color:var(--accent-deep); }
.chip-manage:disabled { opacity:.28; cursor:default; }
.agent-chip.isolated { box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 22%,transparent); }
.focus-bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px 12px; padding:7px 10px; border:1px solid color-mix(in srgb,var(--accent) 30%,var(--border)); border-radius:8px; background:var(--accent-soft); color:var(--accent-deep); font-size:11px; line-height:1.55; }
.focus-bar b { font-weight:650; }
.agent-bar-empty { display:flex; align-items:center; flex-wrap:wrap; gap:6px 10px; padding:2px 0; color:var(--muted); font-size:11px; line-height:1.6; }
.bar-note { margin:0; color:var(--faint); font-size:10.5px; line-height:1.5; }
.bar-error { margin:0; color:#b91c1c; font-size:10.5px; line-height:1.55; white-space:pre-wrap; }

.picker { display:flex; flex-direction:column; flex:1; min-width:0; min-height:0; padding:14px 24px 0; overflow-y:auto; background:var(--panel); }
.picker-tools { display:flex; gap:8px; flex-shrink:0; }
.search-box { display:flex; align-items:center; gap:8px; flex:1; min-width:150px; height:35px; padding:0 11px; border:1px solid var(--border); border-radius:8px; background:var(--bg-soft); color:var(--faint); transition:.15s; }
.search-box:focus-within { border-color:var(--accent); background:var(--panel); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 12%,transparent); }
.search-box input { flex:1; min-width:0; border:0; outline:0; background:transparent; color:var(--text); font-family:inherit; font-size:12px; line-height:1.5; }
.search-box input::placeholder { color:var(--faint); }
.filter-select { width:auto; min-width:118px; max-width:190px; height:35px; padding:0 26px 0 10px; border:1px solid var(--border); border-radius:8px; background-color:var(--bg-soft); color:var(--text); font-size:11px; cursor:pointer; }
.filter-select:focus { outline:0; border-color:var(--accent); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 12%,transparent); }
.category-filter { flex:0 0 auto; width:164px; }
.category-filter :deep(.category-trigger) { height:35px; padding:0 8px 0 10px; border-radius:8px; background:var(--bg-soft); font-size:11px; }
.category-filter :deep(.category-trigger:focus-visible), .category-filter :deep(.category-trigger.open) { border-color:var(--accent); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 12%,transparent); }
.picker-status { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-shrink:0; min-height:31px; padding:8px 2px 7px; color:var(--muted); font-size:11px; }
.picker-status strong { color:var(--text); font-weight:600; }
.picker-status .warn { color:#b45309; }
.picker-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; flex:1; min-height:240px; color:var(--muted); }
.picker-empty strong { color:var(--text); font-size:13px; }
.picker-empty span { font-size:12px; }
.skill-rows { display:flex; flex-direction:column; flex-shrink:0; border:1px solid var(--border-soft); border-radius:10px; background:var(--panel); overflow:hidden; }
.skill-rows.blocked { opacity:.72; }
.batch-row { display:flex; align-items:center; gap:11px; padding:10px 14px; border-bottom:1px solid var(--border-soft); transition:background-color .12s; }
.batch-row:last-child { border-bottom:0; }
.batch-row:hover { background:var(--bg-soft); }
.batch-row.checked { background:color-mix(in srgb,var(--accent) 5%,var(--panel)); }
.batch-row.mixed { background:color-mix(in srgb,var(--accent) 2.5%,var(--panel)); }
.batch-check { display:grid; place-items:center; flex:0 0 24px; width:24px; height:32px; cursor:pointer; }
.batch-check input { width:16px; height:16px; margin:0; accent-color:var(--accent); cursor:pointer; }
.batch-icon { display:grid; place-items:center; flex:0 0 36px; width:36px; height:36px; border:1px solid var(--border-soft); border-radius:9px; background:var(--bg-soft); color:var(--muted); overflow:hidden; }
.batch-icon.has-image { border-color:transparent; background:transparent; }
.batch-icon :deep(> *) { width:100%; height:100%; }
.batch-copy { display:flex; flex-direction:column; gap:2px; flex:1; min-width:0; }
.batch-title-line { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
.batch-title-line strong { max-width:340px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--text); font-size:12.5px; font-weight:600; }
.state-pill { padding:1px 6px; border-radius:4px; font-size:10px; line-height:1.6; font-weight:500; white-space:nowrap; }
.state-pill.installed, .state-pill.assigned { color:#15803d; background:rgba(34,197,94,.11); }
.state-pill.target, .state-pill.staged { color:var(--accent-deep); background:var(--accent-soft); }
.state-pill.mixed, .state-pill.partial { color:#b45309; background:rgba(245,158,11,.13); }
.state-pill.unassigned { color:var(--muted); background:var(--bg-soft); border:1px solid var(--border-soft); }
.state-pill.other { color:var(--faint); background:var(--bg-soft); }
.batch-copy p { margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--muted); font-size:11.5px; line-height:1.55; }
.batch-meta { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--faint); font:10px/1.5 "Consolas","Microsoft YaHei UI",monospace; }
.row-toggle { position:relative; flex:0 0 32px; width:32px; height:18px; padding:0; border:0; border-radius:10px; background:var(--border); cursor:pointer; transition:background-color .16s; }
.row-toggle span { position:absolute; top:2px; left:2px; width:14px; height:14px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.2); transition:transform .16s ease; }
.row-toggle.on { background:var(--accent); }
.row-toggle.on span { transform:translateX(14px); }
.row-toggle:disabled { opacity:.45; cursor:default; }
.picker-pages { display:flex; justify-content:center; align-items:center; gap:12px; flex-shrink:0; padding:12px 0 10px; color:var(--muted); font-size:11px; }
.picker-pages button { padding:5px 11px; border:1px solid var(--border); border-radius:6px; background:var(--panel); color:var(--text); font-size:11px; cursor:pointer; }
.picker-pages button:hover:not(:disabled) { border-color:var(--accent); color:var(--accent-deep); }
.picker-pages button:disabled { opacity:.4; cursor:default; }
.sheet-foot { display:flex; align-items:center; justify-content:space-between; gap:18px; flex-shrink:0; padding:12px 24px; border-top:1px solid var(--border); background:var(--panel); box-shadow:0 -6px 18px rgba(15,23,42,.04); }
.foot-summary { display:flex; flex-direction:column; gap:2px; min-width:0; color:var(--muted); font-size:11px; }
.foot-summary .hint { color:var(--muted); }
.foot-summary .changes strong { color:var(--text); font-weight:650; }
.foot-summary .plus { color:#15803d; font-weight:550; }
.foot-summary .minus { color:#b45309; font-weight:550; }
.foot-summary small { color:var(--faint); font-size:10px; line-height:1.5; }
.save-error { white-space:pre-wrap; color:#b91c1c; font-size:11px; line-height:1.55; max-height:48px; overflow-y:auto; }
.foot-actions { display:flex; align-items:center; gap:9px; flex:0 0 auto; }
.foot-actions .btn { height:36px; padding:0 18px; font-size:12px; }
.foot-actions .btn.primary { min-width:172px; }
@media (max-width:860px) {
  .add-skill-sheet { width:calc(100vw - 22px); }
  .sheet-head { padding-left:18px; padding-right:18px; }
  .agent-bar { padding-left:18px; padding-right:18px; }
  .picker { padding-left:16px; padding-right:16px; }
  .sheet-foot { padding-left:18px; padding-right:18px; }
  .batch-icon { display:none; }
}
@media (max-width:640px) {
  .add-skill-sheet { width:calc(100vw - 8px); }
  .agent-bar { max-height:52vh; }
  .chip-name { max-width:110px; }
  .foot-summary small { display:none; }
  .sheet-foot { flex-direction:column; align-items:stretch; gap:9px; padding-top:11px; padding-bottom:11px; }
  .foot-actions { justify-content:flex-end; }
  .filter-select { min-width:92px; max-width:130px; }
  .category-filter { width:116px; }
}
@media (prefers-reduced-motion: reduce) {
  .add-skill-sheet, .add-skill-backdrop { animation:none; }
}
</style>
