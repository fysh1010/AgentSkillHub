<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { SkillInfo } from "../types";
import { categoryLabel, inSkillCategory, ROOT_CATEGORY, skillCategories } from "../utils/skillCategories";

const props = defineProps<{ skills: SkillInfo[]; modelValue: string; extra?: string[] }>();
const emit = defineEmits<{ "update:modelValue": [category: string]; create: [] }>();

interface CatNode {
  id: string;
  name: string;
  count: number;
  children: CatNode[];
}

interface Row {
  id: string;
  name: string;
  count: number;
  depth: number;
  visible: boolean;
  hasChildren: boolean;
  expanded: boolean;
}

const EXPANDED_KEY = "ash.categoryExpanded";

function loadExpanded(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function saveExpanded() {
  try {
    localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded.value]));
  } catch { /* 本地存储不可用时仅保留内存状态。 */ }
}

/** 分类树：从完整路径构建层级，兼容技能库中的空分类。 */
const folderTree = computed<CatNode[]>(() => {
  const ids = new Set<string>();
  for (const id of [...skillCategories(props.skills), ...(props.extra || [])]) {
    if (!id || id === ROOT_CATEGORY) continue;
    const parts = id.split("/");
    for (let depth = 1; depth <= parts.length; depth++) ids.add(parts.slice(0, depth).join("/"));
  }
  const nodes = new Map<string, CatNode>();
  for (const id of ids) {
    const parts = id.split("/");
    nodes.set(id, {
      id,
      name: categoryLabel(parts[parts.length - 1]),
      count: props.skills.filter(skill => inSkillCategory(skill.category, id)).length,
      children: [],
    });
  }
  const roots: CatNode[] = [];
  for (const node of nodes.values()) {
    const cut = node.id.lastIndexOf("/");
    if (cut === -1) {
      roots.push(node);
    } else {
      nodes.get(node.id.slice(0, cut))?.children.push(node);
    }
  }
  const sort = (list: CatNode[]) => {
    list.sort((a, b) => a.id.localeCompare(b.id, "zh", { numeric: true }));
    list.forEach(node => sort(node.children));
  };
  sort(roots);
  return roots;
});

const expanded = ref<Set<string>>(loadExpanded());

function persistExpanded() {
  expanded.value = new Set(expanded.value);
  saveExpanded();
}

/** 自动展开当前选中分类的所有祖先，保证选中项可见。 */
function revealActive(category: string) {
  if (!category || category === ROOT_CATEGORY) return;
  const parts = category.split("/");
  let changed = false;
  for (let depth = 1; depth < parts.length; depth++) {
    const parent = parts.slice(0, depth).join("/");
    if (!expanded.value.has(parent)) {
      expanded.value.add(parent);
      changed = true;
    }
  }
  if (changed) persistExpanded();
}

watch(() => props.modelValue, revealActive, { immediate: true });

const rows = computed<Row[]>(() => {
  const out: Row[] = [];
  const walk = (nodes: CatNode[], depth: number, ancestors: string[]) => {
    for (const node of nodes) {
      out.push({
        id: node.id,
        name: node.name,
        count: node.count,
        depth,
        visible: ancestors.every(parent => expanded.value.has(parent)),
        hasChildren: node.children.length > 0,
        expanded: expanded.value.has(node.id),
      });
      walk(node.children, depth + 1, [...ancestors, node.id]);
    }
  };
  walk(folderTree.value, 0, []);
  return out;
});

const folderCount = computed(() => rows.value.length);
const unclassifiedCount = computed(() => props.skills.filter(skill => skill.category === ROOT_CATEGORY).length);

function rowStyle(row: Row): Record<string, string> {
  return {
    paddingLeft: `${6 + row.depth * 14}px`,
    "--guide": `${2 + row.depth * 14}px`,
  };
}

function toggle(row: Row) {
  if (row.expanded) expanded.value.delete(row.id);
  else expanded.value.add(row.id);
  persistExpanded();
}

function select(id: string, hasChildren: boolean) {
  if (hasChildren) {
    expanded.value.add(id);
    persistExpanded();
  }
  emit("update:modelValue", id);
}

/** 收起除当前路径外的分类，长列表快速回到一屏内。 */
function collapseOthers() {
  const keep = new Set<string>();
  if (props.modelValue && props.modelValue !== ROOT_CATEGORY) {
    const parts = props.modelValue.split("/");
    for (let depth = 1; depth < parts.length; depth++) keep.add(parts.slice(0, depth).join("/"));
  }
  expanded.value = keep;
  saveExpanded();
}
</script>

<template>
  <nav class="skill-categories" aria-label="技能文件夹分类">
    <div class="category-heading">
      <span>文件夹分类</span>
      <span class="heading-actions">
        <button class="collapse-others" type="button" title="收起除当前分类外的其他文件夹" @click="collapseOthers">收起</button>
        <small>{{ folderCount }}</small>
      </span>
    </div>
    <div class="category-list">
      <div class="cat-row" :class="{ active: modelValue === '' }">
        <span class="cat-caret spacer" aria-hidden="true"></span>
        <button class="cat-main" type="button" title="全部技能" @click="select('', false)">
          <svg class="cat-folder" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" /></svg>
          <span class="cat-name">全部技能</span>
          <small>{{ skills.length }}</small>
        </button>
      </div>
      <div class="cat-row" :class="{ active: modelValue === ROOT_CATEGORY }">
        <span class="cat-caret spacer" aria-hidden="true"></span>
        <button class="cat-main" type="button" :title="ROOT_CATEGORY" @click="select(ROOT_CATEGORY, false)">
          <svg class="cat-folder" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" /></svg>
          <span class="cat-name">未分类</span>
          <small>{{ unclassifiedCount }}</small>
        </button>
      </div>
      <div
        v-for="row in rows"
        :key="row.id"
        class="cat-row"
        :class="{ active: modelValue === row.id, child: row.depth > 0, hidden: !row.visible }"
        :style="rowStyle(row)"
      >
        <button
          v-if="row.hasChildren"
          class="cat-caret"
          :class="{ open: row.expanded }"
          type="button"
          :aria-label="(row.expanded ? '收起 ' : '展开 ') + row.name"
          :aria-expanded="row.expanded"
          @click="toggle(row)"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </button>
        <span v-else class="cat-caret spacer" aria-hidden="true"></span>
        <button class="cat-main" type="button" :title="row.id" :aria-current="modelValue === row.id ? 'true' : undefined" @click="select(row.id, row.hasChildren)">
          <svg class="cat-folder" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" /></svg>
          <span class="cat-name">{{ row.name }}</span>
          <small>{{ row.count }}</small>
        </button>
      </div>
    </div>
    <button class="category-add" type="button" @click="emit('create')">＋ 新建分类</button>
    <p>目录决定主分类<br />标签补充多个用途</p>
  </nav>
</template>

<style scoped>
.skill-categories {
  position: sticky;
  top: 78px;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: calc(100vh - 104px);
  padding: 14px 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel);
  backdrop-filter: var(--glass-blur-sm);
  -webkit-backdrop-filter: var(--glass-blur-sm);
  box-shadow: var(--shadow-sm), var(--glass-highlight);
}
.category-heading { display: flex; justify-content: space-between; align-items: center; padding: 2px 8px 6px; color: var(--muted); font-size: 11px; font-weight: 600; letter-spacing: 0.06em; flex-shrink: 0; }
.heading-actions { display: flex; align-items: center; gap: 8px; }
.heading-actions small { color: var(--faint); font-weight: 500; letter-spacing: 0; }
.collapse-others { padding: 2px 6px; border: 0; border-radius: 6px; background: none; color: var(--faint); font: inherit; font-size: 10.5px; font-weight: 500; letter-spacing: 0; cursor: pointer; }
.collapse-others:hover { color: var(--accent); background: var(--accent-soft); }
.category-list { display: grid; gap: 2px; overflow-y: auto; overscroll-behavior: contain; margin: 0 -4px; padding: 1px 4px 2px; min-height: 0; }
.category-list::-webkit-scrollbar { width: 6px; }
.category-list::-webkit-scrollbar-thumb { background: var(--border); border-radius: 999px; }
.category-list::-webkit-scrollbar-thumb:hover { background: var(--faint); }
.cat-row { position: relative; display: flex; align-items: center; gap: 1px; border: 1px solid transparent; border-radius: 9px; transition: background-color 0.15s, border-color 0.15s, box-shadow 0.15s; }
.cat-row:hover { background: var(--panel-2); }
.cat-row.active { color: var(--nav-active-text); background: var(--nav-active-bg); border-color: var(--glass-rim); box-shadow: var(--shadow-sm); }
.cat-row.active::after { content: ""; position: absolute; left: 0; top: 7px; bottom: 7px; width: 3px; border-radius: 0 3px 3px 0; background: var(--accent); }
.cat-row.child::before { content: ""; position: absolute; left: var(--guide); top: 0; bottom: 0; width: 1px; background: var(--border-soft); opacity: 0.65; }
.cat-row.hidden { display: none; }
.cat-caret { flex-shrink: 0; display: grid; place-items: center; width: 18px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--faint); cursor: pointer; }
.cat-caret svg { transition: transform 0.16s ease; }
.cat-caret.open svg { transform: rotate(90deg); }
.cat-caret:not(.spacer):hover { color: var(--text); background: var(--bg-soft); }
.cat-caret.spacer { pointer-events: none; }
.cat-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; padding: 7px 7px 7px 1px; border: 0; border-radius: 8px; background: none; color: var(--muted); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.cat-row.active .cat-main { color: var(--nav-active-text); font-weight: 600; }
.cat-folder { flex-shrink: 0; opacity: 0.72; }
.cat-row.active .cat-folder { opacity: 1; color: var(--accent); }
.cat-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cat-row small { flex-shrink: 0; min-width: 22px; padding: 1px 6px; border-radius: 999px; background: var(--bg-soft); color: var(--faint); font-size: 10px; font-weight: 500; font-variant-numeric: tabular-nums; text-align: center; }
.cat-row.active small { background: var(--accent-soft); color: var(--accent); }
.category-add { flex-shrink: 0; display: flex; align-items: center; justify-content: center; width: 100%; margin-top: 2px; padding: 8px 10px; border: 1px dashed var(--border); border-radius: 9px; background: none; color: var(--faint); font: inherit; font-size: 11px; cursor: pointer; transition: border-color 0.15s, color 0.15s; }
.category-add:hover { border-color: var(--accent); color: var(--accent); }
p { flex-shrink: 0; padding: 10px 8px 0; margin-top: 2px; border-top: 1px solid var(--border-soft); font-size: 10.5px; color: var(--faint); line-height: 1.8; }
@media (max-width: 1000px) {
  .skill-categories { position: static; max-height: none; display: block; padding: 8px; }
  .category-heading, p { display: none; }
  .category-list { display: flex; flex-wrap: wrap; gap: 6px; overflow: visible; margin: 0; padding: 0; }
  .cat-row { padding-left: 0 !important; }
  .cat-row.hidden { display: flex; }
  .cat-row.child::before { display: none; }
  .cat-caret { display: none; }
  .cat-main { padding: 7px 10px; }
  .category-add { width: auto; margin-top: 8px; }
}
</style>
