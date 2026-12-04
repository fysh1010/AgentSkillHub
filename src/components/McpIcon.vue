<script setup lang="ts">
import { computed } from 'vue';
import SkillIcon from './SkillIcon.vue';

const props = withDefaults(defineProps<{ name: string; config?: Record<string, unknown>; src?: string; fallbackSrc?: string }>(), { src: '', fallbackSrc: '' });
const brand = computed(() => {
  const value = [props.name, props.config?.command, props.config?.url, ...(Array.isArray(props.config?.args) ? props.config.args : [])].join(' ').toLowerCase();
  if (/figma/.test(value)) return 'figma';
  if (/github/.test(value)) return 'github';
  return '';
});
</script>

<template>
  <span v-if="brand && !src" class="mcp-brand-icon" :class="brand" aria-hidden="true">
    <svg v-if="brand === 'figma'" viewBox="0 0 24 24"><path fill="#f24e1e" d="M7 2h5v7H7a3.5 3.5 0 0 1 0-7"/><path fill="#ff7262" d="M12 2h5a3.5 3.5 0 0 1 0 7h-5"/><path fill="#a259ff" d="M7 9h5v7H7a3.5 3.5 0 0 1 0-7"/><circle fill="#1abcfe" cx="15.5" cy="12.5" r="3.5"/><path fill="#0acf83" d="M7 16h5v3.5A3.5 3.5 0 1 1 8.5 16"/></svg>
    <svg v-else viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.86c-2.78.6-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.26-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.57 9.57 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.39.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.75c0 .26.18.58.69.48A10 10 0 0 0 12 2Z"/></svg>
  </span>
  <SkillIcon v-else class="mcp-icon" :name="name" :identity="'mcp:' + name" :src="src" :fallback-src="fallbackSrc" :description="config?.command ? '本地 MCP 工具' : '远程 MCP 服务'" />
</template>

<style scoped>
.mcp-brand-icon { display: inline-grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--panel-solid); color: var(--text); }
.mcp-brand-icon svg { width: 22px; height: 22px; }
.mcp-icon { width: 32px; height: 32px; border-radius: 8px; }
</style>
