<script setup lang="ts">
import { computed, watch } from "vue";
import {
  assignmentPlan,
  discardAssignmentPlan,
  planSummary,
  refreshAssignmentPlan,
  store,
} from "../store";
import { previewAssignments } from "../composables/useSkillAssignments";

const summary = computed(() => planSummary.value);

// 实时刷新或手动操作后，剪掉已落盘/失效的变更，避免「待应用」条残留空操作。
watch(() => store.revision, () => refreshAssignmentPlan());

function openPreview() {
  if (!assignmentPlan.changes.length) return;
  previewAssignments(assignmentPlan.changes, "待应用分配变更");
}
</script>

<template>
  <Transition name="pending-rise">
    <div v-if="summary.total" class="pending-bar" role="region" aria-label="待应用分配变更">
      <span class="pending-mark" aria-hidden="true"></span>
      <span class="pending-copy">
        <b>待应用 {{ summary.total }} 项分配变更</b>
        <small>启用 {{ summary.enable }} · 停用 {{ summary.disable }} · 涉及 {{ summary.agentCount }} 个 Agent / {{ summary.skillCount }} 个技能</small>
      </span>
      <div class="pending-actions">
        <button class="btn" type="button" :disabled="store.assigning" @click="discardAssignmentPlan">放弃</button>
        <button class="btn primary" type="button" :disabled="store.assigning" @click="openPreview">预览并应用</button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.pending-bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 60; display: flex; align-items: center; gap: 12px; max-width: min(720px, calc(100vw - 32px)); padding: 10px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel-solid); box-shadow: var(--shadow-lg); }
.pending-mark { width: 8px; height: 8px; flex-shrink: 0; border-radius: 50%; background: var(--amber); }
.pending-copy { display: grid; gap: 1px; min-width: 0; }
.pending-copy b { font-size: 12.5px; font-weight: 600; color: var(--text); }
.pending-copy small { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pending-actions { display: flex; gap: 8px; flex-shrink: 0; }
.pending-rise-enter-active, .pending-rise-leave-active { transition: opacity .16s ease, transform .16s ease; }
.pending-rise-enter-from, .pending-rise-leave-to { opacity: 0; transform: translate(-50%, 8px); }
@media (max-width: 640px) { .pending-bar { flex-wrap: wrap; } .pending-copy small { white-space: normal; } }
@media (prefers-reduced-motion: reduce) { .pending-rise-enter-active, .pending-rise-leave-active { transition: none; } }
</style>
