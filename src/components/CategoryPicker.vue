<script setup lang="ts">
import { computed, ref } from "vue";

const props = defineProps<{ modelValue: string; categories: string[]; label: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const custom = ref(!!props.modelValue && !props.categories.includes(props.modelValue));
const selection = computed({
  get: () => custom.value ? '__custom__' : props.modelValue,
  set: value => {
    custom.value = value === '__custom__';
    emit('update:modelValue', custom.value ? '' : value);
  },
});
</script>

<template>
  <div class="category-picker">
    <select v-model="selection" class="input" :aria-label="label" :disabled="disabled">
      <option value="">未分类（技能库根目录）</option>
      <option v-for="category in categories" :key="category" :value="category">{{ category.replaceAll('/', ' / ') }}</option>
      <option value="__custom__">＋ 新建分类路径…</option>
    </select>
    <input v-if="custom" :value="modelValue" class="input" :aria-label="`${label}路径`" :disabled="disabled" placeholder="例如：01-软件开发/01-编码与工程流程" @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)" />
  </div>
</template>

<style scoped>
.category-picker { display: grid; gap: 8px; min-width: 0; }
</style>
