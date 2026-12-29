<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { computeDiff } from "../api/tauri";
import { deploy, loadAll, store, toast } from "../store";
import { useEsc } from "../composables/useEsc";
import type { DiffItem } from "../types";
import AgentIcon from "./AgentIcon.vue";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

interface Row {
  id: string;
  name: string;
  diff: DiffItem[];
  loading: boolean;
  error: string;
  done: boolean;
}

const rows = ref<Row[]>([]);
const scanning = ref(false);
const running = ref(false);
let scanSeq = 0;

function pendingCount(row: Row): number {
  return row.diff.filter(d => d.kind !== "keep" && d.kind !== "external" && d.kind !== "skip").length;
}

const totalPending = computed(() => rows.value.reduce((sum, row) => sum + pendingCount(row), 0));
const dirtyRows = computed(() => rows.value.filter(row => pendingCount(row) > 0 && !row.error));

async function scan() {
  const seq = ++scanSeq;
  scanning.value = true;
  rows.value = store.agents.map(agent => ({
    id: agent.agent.id,
    name: agent.agent.name,
    diff: [],
    loading: true,
    error: "",
    done: false,
  }));
  for (const row of rows.value) {
    try {
      const diff = await computeDiff(row.id);
      if (seq !== scanSeq) return;
      row.diff = diff;
    } catch (e) {
      if (seq !== scanSeq) return;
      row.error = String(e);
    } finally {
      row.loading = false;
    }
  }
  scanning.value = false;
}

async function run() {
  if (running.value) return;
  running.value = true;
  let ok = 0;
  const failed: string[] = [];
  for (const row of dirtyRows.value) {
    const result = await deploy(row.id, false);
    if (result?.ok) {
      ok++;
      row.done = true;
    } else {
      failed.push(row.name);
    }
  }
  running.value = false;
  await loadAll();
  if (failed.length) toast(`已部署 ${ok} 个 Agent，${failed.length} 个失败：${failed.join("、")}`, "error");
  else toast(`已部署 ${ok} 个 Agent`, "success");
  emit("close");
}

watch(() => props.open, open => {
  if (open) void scan();
});

useEsc(() => {
  if (!props.open || running.value) return false;
  emit("close");
  return true;
}, { active: () => props.open });
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-mask" @click.self="!running && emit('close')">
      <section class="modal deploy-all" role="dialog" aria-modal="true" aria-label="全部部署">
        <div class="modal-head">
          <span class="deploy-title">
            <b>全部部署</b>
            <span>汇总所有已开启 Agent 的部署差异，确认后逐个同步。</span>
          </span>
          <button class="btn ghost" :disabled="running" aria-label="关闭" @click="emit('close')">✕</button>
        </div>
        <div class="modal-body">
          <div v-if="scanning" class="empty" style="padding:28px">正在计算差异…</div>
          <div v-else class="deploy-rows">
            <div v-for="row in rows" :key="row.id" class="deploy-row" :class="{ done: row.done }">
              <AgentIcon :id="row.id" :name="row.name" :size="18" />
              <b class="deploy-name">{{ row.name }}</b>
              <span v-if="row.loading" class="deploy-state">计算中…</span>
              <span v-else-if="row.error" class="deploy-state err" :title="row.error">差异计算失败</span>
              <span v-else-if="row.done" class="deploy-state ok">已部署</span>
              <span v-else-if="!pendingCount(row)" class="deploy-state">已同步</span>
              <span v-else class="deploy-state warn">{{ pendingCount(row) }} 项变更</span>
            </div>
            <div v-if="!rows.length" class="empty" style="padding:24px">还没有已开启配置的 Agent。</div>
          </div>
          <p class="deploy-note">部署只同步各 Agent 的 skills 目录，不改写技能库源文件；每个 Agent 的差异与单项部署一致。</p>
        </div>
        <div class="modal-foot">
          <span class="deploy-total">共 {{ dirtyRows.length }} 个 Agent 待部署 · {{ totalPending }} 项变更</span>
          <button class="btn" :disabled="running" @click="emit('close')">取消</button>
          <button class="btn primary" :disabled="running || scanning || !dirtyRows.length" @click="run()">
            {{ running ? "部署中…" : `部署全部（${dirtyRows.length}）` }}
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.deploy-all { max-width: 680px; }
.deploy-title { display: flex; flex-direction: column; gap: 4px; }
.deploy-title b { font-size: 16px; }
.deploy-title span { color: var(--muted); font-size: 11.5px; }
.deploy-rows { display: flex; flex-direction: column; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); overflow: hidden; }
.deploy-row { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--border-soft); font-size: 12.5px; }
.deploy-row:last-child { border-bottom: 0; }
.deploy-row.done { background: var(--green-soft); }
.deploy-name { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.deploy-state { color: var(--faint); font-size: 11.5px; }
.deploy-state.warn { color: var(--amber); font-weight: 600; }
.deploy-state.ok { color: var(--green); font-weight: 600; }
.deploy-state.err { color: var(--red); }
.deploy-note { margin-top: 12px; color: var(--faint); font-size: 11px; line-height: 1.7; }
.deploy-total { margin-right: auto; color: var(--muted); font-size: 11.5px; }
</style>
