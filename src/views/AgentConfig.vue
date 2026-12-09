<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  store,
  ui,
  discovery,
  openAgentSettings,
  navigate,
  deploy,
  rollback,
  toast,
  loadAll,
  tokenStats,
  assignSkills,
  isEnabled,
  hasExternalSkill,
  ensureTranslate,
} from "../store";
import { ROOT_CATEGORY } from "../utils/skillCategories";
import { agentDisplayStatus } from "../utils/agentStatus";
import { computeDiff, importExistingLinks, revealPath, setAgentDeployMode, setTokenBudget } from "../api/tauri";
import type { DiffItem, SkillAssignment } from "../types";
import AgentIcon from "../components/AgentIcon.vue";
import SkillIcon from "../components/SkillIcon.vue";
import PresetGroups from "../components/PresetGroups.vue";
import SkillReadOnlyDrawer from "../components/SkillReadOnlyDrawer.vue";
import type { SkillInfo } from "../types";
import { previewSkillLink, skillLinkDialog } from '../composables/useSkillLinks';

const emit = defineEmits<{ configurePath: [agentId: string, opener: EventTarget | null] }>();
const McpManager = defineAsyncComponent(() => import('./McpManager.vue'));
type AssignmentTab = "skills" | "mcp" | "settings";
const drawerOpen = ref(false);
const presetDetail = ref<SkillInfo | null>(null);
const drawerTab = ref<AssignmentTab>("skills");
const drawer = ref<HTMLElement | null>(null);
const previewDialog = ref<HTMLElement | null>(null);
const mcpPanel = ref<{ hasOpenDialog: boolean; dialogKey: string; busy: boolean } | null>(null);
let opener: HTMLElement | null = null;
let previewOpener: HTMLElement | null = null;
let nestedOpener: HTMLElement | null = null;

const selectedId = ref("");
const diff = ref<DiffItem[]>([]);
const diffLoading = ref(false);
const busy = ref(false);
const showPreview = ref(false);
const lastResult = ref<{ ok: boolean; summary: string } | null>(null);

const agents = computed(() => store.agents);
const agentKw = ref("");
const visibleAgents = computed(() => {
  const keyword = agentKw.value.trim().toLowerCase();
  return agents.value.filter(a => `${a.agent.name} ${a.agent.id} ${a.agent.skills_dir}`.toLowerCase().includes(keyword));
});

async function openSkillsDirectory(path: string) {
  try { await revealPath(path); }
  catch (error) { toast(String(error), "error"); }
}

const current = computed(() => agents.value.find((a) => a.agent.id === selectedId.value) || null);

// ---------- 上下文预算（后端按 SKILL.md frontmatter 估算）----------

const tokenInfo = computed(() => (current.value ? tokenStats[current.value.agent.id] : undefined));
const tokenPercent = computed(() => {
  const stats = tokenInfo.value;
  if (!stats || !stats.budget) return 0;
  return Math.min(100, Math.round((stats.resident_tokens / stats.budget) * 100));
});
const budgetDraft = ref<number>(store.config?.token_budget || 8000);
watch(() => store.config?.token_budget, value => { budgetDraft.value = value || 8000; });
const budgetSaving = ref(false);
async function saveBudget() {
  const value = Number(budgetDraft.value);
  if (!Number.isFinite(value) || value < 1000) { toast("预算不能低于 1000 tokens", "error"); return; }
  if (budgetSaving.value) return;
  budgetSaving.value = true;
  try {
    store.config = await setTokenBudget(value);
    await loadAll(true);
    toast(`上下文预算已设为 ${value} tokens`, "success");
  } catch (e) { toast(String(e), "error"); }
  finally { budgetSaving.value = false; }
}

/** 当前 Agent 目录里与技能库同名的实体技能，可在这里直接预览并转为链接。 */
const externalConflicts = computed(() => {
  const id = current.value?.agent.id;
  if (!id) return [];
  return store.ownedSkills
    .filter(s => s.agent_id === id && !!s.library_key)
    .map(s => ({ key: s.library_key!, name: store.skills.find(k => k.key === s.library_key)?.name || s.library_key! }));
});

// ---------- 为当前 Agent 分配技能（Agent → 技能方向） ----------
const assignKw = ref("");
const assignCategory = ref("");
const assigningKey = ref("");

/** 只有一级分类：`a/b/c` 归到 `a`，与技能库的 chip 规则一致。 */
const assignCategories = computed(() => {
  const set = new Set<string>();
  for (const s of store.skills) {
    if (s.category && s.category !== ROOT_CATEGORY) set.add(s.category.split("/")[0]);
  }
  return [...set].sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
});

const assignSkills_sorted = computed(() => {
  const kw = assignKw.value.trim().toLowerCase();
  const cat = assignCategory.value;
  return [...store.skills]
    .filter((s) => {
      if (cat === ROOT_CATEGORY) return s.category === ROOT_CATEGORY || !s.category;
      if (cat && !(s.category === cat || s.category.startsWith(cat + "/"))) return false;
      return true;
    })
    .filter((s) => !kw || s.name.toLowerCase().includes(kw) || s.key.toLowerCase().includes(kw) || s.description.toLowerCase().includes(kw))
    .sort((a, b) => {
      const id = current.value?.agent.id;
      if (!id) return a.name.localeCompare(b.name, "zh");
      return Number(isEnabled(id, b.key)) - Number(isEnabled(id, a.key)) || a.name.localeCompare(b.name, "zh");
    });
});

const assignEnabledCount = computed(() => current.value ? current.value.assigned_skills.length : 0);
const assignWritableSkills = computed(() => {
  const id = current.value?.agent.id;
  return id ? assignSkills_sorted.value.filter(s => !hasExternalSkill(id, s.key)) : [];
});
const assignVisibleSelected = computed(() => {
  const id = current.value?.agent.id;
  return id ? assignWritableSkills.value.filter(s => isEnabled(id, s.key)).length : 0;
});
const assignVisibleSkipped = computed(() => assignSkills_sorted.value.length - assignWritableSkills.value.length);

async function toggleAssign(skillKey: string) {
  const id = current.value?.agent.id;
  if (!id || hasExternalSkill(id, skillKey)) return;
  await saveAssignChanges([{ agent_id: id, skill_key: skillKey, enabled: !isEnabled(id, skillKey) }]);
}

async function selectFilteredSkills(mode: "all" | "none" | "invert") {
  const id = current.value?.agent.id;
  if (!id || working.value) return;
  const changes = assignWritableSkills.value.flatMap(s => {
    const selected = isEnabled(id, s.key);
    const enabled = mode === "invert" ? !selected : mode === "all";
    return enabled === selected ? [] : [{ agent_id: id, skill_key: s.key, enabled }];
  });
  await saveAssignChanges(changes);
}

async function saveAssignChanges(changes: SkillAssignment[]) {
  if (working.value || !changes.length) return;
  const id = changes[0].agent_id;
  assigningKey.value = changes[0].skill_key;
  try {
    const ok = await assignSkills(changes);
    if (ok) await refreshDiff(id);
  } finally {
    assigningKey.value = "";
  }
}

const rollbackArmed = ref(false);

const diffSummary = computed(() => {
  const create = diff.value.filter((d) => d.kind === "to_create" || d.kind === "to_replace").length;
  const remove = diff.value.filter((d) => d.kind === "to_remove").length;
  const expand = diff.value.filter((d) => d.kind === "expand_parent_link").length;
  const conflicts = diff.value.filter((d) => d.kind === "conflict").length;
  const parts: string[] = [];
  if (create) parts.push(`新增 ${create}`);
  if (remove) parts.push(`移除 ${remove}`);
  if (expand) parts.push(`迁移整目录链接`);
  if (conflicts) parts.push(`冲突 ${conflicts}`);
  return parts.length ? parts.join(" · ") : "已同步";
});

const currentStatus = computed(() => {
  const agent = current.value;
  if (agent?.dir_ok && diff.value.some((item) => item.kind === "conflict")) return { tone: "red", label: "同名冲突" };
  return agentDisplayStatus(agent || { dir_ok: false, enabled_count: 0, drift: false });
});

watch([selectedId, drawerOpen], async ([id, open]) => {
  diff.value = []; diffLoading.value = false; lastResult.value = null; showPreview.value = false;
  if (!id || !open) return;
  await refreshDiff(id);
});

// 命令面板、总览与「管理路径」共用 ui.agentId，选中状态随路由恢复。
watch(() => ui.agentId, id => {
  if (id && id !== selectedId.value && agents.value.some(a => a.agent.id === id)) selectedId.value = id;
}, { immediate: true });

watch(() => agents.value.map(a => a.agent.id), ids => {
  // 外部移除目标时退出分配，不能悄悄切到另一个 Agent 或留下不可交互的背景。
  if (drawerOpen.value && !ids.includes(selectedId.value)) {
    drawerOpen.value = false;
    showPreview.value = false;
  }
  // 深链/命令面板指定的 Agent 优先，其次保留当前选择，最后回退到第一个。
  if (ui.agentId && ids.includes(ui.agentId)) selectedId.value = ui.agentId;
  else if (!ids.includes(selectedId.value)) selectedId.value = ids[0] || "";
  if (selectedId.value && ui.agentId !== selectedId.value) navigate("agents", { agentId: selectedId.value });
}, { immediate: true });

function selectAgent(id: string) {
  selectedId.value = id;
  navigate("agents", { agentId: id });
}

function openAssignment(id: string, tab: AssignmentTab = "skills", trigger?: EventTarget | null) {
  if (working.value) return;
  opener = trigger instanceof HTMLElement ? trigger : document.activeElement as HTMLElement | null;
  assignKw.value = "";
  assignCategory.value = "";
  selectAgent(id);
  drawerTab.value = tab;
  drawerOpen.value = true;
}

const unmanaged = computed(() =>
  (discovery.inventory?.agents || []).filter(
    a => a.installed && !a.shared && !a.management_enabled && !store.agents.some(x => x.agent.id === a.id)
  )
);

async function refreshDiff(agentId: string = selectedId.value) {
  if (!agentId) return;
  diffLoading.value = true;
  try {
    const result = await computeDiff(agentId);
    if (selectedId.value === agentId) diff.value = result;
  } catch (e) {
    toast(String(e), "error");
  } finally {
    if (selectedId.value === agentId) diffLoading.value = false;
  }
}

async function doDeploy(dryRun: boolean) {
  if (!current.value) return;
  busy.value = true;
  lastResult.value = null;
  try {
    const r = await deploy(current.value.agent.id, dryRun);
    if (r) lastResult.value = { ok: r.ok, summary: r.summary };
    showPreview.value = false;
  } finally {
    busy.value = false;
    await refreshDiff();
  }
}

function openPreview() {
  rollbackArmed.value = false;
  previewOpener = document.activeElement as HTMLElement | null;
  showPreview.value = true;
  void nextTick(() => previewDialog.value?.querySelector<HTMLElement>('button')?.focus());
}

async function doRollback() {
  if (!current.value || !rollbackArmed.value) {
    rollbackArmed.value = true;
    return;
  }
  busy.value = true;
  try {
    const r = await rollback(current.value.agent.id);
    if (r) lastResult.value = { ok: r.ok, summary: r.summary };
    rollbackArmed.value = false;
    showPreview.value = false;
  } finally {
    busy.value = false;
    await refreshDiff();
  }
}

async function doImportExisting() {
  if (!current.value) return;
  busy.value = true;
  try {
    const cfg = await importExistingLinks(current.value.agent.id);
    store.config = cfg;
    await loadAll();
    const added = store.config?.agent_configs[current.value.agent.id]?.enabled_skills.length ?? 0;
    lastResult.value = {
      ok: true,
      summary: `已导入当前可见的 ${added} 个技能为配置，可在技能页签按需增删，然后部署迁移`,
    };
    toast("已导入当前链接为配置", "success");
  } catch (e) {
    toast(String(e), "error");
  } finally {
    busy.value = false;
    await refreshDiff();
  }
}

const currentDeployPref = computed<"" | "junction" | "copy">(() => {
  const id = current.value?.agent.id;
  const mode = id ? store.config?.agent_preferences?.[id]?.deploy_mode : "";
  return mode === "junction" || mode === "copy" ? mode : "";
});

const modeSaving = ref(false);
async function changeDeployMode(event: Event) {
  const mode = (event.target as HTMLSelectElement).value as "" | "junction" | "copy";
  if (!current.value || modeSaving.value) return;
  const agent = current.value;
  modeSaving.value = true;
  try {
    store.config = await setAgentDeployMode(agent.agent.id, mode);
    await loadAll(true);
    const label = mode === "copy" ? "直接复制" : mode === "junction" ? "软连接（Junction）" : "跟随全局默认";
    toast(`${agent.agent.name} 的部署方式已设为「${label}」，后续新启用技能按此方式落地`, "success");
    await refreshDiff();
  } catch (e) {
    toast(String(e), "error");
  } finally {
    modeSaving.value = false;
  }
}

watch(() => store.revision, () => { if (drawerOpen.value && !busy.value) void refreshDiff(); });

const working = computed(() => busy.value || !!assigningKey.value || store.assigning || modeSaving.value || budgetSaving.value || !!mcpPanel.value?.busy || skillLinkDialog.loading || skillLinkDialog.saving);

const overviewStatus = agentDisplayStatus;

function closeAssignment() {
  if (working.value || showPreview.value || mcpPanel.value?.hasOpenDialog || skillLinkDialog.open || presetDetail.value || document.querySelector('.check-dialog')) return;
  drawerOpen.value = false;
}

const background = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();
function restoreBackground() {
  for (const [element, state] of background) {
    element.inert = state.inert;
    if (state.ariaHidden === null) element.removeAttribute('aria-hidden');
    else element.setAttribute('aria-hidden', state.ariaHidden);
  }
  background.clear();
}

watch(drawerOpen, async open => {
  await nextTick();
  if (open && drawerOpen.value) {
    drawer.value?.querySelector<HTMLElement>('[aria-label="关闭分配面板"]')?.focus();
    for (const element of document.querySelectorAll<HTMLElement>('.layout > .sidebar, .layout > .main')) {
      if (!background.has(element)) background.set(element, { inert: element.inert, ariaHidden: element.getAttribute('aria-hidden') });
      element.inert = true;
      element.setAttribute('aria-hidden', 'true');
    }
  } else {
    restoreBackground();
    if (opener?.isConnected) opener.focus();
  }
});

watch(showPreview, async open => {
  if (!open) { await nextTick(); if (previewOpener?.isConnected) previewOpener.focus(); }
});

function nestedMcpDialog(): HTMLElement | undefined {
  const check = document.querySelector<HTMLElement>('.check-dialog');
  if (check) return check;
  const dialogs = [...document.querySelectorAll<HTMLElement>('.mcp-overlay [role="dialog"], .mcp-editor-overlay [role="dialog"]')].filter(el => el.getClientRects().length);
  return dialogs[dialogs.length - 1];
}

function focusNestedDialog() {
  const previous = document.activeElement as HTMLElement | null;
  void nextTick(() => {
    const dialog = drawerOpen.value ? nestedMcpDialog() : undefined;
    if (!dialog || dialog.contains(document.activeElement)) return;
    if (!nestedOpener) nestedOpener = previous;
    dialog.querySelector<HTMLElement>('[autofocus]:not(:disabled), button:not(:disabled), input:not(:disabled)')?.focus();
  });
}
watch(() => mcpPanel.value?.dialogKey, async open => {
  if (open) focusNestedDialog();
  else {
    await nextTick();
    if (drawerOpen.value && nestedOpener?.isConnected) nestedOpener.focus();
    nestedOpener = null;
  }
});

// 命名操作入口可请求直接打开抽屉；普通页面导航仍保持 Agent 总览。
watch([() => ui.agentAssignment, () => agents.value.map(a => a.agent.id)], ([request]) => {
  if (!request || !agents.value.some(a => a.agent.id === request.agentId)) return;
  openAssignment(request.agentId, request.tab);
  ui.agentAssignment = null;
}, { immediate: true });

function handleDrawerKey(event: KeyboardEvent) {
  if (!drawerOpen.value) return;
  // capture 阶段检查嵌套层，避免同一个 Esc 同时关掉弹窗与抽屉。
  const nested = nestedMcpDialog();
  if (nested?.classList.contains('check-dialog') && event.key === 'Escape') {
    nested.querySelector<HTMLElement>('[aria-label="关闭检测结果"]')?.click();
    void nextTick(() => { if (nestedOpener?.isConnected) nestedOpener.focus(); nestedOpener = null; });
    event.preventDefault(); event.stopImmediatePropagation();
    return;
  }
  if (skillLinkDialog.open || ui.paletteOpen || presetDetail.value) return;
  if (event.key === 'Escape' && (nested || mcpPanel.value?.hasOpenDialog)) return;
  if (event.key === 'Escape') {
    if (showPreview.value) { if (!working.value) showPreview.value = false; }
    else closeAssignment();
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  if (event.key !== 'Tab') return;
  const layer = nested || (showPreview.value ? previewDialog.value : drawer.value);
  const items = [...(layer?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') || [])].filter(el => el.getClientRects().length && !el.closest('[inert]'));
  const first = items[0], last = items[items.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && (document.activeElement === first || !layer?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || !layer?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
}
onMounted(() => document.addEventListener('keydown', handleDrawerKey, true));
onUnmounted(() => { document.removeEventListener('keydown', handleDrawerKey, true); restoreBackground(); });

function diffLabel(kind: string): string {
  const map: Record<string, string> = {
    to_create: "待创建",
    to_remove: "待移除",
    to_replace: "待替换",
    keep: "保持",
    external: "外部保留",
    conflict: "冲突",
    expand_parent_link: "迁移整目录",
    skip: "跳过",
  };
  return map[kind] || kind;
}

function diffTone(kind: string): string {
  if (kind === "to_create" || kind === "to_replace") return "blue";
  if (kind === "to_remove") return "red";
  if (kind === "external" || kind === "skip") return "gray";
  if (kind === "conflict") return "amber";
  if (kind === "expand_parent_link") return "amber";
  return "green";
}
</script>

<template>
  <div class="agent-workspace">
    <div class="overview-toolbar">
      <p>选择 Agent，分配它需要的技能和 MCP 服务。</p>
      <input v-model="agentKw" class="input agent-search" placeholder="搜索 Agent 名称或目录…" aria-label="搜索已允许配置的 Agent" />
    </div>
    <div class="agent-overview" aria-label="已启用的 Agent">
      <article
        v-for="a in visibleAgents"
        :key="a.agent.id"
        class="agent-overview-row"
        :data-agent-id="a.agent.id"
      >
        <span class="overview-icon"><AgentIcon :id="a.agent.id" :name="a.agent.name" :size="27" /></span>
        <div class="overview-identity"><b>{{ a.agent.name }}</b><span>{{ a.agent.id }}</span></div>
        <div class="overview-directory">
          <span>技能目录</span>
          <button class="directory-link" type="button" :disabled="!a.dir_ok" :title="a.dir_ok ? a.agent.skills_dir : `${a.agent.skills_dir}\n目录尚不可用，可点击状态查看配置`" :aria-label="`打开 ${a.agent.name} 的技能目录：${a.agent.skills_dir}${a.dir_ok ? '' : '（目录尚不可用）'}`" @click="openSkillsDirectory(a.agent.skills_dir)"><code>{{ a.agent.skills_dir }}</code><span aria-hidden="true">↗</span></button>
        </div>
        <span class="overview-skill-count" title="技能库中实际部署到该 Agent 的技能，不含 Agent 自有技能"><b>{{ a.assigned_skills.length }}</b> 个已部署</span>
        <button v-if="!a.dir_ok || a.drift" class="overview-status status-link" type="button" :class="overviewStatus(a).tone" :title="`${a.message} · 点击查看配置`" :aria-label="`查看 ${a.agent.name} 的${overviewStatus(a).label}配置`" @click="openAssignment(a.agent.id, 'settings', $event.currentTarget)"><i></i>{{ overviewStatus(a).label }}</button>
        <span v-else class="overview-status" :class="overviewStatus(a).tone" :title="a.message"><i></i>{{ overviewStatus(a).label }}</span>
        <div class="overview-actions">
          <button class="btn agent-path-btn" type="button" :aria-label="`配置 ${a.agent.name} 的路径`" @click="emit('configurePath', a.agent.id, $event.currentTarget)">配置路径</button>
          <button class="btn agent-assign-btn" type="button" :aria-label="`为 ${a.agent.name} 分配`" @click="openAssignment(a.agent.id, 'skills', $event.currentTarget)">分配 <span aria-hidden="true">→</span></button>
        </div>
      </article>
      <div v-if="!agents.length" class="empty" style="padding: 24px 8px">
        还没有已启用的工具。<button class="btn" style="margin-top:12px" @click="openAgentSettings()">本机工具 →</button>
      </div>
      <div v-if="agents.length && !visibleAgents.length" class="empty">没有匹配的工具</div>
    </div>
      <button v-if="unmanaged.length" class="agent-enable-link" type="button" @click="openAgentSettings()">
        {{ unmanaged.length }} 个已安装工具未启用配置 · 去开启 →
      </button>

    <Teleport to="body">
    <Transition name="agent-assignment">
    <div v-if="drawerOpen && current" class="agent-assignment-mask" @click.self="closeAssignment">
    <aside ref="drawer" class="agent-assignment-drawer" :data-agent-id="current.agent.id" role="dialog" aria-modal="true" aria-labelledby="agent-assignment-title" tabindex="-1" @click="focusNestedDialog">
      <header class="agent-head">
        <div class="agent-heading">
          <AgentIcon :id="current.agent.id" :name="current.agent.name" :size="32" />
          <div>
            <span class="eyebrow">为 Agent 分配</span>
            <div class="head-line">
              <h2 id="agent-assignment-title">{{ current.agent.name }}</h2>
              <span class="badge" :class="currentStatus.tone" :title="current.message">{{ currentStatus.label }}</span>
            </div>
            <p class="agent-meta">{{ current.assigned_skills.length }} 个已部署技能 · {{ current.deploy_mode === 'copy' ? '直接复制' : '软连接' }}</p>
          </div>
        </div>
        <button class="drawer-close" type="button" :disabled="working || showPreview || !!mcpPanel?.hasOpenDialog || skillLinkDialog.open" aria-label="关闭分配面板" @click="closeAssignment">×</button>
      </header>
      <nav class="assignment-tabs" role="tablist" aria-label="分配内容">
        <button id="agent-tab-skills" type="button" role="tab" :class="{ active: drawerTab === 'skills' }" :aria-selected="drawerTab === 'skills'" aria-controls="agent-panel-skills" :disabled="working || !!mcpPanel?.hasOpenDialog || showPreview || skillLinkDialog.open" @click="drawerTab = 'skills'">技能</button>
        <button id="agent-tab-mcp" type="button" role="tab" :class="{ active: drawerTab === 'mcp' }" :aria-selected="drawerTab === 'mcp'" aria-controls="agent-panel-mcp" :disabled="working || !!mcpPanel?.hasOpenDialog || showPreview || skillLinkDialog.open" @click="drawerTab = 'mcp'">MCP 服务</button>
        <button id="agent-tab-settings" type="button" role="tab" :class="{ active: drawerTab === 'settings' }" :aria-selected="drawerTab === 'settings'" aria-controls="agent-panel-settings" :disabled="working || !!mcpPanel?.hasOpenDialog || showPreview || skillLinkDialog.open" @click="drawerTab = 'settings'">配置</button>
      </nav>
      <div class="assignment-body">
      <div v-if="drawerTab === 'mcp'" id="agent-panel-mcp" role="tabpanel" aria-labelledby="agent-tab-mcp">
        <McpManager :key="current.agent.id" ref="mcpPanel" :embedded-agent-id="current.agent.id" />
      </div>
      <section v-if="drawerTab === 'settings'" id="agent-panel-settings" role="tabpanel" aria-labelledby="agent-tab-settings">
      <div class="configuration-head"><div><h3>技能部署与配置</h3><p>查看部署差异、路径与默认方式。</p></div><button class="btn primary" :disabled="busy" @click="openPreview">部署</button></div>

      <!-- 整目录链接迁移提示 -->
      <div v-if="current.is_parent_link" class="parent-banner">
        <span>当前通过整目录链接使用 {{ current.parent_visible }} 个技能。导入后部署，可改为逐技能管理。</span>
        <button class="btn" :disabled="busy" @click="doImportExisting()">导入当前链接</button>
      </div>

      <!-- 结果提示 -->
      <div v-if="lastResult" class="result" :class="lastResult.ok ? 'ok' : 'err'" role="status">
        {{ lastResult.summary }}
        <button class="btn ghost" style="padding: 2px 8px" @click="lastResult = null">✕</button>
      </div>

      <section :key="current.agent.id" class="settings-details">
        <div class="settings-body">
          <div class="path-setting">
            <div><span class="setting-label">技能目录</span><button class="directory-link settings-directory" type="button" :disabled="!current.dir_ok" :title="current.agent.skills_dir" :aria-label="`打开 ${current.agent.name} 的技能目录`" @click="openSkillsDirectory(current.agent.skills_dir)"><code>{{ current.agent.skills_dir }}</code><span aria-hidden="true">↗</span></button></div>
            <button class="btn" type="button" @click="openAgentSettings(current.agent.id)">管理路径</button>
          </div>
          <label class="deploy-mode-select">
            <span class="setting-label">新技能部署方式</span>
            <select class="input" :value="currentDeployPref" :disabled="modeSaving" @change="changeDeployMode">
              <option value="">跟随全局默认</option>
              <option value="junction">软连接（Junction）</option>
              <option value="copy">直接复制</option>
            </select>
          </label>
          <div class="budget-setting">
            <div class="budget-line" title="所有 Agent 共用的常驻上下文上限">
              <label for="agent-token-budget" class="setting-label">共享上下文预算</label>
              <input id="agent-token-budget" v-model.number="budgetDraft" type="number" min="1000" step="500" class="budget-input" aria-label="上下文预算 tokens" />
              <span>tokens</span>
              <button class="btn" :disabled="budgetSaving" @click="saveBudget()">{{ budgetSaving ? "保存中…" : "保存" }}</button>
            </div>
            <div v-if="tokenInfo" class="token-meter" :class="{ over: tokenInfo.over_budget }" :title="`正文 ${tokenInfo.body_tokens} tokens（按需加载）`">
              <span class="token-label">当前常驻 {{ tokenInfo.resident_tokens.toLocaleString() }} / {{ tokenInfo.budget.toLocaleString() }} tokens</span>
              <span class="token-track"><i :style="{ width: tokenPercent + '%' }"></i></span>
              <span v-if="tokenInfo.over_budget" class="badge red">超预算</span>
              <span v-else class="token-note">{{ tokenPercent }}%</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 差异栏 -->
      <div class="diff-bar" :class="{ dirty: diffSummary !== '已同步' }">
        <span class="diff-label">部署差异</span>
        <b>{{ diffLoading ? "计算中…" : diffSummary }}</b>
        <button v-if="diffSummary !== '已同步' && !diffLoading" class="btn" style="margin-left: auto; padding: 4px 10px" @click="openPreview">
          查看明细
        </button>
      </div>

      <!-- 外部同名技能：保留唯一的转换入口 -->
      <details v-if="externalConflicts.length" class="external-card">
        <summary>外部同名技能 <span>{{ externalConflicts.length }}</span></summary>
        <p class="detail-note">转换前先预览并备份原目录。</p>
        <div v-for="item in externalConflicts" :key="item.key" class="external-row">
          <span class="external-name">{{ item.name }}</span>
          <code>{{ item.key }}</code>
          <button class="btn" type="button" @click="previewSkillLink(current.agent.id, item.key)">预览并转为链接</button>
        </div>
      </details>
      </section>

      <section v-if="drawerTab === 'skills'" id="agent-panel-skills" class="assign-card" role="tabpanel" aria-labelledby="agent-tab-skills">
        <div class="assign-toolbar">
        <header class="assign-head">
          <div><h3>技能库</h3><span>{{ assignEnabledCount }} 个已部署 · {{ store.skills.length }} 个可用</span></div>
          <span class="assign-hint">开关变更后立即部署</span>
        </header>
          <div class="assign-tools">
            <input v-model="assignKw" class="input" placeholder="搜索技能名称 / 标识 / 描述…" aria-label="搜索要分配的技能" />
            <select v-model="assignCategory" class="input assign-category" aria-label="按分类筛选分配技能"><option value="">全部分类</option><option :value="ROOT_CATEGORY">未分类</option><option v-for="c in assignCategories" :key="c" :value="c">{{ c.replace(/^\d+-/, "") }}</option></select>
          </div>
          <div class="assign-selection">
            <span aria-live="polite">当前筛选 {{ assignSkills_sorted.length }} 项 · 已选 {{ assignVisibleSelected }} 项<span v-if="assignVisibleSkipped" class="assign-skipped"> · {{ assignVisibleSkipped }} 项外部技能保留</span></span>
            <div class="assign-selection-actions" role="group" aria-label="批量选择当前筛选的技能">
              <button class="btn" type="button" :disabled="working || !assignWritableSkills.length || assignVisibleSelected === assignWritableSkills.length" @click="selectFilteredSkills('all')">全选</button>
              <button class="btn" type="button" :disabled="working || !assignVisibleSelected" @click="selectFilteredSkills('none')">全不选</button>
              <button class="btn" type="button" :disabled="working || !assignWritableSkills.length" @click="selectFilteredSkills('invert')">反选</button>
            </div>
          </div>
        </div>
          <PresetGroups :agent-id="current.agent.id" :keyword="assignKw" :busy="working" @detail="presetDetail = $event" @assign="saveAssignChanges" />
          <div class="assign-list" :aria-busy="working">
            <label v-for="s in assignSkills_sorted" :key="s.key" class="assign-row" :class="{ assigned: isEnabled(current.agent.id, s.key), external: hasExternalSkill(current.agent.id, s.key) }" :title="hasExternalSkill(current.agent.id, s.key) ? '同名外部技能会保留，请在自有技能中处理' : undefined">
              <SkillIcon :name="s.name" :identity="s.key" :description="s.description" :src="s.icon_b64" />
              <span class="assign-copy"><span class="assign-name" :title="s.key">{{ s.name }}</span><span class="assign-desc" :title="s.description">{{ ensureTranslate(s.description) || '暂无描述' }}</span></span>
              <span v-if="hasExternalSkill(current.agent.id, s.key)" class="assigned-indicator external-indicator">外部技能</span>
              <input
                class="toggle-input"
                type="checkbox"
                role="switch"
                :checked="isEnabled(current.agent.id, s.key)"
                :aria-checked="isEnabled(current.agent.id, s.key)"
                :disabled="working || hasExternalSkill(current.agent.id, s.key)"
                :aria-label="`为 ${current.agent.name} 分配 ${s.name}`"
                @change="toggleAssign(s.key)"
              />
            </label>
            <div v-if="!store.skills.length" class="empty assignment-empty"><span>技能库还没有技能</span><button class="btn" type="button" @click="navigate('skills')">前往技能库 →</button></div>
            <div v-else-if="!assignSkills_sorted.length" class="empty" style="padding: 18px">没有匹配的技能</div>
          </div>
      </section>
    </div>
      <footer class="assignment-footer"><span aria-live="polite">{{ working ? '正在保存，请稍候…' : drawerTab === 'skills' ? '技能开关的变更会立即保存' : drawerTab === 'mcp' ? 'MCP 变更经预览确认后保存' : '部署前可先检查变更明细' }}</span><button class="btn" type="button" :disabled="working || showPreview || !!mcpPanel?.hasOpenDialog || skillLinkDialog.open" @click="closeAssignment">完成</button></footer>
    </aside>
    </div>
    </Transition>

    <!-- 部署预览弹窗 -->
    <div v-if="showPreview" class="modal-mask" @click.self="!busy && (showPreview = false)">
      <div ref="previewDialog" class="modal" style="max-width: 720px" role="dialog" aria-modal="true" aria-label="技能部署预览">
        <div class="modal-head">
          <b>部署预览 · {{ current?.agent.name }}</b>
          <button class="btn ghost" :disabled="busy" aria-label="关闭部署预览" @click="showPreview = false">✕</button>
        </div>
        <div class="modal-body">
          <div class="preview-note">
            <template v-if="current?.deploy_mode === 'copy'">
              以下操作将以「直接复制」方式同步「技能配置」到 Agent 的 skills 目录（复制受管副本并写入标记，不改写源文件；不会触碰用户的外部实体目录）。
            </template>
            <template v-else>
              以下操作将以「软连接（Junction）」方式同步「技能配置」到 Agent 的 skills 目录（创建/删除目录联接，源文件不动）。
            </template>
          </div>
          <table class="diff-table">
            <thead>
              <tr>
                <th>操作</th>
                <th>技能</th>
                <th>链接路径 / 说明</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(d, i) in diff" :key="i" :class="d.kind">
                <td><span class="badge" :class="diffTone(d.kind)">{{ diffLabel(d.kind) }}</span></td>
                <td>{{ d.skill_key }}</td>
                <td class="cell-path" :title="d.link_path">
                  {{ d.link_path }}
                  <div v-if="d.current_target" class="cell-sub">当前: {{ d.current_target }}</div>
                  <div v-if="d.expected_target" class="cell-sub">目标: {{ d.expected_target }}</div>
                </td>
              </tr>
            </tbody>
          </table>
          <div v-if="!diff.filter((d) => d.kind !== 'keep' && d.kind !== 'external' && d.kind !== 'skip').length" class="empty" style="padding: 24px">
            配置已与实况一致，无需部署。
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn danger" style="margin-right: auto" :disabled="busy" :title="rollbackArmed ? '再次点击确认回滚到上次部署前' : '把该 Agent 的部署恢复到上次部署前'" @click="doRollback()">
            {{ rollbackArmed ? "确认回滚？" : "回滚上次部署" }}
          </button>
          <button class="btn" :disabled="busy" @click="showPreview = false">取消</button>
          <button class="btn" :disabled="busy" @click="doDeploy(true)">仅预览（干跑）</button>
          <button class="btn primary" :disabled="busy" @click="doDeploy(false)">确认部署</button>
        </div>
      </div>
    </div>
    </Teleport>
    <SkillReadOnlyDrawer :skill="presetDetail" context="场景包" @close="presetDetail = null" />
  </div>
</template>

<style scoped>
.overview-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 13px; }
.overview-toolbar p { color: var(--muted); font-size: 12px; }
.agent-search { width: 240px; max-width: 100%; font-size: 12px; }
.agent-overview { overflow: hidden; border: var(--border-width) solid var(--border); border-radius: var(--radius); background: var(--panel); box-shadow: var(--shadow-sm); container: agent-overview / inline-size; }
.agent-overview-row { display: grid; grid-template-columns: 36px minmax(140px, .8fr) minmax(0, 1.8fr) 78px 104px auto; align-items: center; gap: 16px; min-height: 68px; padding: 11px 18px; border-bottom: 1px solid var(--border-soft); }
.agent-overview-row:last-child { border-bottom: 0; }
.agent-overview-row:hover { background: var(--panel-hover); }
.overview-icon { display: grid; place-items: center; width: 38px; height: 38px; flex-shrink: 0; }
.overview-identity { display: grid; gap: 3px; min-width: 0; }
.overview-identity b { color: var(--text); font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.overview-identity > span { color: var(--faint); font: 10.5px Consolas, monospace; }
.overview-directory { display: grid; gap: 3px; min-width: 0; }
.overview-directory > span { color: var(--faint); font-size: 10.5px; }
.directory-link { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; padding: 0; border: 0; border-radius: 3px; background: none; color: var(--muted); text-align: left; cursor: pointer; }
.directory-link code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 11.5px Consolas, monospace; }
.directory-link > span { flex-shrink: 0; font-size: 12px; }
.directory-link:hover:not(:disabled) { color: var(--accent); }
.directory-link:focus-visible, .status-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
.directory-link:disabled { color: var(--faint); opacity: 1; cursor: default; }
.overview-skill-count { color: var(--muted); font-size: 11.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.overview-skill-count b { font-weight: 500; color: var(--text); }
.overview-status { display: inline-flex; align-items: center; gap: 6px; min-width: 100px; color: var(--muted); font-size: 11px; white-space: nowrap; }
.overview-status i { width: 6px; height: 6px; border-radius: 50%; background: var(--faint); }
.overview-status.green i { background: var(--green); }
.overview-status.amber { color: var(--amber); }
.overview-status.amber i { background: var(--amber); }
.overview-status.red { color: var(--red); }
.overview-status.red i { background: var(--red); }
.status-link { padding: 0; border: 0; background: none; font-family: inherit; text-align: left; cursor: pointer; }
.status-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.overview-actions { display: flex; align-items: center; gap: 8px; }
.overview-actions .btn { flex-shrink: 0; white-space: nowrap; }
.agent-path-btn { font-size: 12px; }
.agent-assign-btn { gap: 14px; font-size: 12px; }
.agent-assign-btn > span { color: var(--faint); }
.agent-enable-link { margin-top: 12px; padding: 6px 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 11.5px; text-align: left; cursor: pointer; }
.agent-enable-link:hover { color: var(--text); border-color: var(--accent); }
.agent-assignment-mask { position: fixed; inset: 0; z-index: 80; display: flex; justify-content: flex-end; background: rgba(15, 23, 42, .25); }
.agent-assignment-drawer { display: flex; flex-direction: column; width: min(720px, 100vw); height: 100%; min-width: 0; background: var(--panel-solid); color: var(--text); border-left: var(--border-width) solid var(--border); border-radius: var(--drawer-radius) 0 0 var(--drawer-radius); box-shadow: var(--shadow-drawer); outline: none; overflow: hidden; }
.agent-head { display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; gap: 16px; padding: 22px 24px 18px; }
.agent-heading { display: flex; align-items: center; gap: 11px; min-width: 0; }
.eyebrow { display: block; margin-bottom: 4px; color: var(--muted); font-size: 11px; }
.head-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
h2 { font-size: 20px; font-weight: 650; line-height: 1.3; }
.agent-meta { margin-top: 5px; color: var(--muted); font-size: 12px; }
.drawer-close { display: grid; place-items: center; width: 30px; height: 30px; flex-shrink: 0; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--muted); font-size: 23px; cursor: pointer; }
.drawer-close:hover { background: var(--bg-soft); color: var(--text); }
.assignment-tabs { display: flex; gap: 24px; flex-shrink: 0; padding: 0 24px; border-bottom: 1px solid var(--border); }
.assignment-tabs button { padding: 11px 1px 12px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); font: inherit; font-size: 12.5px; cursor: pointer; }
.assignment-tabs button:hover:not(:disabled) { color: var(--text); }
.assignment-tabs button.active { color: var(--accent); border-bottom-color: var(--accent); font-weight: 600; }
.assignment-body { flex: 1; min-height: 0; min-width: 0; overflow: auto; padding: 22px 24px; }
.assignment-footer { display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; gap: 12px; padding: 13px 24px; border-top: 1px solid var(--border); background: var(--panel-solid); }
.assignment-footer > span { color: var(--faint); font-size: 11px; }
.assignment-footer .btn { min-width: 76px; }
.configuration-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
.configuration-head h3 { font-size: 13px; font-weight: 600; }
.configuration-head p { margin-top: 5px; color: var(--muted); font-size: 11.5px; }
.agent-assignment-enter-active, .agent-assignment-leave-active { transition: opacity .2s ease; }
.agent-assignment-enter-active .agent-assignment-drawer, .agent-assignment-leave-active .agent-assignment-drawer { transition: transform .22s cubic-bezier(.2, .7, .2, 1); }
.agent-assignment-enter-from, .agent-assignment-leave-to { opacity: 0; }
.agent-assignment-enter-from .agent-assignment-drawer, .agent-assignment-leave-to .agent-assignment-drawer { transform: translateX(100%); }
.settings-details { margin-bottom: 14px; border-top: 1px solid var(--border-soft); border-bottom: 1px solid var(--border-soft); }
.external-card summary { padding: 10px 0; color: var(--text); font-size: 12px; font-weight: 600; cursor: pointer; }
.settings-body { display: grid; gap: 20px; padding: 18px 0; }
.setting-label { color: var(--muted); font-size: 12px; }
.path-setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.path-setting > div { min-width: 0; }
.path-setting .btn { flex-shrink: 0; }
.settings-directory { margin-top: 5px; color: var(--text); }
.settings-directory code { white-space: normal; overflow-wrap: anywhere; }
.deploy-mode-select, .budget-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.deploy-mode-select .setting-label, .budget-line .setting-label { min-width: 108px; }
.deploy-mode-select .input { width: auto; min-width: 154px; font-size: 12px; }
.budget-line { color: var(--muted); font-size: 11px; }
.budget-input { width: 90px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg); color: var(--text); font: 12px Consolas, monospace; }
.budget-input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.token-meter { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 9px; color: var(--muted); font-size: 11px; }
.token-label { font-variant-numeric: tabular-nums; }
.token-track { width: 100px; height: 4px; border-radius: 4px; background: var(--bg-soft); overflow: hidden; }
.token-track i { display: block; height: 100%; background: var(--accent); transition: width 0.2s; }
.token-meter.over .token-track i { background: var(--red); }
.token-meter.over .token-label { color: var(--red); }
.token-note { color: var(--faint); }
.result { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 6px; font-size: 12px; line-height: 1.6; }
.result.ok { background: var(--green-soft); color: var(--green); }
.result.err { background: var(--red-soft); border-color: color-mix(in srgb, var(--red) 40%, var(--border)); color: var(--red); }
.parent-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--amber) 35%, var(--border)); border-radius: 6px; background: var(--amber-soft); color: var(--text); font-size: 12px; line-height: 1.6; }
.parent-banner .btn { flex-shrink: 0; }
.diff-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; margin-bottom: 16px; color: var(--muted); font-size: 12px; }
.diff-bar b { color: var(--text); font-weight: 600; }
.diff-bar.dirty b { color: var(--amber); }
.diff-label { color: var(--faint); }
.external-card { margin-bottom: 14px; border-bottom: 1px solid var(--border-soft); }
.external-card summary { color: var(--amber); }
.external-card summary span { margin-left: 5px; font-variant-numeric: tabular-nums; }
.detail-note { margin-bottom: 8px; color: var(--muted); font-size: 11.5px; }
.external-row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--border-soft); font-size: 12px; }
.external-row code { flex: 1; min-width: 0; color: var(--faint); font: 10.5px Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.external-name { font-weight: 600; }
.external-row .btn { font-size: 11px; }
.assign-card { min-width: 0; }
.assignment-body:has(.assign-card) { padding-top: 0; }
.assign-toolbar { position: sticky; top: 0; z-index: 3; margin: 0 -24px 12px; padding: 18px 24px 12px; background: var(--panel-solid); border-bottom: 1px solid var(--border-soft); }
.assign-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.assign-head > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 10px; }
.assign-head h3 { font-size: 13px; font-weight: 600; }
.assign-head > div > span { color: var(--faint); font-size: 11px; }
.assign-hint { color: var(--faint); font-size: 11px; }
.assign-tools { display: flex; gap: 8px; margin: 16px 0 8px; }
.assign-tools .input { min-width: 0; font-size: 12px; }
.assign-tools > input { flex: 1; }
.assign-tools .assign-category { width: 150px; flex-shrink: 0; }
.assign-selection { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 7px 12px; color: var(--muted); font-size: 11px; }
.assign-skipped { color: var(--faint); }
.assign-selection-actions { display: flex; flex-wrap: wrap; gap: 5px; }
.assign-selection-actions .btn { padding: 3px 8px; font-size: 11px; }
.assign-list { border: var(--border-width) solid var(--border-soft); border-radius: var(--radius); overflow: hidden; }
.assign-row { display: flex; align-items: center; gap: 12px; min-height: 74px; padding: 12px; border-bottom: 1px solid var(--border-soft); cursor: pointer; transition: background-color .15s ease; }
.assign-row:last-of-type { border-bottom: 0; }
.assign-row:hover { background: var(--bg-soft); }
.assign-row.assigned { background: color-mix(in srgb, var(--accent-soft) 45%, var(--panel-solid)); }
.assign-row:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
.assign-row:has(input:disabled) { cursor: default; }
.assign-list[aria-busy="true"] .assign-row { cursor: wait; }
.assign-copy { display: grid; gap: 4px; min-width: 0; flex: 1; }
.assign-name { color: var(--text); font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
.assign-desc { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--muted); font-size: 11.5px; line-height: 1.6; overflow: hidden; overflow-wrap: anywhere; }
.assigned-indicator { align-self: flex-start; flex-shrink: 0; margin-top: 2px; padding: 2px 6px; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 10.5px; }
.external-indicator { background: var(--amber-soft); color: var(--amber); }
.assignment-empty { display: grid; justify-items: center; gap: 12px; padding: 24px 18px; }
.preview-note { margin-bottom: 12px; padding: 8px 10px; border-radius: 6px; background: var(--bg-soft); color: var(--muted); font-size: 12px; line-height: 1.6; }
.diff-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.diff-table th { padding: 7px 8px; border-bottom: 1px solid var(--border); color: var(--faint); font-weight: 500; text-align: left; }
.diff-table td { padding: 7px 8px; border-bottom: 1px solid var(--border-soft); vertical-align: top; }
.diff-table tr.to_remove td { background: var(--red-soft); }
.diff-table tr.to_create td, .diff-table tr.to_replace td { background: var(--accent-soft); }
.diff-table tr.conflict td { background: var(--amber-soft); }
.cell-path { font: 11px Consolas, monospace; overflow-wrap: anywhere; }
.cell-sub { margin-top: 3px; color: var(--faint); }
@container agent-overview (max-width: 760px) {
  .agent-overview-row { grid-template-columns: 32px minmax(0, 1fr) max-content auto; grid-template-areas: "icon identity count action" ". directory status status"; gap: 7px 12px; padding: 11px 14px; }
  .overview-icon { grid-area: icon; width: 32px; }
  .overview-identity { grid-area: identity; }
  .overview-directory { grid-area: directory; gap: 1px; }
  .overview-directory > span { display: none; }
  .overview-skill-count { grid-area: count; }
  .overview-status { grid-area: status; min-width: 0; justify-self: end; }
  .overview-actions { grid-area: action; }
}
@media (max-width: 640px) {
  .agent-head, .assignment-body, .assignment-footer { padding-left: 18px; padding-right: 18px; }
  .assignment-tabs { padding-left: 18px; padding-right: 18px; }
  .agent-head { align-items: flex-start; }
  .path-setting, .parent-banner { align-items: flex-start; flex-direction: column; }
  .assign-tools { flex-wrap: wrap; }
  .assign-tools > input { flex-basis: 100%; }
  .assign-tools .assign-category { width: 100%; }
  .assign-toolbar { margin-left: -18px; margin-right: -18px; padding-left: 18px; padding-right: 18px; }
  .assign-row { gap: 9px; padding: 11px 9px; }
  .assigned-indicator { display: none; }
}
@media (prefers-reduced-motion: reduce) { .agent-assignment-enter-active, .agent-assignment-leave-active, .agent-assignment-enter-active .agent-assignment-drawer, .agent-assignment-leave-active .agent-assignment-drawer { transition: none; } }
</style>
