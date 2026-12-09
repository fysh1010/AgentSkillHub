<script setup lang="ts">
import { getCurrentInstance, markRaw, onErrorCaptured, ref, shallowRef, watch, type Component, type ComponentInternalInstance } from "vue";
import { navigate } from "../store";
import { pageName, type PageId } from "../navigation";

const props = defineProps<{ page: PageId }>();
const loaders: Record<PageId, () => Promise<{ default: Component }>> = {
  dashboard: () => import("../views/Dashboard.vue"),
  skills: () => import("../views/Skills.vue"),
  install: () => import("../views/Market.vue"),
  agents: () => import("../views/AgentsPage.vue"),
  mcp: () => import("../views/McpManager.vue"),
  workspaces: () => import("../views/Workspaces.vue"),
  presets: () => import("../views/Presets.vue"),
  audit: () => import("../views/AuditView.vue"),
  backups: () => import("../views/Backups.vue"),
  settings: () => import("../views/Settings.vue"),
};
const view = shallowRef<Component>();
const loading = ref(false);
const error = ref("");
const pageInstanceKey = ref("");
let request = 0;
const boundary = getCurrentInstance();

async function loadPage() {
  const currentRequest = ++request;
  view.value = undefined;
  error.value = "";
  loading.value = true;
  try {
    const module = await loaders[props.page]();
    if (currentRequest === request) {
      pageInstanceKey.value = `${props.page}:${currentRequest}`;
      view.value = markRaw(module.default);
    }
  } catch (cause) {
    if (currentRequest === request) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (currentRequest === request) loading.value = false;
  }
}
watch(() => props.page, loadPage, { immediate: true });
onErrorCaptured((cause, source) => {
  let pageRoot: ComponentInternalInstance | null = source?.$ ?? null;
  while (pageRoot?.parent && pageRoot.parent !== boundary) pageRoot = pageRoot.parent;
  if (!pageRoot || pageRoot.parent !== boundary || pageRoot.vnode.key !== pageInstanceKey.value) return false;
  error.value = cause instanceof Error ? cause.message : String(cause);
  view.value = undefined;
  loading.value = false;
  return false;
});
function reload() { window.location.reload(); }
</script>

<template>
  <section v-if="error" class="page-load-state page-load-error" role="alert">
    <h1>{{ pageName(page) }}暂时无法打开</h1>
    <p>页面加载遇到问题，请重试。若刚更新了程序，可以重新加载界面。</p>
    <div class="page-load-actions"><button class="btn primary" type="button" @click="reload">重新加载界面</button><button v-if="page !== 'dashboard'" class="btn" type="button" @click="navigate('dashboard')">返回仪表盘</button></div>
    <details><summary>错误详情</summary><pre>{{ error }}</pre></details>
  </section>
  <div v-else-if="loading" class="page-load-state" role="status">正在打开{{ pageName(page) }}…</div>
  <component v-else-if="view" :is="view" :key="pageInstanceKey" />
</template>

<style scoped>
.page-load-state { padding: 28px; color: var(--muted); }
.page-load-error { border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.page-load-error h1 { margin-bottom: 8px; color: var(--text); font-size: 20px; }
.page-load-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 18px 0; }
summary { font-size: 12px; }
pre { margin-top: 10px; font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
