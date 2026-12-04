<script setup lang="ts">
defineProps<{ modelValue: string; items: { id: string; name: string; count?: number }[]; label: string }>();
defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <nav class="resource-tabs" :aria-label="label" role="tablist">
    <button v-for="item in items" :key="item.id" type="button" role="tab" :class="{ active:modelValue === item.id }" :aria-label="item.name" :aria-selected="modelValue === item.id" @click="$emit('update:modelValue', item.id)">
      {{ item.name }}<span v-if="item.count !== undefined">{{ item.count }}</span>
    </button>
  </nav>
</template>

<style scoped>
.resource-tabs { display: flex; align-items: center; gap: 24px; border-bottom: 1px solid var(--border); margin-bottom: 22px; }
.resource-tabs button { display: flex; align-items: center; gap: 8px; position: relative; padding: 0 2px 12px; border: 0; background: none; font: inherit; font-size: 13px; color: var(--muted); cursor: pointer; transition: color 0.15s; }
.resource-tabs button:hover { color: var(--text); }
.resource-tabs button.active { color: var(--text); font-weight: 650; }
.resource-tabs button.active::after { content: ''; position: absolute; height: 2.5px; bottom: -1px; left: 0; right: 0; background: var(--grad); border-radius: 999px; box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 55%, transparent); }
.resource-tabs button > span { padding: 1px 7px; background: var(--panel); border: 1px solid var(--border-soft); color: var(--muted); border-radius: 999px; font-size: 10.5px; font-weight: 500; }
.resource-tabs button.active > span { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 26%, transparent); color: var(--accent); }
.resource-tabs button:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
</style>
