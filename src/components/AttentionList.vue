<script setup lang="ts">
import { resolveAttention, type AttentionItem } from "../composables/useAttention";

/** 「需要处理」清单的统一渲染：总览页与 Agents 页共用同一份交互与样式。 */
withDefaults(defineProps<{ items: AttentionItem[]; bordered?: boolean }>(), { bordered: false });
</script>

<template>
  <div class="attention-list" :class="{ bordered }">
    <button
      v-for="item in items"
      :key="item.id"
      class="attention-row"
      type="button"
      :title="`${item.title}：${item.detail}（点击${item.actionLabel}）`"
      @click="resolveAttention(item)"
    >
      <span class="attention-dot" :class="item.tone" aria-hidden="true"></span>
      <span class="attention-copy">
        <b>{{ item.title }}</b>
        <small>{{ item.detail }}</small>
      </span>
      <span class="attention-action">{{ item.actionLabel }} →</span>
    </button>
  </div>
</template>

<style scoped>
.attention-list { display: grid; gap: 6px; }
.attention-list.bordered { gap: 0; border-top: 1px solid var(--border-soft); }
.attention-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 11px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--panel-2); color: var(--text); font: inherit; text-align: left; cursor: pointer; transition: border-color .14s, background-color .14s; }
.attention-row:hover { background: var(--bg-soft); }
.attention-list.bordered .attention-row { border: 0; border-bottom: 1px solid var(--border-soft); border-radius: 0; background: var(--panel); padding: 10px 12px; }
.attention-list.bordered .attention-row:last-child { border-bottom: 0; }
.attention-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.attention-dot.amber { background: var(--amber); }
.attention-dot.red { background: var(--red); }
.attention-dot.blue { background: var(--accent); }
.attention-copy { display: grid; gap: 2px; min-width: 0; flex: 1; }
.attention-copy b { font-size: 12.5px; font-weight: 600; }
.attention-copy small { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attention-list.bordered .attention-copy small { white-space: normal; line-height: 1.5; overflow-wrap: anywhere; }
.attention-action { color: var(--accent); font-size: 11.5px; flex-shrink: 0; }
.attention-row:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (max-width: 760px) { .attention-row { flex-wrap: wrap; } .attention-action { margin-left: 17px; } }
</style>
