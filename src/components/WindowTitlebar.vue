<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { store, toast } from "../store";
import { openProjectHome, revealPath } from "../api/tauri";
import pkg from "../../package.json";

type MenuId = "edit" | "window" | "help" | "about";
interface MenuItem { id: string; label: string; separator?: boolean }
const maximized = ref(false);
const openMenu = ref<MenuId | "">("");
const aboutOpen = ref(false);
let unlisten: UnlistenFn | undefined;
let disposed = false;
const menus: { id: MenuId; label: string; items: MenuItem[] }[] = [
  {
    id: "edit",
    label: "编辑(E)",
    items: [
      { id: "undo", label: "撤销" }, { id: "redo", label: "重做" },
      { id: "sep-1", label: "", separator: true },
      { id: "cut", label: "剪切" }, { id: "copy", label: "复制" }, { id: "paste", label: "粘贴" },
      { id: "sep-2", label: "", separator: true },
      { id: "select-all", label: "全选" },
    ],
  },
  {
    id: "window",
    label: "窗口(W)",
    items: [
      { id: "open-library", label: "打开技能库目录" },
      { id: "sep-1", label: "", separator: true },
      { id: "minimize", label: "最小化" }, { id: "toggle-maximize", label: "最大化 / 还原" },
      { id: "close", label: "关闭窗口" },
    ],
  },
  {
    id: "help",
    label: "帮助(H)",
    items: [{ id: "docs", label: "使用文档" }],
  },
  {
    id: "about",
    label: "关于(A)",
    items: [{ id: "about", label: "关于 AgentSkillHub" }],
  },
];
async function windowAction(kind: "minimize" | "toggleMaximize" | "close" | "startDragging") {
  if (!isTauri()) return;
  try { await getCurrentWindow()[kind](); }
  catch (error) { toast(String(error), "error"); }
}
function drag(event: MouseEvent) {
  if (event.button === 0) void windowAction("startDragging");
}
function selectMenu(id: MenuId) {
  openMenu.value = openMenu.value === id ? "" : id;
}
function hoverMenu(id: MenuId) {
  if (openMenu.value) openMenu.value = id;
}
async function runItem(menu: MenuId, id: string) {
  openMenu.value = "";
  if (id === "edit" || id.startsWith("sep-")) return;
  if (menu === "edit") {
    const commands: Record<string, string> = { undo: "undo", redo: "redo", cut: "cut", copy: "copy", paste: "paste", "select-all": "selectAll" };
    try { document.execCommand(commands[id]); } catch { /* 输入框不支持该编辑命令时忽略 */ }
    return;
  }
  if (id === "open-library") {
    const root = store.config?.skills_root;
    if (!root) { toast("尚未设置技能库目录", "info"); return; }
    await revealPath(root).catch(error => toast(String(error), "error"));
    return;
  }
  if (id === "docs") { await openProjectHome().catch(error => toast(String(error), "error")); return; }
  if (id === "about") { aboutOpen.value = true; return; }
  await windowAction(id as "minimize" | "toggleMaximize" | "close");
}
function onDocumentPointer(event: PointerEvent) {
  if (!(event.target as HTMLElement | null)?.closest(".titlebar-menu")) openMenu.value = "";
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") { openMenu.value = ""; aboutOpen.value = false; }
}
onMounted(async () => {
  document.addEventListener("pointerdown", onDocumentPointer);
  document.addEventListener("keydown", onKeydown);
  if (!isTauri()) return;
  try {
    const window = getCurrentWindow();
    maximized.value = await window.isMaximized();
    const off = await window.onResized(async () => {
      const value = await window.isMaximized();
      if (!disposed) maximized.value = value;
    });
    if (disposed) off(); else unlisten = off;
  } catch (error) { console.warn("标题栏初始化失败", error); }
});
onBeforeUnmount(() => {
  disposed = true;
  unlisten?.();
  document.removeEventListener("pointerdown", onDocumentPointer);
  document.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <header class="window-titlebar" aria-label="窗口标题栏">
    <nav class="titlebar-menus" role="menubar" aria-label="应用菜单">
      <div v-for="menu in menus" :key="menu.id" class="titlebar-menu">
        <button type="button" class="titlebar-menu-trigger" role="menuitem" :aria-haspopup="menu.id === 'about' ? 'dialog' : 'menu'" :aria-expanded="openMenu === menu.id" @click="selectMenu(menu.id)" @mouseenter="hoverMenu(menu.id)">{{ menu.label }}</button>
        <div v-if="openMenu === menu.id" class="titlebar-menu-pop" role="menu">
          <template v-for="item in menu.items" :key="item.id">
            <div v-if="item.separator" class="titlebar-menu-sep" role="separator"></div>
            <button v-else type="button" class="titlebar-menu-item" role="menuitem" @click="runItem(menu.id, item.id)">{{ item.label }}</button>
          </template>
        </div>
      </div>
    </nav>
    <div class="titlebar-drag" @mousedown="drag" @dblclick="windowAction('toggleMaximize')"></div>
    <div class="window-controls">
      <button type="button" aria-label="最小化" title="最小化" @click="windowAction('minimize')"><svg viewBox="0 0 12 12"><path d="M1 6h10" /></svg></button>
      <button type="button" :aria-label="maximized ? '还原窗口' : '最大化'" :title="maximized ? '还原窗口' : '最大化'" @click="windowAction('toggleMaximize')"><svg viewBox="0 0 12 12"><path v-if="maximized" d="M3 3V1h8v8H9M1 3h8v8H1z" /><path v-else d="M1.5 1.5h9v9h-9z" /></svg></button>
      <button class="window-close" type="button" aria-label="关闭窗口" title="关闭窗口" @click="windowAction('close')"><svg viewBox="0 0 12 12"><path d="m1.5 1.5 9 9m0-9-9 9" /></svg></button>
    </div>
    <div v-if="aboutOpen" class="about-backdrop" @click.self="aboutOpen = false">
      <section class="about-dialog" role="dialog" aria-modal="true" aria-label="关于 AgentSkillHub">
        <img src="/app-icon.svg" alt="" width="36" height="36" />
        <div><b>AgentSkillHub</b><span>技能管理工具 · v{{ pkg.version }}</span></div>
        <p>统一管理本地 AI Agent 的技能库、分配部署与 MCP 配置。</p>
        <button type="button" class="btn" @click="aboutOpen = false">关闭</button>
      </section>
    </div>
  </header>
</template>

<style scoped>
.window-titlebar { height: var(--titlebar-height, 38px); flex-shrink: 0; display: flex; align-items: stretch; background: var(--topbar-bg); border-bottom: 1px solid var(--border-soft); color: var(--muted); user-select: none; position: relative; z-index: 40; }
.titlebar-menus { display: flex; align-items: stretch; padding-left: 8px; flex-shrink: 0; }
.titlebar-menu { position: relative; display: flex; align-items: stretch; }
.titlebar-menu-trigger { padding: 0 11px; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 12.5px; cursor: default; }
.titlebar-menu-trigger:hover, .titlebar-menu-trigger[aria-expanded="true"] { background: var(--bg-soft); }
.titlebar-menu-pop { position: absolute; top: 100%; left: 0; min-width: 168px; padding: 5px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel-solid); box-shadow: var(--shadow-md); z-index: 50; }
.titlebar-menu-item { display: flex; align-items: center; width: 100%; min-height: 28px; padding: 4px 10px; border: 0; border-radius: 5px; background: transparent; color: var(--text); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.titlebar-menu-item:hover { background: var(--bg-soft); }
.titlebar-menu-sep { height: 1px; margin: 4px 6px; background: var(--border-soft); }
.titlebar-drag { flex: 1; min-width: 16px; }
.window-controls { display: flex; align-items: stretch; flex-shrink: 0; }
.window-controls button { display: grid; place-items: center; width: 44px; padding: 0; border: 0; background: transparent; color: var(--muted); cursor: default; transition: background .12s, color .12s; }
.window-controls button:hover { background: var(--panel-2); color: var(--text); }
.window-controls .window-close:hover { background: #c42b1c; color: #fff; }
.window-controls svg { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 1; }
.window-controls button:focus-visible, .titlebar-menu-trigger:focus-visible, .titlebar-menu-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; }
.about-backdrop { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(15, 23, 42, .22); z-index: 2000; }
.about-dialog { width: min(360px, calc(100vw - 40px)); display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 10px 12px; padding: 20px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel-solid); box-shadow: var(--shadow-md); color: var(--text); }
.about-dialog img { border-radius: 8px; }
.about-dialog b { display: block; font-size: 14px; }
.about-dialog span { display: block; margin-top: 2px; color: var(--faint); font-size: 11px; }
.about-dialog p { grid-column: 1 / -1; margin: 4px 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
.about-dialog .btn { grid-column: 1 / -1; justify-self: end; }
</style>
