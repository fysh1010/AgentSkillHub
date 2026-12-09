<script setup lang="ts">
withDefaults(defineProps<{ size?: number; tone?: 'violet' | 'blue' | 'mint' }>(), { size: 42, tone: 'violet' });
</script>
<template>
  <span class="preset-icon" :class="tone" :style="{ width: size + 'px', height: size + 'px' }" aria-hidden="true">
    <svg viewBox="0 0 48 48" fill="none">
      <path d="m24 5 18 10-18 10L6 15 24 5Z" fill="currentColor" opacity=".95"/>
      <path d="m6 22 18 10 18-10M6 29l18 10 18-10" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity=".72"/>
      <path d="m6 15 18 10 18-10" stroke="white" stroke-opacity=".75" stroke-width="1.5"/>
    </svg>
  </span>
</template>
<style scoped>
.preset-icon{display:grid;place-items:center;flex:none;border:1px solid color-mix(in srgb,var(--accent) 20%,var(--glass-rim));border-radius:16px;background:linear-gradient(145deg,color-mix(in srgb,var(--accent-soft) 72%,var(--panel-solid)),var(--panel-solid));box-shadow:var(--glass-highlight),0 10px 26px color-mix(in srgb,var(--accent) 11%,transparent);color:var(--accent)}.preset-icon svg{width:68%;height:68%;filter:drop-shadow(0 2px 2px color-mix(in srgb,var(--accent) 20%,transparent))}.preset-icon.blue{color:#4386dc}.preset-icon.mint{color:#329b82}
</style>
