<script setup lang="ts">
import { store } from "../store";
import Market from "../views/Market.vue";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <Teleport to="body">
    <Transition name="drawer">
      <div v-if="open" class="drawer-mask" @click.self="emit('close')">
        <aside class="drawer" role="dialog" aria-modal="true" aria-label="安装技能">
          <header class="drawer-head">
            <div class="drawer-title">
              <b>安装 / 导入技能</b>
              <span>从社区市场、腾讯 SkillHub 或 GitHub 仓库安装到 {{ store.config?.skills_root || "技能库" }}</span>
            </div>
            <button class="btn ghost" aria-label="关闭安装面板" @click="emit('close')">✕</button>
          </header>
          <div class="drawer-body">
            <Market embedded @close="emit('close')" />
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.drawer-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  justify-content: flex-end;
  background: rgba(15, 23, 42, 0.34);
  backdrop-filter: blur(6px) saturate(140%);
  -webkit-backdrop-filter: blur(6px) saturate(140%);
  animation: drawer-fade 0.16s ease;
}
.drawer {
  width: min(880px, 94vw);
  height: 100%;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--glass-rim);
  background: var(--modal-bg);
  backdrop-filter: blur(26px) saturate(185%);
  -webkit-backdrop-filter: blur(26px) saturate(185%);
  box-shadow: -24px 0 80px rgba(15, 23, 42, 0.28), var(--glass-highlight);
  animation: drawer-slide 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 22px;
  border-bottom: 1px solid var(--border-soft);
}
.drawer-title { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.drawer-title b { font-size: 16px; font-weight: 700; }
.drawer-title span { color: var(--muted); font-size: 11.5px; overflow-wrap: anywhere; }
.drawer-body { flex: 1; min-height: 0; overflow: auto; padding: 18px 22px 28px; }

.drawer-enter-active .drawer,
.drawer-leave-active .drawer { transition: transform 0.2s ease; }
.drawer-enter-from .drawer,
.drawer-leave-to .drawer { transform: translateX(24px); }
.drawer-enter-from,
.drawer-leave-to { opacity: 0; }

@keyframes drawer-fade { from { opacity: 0; } }
@keyframes drawer-slide { from { transform: translateX(40px); opacity: 0.4; } }
@media (prefers-reduced-motion: reduce) {
  .drawer-mask, .drawer { animation: none; }
}
</style>
