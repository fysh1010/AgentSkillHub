<script setup lang="ts">
import { getCurrentInstance, markRaw, onErrorCaptured, onMounted, ref, shallowRef, watch, type Component, type ComponentInternalInstance } from "vue";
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
/** 已解析的页面组件：预取完成后切换页面可同步渲染，不出现“正在打开…”中间态。 */
const cache = new Map<PageId, Component>();
let request = 0;
let instance = 0;
const boundary = getCurrentInstance();

function activate(page: PageId, component: Component) {
  pageInstanceKey.value = `${page}:${++instance}`;
  view.value = component;
  loading.value = false;
  error.value = "";
}

async function loadPage() {
  const page = props.page;
  const currentRequest = ++request;
  const cached = cache.get(page);
  if (cached) {
    activate(page, cached);
    return;
  }
  view.value = undefined;
  error.value = "";
  loading.value = true;
  try {
    const module = await loaders[page]();
    if (currentRequest !== request) return;
    const component = markRaw(module.default);
    cache.set(page, component);
    activate(page, component);
  } catch (cause) {
    if (currentRequest === request) error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (currentRequest === request) loading.value = false;
  }
}
watch(() => props.page, loadPage, { immediate: true });

// 首屏完成后利用空闲时间预取其余页面，并把组件放入缓存，之后切页只做渲染。
let prefetched = false;
function prefetchPages() {
  if (prefetched) return;
  prefetched = true;
  for (const id of Object.keys(loaders) as PageId[]) {
    if (cache.has(id)) continue;
    void loaders[id]()
      .then(module => { if (!cache.has(id)) cache.set(id, markRaw(module.default)); })
      .catch(() => {});
  }
}
onMounted(() => {
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(prefetchPages, { timeout: 3000 });
  else window.setTimeout(prefetchPages, 1500);
});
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
  <Transition name="page-fade">
    <component v-if="view" :is="view" :key="pageInstanceKey" />
  </Transition>
</template>

<style scoped>
.page-load-state { padding: 28px; color: var(--muted); }
.page-load-error { border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.page-load-error h1 { margin-bottom: 8px; color: var(--text); font-size: 20px; }
.page-load-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 18px 0; }
summary { font-size: 12px; }
pre { margin-top: 10px; font-size: 11px; white-space: pre-wrap; overflow-wrap: anywhere; }
.page-fade-enter-active { transition: opacity 0.12s ease, transform 0.12s ease; }
.page-fade-enter-from { opacity: 0; transform: translateY(4px); }
@media (prefers-reduced-motion: reduce) { .page-fade-enter-active { transition: none; } }
</style>
