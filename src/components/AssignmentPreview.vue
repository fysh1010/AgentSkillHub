<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { assignmentDialog } from "../composables/useSkillAssignments";
import { applySkillAssignments } from "../api/tauri";
import { assignSkills, discardAssignmentPlan, store } from "../store";
import { useEsc } from "../composables/useEsc";
import { agentDeployOverride, deployModeLabel, effectiveAgentDeployMode, globalDeployMode } from "../utils/deployMode";
import type { DeployResult, SkillAssignment } from "../types";

const preview = ref<DeployResult>();
const loading = ref(false);
const error = ref("");
const modeChoice = ref<"" | "junction" | "copy">("");
let request = 0;

const hasEnable = computed(() => assignmentDialog.changes.some((c) => c.enabled));

const enabledChanges = computed(() => assignmentDialog.changes.filter((c) => c.enabled));
const defaultModeShort = computed(() => {
  const modes = new Set(enabledChanges.value.map((c) => effectiveAgentDeployMode(store.config, c.agent_id)));
  return modes.size === 1 ? `跟随 Agent 默认（${deployModeLabel([...modes][0])}）` : "跟随 Agent 默认（按 Agent）";
});
const overriddenInBatch = computed(() => {
  const ids = new Set(enabledChanges.value.map((c) => c.agent_id));
  return store.agents
    .filter((a) => ids.has(a.agent.id) && agentDeployOverride(store.config, a.agent.id))
    .map((a) => `${a.agent.name}（${deployModeLabel(effectiveAgentDeployMode(store.config, a.agent.id))}）`);
});
const globalModeLabel = computed(() => deployModeLabel(globalDeployMode(store.config)));

function effectiveChanges(): SkillAssignment[] {
  const mode = modeChoice.value;
  return assignmentDialog.changes.map((c) =>
    c.enabled && mode ? { ...c, deploy_mode: mode } : { ...c }
  );
}

function close(): boolean {
  if (store.assigning || !assignmentDialog.changes.length) return false;
  assignmentDialog.changes = [];
  return true;
}
useEsc(close, { active: () => assignmentDialog.changes.length > 0 });

async function refreshPreview() {
  const changes = effectiveChanges();
  const id = ++request;
  preview.value = undefined;
  error.value = "";
  if (!changes.length) return;
  loading.value = true;
  try {
    const result = await applySkillAssignments(changes, true);
    if (id === request) preview.value = result;
  } catch (e) {
    if (id === request) error.value = String(e);
  } finally {
    if (id === request) loading.value = false;
  }
}

watch(
  () => assignmentDialog.changes,
  (changes) => {
    modeChoice.value = "";
    if (!changes.length) {
      preview.value = undefined;
      error.value = "";
      return;
    }
    void refreshPreview();
  }
);

watch(modeChoice, () => {
  if (assignmentDialog.changes.length) void refreshPreview();
});

async function apply() {
  if (!preview.value || loading.value || error.value) return;
  if (await assignSkills(effectiveChanges())) {
    discardAssignmentPlan();
    close();
  }
}
</script>

<template>
  <div v-if="assignmentDialog.changes.length" class="modal-mask" @click.self="close">
    <div class="modal" style="max-width:700px" role="dialog" aria-modal="true" aria-label="技能分配预览">
      <div class="modal-head"><b>{{ assignmentDialog.title }}</b><button class="btn ghost" :disabled="store.assigning" @click="close">✕</button></div>
      <div class="modal-body">
        <p class="preview-note">确认后立即应用以下技能分配。</p>
        <div v-if="hasEnable" class="batch-mode-row">
          <span>本次启用方式</span>
          <div class="batch-mode-switch" role="radiogroup" aria-label="本次启用方式">
            <button type="button" :class="{ active: modeChoice === '' }" :disabled="loading || store.assigning" :title="`跟随各 Agent 的部署方式（单独设置优先于全局默认：${globalModeLabel}）`" @click="modeChoice = ''">{{ defaultModeShort }}</button>
            <button type="button" :class="{ active: modeChoice === 'junction' }" :disabled="loading || store.assigning" @click="modeChoice = 'junction'">软连接</button>
            <button type="button" :class="{ active: modeChoice === 'copy' }" :disabled="loading || store.assigning" @click="modeChoice = 'copy'">直接复制</button>
          </div>
        </div>
        <p v-if="modeChoice === '' && overriddenInBatch.length" class="preview-warn" role="status">
          其中 {{ overriddenInBatch.join("、") }} 单独设置了部署方式，不受全局默认（{{ globalModeLabel }}）影响；可在「设置 → 默认技能部署方式」重置。
        </p>
        <p v-if="loading">正在检查目录与同名冲突…</p>
        <p v-else-if="error" class="preview-error" role="alert">{{ error }}</p>
        <template v-else-if="preview">
          <p>{{ preview.summary }}</p>
          <div v-for="action in preview.actions" :key="action.link_path" class="preview-row">
            <span class="badge" :class="action.kind === 'create_link' || action.kind === 'copy_skill' ? 'green' : 'gray'">{{ action.kind === 'create_link' || action.kind === 'copy_skill' ? '启用' : '停用' }}</span>
            <div>
              <b>{{ action.skill_key }}</b>
              <span class="preview-row-meta">
                <span>{{ action.message }}</span>
                <em v-if="action.kind === 'create_link' || action.kind === 'copy_skill'" class="mode-chip" :class="action.kind === 'copy_skill' ? 'copy' : 'link'">{{ action.kind === 'copy_skill' ? '直接复制' : '软连接' }}</em>
              </span>
              <code>{{ action.link_path }}</code>
            </div>
          </div>
        </template>
      </div>
      <div class="modal-foot"><button class="btn" :disabled="store.assigning" @click="close">取消</button><button class="btn primary" :disabled="loading || !!error || !preview || store.assigning" @click="apply">{{ store.assigning ? '应用中…' : '确认应用' }}</button></div>
    </div>
  </div>
</template>

<style scoped>
.preview-note { color:var(--muted); margin-bottom:12px; font-size:12px; }
.batch-mode-row { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:14px; padding:8px 12px; border-radius:var(--radius-sm); background:var(--panel-2); border:1px solid var(--border-soft); font-size:12px; color:var(--muted); }
.batch-mode-switch { display:inline-flex; gap:2px; padding:2px; border-radius:8px; border:1px solid var(--border); background:var(--panel); }
.batch-mode-switch button { border:1px solid transparent; border-radius:6px; background:transparent; color:var(--muted); font-size:11.5px; padding:4px 9px; cursor:pointer; transition:background-color .14s, border-color .14s, color .14s; }
.batch-mode-switch button:hover:not(:disabled) { color:var(--text); }
.batch-mode-switch button.active { background:var(--nav-active-bg); color:var(--nav-active-text); border-color:var(--glass-rim); font-weight:600; }
.preview-error { color:var(--red); white-space:pre-wrap; }
.preview-warn { margin:0 0 12px; padding:8px 10px; border:1px solid color-mix(in srgb, var(--amber) 34%, var(--border)); border-radius:var(--radius-sm); background:var(--amber-soft); color:var(--muted); font-size:11.5px; line-height:1.65; }
.preview-row { display:flex; align-items:flex-start; gap:12px; padding:12px 0; border-bottom:1px solid var(--border-soft); }
.preview-row > div { display:grid; gap:3px; min-width:0; }
.preview-row span:not(.badge):not(.mode-chip), .preview-row code { color:var(--muted); font-size:12px; overflow-wrap:anywhere; }
.preview-row-meta { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
.mode-chip { flex-shrink:0; padding:1px 6px; border:1px solid var(--border-soft); border-radius:5px; font-style:normal; font-size:10.5px; line-height:1.6; color:var(--muted); background:var(--bg-soft); }
.mode-chip.link { border-color:color-mix(in srgb, var(--accent) 28%, var(--border)); background:var(--accent-soft); color:var(--accent); }
.mode-chip.copy { border-color:color-mix(in srgb, var(--amber) 35%, var(--border)); background:var(--amber-soft); color:var(--amber); }
</style>
