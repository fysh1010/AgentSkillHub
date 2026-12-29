<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { store } from "../store";
import { categoryLabel, ROOT_CATEGORY } from "../utils/skillCategories";
import type { SkillInfo } from "../types";

/**
 * 层级分类筛选：按技能库实际目录生成 一级 → 二级 → 三级… 树，
 * 每个节点附带该分支下的技能数；父分类可选并匹配整个子树，也支持在面板内搜索分类。
 * 面板通过 Teleport 挂到 body，避免被抽屉 / 弹层的滚动容器裁切。
 */
interface CategoryNode { path: string; name: string; depth: number; count: number; children: CategoryNode[] }
interface CategoryRow { node: CategoryNode; hasChildren: boolean; expanded: boolean }

const props = withDefaults(defineProps<{
  modelValue: string;
  label?: string;
  allLabel?: string;
  disabled?: boolean;
  /** 允许当前选中值暂时不在技能树里（例如技能库刚新建的空分类），不自动清空。 */
  keepUnknown?: boolean;
}>(), { label: "按分类筛选", allLabel: "全部分类", disabled: false, keepUnknown: false });
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

function buildTree(skills: SkillInfo[]) {
  const nodes: CategoryNode[] = [];
  const index = new Map<string, CategoryNode>();
  let uncategorized = 0;
  for (const skill of skills) {
    const category = skill.category || "";
    if (!category || category === ROOT_CATEGORY) { uncategorized += 1; continue; }
    const parts = category.split("/").filter(Boolean);
    let siblings = nodes;
    let path = "";
    for (let depth = 0; depth < parts.length; depth++) {
      const part = parts[depth];
      path = path ? `${path}/${part}` : part;
      let node = index.get(path);
      if (!node) {
        node = { path, name: part.replace(/^\d+-/, ""), depth, count: 0, children: [] };
        index.set(path, node);
        siblings.push(node);
      }
      node.count += 1;
      siblings = node.children;
    }
  }
  const sortNodes = (list: CategoryNode[]) => {
    list.sort((a, b) => a.path.localeCompare(b.path, "zh", { numeric: true }));
    for (const node of list) sortNodes(node.children);
  };
  sortNodes(nodes);
  return { nodes, index, uncategorized };
}

const tree = computed(() => buildTree(store.skills));
const total = computed(() => store.skills.length);
const allPaths = computed(() => [...tree.value.index.keys()]);

const open = ref(false);
const searching = ref(false);
const query = ref("");
const expanded = ref<string[]>([]);
const rootEl = ref<HTMLElement | null>(null);
const triggerEl = ref<HTMLButtonElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const searchEl = ref<HTMLInputElement | null>(null);
const panelStyle = ref<Record<string, string>>({});
let openedAt = 0;

const selectedLabel = computed(() => {
  if (!props.modelValue) return props.allLabel;
  if (props.modelValue === ROOT_CATEGORY) return "未分类";
  return categoryLabel(props.modelValue);
});
const selectedCount = computed(() => {
  if (!props.modelValue) return total.value;
  if (props.modelValue === ROOT_CATEGORY) return tree.value.uncategorized;
  return tree.value.index.get(props.modelValue)?.count ?? 0;
});

function matches(node: CategoryNode, q: string): boolean {
  return node.path.toLowerCase().includes(q) || node.name.toLowerCase().includes(q) || categoryLabel(node.path).toLowerCase().includes(q);
}
function subtreeMatches(node: CategoryNode, q: string): boolean {
  return matches(node, q) || node.children.some(child => subtreeMatches(child, q));
}

const rows = computed<CategoryRow[]>(() => {
  const q = query.value.trim().toLowerCase();
  const out: CategoryRow[] = [];
  const walk = (list: CategoryNode[]) => {
    for (const node of list) {
      if (q) {
        if (!subtreeMatches(node, q)) continue;
        out.push({ node, hasChildren: node.children.length > 0, expanded: true });
        walk(node.children);
      } else {
        const isExpanded = expanded.value.includes(node.path);
        out.push({ node, hasChildren: node.children.length > 0, expanded: isExpanded });
        if (isExpanded) walk(node.children);
      }
    }
  };
  walk(tree.value.nodes);
  return out;
});

function positionPanel() {
  const rect = triggerEl.value?.getBoundingClientRect();
  if (!rect) return;
  const width = Math.max(220, Math.min(300, Math.max(rect.width + 60, 250), window.innerWidth - 16));
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const spaceBelow = window.innerHeight - rect.bottom - 10;
  const openUp = spaceBelow < 260 && rect.top > spaceBelow;
  panelStyle.value = openUp
    ? { left: `${Math.round(left)}px`, width: `${Math.round(width)}px`, bottom: `${Math.round(window.innerHeight - rect.top + 6)}px` }
    : { left: `${Math.round(left)}px`, width: `${Math.round(width)}px`, top: `${Math.round(rect.bottom + 6)}px` };
}

function openPanel() {
  if (props.disabled || open.value) return;
  query.value = "";
  searching.value = false;
  expanded.value = [...allPaths.value];
  open.value = true;
  openedAt = performance.now();
  positionPanel();
  void nextTick(() => searchEl.value?.focus());
}

function closePanel(restoreFocus = false) {
  if (!open.value) return;
  open.value = false;
  query.value = "";
  searching.value = false;
  if (restoreFocus) void nextTick(() => triggerEl.value?.focus());
}

function togglePanel() {
  if (props.disabled) return;
  if (open.value) closePanel(true);
  else openPanel();
}

function choose(value: string) {
  emit("update:modelValue", value);
  closePanel(true);
}

function toggleExpand(path: string) {
  expanded.value = expanded.value.includes(path) ? expanded.value.filter(item => item !== path) : [...expanded.value, path];
}

function onQueryInput() {
  searching.value = !!query.value.trim();
}

function focusRow(delta: number) {
  const options = [...(panelEl.value?.querySelectorAll<HTMLButtonElement>(".category-option") ?? [])];
  if (!options.length) return;
  const active = options.indexOf(document.activeElement as HTMLButtonElement);
  const next = active < 0 ? (delta > 0 ? 0 : options.length - 1) : (active + delta + options.length) % options.length;
  options[next].focus();
}

function onPanelKeydown(event: KeyboardEvent) {
  if (event.key === "ArrowDown") { event.preventDefault(); focusRow(1); }
  else if (event.key === "ArrowUp") { event.preventDefault(); focusRow(-1); }
}

function onSearchEnter() {
  if (query.value.trim() && rows.value.length) choose(rows.value[0].node.path);
}

function onDocPointerDown(event: PointerEvent) {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (target && (panelEl.value?.contains(target) || rootEl.value?.contains(target))) return;
  closePanel(false);
}

function onWindowKeydown(event: KeyboardEvent) {
  if (!open.value || event.key !== "Escape") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closePanel(true);
}

function onViewportChange() {
  if (open.value) closePanel(false);
}

function onAnyScroll(event: Event) {
  if (!open.value || performance.now() - openedAt < 160) return;
  const target = event.target as Node | null;
  if (target && panelEl.value?.contains(target)) return;
  closePanel(false);
}

// 技能库变化导致当前选中的分类消失时回到「全部分类」。
watch(tree, value => {
  if (props.keepUnknown) return;
  const selected = props.modelValue;
  if (!selected) return;
  if (selected === ROOT_CATEGORY) {
    if (!value.uncategorized) emit("update:modelValue", "");
    return;
  }
  if (!value.index.has(selected)) emit("update:modelValue", "");
});

watch(() => props.disabled, disabled => {
  if (disabled) closePanel(false);
});

onMounted(() => {
  document.addEventListener("pointerdown", onDocPointerDown, true);
  window.addEventListener("keydown", onWindowKeydown, true);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("scroll", onAnyScroll, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocPointerDown, true);
  window.removeEventListener("keydown", onWindowKeydown, true);
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("scroll", onAnyScroll, true);
});
</script>

<template>
  <div ref="rootEl" class="category-select">
    <button
      ref="triggerEl"
      type="button"
      class="category-trigger"
      :class="{ open }"
      :disabled="disabled"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="label"
      :title="`${label}：${selectedLabel}（${selectedCount}）`"
      @click="togglePanel"
    >
      <span class="category-trigger-label">{{ selectedLabel }}<span class="category-trigger-count">{{ selectedCount }}</span></span>
      <svg class="category-trigger-icon" :class="{ open }" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    <Teleport to="body">
      <section
        v-if="open"
        ref="panelEl"
        class="category-panel"
        :style="panelStyle"
        role="dialog"
        :aria-label="label"
        @keydown="onPanelKeydown"
      >
        <input
          ref="searchEl"
          v-model="query"
          class="input category-search"
          type="search"
          placeholder="搜索分类名称或路径"
          aria-label="搜索分类"
          autocomplete="off"
          @input="onQueryInput"
          @keydown.enter.prevent="onSearchEnter"
        />
        <div class="category-options" role="listbox" :aria-label="label">
          <template v-if="!searching">
            <div class="category-row" :class="{ active: !modelValue }">
              <span class="category-caret placeholder" aria-hidden="true"></span>
              <button type="button" class="category-option" role="option" :aria-selected="!modelValue" @click="choose('')">
                <span class="category-option-name">{{ allLabel }}</span>
                <span class="category-option-count">{{ total }}</span>
              </button>
            </div>
            <div v-if="tree.uncategorized" class="category-row" :class="{ active: modelValue === ROOT_CATEGORY }">
              <span class="category-caret placeholder" aria-hidden="true"></span>
              <button type="button" class="category-option" role="option" :aria-selected="modelValue === ROOT_CATEGORY" @click="choose(ROOT_CATEGORY)">
                <span class="category-option-name">未分类</span>
                <span class="category-option-count">{{ tree.uncategorized }}</span>
              </button>
            </div>
          </template>
          <div
            v-for="row in rows"
            :key="row.node.path"
            class="category-row"
            :class="{ active: modelValue === row.node.path, branch: row.hasChildren }"
            :data-path="row.node.path"
            :data-depth="row.node.depth"
          >
            <button
              v-if="row.hasChildren && !searching"
              type="button"
              class="category-caret"
              tabindex="-1"
              :aria-label="`${row.expanded ? '收起' : '展开'} ${row.node.name}`"
              :aria-expanded="row.expanded"
              @click.stop="toggleExpand(row.node.path)"
            >
              <svg :class="{ open: row.expanded }" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
            </button>
            <span v-else class="category-caret placeholder" aria-hidden="true"></span>
            <button
              type="button"
              class="category-option"
              role="option"
              :aria-selected="modelValue === row.node.path"
              :style="{ paddingLeft: `${4 + row.node.depth * 12}px` }"
              :title="categoryLabel(row.node.path)"
              @click="choose(row.node.path)"
            >
              <span class="category-option-name">{{ searching ? categoryLabel(row.node.path) : row.node.name }}</span>
              <span class="category-option-count">{{ row.node.count }}</span>
            </button>
          </div>
          <p v-if="searching && !rows.length" class="category-empty">没有匹配的分类</p>
        </div>
      </section>
    </Teleport>
  </div>
</template>

<style scoped>
.category-select { position: relative; min-width: 0; }
.category-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
  height: 32px;
  padding: 0 9px 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--input-bg);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  box-shadow: var(--input-shadow);
  transition: border-color .16s ease, box-shadow .16s ease, background-color .16s ease;
}
.category-trigger:hover:not(:disabled) { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.category-trigger:focus-visible, .category-trigger.open { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-ring); }
.category-trigger:disabled { opacity: .55; cursor: default; }
.category-trigger-label { display: flex; align-items: center; gap: 5px; min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-trigger-count { flex-shrink: 0; color: var(--faint); font-size: 10px; font-variant-numeric: tabular-nums; }
.category-trigger-icon { flex-shrink: 0; color: var(--muted); transition: transform .16s ease; }
.category-trigger-icon.open { transform: rotate(180deg); }

.category-panel {
  position: fixed;
  z-index: 1600;
  display: flex;
  flex-direction: column;
  max-height: min(380px, 70vh);
  padding: 7px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 12px);
  background: var(--panel-solid, var(--panel));
  color: var(--text);
  box-shadow: var(--shadow-lg, var(--shadow-modal));
  animation: category-pop .12s ease;
}
@keyframes category-pop { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: translateY(0); } }
.category-search { flex-shrink: 0; height: 30px; padding: 0 9px; margin-bottom: 5px; font-size: 12px; outline: none; }
.category-search:focus { outline: none; border-color: var(--accent); background: var(--panel); box-shadow: 0 0 0 3px var(--accent-ring); }
.category-options { display: flex; flex-direction: column; gap: 1px; min-height: 0; overflow: auto; padding: 0 1px 1px; scrollbar-width: thin; }
.category-row { display: flex; align-items: center; gap: 1px; min-height: 30px; border-radius: 6px; }
.category-row:hover { background: var(--bg-soft); }
.category-row.active { background: var(--accent-soft); color: var(--accent-deep); font-weight: 600; }
.category-caret { display: grid; place-items: center; flex: 0 0 20px; width: 20px; height: 24px; padding: 0; border: 0; border-radius: 4px; background: none; color: var(--muted); cursor: pointer; }
.category-caret:hover:not(.placeholder) { background: var(--panel-hover); color: var(--text); }
.category-caret.placeholder { pointer-events: none; }
.category-caret svg { transition: transform .15s ease; }
.category-caret svg.open { transform: rotate(90deg); }
.category-option { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex: 1; min-width: 0; height: 30px; padding: 0 7px 0 2px; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.category-option:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.category-option-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.category-option-count { flex-shrink: 0; padding: 0 5px; border-radius: 8px; background: var(--bg-soft); color: var(--faint); font-size: 10px; font-weight: 400; line-height: 1.7; font-variant-numeric: tabular-nums; }
.category-row.active .category-option-count { background: color-mix(in srgb, var(--accent) 12%, transparent); color: var(--accent-deep); }
.category-empty { margin: 0; padding: 14px 8px; color: var(--muted); font-size: 11.5px; text-align: center; }
@media (prefers-reduced-motion: reduce) { .category-panel { animation: none; } .category-trigger-icon, .category-caret svg { transition: none; } }
</style>
