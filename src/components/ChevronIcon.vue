<script setup lang="ts">
withDefaults(defineProps<{ direction?: "down" | "right"; expanded?: boolean; size?: number }>(), {
  direction: "down", expanded: false, size: 14,
});
</script>

<template>
  <svg class="chevron-icon" :class="{ expanded, right: direction === 'right' }" :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
</template>

<style scoped>
.chevron-icon { display: inline-block; flex-shrink: 0; vertical-align: middle; transition: transform .16s ease; }
.chevron-icon.right { transform: rotate(-90deg); }
.chevron-icon.expanded { transform: rotate(180deg); }
.chevron-icon.right.expanded { transform: rotate(0); }
</style>
