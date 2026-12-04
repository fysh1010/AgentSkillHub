<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  assignSkills,
  hasExternalSkill,
  isAssigned,
  store,
} from "../store";
import { applySkillAssignments } from "../api/tauri";
import { bulkAssignDialog, closeBulkAssign } from "../composables/useSkillAssignments";
import { useEsc } from "../composables/useEsc";
import AgentIcon from "./AgentIcon.vue";
import type { DeployResult, SkillAssignment } from "../types";

const selected = ref<string[]>([]);
const action = ref<"all" | "none">("all");
const mode = ref<"" | "junction" | "copy">("");
const preview = ref<DeployResult>();
const loading = ref(false);
const error = ref("");
let request = 0;
let timer: number | undefined;

const agents = computed(() => store.agents);
const keys = computed(() => bulkAssignDialog.skillKeys);

function rememberTarget() {
  try {
    const saved = JSON.parse(localStorage.getItem("ash.assignAgents") || "[]") as string[];
    return saved.filter((id) => agents.value.some((a) => a.agent.id === id));
  } catch {
    return [];
  }
}

watch(
  () => bulkAssignDialog.open,
  (open) => {
    if (!open) return;
    selected.value = rememberTarget();
    action.value = "all";
    mode.value = "";
    preview.value = undefined;
    error.value = "";
  }
);

useEsc(() => {
  if (!store.assigning) closeBulkAssign();
});

const skipped = computed(() => {
  let count = 0;
  for (const agentId of selected.value) {
    for (const key of keys.value) if (hasExternalSkill(agentId, key)) count++;
  }
  return count;
});

const changes = computed<SkillAssignment[]>(() => {
  const result: SkillAssignment[] = [];
  for (const agentId of selected.value) {
    for (const key of keys.value) {
      if (hasExternalSkill(agentId, key)) continue;
      const current = isAssigned(agentId, key);
      const enabled = action.value === "all";
      if (enabled === current) continue;
      result.push({
        agent_id: agentId,
        skill_key: key,
        enabled,
        ...(enabled && mode.value ? { deploy_mode: mode.value } : {}),
      });
    }
  }
  return result;
});

watch(
  [changes, mode],
  () => {
    if (timer !== undefined) window.clearTimeout(timer);
    if (!bulkAssignDialog.open) return;
    const id = ++request;
    preview.value = undefined;
    error.value = "";
    loading.value = false;
    if (!changes.value.length) return;
    loading.value = true;
    timer = window.setTimeout(() => {
      void applySkillAssignments(changes.value, true)
        .then((result) => {
          if (id === request) preview.value = result;
        })
        .catch((e) => {
          if (id === request) error.value = String(e);
        })
        .finally(() => {
          if (id === request) loading.value = false;
        });
    }, 180);
  },
  { deep: true }
);

function selectAll() {
  selected.value = agents.value.map((a) => a.agent.id);
}

function clearAll() {
  selected.value = [];
}

function toggleAgent(id: string) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((existing) => existing !== id)
    : [...selected.value, id];
}

async function apply() {
  if (loading.value || error.value || !changes.value.length || store.assigning) return;
  const pending = changes.value;
  const ok = await assignSkills(pending);
  if (ok) {
    try {
      localStorage.setItem("ash.assignAgents", JSON.stringify(selected.value));
    } catch { /* 记住目标失败不影响本次分配。 */ }
    closeBulkAssign();
  }
}
</script>

<template>
  <div v-if="bulkAssignDialog.open" class="modal-mask" @click.self="!store.assigning && closeBulkAssign()">
    <div class="modal assign-dialog" role="dialog" aria-modal="true" aria-label="批量分配技能">
      <div class="modal-head">
        <b>{{ bulkAssignDialog.title }}</b>
        <button class="btn ghost" :disabled="store.assigning" aria-label="关闭" @click="closeBulkAssign">✕</button>
      </div>
      <div class="modal-body">
        <p class="assign-note">一次完成「选目标 Agent + 启用/停用 + 落地方式」，只处理当前筛选中的 {{ keys.length }} 个技能。</p>

        <div class="assign-section">
          <div class="assign-section-head">
            <span>目标 Agent <b>{{ selected.length }}</b> / {{ agents.length }}</span>
            <div class="assign-links"><button type="button" @click="selectAll">全选</button><button type="button" @click="clearAll">清空</button></div>
          </div>
          <div v-if="agents.length" class="assign-agents">
            <button
              v-for="agent in agents"
              :key="agent.agent.id"
              type="button"
              class="assign-agent"
              :class="{ on: selected.includes(agent.agent.id) }"
              :aria-pressed="selected.includes(agent.agent.id)"
              @click="toggleAgent(agent.agent.id)"
            >
              <AgentIcon :id="agent.agent.id" :name="agent.agent.name" :size="16" />
              <span>{{ agent.agent.name }}</span>
            </button>
          </div>
          <p v-else class="empty" style="padding:14px">还没有已开启的 Agent，请先到 设置 → Agents 允许配置本机工具。</p>
        </div>

        <div class="assign-section">
          <div class="assign-section-head"><span>操作</span></div>
          <div class="assign-actions">
            <button type="button" :class="{ active: action === 'all' }" @click="action = 'all'">启用</button>
            <button type="button" :class="{ active: action === 'none' }" @click="action = 'none'">停用</button>
          </div>
        </div>

        <div v-if="action === 'all'" class="assign-section">
          <div class="assign-section-head"><span>启用方式</span><small>已启用的技能不会被改写</small></div>
          <div class="assign-actions">
            <button type="button" :class="{ active: mode === '' }" @click="mode = ''">跟随 Agent 默认</button>
            <button type="button" :class="{ active: mode === 'junction' }" @click="mode = 'junction'">软连接</button>
            <button type="button" :class="{ active: mode === 'copy' }" @click="mode = 'copy'">直接复制</button>
          </div>
        </div>

        <p v-if="skipped" class="assign-skip">有 {{ skipped }} 项因 Agent 目录中存在同名外部技能会被保留并跳过，可在「技能库 → Agent 自有技能」处理。</p>
        <p v-if="!changes.length" class="assign-idle">当前选择已符合目标状态，没有需要应用的变更。</p>
        <p v-else-if="loading" class="assign-idle">正在检查目录与同名冲突…</p>
        <p v-else-if="error" class="assign-error" role="alert">{{ error }}</p>
        <div v-else-if="preview" class="assign-preview">
          <b>{{ preview.summary }}</b>
          <span>{{ changes.length }} 项变更</span>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn" :disabled="store.assigning" @click="closeBulkAssign">取消</button>
        <button class="btn primary" :disabled="!changes.length || loading || !!error || store.assigning" @click="apply">
          {{ store.assigning ? '应用中…' : `应用 ${changes.length} 项` }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.assign-dialog { max-width: 660px; }
.assign-note { margin-bottom: 16px; color: var(--muted); font-size: 12px; line-height: 1.7; }
.assign-section { margin-bottom: 16px; }
.assign-section-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 8px; color: var(--text); font-size: 12px; font-weight: 600; }
.assign-section-head b { margin-left: 4px; font-variant-numeric: tabular-nums; }
.assign-section-head small { color: var(--faint); font-size: 10.5px; font-weight: 400; }
.assign-links { display: flex; gap: 12px; }
.assign-links button { padding: 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 11px; cursor: pointer; }
.assign-links button:hover { color: var(--accent); }
.assign-agents { display: flex; flex-wrap: wrap; gap: 6px; }
.assign-agent { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px 5px 6px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--panel-2); color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.assign-agent :deep(.agent-icon) { opacity: 0.5; filter: grayscale(1); }
.assign-agent.on { background: var(--green-soft); border-color: color-mix(in srgb, var(--green) 36%, var(--border)); color: var(--text); }
.assign-agent.on :deep(.agent-icon) { opacity: 1; filter: none; }
.assign-actions { display: inline-flex; gap: 3px; padding: 3px; border: 1px solid var(--border-soft); border-radius: 9px; background: var(--bg-soft); }
.assign-actions button { padding: 5px 12px; border: 1px solid transparent; border-radius: 7px; background: none; color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.assign-actions button.active { background: var(--panel); border-color: var(--border); color: var(--text); font-weight: 600; box-shadow: var(--shadow-sm); }
.assign-skip { margin-bottom: 10px; padding: 8px 11px; border-radius: 7px; background: var(--amber-soft); color: var(--amber); font-size: 11px; line-height: 1.65; }
.assign-idle { color: var(--faint); font-size: 11.5px; }
.assign-error { color: var(--red); font-size: 12px; }
.assign-preview { display: flex; align-items: baseline; justify-content: space-between; padding: 9px 12px; border-radius: 8px; background: var(--bg-soft); border: 1px solid var(--border-soft); font-size: 12px; }
.assign-preview span { color: var(--faint); font-size: 10.5px; }
</style>
