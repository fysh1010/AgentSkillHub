import { computed, ref, watch, type Ref } from "vue";

/**
 * 列表分页：只渲染当前页，避免技能量大时一次挂载上百行。
 * 筛选结果条数变化时回到第一页，页数减少时夹紧当前页。
 */
export function usePagination<T>(items: Ref<T[]>, pageSize: number) {
  const page = ref(1);
  const pageCount = computed(() => Math.max(1, Math.ceil(items.value.length / pageSize)));
  const paged = computed(() => items.value.slice((page.value - 1) * pageSize, page.value * pageSize));
  watch(() => items.value.length, () => { page.value = 1; });
  watch(pageCount, count => { if (page.value > count) page.value = count; });
  return { page, pageCount, paged };
}
