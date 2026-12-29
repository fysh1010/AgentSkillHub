<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, nextTick, ref, watch } from "vue";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { applyRouteFromHash, discoverMachine, discovery, loadAll, loadInitial, navigate, removeToast, selectScope, store, toast, ui, writeRouteHash } from "./store";
import { readStored, writeStored } from "./utils/storage";
import { useUpdates } from "./composables/useUpdates";
import { NAV_GROUPS, PAGES, SETTINGS_PAGES, type PageId } from "./navigation";
import pkg from "../package.json";
import AssignmentPreview from "./components/AssignmentPreview.vue";
import PendingChangesBar from "./components/PendingChangesBar.vue";
import SkillLinkDialog from "./components/SkillLinkDialog.vue";
import CommandPalette from "./components/CommandPalette.vue";
import LibrarySettingsDialog from "./components/LibrarySettingsDialog.vue";
import ProjectDialog from "./components/ProjectDialog.vue";
import PageView from "./components/PageView.vue";
import WindowTitlebar from "./components/WindowTitlebar.vue";
import AssignDialog from "./components/AssignDialog.vue";
import McpInstallationTasks from "./components/McpInstallationTasks.vue";
import { useAttention } from "./composables/useAttention";
import { useLiveRefresh, liveRefresh } from "./composables/useLiveRefresh";
import { overlayStack } from "./utils/overlayStack";

useLiveRefresh();

const updates = useUpdates();

const mainEl = ref<HTMLElement>();
const standardGroups = NAV_GROUPS.filter((g) => g.name !== "工作区");
const workspaceGroupName = "工作区";
const workspacePage = PAGES.find((p) => p.id === "workspaces")!;
const settingsPage = SETTINGS_PAGES;
const { count: attentionCount } = useAttention();
const projects = computed(() => store.config?.projects ?? []);
const projectsOpen = ref(readStored("ash.sidebarProjectsOpen", "true") !== "false");
function toggleProjects() {
  projectsOpen.value = !projectsOpen.value;
  writeStored("ash.sidebarProjectsOpen", String(projectsOpen.value));
}
function openProjectDialog(id = "") {
  ui.projectDialogId = id;
  ui.projectDialogOpen = true;
}
function openProject(id: string) {
  selectScope(id);
  nav("workspaces");
}
function displayProjectPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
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
  const saved = Number(readStored("ash.sidebarWidth", ""));
  if (Number.isFinite(saved) && saved >= MIN_SIDEBAR && saved <= MAX_SIDEBAR) return saved;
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
    writeStored("ash.sidebarWidth", String(sidebarWidth.value));
  };
  document.body.classList.add("sidebar-resizing");
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
function resetSidebarWidth() { sidebarWidth.value = 216; }

const current = ref<PageId>(ui.page);
const workspaceRootActive = computed(() => current.value === "workspaces" && !projects.value.some((p) => p.id === ui.projectId));
const booted = ref(false);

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
  navigate(page);
  if (current.value !== page) showPage(page);
}

// 其他页面（如总览的「去分配」按钮）通过 ui.page 请求跳转
watch(
  () => ui.page,
  (p) => {
    if (p !== current.value) showPage(p);
  }
);

// 页签 / 筛选等可直接修改的状态同步回地址栏，刷新与回退后可恢复。
watch(
  () => [ui.settingsTab, ui.mcpTab, ui.skillsUnassigned],
  () => writeRouteHash()
);

/** 当前最上层可见弹层的根节点：优先取浮层栈登记的元素，兼容尚未登记的弹层。 */
const OVERLAY_SELECTOR = [
  ".modal-mask", ".drawer-mask", ".skill-detail-mask", ".project-dialog-mask", ".manage-layer",
  ".agent-assignment-mask", ".mcp-overlay", ".mcp-editor-overlay", ".command-mask", ".check-mask",
  ".install-dir-mask", ".add-skill-layer", ".deploy-preview-layer", ".mask",
].join(", ");
function topVisibleOverlay(): HTMLElement | null {
  const registered = overlayStack.topElement();
  if (registered?.isConnected && registered.getClientRects().length) return registered;
  const masks = [...document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)].filter(m => m.getClientRects().length);
  return masks.pop() ?? null;
}

/** 全局焦点圈定：Tab 只在最上层弹窗内循环，避免焦点跑到被遮挡的页面上。 */
function trapModalFocus(event: KeyboardEvent) {
  if (event.key !== "Tab") return;
  const root = topVisibleOverlay();
  if (!root) return;
  const modal = root.matches('[role="dialog"], [role="alertdialog"]')
    ? root
    : root.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"], .modal, .confirm-dialog') ?? root;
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
  const hadSnapshot = await loadInitial();
  booted.value = true;
  revealWindow();
  window.clearTimeout(revealFallback);
  // 更新检查与本机扫描都不参与首屏，放到窗口显示之后异步进行。
  void updates.initialize();
  if (hadSnapshot) {
    // 先让窗口画出快照，再用真实扫描替换；避免后台校验和启动扫描争抢同一块磁盘。
    window.setTimeout(() => {
      void loadAll(true).finally(() => void discoverMachine(false));
    }, 320);
  } else {
    void discoverMachine(false);
  }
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
      <div class="sidebar-head">
        <div class="logo">
          <div class="logo-icon"><img src="/app-icon.svg" alt="" draggable="false" /></div>
          <div class="logo-text"><b>AgentSkillHub</b><span>技能管理工具</span></div>
        </div>
        <button class="palette-trigger" type="button" aria-label="全局搜索" title="搜索技能、Agent、分类或页面（Ctrl+K）" @click="ui.paletteOpen = true">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        </button>
      </div>

      <div class="sidebar-navigation">
        <nav v-for="group in standardGroups" :key="group.name" class="nav" :aria-label="group.name || '主导航'">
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
        <nav class="nav nav-workspace" :aria-label="workspaceGroupName">
          <div class="nav-caption">{{ workspaceGroupName }}</div>
          <div class="sidebar-projects" aria-label="项目工作区">
            <div class="workspace-row">
              <button class="nav-item workspace-link" :class="{ active: workspaceRootActive }" type="button" :aria-expanded="projectsOpen" aria-controls="sidebar-project-list" :title="projectsOpen ? '收起项目列表' : '展开项目列表'" @click="toggleProjects">
                <svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path :d="workspacePage.icon" />
                </svg>
                <span>项目工作区</span>
                <span class="nav-count">{{ projects.length }}</span>
              </button>
              <button class="projects-add" type="button" aria-label="新建项目" title="新建项目" @click="openProjectDialog()"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
            </div>
            <div v-show="projectsOpen" id="sidebar-project-list" class="sidebar-project-list">
              <div v-for="p in projects" :key="p.id" class="sidebar-project-row" :class="{ active: current === 'workspaces' && ui.projectId === p.id }">
                <button type="button" class="sidebar-project-item" :class="{ active: current === 'workspaces' && ui.projectId === p.id }" :aria-current="current === 'workspaces' && ui.projectId === p.id ? 'page' : undefined" :title="displayProjectPath(p.path)" @click="openProject(p.id)">
                  <span class="sidebar-project-name">{{ p.name || displayProjectPath(p.path) }}</span>
                  <span class="sidebar-project-count">{{ p.agents.length }}</span>
                </button>
                <button type="button" class="sidebar-project-edit" :aria-label="`设置项目 ${p.name}`" :title="`设置 ${p.name}：重命名 / 更换文件夹 / 移除`" @click="openProjectDialog(p.id)">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
                </button>
              </div>
              <p v-if="!projects.length" class="sidebar-project-empty">还没有项目，点 ＋ 新建。</p>
            </div>
          </div>
        </nav>
      </div>

      <div class="sidebar-foot">
        <div class="sidebar-utilities">
          <span class="local-status" :class="{ warn: !!liveRefresh.error }" role="status" :title="liveRefresh.error || '自动刷新已开启：每 5 秒检查技能与 Agent 配置，窗口隐藏时暂停'" :aria-label="liveRefresh.error ? '自动刷新待重试：' + liveRefresh.error : discovery.loading ? '正在发现本机工具' : '自动刷新已开启'"><i></i><span>{{ liveRefresh.error ? '刷新待重试' : discovery.loading ? '扫描中…' : '自动刷新' }}</span></span>
        </div>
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
      <PageView :page="current" :ready="booted" />
    </main>

    <!-- Toast -->
    <McpInstallationTasks />
    <AssignmentPreview />
    <PendingChangesBar />
    <SkillLinkDialog />
    <AssignDialog />
    <CommandPalette />
    <LibrarySettingsDialog :open="ui.librarySettingsOpen" @close="ui.librarySettingsOpen = false" />
    <ProjectDialog />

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
.app-shell { height:100%; display:flex; flex-direction:column; background-color:var(--bg); background-image:var(--bg-mesh); }
.layout { display:flex; flex:1; min-height:0; position:relative; background:transparent; }
.sidebar { width:var(--sidebar-width,216px); flex-shrink:0; position:relative; background:var(--sidebar-bg); border-right:1px solid var(--border-soft); color:var(--text); display:flex; flex-direction:column; min-height:0; padding:12px 10px 12px; z-index:8; }
.sidebar-head { display:flex; align-items:center; justify-content:space-between; gap:6px; flex-shrink:0; padding:2px 4px 16px 8px; }
.logo { display:flex; align-items:center; gap:9px; min-width:0; }
.logo-icon { width:29px; height:29px; border-radius:7px; display:grid; place-items:center; overflow:hidden; flex-shrink:0; }
.logo-icon img { width:100%; height:100%; display:block; }
.logo-text { display:flex; flex-direction:column; line-height:1.35; min-width:0; }
.logo-text b { font-size:13.5px; font-weight:650; letter-spacing:-.3px; color:var(--text); white-space:nowrap; }
.logo-text span { font-size:10px; color:var(--faint); margin-top:1px; white-space:nowrap; }
.sidebar-navigation { flex:1; min-height:0; overflow-y:auto; }
.sidebar-resizer { position:absolute; inset:0 -3px 0 auto; width:7px; cursor:col-resize; z-index:9; }
.sidebar-resizer::after { content:""; position:absolute; inset:0 3px 0 auto; width:2px; background:transparent; transition:background-color .15s; }
.sidebar-resizer:hover::after { background:var(--accent); }
body.sidebar-resizing, body.sidebar-resizing * { cursor:col-resize !important; user-select:none !important; }
.nav { display:flex; flex-direction:column; gap:2px; }
.nav + .nav { margin-top:17px; }
.nav-caption { padding:0 11px 6px; color:var(--faint); font-size:10px; font-weight:550; letter-spacing:.6px; }
.nav-item { position:relative; display:flex; align-items:center; gap:9px; min-height:34px; padding:6px 10px; border-radius:var(--radius-sm); border:1px solid transparent; background:transparent; color:var(--muted); font-size:12.5px; font-weight:450; cursor:pointer; transition:background-color .16s,color .16s; text-align:left; }
.nav-item:hover { background:var(--bg-soft); color:var(--text); }
.nav-item.active:hover { background:var(--nav-active-bg); color:var(--nav-active-text); }
.nav-item.active { background:var(--nav-active-bg); color:var(--nav-active-text); font-weight:600; }
.nav-item.active::before { content:""; position:absolute; left:-1px; top:8px; bottom:8px; width:3px; border-radius:3px; background:var(--accent); }
.nav-icon { width:16px; height:16px; flex-shrink:0; transition:color .16s; }
.nav-count { margin-left:auto; color:var(--faint); padding:0 5px; min-width:22px; text-align:center; font:10px/18px "Consolas",monospace; }
.nav-item.active .nav-count { color:var(--nav-active-text); }
.nav-count.warn { color:var(--amber); background:var(--amber-soft); border-radius:4px; }
.sidebar-foot { flex-shrink:0; margin-top:12px; font-size:11px; }
.sidebar-utilities { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:0 10px 5px; }
.nav-settings { width:100%; margin-top:6px; }
.sidebar-projects { display:flex; flex-direction:column; gap:2px; }
.workspace-row { position:relative; display:flex; align-items:center; gap:2px; }
.workspace-link { flex:1; min-width:0; padding-right:4px; }
.projects-add { display:grid; place-items:center; width:23px; height:23px; flex-shrink:0; border:1px solid transparent; border-radius:5px; background:transparent; color:var(--muted); cursor:pointer; transition:background-color .15s,color .15s,border-color .15s; }
.projects-add:hover { color:var(--accent-deep); background:color-mix(in srgb,var(--accent) 11%,transparent); border-color:color-mix(in srgb,var(--accent) 20%,transparent); }
.sidebar-project-list { display:flex; flex-direction:column; gap:2px; margin:2px 0 0 15px; padding-left:6px; border-left:1px solid var(--border-soft); }
.sidebar-project-row { display:flex; align-items:center; gap:1px; border:1px solid transparent; border-radius:7px; transition:background-color .15s,border-color .15s; }
.sidebar-project-row:hover { background:var(--bg-soft); }
.sidebar-project-row.active { background:var(--nav-active-bg); border-color:color-mix(in srgb,var(--accent) 18%,transparent); }
.sidebar-project-item { display:flex; align-items:center; gap:8px; flex:1; min-width:0; min-height:30px; padding:4px 4px 4px 8px; border:0; border-radius:6px; background:transparent; color:var(--muted); font-size:12px; text-align:left; cursor:pointer; }
.sidebar-project-row:hover .sidebar-project-item { color:var(--text); }
.sidebar-project-row.active .sidebar-project-item { color:var(--nav-active-text); font-weight:600; }
.sidebar-project-name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.sidebar-project-count { color:var(--faint); font:10px/1 "Consolas",monospace; padding:2px 4px; }
.sidebar-project-edit { display:grid; place-items:center; width:23px; height:23px; margin-right:3px; flex-shrink:0; border:0; border-radius:5px; background:transparent; color:var(--faint); opacity:.65; cursor:pointer; transition:opacity .15s,color .15s,background-color .15s; }
.sidebar-project-row:hover .sidebar-project-edit, .sidebar-project-edit:focus-visible { opacity:1; }
.sidebar-project-edit:hover { color:var(--accent-deep); background:var(--panel); }
.sidebar-project-empty { margin:2px 4px 4px; font-size:11px; color:var(--faint); line-height:1.6; }
.ver { margin-left:auto; color:var(--faint); font:9px "Consolas",monospace; }
.sidebar button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
/* 正文保留普通定位容器，页面内 fixed 弹窗仍覆盖整个窗口。 */
.main { --main-pad-top:18px; --main-pad-x:22px; flex:1; min-width:0; min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; margin:0; padding:var(--main-pad-top) var(--main-pad-x) 24px; position:relative; background:transparent; border:0; border-radius:0; }
.palette-trigger { display:grid; place-items:center; width:30px; height:30px; flex-shrink:0; padding:0; border-radius:var(--radius-sm); border:1px solid var(--border); background:var(--panel); color:var(--faint); cursor:pointer; transition:border-color .16s,color .16s,background-color .16s; }
.palette-trigger:hover { border-color:color-mix(in srgb, var(--accent) 40%, var(--border)); background:var(--panel-hover); color:var(--accent); }
.local-status { display:inline-flex; align-items:center; gap:6px; color:var(--faint); font-size:10px; }
.local-status i { width:5px; height:5px; border-radius:50%; background:var(--green); }
.local-status.warn i { background:var(--amber); }
.scan-bar { position:absolute; inset:0 0 auto; height:2px; overflow:hidden; z-index:7; }
.scan-bar::before { content:""; position:absolute; inset:0; background:linear-gradient(90deg,transparent,var(--accent),transparent); animation:scan-slide 1.1s linear infinite; }
@keyframes scan-slide { from { transform:translateX(-100%); } to { transform:translateX(100%); } }
@media(max-width:1100px) {
  .main { --main-pad-top:14px; --main-pad-x:15px; padding:var(--main-pad-top) var(--main-pad-x) 18px; }
}
@media(prefers-reduced-motion:reduce) { .scan-bar::before { animation-duration:3s; } }

</style>
