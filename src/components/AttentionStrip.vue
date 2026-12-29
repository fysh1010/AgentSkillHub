<script setup lang="ts">
import { ref } from "vue";
import ChevronIcon from "./ChevronIcon.vue";
import AttentionList from "./AttentionList.vue";
import { useAttention } from "../composables/useAttention";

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
    <AttentionList v-if="open" :items="items" bordered />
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
.attention-empty { display: flex; align-items: center; gap: 7px; margin-bottom: 12px; color: var(--muted); font-size: 11.5px; }
.attention-ok { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--green-soft); color: var(--green); font-size: 11px; }
@media (max-width: 760px) { .attention-hint { display: none; } }
</style>
