<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { toast } from "../store";

const maximized = ref(false);
let unlisten: UnlistenFn | undefined;
let disposed = false;
async function action(kind: "minimize" | "toggleMaximize" | "close" | "startDragging") {
  if (!isTauri()) return;
  try { await getCurrentWindow()[kind](); }
  catch (error) { toast(String(error), "error"); }
}
function drag(event: MouseEvent) {
  if (event.button === 0) void action(event.detail === 2 ? "toggleMaximize" : "startDragging");
}
onMounted(async () => {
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
onBeforeUnmount(() => { disposed = true; unlisten?.(); });
</script>

<template>
  <header class="window-titlebar" aria-label="窗口标题栏">
    <div class="titlebar-drag" @mousedown="drag">
      <img src="/app-icon.svg" alt="" draggable="false" />
      <b>AgentSkillHub</b><span class="titlebar-divider"></span><span>技能管理工具</span>
    </div>
    <div class="window-controls">
      <button type="button" aria-label="最小化" title="最小化" @click="action('minimize')"><svg viewBox="0 0 12 12"><path d="M1 6h10" /></svg></button>
      <button type="button" :aria-label="maximized ? '还原窗口' : '最大化'" :title="maximized ? '还原窗口' : '最大化'" @click="action('toggleMaximize')"><svg viewBox="0 0 12 12"><path v-if="maximized" d="M3 3V1h8v8H9M1 3h8v8H1z" /><path v-else d="M1.5 1.5h9v9h-9z" /></svg></button>
      <button class="window-close" type="button" aria-label="关闭窗口" title="关闭窗口" @click="action('close')"><svg viewBox="0 0 12 12"><path d="m1.5 1.5 9 9m0-9-9 9" /></svg></button>
    </div>
  </header>
</template>

<style scoped>
.window-titlebar { height: 42px; flex-shrink: 0; display: flex; align-items: stretch; background: linear-gradient(110deg, var(--sidebar-bg), var(--bg-soft) 70%); color: var(--muted); user-select: none; }
.titlebar-drag { display: flex; align-items: center; flex: 1; min-width: 0; gap: 10px; padding: 0 18px; font-size: 11px; }
.titlebar-drag img { width: 19px; height: 19px; border-radius: 5px; pointer-events: none; }
.titlebar-drag b { font-size: 12px; font-weight: 600; letter-spacing: -.2px; color: var(--text); }
.titlebar-divider { width: 1px; height: 12px; background: var(--border); margin: 0 2px; }
.window-controls { display: flex; align-items: stretch; }
.window-controls button { display: grid; place-items: center; width: 46px; padding: 0; border: 0; background: transparent; color: var(--muted); cursor: default; transition: background .12s, color .12s; }
.window-controls button:hover { background: var(--panel-2); color: var(--text); }
.window-controls .window-close:hover { background: #c84040; color: #fff; }
.window-controls svg { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 1; }
.window-controls button:focus-visible { outline: 2px solid var(--accent); outline-offset: -4px; }
</style>
