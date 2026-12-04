<script setup lang="ts">
import { ref } from "vue";
import ChevronIcon from "./ChevronIcon.vue";
import { resolveAttention, useAttention } from "../composables/useAttention";

withDefaults(defineProps<{ showEmpty?: boolean }>(), { showEmpty: false });
const { items, count, errorCount } = useAttention();
const open = ref(false);
</script>

<template>
  <section v-if="items.length" class="attention" :class="{ 'has-errors': errorCount > 0 }">
    <button class="attention-head" type="button" :aria-expanded="open" @click="open = !open">
      <span class="attention-mark" aria-hidden="true">!</span>
      <span class="attention-title">{{ errorCount ? '发现异常' : '待同步与冲突' }} <b>{{ count }}</b> 项</span>
      <span class="attention-hint">{{ errorCount ? `${errorCount} 项异常需要检查` : '展开查看部署变更和同名技能' }}</span>
      <ChevronIcon class="attention-chevron" :expanded="open" />
    </button>
    <div v-if="open" class="attention-list">
      <div v-for="item in items" :key="item.id" class="attention-row">
        <span class="attention-dot" :class="item.tone"></span>
        <div class="attention-copy">
          <b>{{ item.title }}</b>
          <span>{{ item.detail }}</span>
        </div>
        <button class="btn ghost attention-action" type="button" @click="resolveAttention(item)">{{ item.actionLabel }} →</button>
      </div>
    </div>
  </section>
  <section v-else-if="showEmpty" class="attention-empty">
    <span class="attention-ok">✓</span>
    <span>未发现部署异常</span>
  </section>
</template>

<style scoped>
.attention { overflow: hidden; margin-bottom: 16px; border: 1px solid var(--border); border-radius: 8px; }
.attention.has-errors { border-color: color-mix(in srgb, var(--red) 45%, var(--border)); }
.attention-head { display: flex; align-items: center; gap: 9px; width: 100%; padding: 9px 12px; border: 0; background: var(--panel); color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.attention.has-errors .attention-head { background: var(--red-soft); }
.attention-mark { display: grid; place-items: center; width: 17px; height: 17px; border: 1px solid currentColor; border-radius: 50%; color: var(--amber); font-size: 11px; font-weight: 700; flex-shrink: 0; }
.has-errors .attention-mark, .has-errors .attention-title { color: var(--red); }
.attention-title { font-size: 13px; font-weight: 600; }
.attention-title b { margin-left: 4px; font-variant-numeric: tabular-nums; }
.attention-hint { color: var(--muted); font-size: 11px; }
.attention-chevron { margin-left: auto; color: var(--muted); }
.attention-list { border-top: 1px solid var(--border-soft); }
.attention-row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--border-soft); background: var(--panel); }
.attention-row:last-child { border-bottom: 0; }
.attention-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.attention-dot.amber { background: var(--amber); }
.attention-dot.red { background: var(--red); }
.attention-dot.blue { background: var(--accent); }
.attention-copy { display: grid; gap: 2px; min-width: 0; flex: 1; }
.attention-copy b { font-size: 12.5px; font-weight: 600; }
.attention-copy span { color: var(--muted); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.attention-action { flex-shrink: 0; font-size: 11.5px; padding: 4px 9px; }
.attention-empty { display: flex; align-items: center; gap: 7px; margin-bottom: 12px; color: var(--muted); font-size: 11.5px; }
.attention-ok { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--green-soft); color: var(--green); font-size: 11px; }
@media (max-width: 760px) { .attention-hint { display: none; } .attention-row { flex-wrap: wrap; } .attention-action { margin-left: 19px; } }
</style>
