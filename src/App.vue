<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, nextTick, ref, watch } from "vue";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { applyRouteFromHash, discoverMachine, discovery, loadAll, navigate, removeToast, store, toast, ui } from "./store";
import { useUpdates } from "./composables/useUpdates";
import { NAV_GROUPS, PAGES, SETTINGS_PAGES, type PageId } from "./navigation";
import pkg from "../package.json";
import AssignmentPreview from "./components/AssignmentPreview.vue";
import DeployModePicker from "./components/DeployModePicker.vue";
import SkillLinkDialog from "./components/SkillLinkDialog.vue";
import CommandPalette from "./components/CommandPalette.vue";
import LibrarySettingsDialog from "./components/LibrarySettingsDialog.vue";
import PageView from "./components/PageView.vue";
import WindowTitlebar from "./components/WindowTitlebar.vue";
import ChevronIcon from "./components/ChevronIcon.vue";
import AssignDialog from "./components/AssignDialog.vue";
import McpInstallationTasks from "./components/McpInstallationTasks.vue";
import { useAttention } from "./composables/useAttention";
import { appearanceOptions, useAppearance, type Appearance } from "./composables/useAppearance";
import { useLiveRefresh, liveRefresh } from "./composables/useLiveRefresh";

useLiveRefresh();

const { appearance, setAppearance } = useAppearance();
const updates = useUpdates();
const activeAppearance = computed(() => appearanceOptions.find(option => option.id === appearance.value)!);

const mainEl = ref<HTMLElement>();
const navGroups = NAV_GROUPS;
const settingsPage = SETTINGS_PAGES;
const { count: attentionCount } = useAttention();
const workspaceName = computed(() => store.config?.skills_root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "未设置目录");

function openLibrarySettings() {
  ui.librarySettingsOpen = true;
}

/** 原生窗口默认隐藏；首屏数据就绪后再显示，避免白屏与布局闪动。 */
function revealWindow() {
  if (!isTauri()) return;
  void getCurrentWindow().show().catch(() => { /* 浏览器预览或权限受限时忽略。 */ });
}

// ---------- 侧栏宽度拖拽 ----------
const MIN_SIDEBAR = 184;
const MAX_SIDEBAR = 320;
function readSidebarWidth(): number {
  try {
    const saved = Number(localStorage.getItem("ash.sidebarWidth"));
    if (Number.isFinite(saved) && saved >= MIN_SIDEBAR && saved <= MAX_SIDEBAR) return saved;
  } catch { /* 本地存储不可用时使用默认值。 */ }
  return 216;
}
const sidebarWidth = ref(readSidebarWidth());
function startSidebarResize(event: PointerEvent) {
  event.preventDefault();
  const startX = event.clientX;
  const startWidth = sidebarWidth.value;
  const move = (e: PointerEvent) => {
    sidebarWidth.value = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, startWidth + e.clientX - startX));
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    document.body.classList.remove("sidebar-resizing");
    try { localStorage.setItem("ash.sidebarWidth", String(sidebarWidth.value)); } catch { /* 忽略。 */ }
  };
  document.body.classList.add("sidebar-resizing");
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
function resetSidebarWidth() { sidebarWidth.value = 216; }

// ---------- 外观下拉 ----------
const appearanceOpen = ref(false);
const appearanceWrap = ref<HTMLElement>();
function chooseAppearance(id: Appearance) {
  setAppearance(id);
  closeAppearanceMenu();
}
function closeAppearanceMenu() {
  appearanceOpen.value = false;
  void nextTick(() => appearanceWrap.value?.querySelector<HTMLButtonElement>('.appearance-trigger')?.focus());
}
function closeAppearance(event: MouseEvent) {
  if (appearanceWrap.value && !appearanceWrap.value.contains(event.target as Node)) appearanceOpen.value = false;
}
onMounted(() => document.addEventListener("click", closeAppearance));
onBeforeUnmount(() => document.removeEventListener("click", closeAppearance));

const current = ref<PageId>(ui.page);

const TOAST_ICONS: Record<string, string> = { success: "✓", error: "✕", info: "i" };

function copyToast(text: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast("错误详情已复制", "success"),
    () => toast("复制失败，请手动选择文本", "error")
  );
}

/** 记录每个页面的滚动位置，返回时恢复，避免每次都跳回顶部。 */
const scrollPositions = new Map<PageId, number>();

function showPage(id: PageId) {
  const el = mainEl.value;
  if (el && id !== current.value) scrollPositions.set(current.value, el.scrollTop);
  current.value = id;
  void nextTick(() => mainEl.value?.scrollTo({ top: scrollPositions.get(id) ?? 0 }));
}

function nav(id: string) {
  const page = (PAGES.find((p) => p.id === id)?.id || "dashboard") as PageId;
  if (page === "skills") navigate("skills", { resource: "library" });
  else navigate(page);
  if (current.value !== page) showPage(page);
}

// 其他页面（如总览的「去分配」按钮）通过 ui.page 请求跳转
watch(
  () => ui.page,
  (p) => {
    if (p !== current.value) showPage(p);
  }
);

/** 全局焦点圈定：Tab 只在最上层弹窗内循环，避免焦点跑到被遮挡的页面上。 */
function trapModalFocus(event: KeyboardEvent) {
  if (event.key !== "Tab") return;
  const mask = [...document.querySelectorAll<HTMLElement>(".modal-mask")].filter(m => m.getClientRects().length).pop();
  if (!mask) return;
  const modal = mask.querySelector<HTMLElement>(".modal, .confirm-dialog") ?? mask;
  const focusables = [...modal.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.hasAttribute("disabled") && el.getClientRects().length);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey && (active === first || !modal.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !modal.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

onMounted(async () => {
  window.addEventListener("keydown", trapModalFocus);
  applyRouteFromHash();
  if (ui.page !== current.value) showPage(ui.page);
  window.addEventListener("hashchange", applyRouteFromHash);
  // 原生窗口默认隐藏，首屏数据就绪后再显示，避免启动时的白屏和空布局闪现。
  const revealFallback = window.setTimeout(revealWindow, 2500);
  await loadAll();
  revealWindow();
  window.clearTimeout(revealFallback);
  // 更新检查与本机扫描都不参与首屏，放到窗口显示之后异步进行。
  void updates.initialize();
  void discoverMachine(false);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", trapModalFocus);
  window.removeEventListener("hashchange", applyRouteFromHash);
});
</script>

<template>
  <div class="app-shell">
    <WindowTitlebar />
  <div class="layout" :style="{ '--sidebar-width': sidebarWidth + 'px' }">
    <aside class="sidebar">
      <div class="logo">
        <div class="logo-icon">
          <img src="/app-icon.svg" alt="" />
        </div>
        <div class="logo-text">
          <b>AgentSkillHub</b>
          <span>技能管理工具</span>
        </div>
      </div>

      <button class="palette-trigger" type="button" title="搜索技能、Agent、分类或页面（Ctrl+K）" @click="ui.paletteOpen = true">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <span>全局搜索</span><kbd>Ctrl K</kbd>
      </button>

      <div class="sidebar-navigation">
        <nav v-for="group in navGroups" :key="group.name" class="nav" :aria-label="group.name || '主导航'">
          <div v-if="group.name" class="nav-caption">{{ group.name }}</div>
          <button
            v-for="p in group.pages"
            :key="p.id"
            class="nav-item"
            :class="{ active: current === p.id }"
            :aria-current="current === p.id ? 'page' : undefined"
            @click="nav(p.id)"
          >
            <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
              <path :d="p.icon" />
            </svg>
            <span>{{ p.name }}</span>
            <span v-if="p.id === 'skills'" class="nav-count">{{ store.skills.length }}</span>
            <span v-else-if="p.id === 'agents' && attentionCount" class="nav-count warn" :title="attentionCount + ' 项需要处理'">{{ attentionCount }}</span>
          </button>
        </nav>
      </div>

      <div class="sidebar-foot">
        <div class="sidebar-utilities">
          <span class="local-status" :class="{ warn: !!liveRefresh.error }" role="status" :title="liveRefresh.error || '自动刷新已开启：每 5 秒检查技能与 Agent 配置，窗口隐藏时暂停'" :aria-label="liveRefresh.error ? '自动刷新待重试：' + liveRefresh.error : discovery.loading ? '正在发现本机工具' : '自动刷新已开启'"><i></i><span>{{ liveRefresh.error ? '刷新待重试' : discovery.loading ? '扫描中…' : '自动刷新' }}</span></span>
          <div ref="appearanceWrap" class="appearance-picker" @keydown.esc.stop="closeAppearanceMenu">
            <button class="appearance-trigger" type="button" :title="`主题风格：${activeAppearance.name}`" :aria-label="`主题风格：${activeAppearance.name}`" aria-haspopup="listbox" :aria-expanded="appearanceOpen" @click.stop="appearanceOpen = !appearanceOpen">
              <i class="swatch" :style="{ background: activeAppearance.color }"></i>
              <ChevronIcon :expanded="appearanceOpen" />
            </button>
            <div v-if="appearanceOpen" class="appearance-menu" role="listbox" aria-label="主题风格">
              <button v-for="option in appearanceOptions" :key="option.id" :data-theme="option.id" type="button" role="option" :aria-selected="appearance === option.id" :class="{ active: appearance === option.id }" @click="chooseAppearance(option.id)">
                <i class="swatch" :style="{ background: option.color }"></i><span>{{ option.name }}</span><b v-if="appearance === option.id">✓</b>
              </button>
            </div>
          </div>
        </div>
        <button class="workspace-location" type="button" aria-label="配置中央仓库" :title="store.config?.skills_root || '配置中央仓库目录'" @click="openLibrarySettings">
          <span class="workspace-symbol"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5h6l2 2h10v13H3V7Z" /></svg></span>
          <span class="workspace-label"><b>中央仓库<span class="dot" :class="{ ok: store.config?.skills_root }"></span></b><span>{{ workspaceName }} · {{ store.skills.length }} 个技能</span></span>
          <ChevronIcon class="workspace-chevron" direction="right" />
        </button>
        <button class="nav-item nav-settings" :class="{ active: current === 'settings' }" :aria-current="current === 'settings' ? 'page' : undefined" @click="nav('settings')">
          <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path :d="settingsPage.icon" /></svg>
          <span>设置</span><span class="ver">v{{ pkg.version }}</span>
        </button>
      </div>
      <div class="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="拖动调整侧栏宽度" title="拖动调整宽度，双击恢复默认" @pointerdown="startSidebarResize" @dblclick="resetSidebarWidth"></div>
    </aside>

    <main ref="mainEl" class="main">
      <!-- 扫描进行中的顶部进度条 -->
      <div v-if="updates.info.value?.available && !updates.dismissed.value" class="update-banner" role="status">
        <span>发现新版本 {{ updates.info.value.latest_version }}</span>
        <button class="btn" @click="updates.open(updates.info.value!.release_url).catch(e => toast(String(e),'error'))">查看更新</button>
        <button v-if="updates.info.value.download_url" class="btn primary" @click="updates.open(updates.info.value!.download_url).catch(e => toast(String(e),'error'))">下载更新</button>
        <button class="btn ghost" aria-label="暂时关闭更新通知" @click="updates.dismissed.value = true">✕</button>
      </div>
      <div v-if="store.loading" class="scan-bar"></div>
      <PageView :page="current" />
    </main>

    <!-- Toast -->
    <McpInstallationTasks />
    <AssignmentPreview />
    <DeployModePicker />
    <SkillLinkDialog />
    <AssignDialog />
    <CommandPalette />
    <LibrarySettingsDialog :open="ui.librarySettingsOpen" @close="ui.librarySettingsOpen = false" />

    <div class="toast-wrap">
      <div v-for="t in store.toasts" :key="t.id" class="toast" :class="t.type">
        <span class="toast-icon">{{ TOAST_ICONS[t.type] || "i" }}</span>
        <span class="toast-text">{{ t.text }}</span>
        <button v-if="t.type === 'error'" class="toast-action" title="复制错误详情" @click="copyToast(t.text)">复制</button>
        <button v-if="t.action" class="toast-action" @click="t.action.run(); removeToast(t.id)">{{ t.action.label }}</button>
        <button class="toast-close" aria-label="关闭" @click="removeToast(t.id)">✕</button>
      </div>
    </div>
  </div>
  </div>
</template>

<style scoped>
.update-banner { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:9px 12px; margin-bottom:16px; border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--accent-soft); font-size:12px; }
.update-banner > span { flex:1; }
.app-shell { height:100%; display:flex; flex-direction:column; background:var(--bg); }
.layout { display:flex; flex:1; min-height:0; position:relative; background:var(--bg); }
.sidebar { width:var(--sidebar-width,216px); flex-shrink:0; position:relative; background:var(--sidebar-bg); border-right:1px solid var(--border-soft); color:var(--text); display:flex; flex-direction:column; min-height:0; padding:16px 10px 12px; z-index:8; }
.logo { display:flex; align-items:center; gap:9px; padding:0 10px 16px; }
.logo-icon { width:29px; height:29px; border-radius:7px; display:grid; place-items:center; overflow:hidden; flex-shrink:0; }
.logo-icon img { width:100%; height:100%; display:block; }
.logo-text { display:flex; flex-direction:column; line-height:1.35; min-width:0; }
.logo-text b { font-size:14px; font-weight:650; letter-spacing:-.3px; color:var(--text); }
.logo-text span { font-size:10px; color:var(--faint); margin-top:1px; white-space:nowrap; }
.sidebar-navigation { flex:1; min-height:0; overflow-y:auto; }
.sidebar-resizer { position:absolute; inset:0 -3px 0 auto; width:7px; cursor:col-resize; z-index:9; }
.sidebar-resizer::after { content:""; position:absolute; inset:0 3px 0 auto; width:2px; background:transparent; transition:background-color .15s; }
.sidebar-resizer:hover::after { background:var(--accent); }
body.sidebar-resizing, body.sidebar-resizing * { cursor:col-resize !important; user-select:none !important; }
.nav { display:flex; flex-direction:column; gap:2px; }
.nav + .nav { margin-top:17px; }
.nav-caption { padding:0 11px 6px; color:var(--faint); font-size:10px; font-weight:550; letter-spacing:.6px; }
.nav-item { position:relative; display:flex; align-items:center; gap:9px; min-height:34px; padding:6px 10px; border-radius:var(--radius-sm); border:1px solid transparent; background:transparent; color:var(--muted); font-size:12.5px; font-weight:450; cursor:pointer; transition:background-color .12s,color .12s; text-align:left; }
.nav-item:hover { background:var(--panel-2); color:var(--text); }
.nav-item.active { background:var(--nav-active-bg); color:var(--nav-active-text); font-weight:600; }
.nav-item.active::before { content:""; position:absolute; left:-1px; top:8px; bottom:8px; width:3px; border-radius:3px; background:var(--accent); }
.nav-icon { width:16px; height:16px; flex-shrink:0; }
.nav-count { margin-left:auto; color:var(--faint); padding:0 5px; min-width:22px; text-align:center; font:10px/18px "Consolas",monospace; }
.nav-item.active .nav-count { color:var(--nav-active-text); }
.nav-count.warn { color:var(--amber); background:var(--amber-soft); border-radius:4px; }
.sidebar-foot { flex-shrink:0; margin-top:12px; font-size:11px; }
.sidebar-utilities { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:0 10px 5px; }
.nav-settings { width:100%; margin-top:6px; }
.ver { margin-left:auto; color:var(--faint); font:9px "Consolas",monospace; }
.workspace-location { display:flex; align-items:center; gap:9px; width:100%; margin-top:6px; padding:8px; border:1px solid var(--border-soft); border-radius:var(--radius-sm); background:var(--panel); color:var(--text); font:inherit; text-align:left; cursor:pointer; transition:background-color .12s,border-color .12s; }
.workspace-location:hover { background:var(--panel-hover); border-color:var(--border); }
.workspace-symbol { width:25px; height:25px; display:grid; place-items:center; border:1px solid var(--border); border-radius:5px; background:var(--panel); flex-shrink:0; }
.workspace-symbol svg { width:14px; height:14px; color:var(--muted); }
.workspace-label { display:flex; flex-direction:column; min-width:0; flex:1; gap:1px; }
.workspace-label b { display:flex; align-items:center; gap:6px; font-size:10.5px; font-weight:550; }
.workspace-label > span { font-size:10px; color:var(--faint); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.workspace-chevron { width:12px; height:12px; flex-shrink:0; color:var(--faint); transition:transform .15s; }
.dot { width:5px; height:5px; border-radius:50%; background:var(--faint); flex-shrink:0; }
.dot.ok { background:var(--green); }
.sidebar button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
/* 正文保留普通定位容器，页面内 fixed 弹窗仍覆盖整个窗口。 */
.main { flex:1; min-width:0; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; margin:0; padding:18px 22px 24px; position:relative; background:transparent; border:0; border-radius:0; }
.palette-trigger { display:flex; align-items:center; gap:7px; flex-shrink:0; min-height:32px; margin:0 4px 16px; padding:5px 9px; border-radius:var(--radius-sm); border:1px solid var(--border); background:var(--panel); color:var(--faint); font:inherit; font-size:11.5px; cursor:pointer; transition:border-color .12s,color .12s; }
.palette-trigger:hover { border-color:color-mix(in srgb, var(--accent) 40%, var(--border)); color:var(--muted); }
.palette-trigger kbd { margin-left:auto; padding:0 4px; border-radius:3px; border:1px solid var(--border); background:var(--panel); color:var(--faint); font:9px/1.6 "Consolas",monospace; }
.local-status { display:inline-flex; align-items:center; gap:6px; color:var(--faint); font-size:10px; }
.local-status i { width:5px; height:5px; border-radius:50%; background:var(--green); }
.local-status.warn i { background:var(--amber); }
.appearance-picker { position:relative; display:inline-flex; align-items:center; }
.appearance-trigger { display:inline-flex; align-items:center; gap:6px; min-height:27px; padding:4px 2px 4px 7px; border:0; border-radius:4px; background:none; color:var(--muted); font:inherit; font-size:10.5px; cursor:pointer; }
.appearance-trigger:hover { color:var(--text); }
.appearance-trigger svg { color:var(--faint); }
.appearance-menu { position:absolute; bottom:calc(100% + 6px); right:0; z-index:40; width:190px; max-height: min(420px, 60vh); overflow-y:auto; padding:5px; border:1px solid var(--border); border-radius:var(--radius); background:var(--panel-solid); box-shadow:var(--shadow-lg); }
.appearance-menu button { display:flex; align-items:center; gap:8px; width:100%; padding:7px 8px; border:0; border-radius:4px; background:none; color:var(--muted); font:inherit; font-size:11.5px; text-align:left; cursor:pointer; }
.appearance-menu button:hover { background:var(--panel-2); color:var(--text); }
.appearance-menu button.active { background:var(--accent-soft); color:var(--text); }
.appearance-menu button b { margin-left:auto; color:var(--accent); font-size:10px; }
.swatch { width:8px; height:8px; flex:none; border-radius:50%; }
.scan-bar { position:absolute; inset:0 0 auto; height:2px; overflow:hidden; z-index:7; }
.scan-bar::before { content:""; position:absolute; inset:0; background:linear-gradient(90deg,transparent,var(--accent),transparent); animation:scan-slide 1.1s linear infinite; }
@keyframes scan-slide { from { transform:translateX(-100%); } to { transform:translateX(100%); } }
@media(max-width:1100px) {
  .main { padding:14px 15px 18px; }
}
@media(prefers-reduced-motion:reduce) { .scan-bar::before { animation-duration:3s; } }

</style>
