<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { renderMarkdown } from "../utils/markdown";
import {
  store,
  ui,
  loadAll,
  navigate,
  deleteSkills,
  toast,
  ensureTranslate,
  skillMeta,
  updateSkillMeta,
  loadSecuritySummary,
  skillIcon,
  writeRouteHash,
} from "../store";
import {
  formatBytes,
  formatTs,
  readSkillDetail,
  scanSkillSecurity,
  createSkill,
  createSkillCategory,
  readSkillContent,
  writeSkillContent,
  relocateSkill,
  revealPath,
  restoreTrash,
} from "../api/tauri";
import type { SkillInfo, SkillDetail, SecurityReport } from "../types";
import { useEsc } from "../composables/useEsc";
import { openBulkAssign } from "../composables/useSkillAssignments";
import SkillIcon from "../components/SkillIcon.vue";
import SkillRow from "../components/SkillRow.vue";
import CategoryPicker from "../components/CategoryPicker.vue";
import CategoryFilter from "../components/CategoryFilter.vue";
import SkillAssignments from "../components/SkillAssignments.vue";
import { categoryLabel, inSkillCategory, ROOT_CATEGORY, skillCategories } from "../utils/skillCategories";
import { configuredSkillKeys } from "../utils/selectors";
import { filterSkills } from "../utils/skillFilter";
import { readStored, readStoredJson, writeStored, writeStoredJson } from "../utils/storage";

// Esc 按弹窗层级关闭：编辑 > 新建/移动 > 全文预览 > 删除确认 > 详情抽屉
useEsc(() => {
  if (editing.value) { editing.value = null; return true; }
  if (relocating.value) { relocating.value = null; return true; }
  if (newOpen.value) { if (creating.value) return false; newOpen.value = false; return true; }
  if (categoryOpen.value) { categoryOpen.value = false; return true; }
  if (detail.value) { detail.value = null; return true; }
  if (confirming.value.length) { if (deleting.value) return false; confirming.value = []; return true; }
  if (selected.value) { selected.value = null; return true; }
  return false;
});

// 搜索词不跨会话保留：重新打开时总是看到完整技能库，避免上次筛选把技能藏起来。
const keyword = ref("");
const activeCat = ref(readStored("ash.skillCategory", ""));
const filterAgent = ref("");
const onlyAssigned = ref(false);
const categoriesExpanded = ref(false);
const layoutOptions = [
  { id: "list", label: "列表", icon: "M4 5h16M4 12h16M4 19h16" },
  { id: "grid3", label: "三列", icon: "M3 4h4v16H3zM10 4h4v16h-4zM17 4h4v16h-4z" },
  { id: "grid4", label: "四列", icon: "M2 4h3v16H2zM8 4h3v16H8zM14 4h3v16h-3zM20 4h2v16h-2z" },
] as const;
type SkillLayout = typeof layoutOptions[number]["id"];
const savedLayout = readStored("ash.skillLayout", "grid3");
const layout = ref<SkillLayout>(layoutOptions.some(option => option.id === savedLayout) ? savedLayout as SkillLayout : "grid3");
watch(layout, value => writeStored("ash.skillLayout", value));
const selecting = ref(false);
const checkedKeys = ref(new Set<string>());
const currentPage = ref(1);
const PAGE_SIZE = 48;

watch(filterAgent, id => { onlyAssigned.value = !!id; });
watch(() => store.agents.map(agent => agent.agent.id), ids => {
  if (filterAgent.value && !ids.includes(filterAgent.value)) filterAgent.value = "";
});

watch(activeCat, category => writeStored("ash.skillCategory", category));

/** 顶部只展示一级目录；更深层目录在下方最多投影成二级分组。 */
function topCategory(category: string): string {
  if (!category || category === ROOT_CATEGORY) return ROOT_CATEGORY;
  return category.split("/")[0];
}

const extraCats = ref<string[]>(readStoredJson<string[]>("ash.extraCategories", []));

const topCategories = computed(() => {
  const map = new Map<string, number>();
  let uncategorized = 0;
  for (const skill of store.skills) {
    const top = topCategory(skill.category);
    if (top === ROOT_CATEGORY) { uncategorized++; continue; }
    map.set(top, (map.get(top) || 0) + 1);
  }
  return {
    items: [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], "zh", { numeric: true }))
      .map(([id, count]) => ({ id, name: categoryLabel(id), count })),
    uncategorized,
  };
});

const categories = computed(() => {
  const items = [...topCategories.value.items];
  for (const id of extraCats.value) {
    if (!items.some(item => item.id === id)) items.push({ id, name: categoryLabel(id), count: 0 });
  }
  return items.sort((a, b) => a.id.localeCompare(b.id, "zh", { numeric: true }));
});
const visibleCategories = computed(() => {
  if (categoriesExpanded.value) return categories.value;
  const items = categories.value.slice(0, 6);
  const selectedTop = activeCat.value && activeCat.value !== ROOT_CATEGORY ? topCategory(activeCat.value) : "";
  const selectedCategory = categories.value.find(item => item.id === selectedTop);
  if (selectedCategory && !items.includes(selectedCategory)) items.push(selectedCategory);
  return items;
});
const hiddenCategoryCount = computed(() => categories.value.length - visibleCategories.value.length);
function isTopActive(id: string): boolean {
  return !!activeCat.value && activeCat.value !== ROOT_CATEGORY && (activeCat.value === id || activeCat.value.startsWith(id + "/"));
}
function seedCategory(): string {
  if (!activeCat.value || activeCat.value === ROOT_CATEGORY) return "";
  return activeCat.value.split("/").slice(0, 2).join("/");
}

watch(() => [store.config?.skills_root, store.skills] as const, () => {
  if (store.loading) return;
  if (!activeCat.value || activeCat.value === ROOT_CATEGORY) return;
  const exists = skillCategories(store.skills).includes(activeCat.value) || extraCats.value.includes(activeCat.value);
  if (!exists) activeCat.value = "";
});

function rememberCategory(category: string) {
  const top = topCategory(category);
  if (!top || top === ROOT_CATEGORY || extraCats.value.includes(top) || topCategories.value.items.some(c => c.id === top)) return;
  extraCats.value = [...extraCats.value, top];
  writeStoredJson("ash.extraCategories", extraCats.value);
}


const filterAgentKeys = computed(() => new Set(store.agents.find(a => a.agent.id === filterAgent.value)?.assigned_skills || []));
const configuredKeys = computed(() => configuredSkillKeys(store.config));

const filtered = computed(() => filterSkills(store.skills, {
  keyword: keyword.value,
  category: activeCat.value,
  onlyKeys: filterAgent.value && onlyAssigned.value ? filterAgentKeys.value : undefined,
  excludeKeys: ui.skillsUnassigned ? configuredKeys.value : undefined,
}));

const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)));
const pageSkills = computed(() => filtered.value.slice((currentPage.value - 1) * PAGE_SIZE, currentPage.value * PAGE_SIZE));
const allChecked = computed(() => !!filtered.value.length && filtered.value.every(skill => checkedKeys.value.has(skill.key)));
watch([keyword, activeCat, filterAgent, onlyAssigned, () => ui.skillsUnassigned], () => {
  currentPage.value = 1;
  checkedKeys.value = new Set();
});
watch(filtered, skills => {
  currentPage.value = Math.min(currentPage.value, pageCount.value);
  const available = new Set(skills.map(skill => skill.key));
  checkedKeys.value = new Set([...checkedKeys.value].filter(key => available.has(key)));
});
function toggleChecked(key: string) {
  if (deleting.value) return;
  const next = new Set(checkedKeys.value);
  if (next.has(key)) next.delete(key); else next.add(key);
  checkedKeys.value = next;
}
function toggleAllChecked() {
  checkedKeys.value = allChecked.value ? new Set() : new Set(filtered.value.map(skill => skill.key));
}
const checkedSkills = computed(() => filtered.value.filter(skill => checkedKeys.value.has(skill.key)));
const selectionTops = computed(() => [...new Set(filtered.value.map(skill => topCategory(skill.category)))]);
function selectCategory(category: string, mode: 'all' | 'invert' | 'none', groupOnly = false) {
  if (deleting.value || store.assigning) return;
  const next = new Set(checkedKeys.value);
  for (const skill of filtered.value.filter(skill => groupOnly ? (skill.category === ROOT_CATEGORY ? ROOT_CATEGORY : skill.category.split('/').slice(0, 2).join('/')) === category : inSkillCategory(skill.category, category))) {
    if (mode === 'none' || mode === 'invert' && next.has(skill.key)) next.delete(skill.key);
    else next.add(skill.key);
  }
  checkedKeys.value = next;
}
function finishSelection() { selecting.value = false; checkedKeys.value = new Set(); }
function requestBulkDelete() { requestDelete(filtered.value.filter(skill => checkedKeys.value.has(skill.key))); }
function changePage(page: number) {
  currentPage.value = Math.max(1, Math.min(pageCount.value, page));
  void nextTick(() => document.querySelector('.result-toolbar')?.scrollIntoView({ block: 'start' }));
}

function categoryDirectory(category: string): string {
  const root = store.config?.skills_root;
  if (!root) return "";
  if (category === ROOT_CATEGORY) return root;
  const separator = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${separator}${category.split("/").join(separator)}`;
}

// 最多两层目录，组内始终直接放技能；真实 key 和详情路径保持完整。
const skillGroups = computed(() => {
  const groups = new Map<string, { category: string; top: string; name: string; path: string; skills: SkillInfo[] }>();
  for (const skill of pageSkills.value) {
    const parts = skill.category && skill.category !== ROOT_CATEGORY ? skill.category.split("/").slice(0, 2) : [];
    const category = parts.join("/") || ROOT_CATEGORY;
    if (!groups.has(category)) {
      groups.set(category, {
        category,
        top: parts[0] || ROOT_CATEGORY,
        name: parts.length > 1 ? categoryLabel(parts[1]) : parts.length ? "直属技能" : "未分类",
        path: categoryDirectory(category),
        skills: [],
      });
    }
    groups.get(category)!.skills.push(skill);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.category === ROOT_CATEGORY) return -1;
    if (b.category === ROOT_CATEGORY) return 1;
    return a.category.localeCompare(b.category, "zh", { numeric: true });
  });
});

async function openCategoryDirectory(path: string) {
  if (!path) return;
  try { await revealPath(path); }
  catch (error) { toast(String(error), "error"); }
}

async function copyCategoryDirectory(path: string) {
  if (!path) return;
  try { await navigator.clipboard.writeText(path); toast("分类路径已复制", "success"); }
  catch { toast("复制失败，请手动选择分类路径", "error"); }
}

function withinTwoCategoryLevels(category: string): boolean {
  if (category.trim().split(/[\\/]/).filter(Boolean).length <= 2) return true;
  toast("分类最多两级，例如「01-软件开发/01-编码与工程流程」，下面直接放技能。", "error");
  return false;
}

function resetFilters() {
  filterAgent.value = "";
  onlyAssigned.value = false;
  activeCat.value = "";
  keyword.value = "";
  ui.skillsUnassigned = false;
}

const activeFilters = computed(() => {
  const filters: { id: string; label: string; clear: () => void }[] = [];
  if (keyword.value.trim()) filters.push({ id: "keyword", label: `搜索：${keyword.value.trim()}`, clear: () => { keyword.value = ""; } });
  if (activeCat.value) filters.push({ id: "category", label: `分类：${categoryLabel(activeCat.value)}`, clear: () => { activeCat.value = ""; } });
  if (filterAgent.value) filters.push({ id: "agent", label: `${filterAgentName.value}${onlyAssigned.value ? " · 已部署" : " · 全部技能"}`, clear: () => { filterAgent.value = ""; } });
  if (ui.skillsUnassigned) filters.push({ id: "unassigned", label: "未分配", clear: () => { ui.skillsUnassigned = false; } });
  return filters;
});

function assignFiltered() {
  openBulkAssign(`批量分配 ${checkedSkills.value.length} 个技能`, checkedSkills.value.map(skill => skill.key));
}

// ---------- 详情抽屉 ----------
const selected = ref<SkillInfo | null>(null);
const selectedMd = ref<SkillDetail | null>(null);
const selectedMdLoading = ref(false);
const selectedMdError = ref("");
let selectedMdRequest = 0;
const selectedMdHtml = computed(() => (selectedMd.value ? renderMarkdown(selectedMd.value.content) : ""));
watch(() => store.skills, skills => {
  if (selected.value) selected.value = skills.find(s => s.key === selected.value!.key) || null;
});
watch(selected, value => {
  if (value) return;
  selectedMdRequest++;
  selectedMdLoading.value = false;
  selectedMd.value = null;
  selectedMdError.value = "";
});

async function loadSelectedMd(skill: SkillInfo) {
  const request = ++selectedMdRequest;
  selectedMdLoading.value = true;
  selectedMdError.value = "";
  try {
    const loaded = await readSkillDetail(skill.key);
    if (request === selectedMdRequest && selected.value?.key === skill.key) {
      selectedMd.value = loaded;
      selectedMdLoading.value = false;
    }
  } catch (e) {
    if (request === selectedMdRequest && selected.value?.key === skill.key) {
      selectedMd.value = null;
      selectedMdError.value = String(e);
      selectedMdLoading.value = false;
    }
  }
}

function showDesc(d: string): string {
  return ensureTranslate(d) || "（无描述）";
}
function openDetail(s: SkillInfo) {
  selected.value = s;
  ensureTranslate(s.description);
  tagInput.value = "";
  selectedMd.value = null;
  selectedMdError.value = "";
  void loadSelectedMd(s);
}

// 命令面板跳转：定位分类或直接打开技能详情（一次性参数消费后从地址栏移除）。
watch(() => ui.skillCategory, category => {
  if (!category) return;
  activeCat.value = category === ROOT_CATEGORY ? "" : category;
  keyword.value = "";
  ui.skillCategory = "";
  writeRouteHash();
}, { immediate: true });

// ---------- 收藏 / 标签 ----------
function isStarred(key: string): boolean {
  return skillMeta(key).starred;
}
const tagInput = ref("");

watch(() => ui.skillKey, key => {
  if (!key) return;
  const skill = store.skills.find(s => s.key === key);
  if (skill) openDetail(skill);
  ui.skillKey = "";
  writeRouteHash();
}, { immediate: true });

function addTag() {
  if (!selected.value || !tagInput.value.trim()) return;
  const m = skillMeta(selected.value.key);
  const t = tagInput.value.trim();
  if (!m.tags.includes(t)) updateSkillMeta(selected.value.key, m.starred, [...m.tags, t]);
  tagInput.value = "";
}
function removeTag(t: string) {
  if (!selected.value) return;
  const m = skillMeta(selected.value.key);
  updateSkillMeta(selected.value.key, m.starred, m.tags.filter((x) => x !== t));
}
function toggleStar(skill: SkillInfo) {
  const m = skillMeta(skill.key);
  updateSkillMeta(skill.key, !m.starred, m.tags);
}

// ---------- 删除 ----------
const confirming = ref<SkillInfo[]>([]);
const deleting = ref(false);
const deleteProgress = ref(0);
const deleteFailures = ref<string[]>([]);
const deleteDialog = ref<HTMLElement | null>(null);
let deleteOpener: HTMLElement | null = null;
function requestDelete(skill: SkillInfo | SkillInfo[]) {
  if (deleting.value || store.assigning) return;
  deleteOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  deleteFailures.value = [];
  confirming.value = Array.isArray(skill) ? skill : [skill];
}
watch(confirming, async value => {
  await nextTick();
  if (value.length) deleteDialog.value?.querySelector<HTMLElement>('[data-delete-cancel]')?.focus();
  else if (deleteOpener?.isConnected) deleteOpener.focus();
  else document.querySelector<HTMLInputElement>('.library-toolbar .search')?.focus();
});
function trapDeleteFocus(event: KeyboardEvent) {
  const items = [...(deleteDialog.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
  const first = items[0], last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
}
function assignedCount(key: string): number {
  return new Set([
    ...store.agents.filter(a => a.assigned_skills.includes(key)).map(a => a.agent.id),
    ...Object.entries(store.config?.agent_configs || {}).filter(([, config]) => config.enabled_skills.includes(key)).map(([id]) => id),
  ]).size;
}
function projectAssignedCount(key: string): number {
  return (store.config?.projects || []).reduce((sum, project) => sum + project.agents.filter(agent => agent.enabled_skills.includes(key)).length, 0);
}
async function restoreDeletedSkills(names: string[]) {
  if (store.assigning) { toast("其他操作正在进行，请稍后从回收站还原", "info"); return; }
  let restored = 0;
  store.assigning = true;
  try {
    for (const name of names) { await restoreTrash(name); restored++; }
    toast(`已还原 ${restored} 个技能文件；需要时可重新分配给 Agent`, "success");
  } catch (e) { toast(String(e), "error"); }
  finally { await loadAll(true); store.assigning = false; }
}
async function doDelete() {
  if (!confirming.value.length || deleting.value || store.assigning) return;
  deleting.value = true;
  deleteProgress.value = 0;
  try {
    const { results, failures } = await deleteSkills(confirming.value.map(skill => skill.key), done => { deleteProgress.value = done; });
    const deleted = new Set(results.map(result => result.skill_key));
    checkedKeys.value = new Set([...checkedKeys.value].filter(key => !deleted.has(key)));
    if (selected.value && deleted.has(selected.value.key)) selected.value = null;
    if (results.length) {
      const names = results.map(result => result.trash_name).filter(Boolean);
      toast(`已删除 ${results.length} 个技能${failures.length ? `，${failures.length} 个未完成` : ''}`, "success", names.length ? { label: "还原技能", run: () => { void restoreDeletedSkills(names); } } : undefined);
      const warnings = results.flatMap(result => result.warnings);
      if (warnings.length) toast(warnings.join("\n"), "error");
    }
    deleteFailures.value = failures.map(failure => `${failure.key}：${failure.error}`);
    const failed = new Set(failures.map(failure => failure.key));
    confirming.value = confirming.value.filter(skill => failed.has(skill.key));
    if (!failures.length) finishSelection();
  } finally {
    deleting.value = false;
  }
}

// ---------- 查看全文 ----------
const detail = ref<SkillDetail | null>(null);
const detailLoading = ref(false);
const secReport = ref<SecurityReport | null>(null);
watch(() => store.revision, async () => {
  void loadSecuritySummary();
  const key = detail.value?.key;
  if (!key || detailLoading.value) return;
  if (!store.skills.some(s => s.key === key)) { detail.value = null; return; }
  try {
    const [updated, security] = await Promise.all([readSkillDetail(key), scanSkillSecurity(key)]);
    if (detail.value?.key === key) { detail.value = updated; secReport.value = security; }
  } catch { /* 下次目录刷新时重试，保留当前只读预览。 */ }
});
watch(() => store.revision, async () => {
  const skill = selected.value;
  if (!skill || !store.skills.some(s => s.key === skill.key)) return;
  try {
    const updated = await readSkillDetail(skill.key);
    if (selected.value?.key === skill.key) selectedMd.value = updated;
  } catch { /* 保留当前只读预览，下次打开或刷新时重试。 */ }
});

async function openFull() {
  if (!selected.value || detailLoading.value) return;
  detailLoading.value = true;
  detail.value = null;
  secReport.value = null;
  try {
    const key = selected.value.key;
    const [d, s] = await Promise.all([readSkillDetail(key), scanSkillSecurity(key)]);
    detail.value = d;
    secReport.value = s;
  } catch (e) {
    toast(String(e), "error");
  } finally {
    detailLoading.value = false;
  }
}
const mdHtml = computed(() => (detail.value ? renderMarkdown(detail.value.content) : ""));

// ---------- 新建技能 ----------
const newOpen = ref(false);
const newNameInput = ref<HTMLInputElement | null>(null);
const newName = ref("");
const newCategory = ref("");
const newDesc = ref("");
const newContent = ref("");
const newPreview = ref(false);
const newHtml = computed(() => renderMarkdown(newContent.value));
const creating = ref(false);

function openNew() {
  newName.value = "";
  newCategory.value = seedCategory();
  newDesc.value = "";
  newContent.value = "";
  newPreview.value = false;
  newOpen.value = true;
  void nextTick(() => newNameInput.value?.focus());
}

// 命令面板「新建技能」一次性信号：打开弹窗后立即清掉，避免再次进入页面时重复弹出。
// 必须放在新建表单状态声明之后，immediate 首次执行时才能安全访问这些 ref。
watch(() => ui.skillCreate, create => {
  if (!create) return;
  ui.skillCreate = false;
  openNew();
}, { immediate: true });

async function doCreate() {
  if (creating.value) return;
  if (!newName.value.trim()) { toast("请填写技能名称", "error"); return; }
  if (!newContent.value.trim()) { toast("请填写技能正文", "error"); return; }
  if (!withinTwoCategoryLevels(newCategory.value)) return;
  creating.value = true;
  try {
    const key = await createSkill(newName.value, newCategory.value, newDesc.value, newContent.value);
    rememberCategory(newCategory.value.trim());
    newOpen.value = false;
    await loadAll();
    toast(`已创建技能「${key}」`, "success");
    const skill = store.skills.find(s => s.key === key);
    if (skill) openDetail(skill);
  } catch (e) {
    toast(String(e), "error");
  } finally {
    creating.value = false;
  }
}

// ---------- 新建分类 ----------
const categoryOpen = ref(false);
const categoryName = ref("");

function openCategory() {
  categoryName.value = seedCategory();
  categoryOpen.value = true;
}

async function doCreateCategory() {
  if (!categoryName.value.trim()) return;
  if (!withinTwoCategoryLevels(categoryName.value)) return;
  try {
    const category = await createSkillCategory(categoryName.value);
    rememberCategory(category);
    categoryOpen.value = false;
    activeCat.value = topCategory(category) === ROOT_CATEGORY ? "" : topCategory(category);
    toast(`已创建分类「${categoryLabel(category)}」`, "success");
  } catch (e) {
    toast(String(e), "error");
  }
}

// ---------- 编辑 ----------
const editing = ref<SkillInfo | null>(null);
const editContent = ref("");
const editLoading = ref(false);
const editSaving = ref(false);
const editPreview = ref(false);

async function openEditor(skill: SkillInfo) {
  if (editLoading.value) return;
  editing.value = skill;
  editContent.value = "";
  editPreview.value = false;
  editLoading.value = true;
  try {
    editContent.value = await readSkillContent(skill.key);
  } catch (e) {
    toast(String(e), "error");
    editing.value = null;
  } finally {
    editLoading.value = false;
  }
}
const editHtml = computed(() => renderMarkdown(editContent.value));

async function saveEditor() {
  if (!editing.value || editSaving.value) return;
  if (!editContent.value.trim()) { toast("SKILL.md 不能为空", "error"); return; }
  editSaving.value = true;
  const key = editing.value.key;
  try {
    const backup = await writeSkillContent(key, editContent.value);
    editing.value = null;
    await loadAll();
    toast(`已保存 ${key}，旧版本备份在 ${backup}`, "success");
    if (detail.value?.key === key) {
      try { detail.value = await readSkillDetail(key); } catch { /* 保留旧预览 */ }
    }
    if (selected.value?.key === key) {
      try { selectedMd.value = await readSkillDetail(key); } catch { /* 保留旧预览 */ }
    }
  } catch (e) {
    toast(String(e), "error");
  } finally {
    editSaving.value = false;
  }
}

// ---------- 重命名 / 移动 ----------
const relocating = ref<SkillInfo | null>(null);
const relocName = ref("");
const relocCategory = ref("");
const relocBusy = ref(false);

function openRelocate(skill: SkillInfo) {
  relocating.value = skill;
  // 目录名取 key 的最后一段：skill.name 是 frontmatter 里的展示名，可能与目录名不同，
  // 直接预填会在只改分类时把目录一起改名。
  relocName.value = skill.key.split("/").pop() || skill.name;
  relocCategory.value = skill.category === ROOT_CATEGORY ? "" : skill.category;
}

async function doRelocate() {
  if (!relocating.value || relocBusy.value) return;
  const originalCategory = relocating.value.category === ROOT_CATEGORY ? "" : relocating.value.category;
  if (relocCategory.value.trim() !== originalCategory && !withinTwoCategoryLevels(relocCategory.value)) return;
  const key = relocating.value.key;
  // 只在用户确实改了目录名时才传 new_name，避免展示名与目录名不一致时被误改名。
  const originalName = key.split("/").pop() || "";
  const typedName = relocName.value.trim();
  const newName = typedName && typedName !== originalName ? typedName : null;
  relocBusy.value = true;
  try {
    const r = await relocateSkill(key, newName, relocCategory.value.trim());
    rememberCategory(relocCategory.value.trim());
    relocating.value = null;
    selected.value = null;
    if (detail.value?.key === key) detail.value = null;
    await loadAll();
    const notes = [`已移动为「${r.key}」`];
    if (r.updated_agents) notes.push(`同步 ${r.updated_agents} 个 Agent 配置`);
    if (r.updated_projects) notes.push(`同步 ${r.updated_projects} 个项目配置`);
    if (r.removed_links) notes.push(`清理 ${r.removed_links} 个旧链接，请重新部署`);
    toast(notes.join("，"), r.warnings?.length ? "info" : "success");
    if (r.warnings?.length) toast(`项目清理告警：${r.warnings.join("；")}`, "error");
    if (r.key !== key) {
      const skill = store.skills.find(s => s.key === r.key);
      if (skill) openDetail(skill);
    }
  } catch (e) {
    toast(String(e), "error");
  } finally {
    relocBusy.value = false;
  }
}

// ---------- 其它 ----------
function openInstall() { navigate("install"); }
const libraryName = computed(() => store.config?.skills_root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "未设置目录");
async function openLibrary() {
  if (!store.config?.skills_root) { ui.librarySettingsOpen = true; return; }
  try { await revealPath(store.config.skills_root); }
  catch (e) { toast(String(e), "error"); }
}
const categoryOptions = computed(() => {
  const options = new Set(extraCats.value);
  for (const skill of store.skills) {
    if (!skill.category || skill.category === ROOT_CATEGORY) continue;
    const parts = skill.category.split("/").slice(0, 2);
    for (let depth = 1; depth <= parts.length; depth++) options.add(parts.slice(0, depth).join("/"));
  }
  return [...options].sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
});
const filterAgentName = computed(() => store.agents.find(a => a.agent.id === filterAgent.value)?.agent.name || "Agent");
const libraryMenu = ref<HTMLDetailsElement | null>(null);
const libraryMenuOpen = ref(false);
function collapseLibraryMenu(focus = false) {
  if (libraryMenu.value) libraryMenu.value.open = false;
  libraryMenuOpen.value = false;
  if (focus) libraryMenu.value?.querySelector<HTMLElement>('summary')?.focus();
}
function closeLibraryMenu(event: PointerEvent) {
  if (libraryMenu.value && !libraryMenu.value.contains(event.target as Node)) collapseLibraryMenu();
}
function handleLibraryMenuKey(event: KeyboardEvent) {
  if (event.key === "Escape" && libraryMenu.value?.open) {
    event.preventDefault(); event.stopPropagation(); collapseLibraryMenu(true); return;
  }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  const menu = libraryMenu.value;
  if (!menu) return;
  const wasOpen = menu.open;
  menu.open = true;
  libraryMenuOpen.value = true;
  const items = [...menu.querySelectorAll<HTMLButtonElement>('.library-menu-items button:not(:disabled)')];
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
    : event.key === "ArrowUp" ? index < 0 || !wasOpen ? items.length - 1 : (index - 1 + items.length) % items.length
      : index < 0 || !wasOpen ? 0 : (index + 1) % items.length;
  items[next]?.focus();
}
function handleLibraryMenuFocus(event: FocusEvent) {
  if (!libraryMenu.value?.contains(event.relatedTarget as Node | null)) collapseLibraryMenu();
}
onMounted(() => document.addEventListener('pointerdown', closeLibraryMenu));
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeLibraryMenu));
function runLibraryAction(action: () => void) {
  collapseLibraryMenu(true);
  action();
}
</script>

<template>
  <div class="skills-page">
    <div class="skills-head">
    <header class="page-head">
      <div class="page-heading">
        <div class="title-line"><h1>技能库</h1><span class="total-count">{{ store.skills.length }}</span></div>
        <div class="library-meta">
          <span>中央仓库</span>
          <button class="library-location" type="button" :title="store.config?.skills_root || '设置中央仓库目录'" @click="openLibrary">{{ libraryName }} <span aria-hidden="true">↗</span></button>
        </div>
      </div>
      <div class="head-actions">
        <details ref="libraryMenu" class="library-menu" @toggle="libraryMenuOpen = !!libraryMenu?.open" @keydown="handleLibraryMenuKey" @focusout="handleLibraryMenuFocus">
          <summary class="btn" aria-label="更多技能操作" aria-controls="library-actions" :aria-expanded="libraryMenuOpen">更多<svg class="library-menu-chevron" :class="{ expanded: libraryMenuOpen }" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></summary>
          <div id="library-actions" class="library-menu-items" aria-label="技能库操作">
            <span class="library-menu-heading">技能管理</span>
            <button type="button" @click="runLibraryAction(openNew)"><span class="library-menu-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 12v6M9 15h6" /></svg></span><span class="library-menu-copy"><b>新建技能</b><small>编写 Markdown 技能正文</small></span></button>
            <button type="button" @click="runLibraryAction(openCategory)"><span class="library-menu-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zM12 10v6M9 13h6" /></svg></span><span class="library-menu-copy"><b>新建分类</b><small>添加一级或二级目录</small></span></button>
          </div>
        </details>
        <button class="btn primary" type="button" @click="openInstall">安装技能</button>
      </div>
    </header>

    <template v-if="store.skills.length">
      <div class="library-toolbar" role="search" aria-label="搜索和筛选技能">
        <label class="search-field">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></svg>
          <input v-model="keyword" class="input search" aria-label="搜索技能" placeholder="搜索名称、描述或分类" />
          <button v-if="keyword" class="search-clear" type="button" aria-label="清除搜索" @click="keyword = ''">×</button>
        </label>
        <select v-model="filterAgent" class="input agent-filter" aria-label="按 Agent 筛选">
          <option value="">全部 Agent</option>
          <option v-for="agent in store.agents" :key="agent.agent.id" :value="agent.agent.id">{{ agent.agent.name }}</option>
        </select>
        <button v-if="filterAgent" class="btn" :class="{ active: onlyAssigned }" :aria-pressed="onlyAssigned" @click="onlyAssigned = !onlyAssigned">只看已部署</button>
        <button class="btn" :class="{ active: ui.skillsUnassigned }" type="button" :aria-pressed="ui.skillsUnassigned" title="未在任何全局或项目 Agent 配置中启用的技能" @click="ui.skillsUnassigned = !ui.skillsUnassigned">未分配</button>
      </div>

      <div class="category-chips" role="group" aria-label="按分类筛选">
        <span class="category-label">分类</span>
        <CategoryFilter v-model="activeCat" class="library-category-filter" label="按分类筛选" keep-unknown />
        <button type="button" :aria-pressed="!activeCat" :class="{ on: !activeCat }" @click="activeCat = ''">全部<span>{{ store.skills.length }}</span></button>
        <button v-for="cat in visibleCategories" :key="cat.id" type="button" :aria-pressed="activeCat === cat.id" :class="{ on: activeCat === cat.id, ancestor: isTopActive(cat.id) && activeCat !== cat.id }" @click="activeCat = cat.id">{{ cat.name }}<span>{{ cat.count }}</span></button>
        <button v-if="topCategories.uncategorized" type="button" :aria-pressed="activeCat === ROOT_CATEGORY" :class="{ on: activeCat === ROOT_CATEGORY }" @click="activeCat = ROOT_CATEGORY">未分类<span>{{ topCategories.uncategorized }}</span></button>
        <button v-if="hiddenCategoryCount || categoriesExpanded" class="category-more" type="button" :aria-expanded="categoriesExpanded" @click="categoriesExpanded = !categoriesExpanded">{{ categoriesExpanded ? '收起' : `更多 ${hiddenCategoryCount}` }} <span aria-hidden="true">{{ categoriesExpanded ? '−' : '+' }}</span></button>
      </div>
    </template>
    </div>

    <div v-if="!store.skills.length" class="empty-guide">
      <div class="guide-card">
        <b>中央仓库还没有技能</b>
        <p>先设置中央仓库目录，安装或创建技能后会显示在这里。</p>
      </div>
      <button class="guide-card" @click="ui.librarySettingsOpen = true"><b>设置中央仓库</b><span>默认 C:\Users\&lt;用户&gt;\.agents\skills</span></button>
      <button class="guide-card" @click="openInstall"><b>安装技能</b><span>腾讯 SkillHub / ClawHub / GitHub 多来源</span></button>
      <button class="guide-card" @click="openNew"><b>新建技能</b><span>在中央仓库创建目录与 SKILL.md</span></button>
    </div>

    <template v-else>
      <div v-if="activeFilters.length" class="active-filters" aria-label="当前筛选条件">
        <span class="active-filter-label">当前筛选</span>
        <button v-for="filter in activeFilters" :key="filter.id" type="button" class="active-filter" :title="`移除${filter.label}`" @click="filter.clear()"><span>{{ filter.label }}</span><span aria-hidden="true">×</span></button>
        <button class="link-btn clear-filters" type="button" @click="resetFilters">清除全部</button>
      </div>

      <div v-if="filterAgent" class="agent-banner">
        <span>{{ onlyAssigned ? '正在查看' : '正在为' }} <b>{{ filterAgentName }}</b>{{ onlyAssigned ? ' 已部署的技能' : ' 选择技能，点击右侧开关即可分配' }}</span>
        <button v-if="onlyAssigned" class="btn" type="button" @click="onlyAssigned = false">＋ 添加技能</button>
      </div>

      <div class="skill-list">
      <div class="result-toolbar list-head">
        <div class="result-line"><span>技能 / 描述</span><b>{{ filtered.length }}</b><small v-if="filtered.length !== store.skills.length">/ 共 {{ store.skills.length }} 个</small></div>
        <div class="result-actions">
          <div class="layout-switch" role="group" aria-label="技能布局">
            <button v-for="option in layoutOptions" :key="option.id" type="button" :title="`${option.label}布局`" :aria-label="`${option.label}布局`" :aria-pressed="layout === option.id" :class="{ active: layout === option.id }" @click="layout = option.id"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="option.icon" /></svg><span>{{ option.label }}</span></button>
          </div>
          <button class="btn" type="button" :class="{ active: selecting }" :aria-pressed="selecting" :disabled="deleting" @click="selecting ? finishSelection() : selecting = true">{{ selecting ? '完成选择' : '批量选择' }}</button>
        </div>
      </div>

      <div v-if="selecting" class="selection-bar" role="region" aria-label="批量管理技能">
        <label class="select-all"><input type="checkbox" :checked="allChecked" :indeterminate="checkedKeys.size > 0 && !allChecked" :disabled="deleting" @change="toggleAllChecked" /><span>全选当前筛选结果</span></label>
        <span class="selection-count" role="status">已选 {{ checkedKeys.size }} / {{ filtered.length }} 个</span>
        <button class="btn" type="button" :disabled="deleting || store.assigning" @click="selectCategory('', 'invert')">反选当前筛选结果</button>
        <div v-if="checkedKeys.size" class="selected-actions"><button class="btn" type="button" :disabled="store.assigning || deleting" @click="assignFiltered">批量分配<span class="action-count">{{ checkedKeys.size }}</span></button></div>
        <button class="btn danger" type="button" :disabled="!checkedKeys.size || deleting || store.assigning" @click="requestBulkDelete">删除所选 {{ checkedKeys.size || '' }}</button>
      </div>
      <div v-if="selecting" class="category-selection-controls" aria-label="一级目录批量选择"><span v-for="top in selectionTops" :key="top"><b>{{ categoryLabel(top) }}</b><button type="button" :aria-label="`全选一级目录 ${categoryLabel(top)}`" @click="selectCategory(top, 'all')">全选</button><button type="button" :aria-label="`反选一级目录 ${categoryLabel(top)}`" @click="selectCategory(top, 'invert')">反选</button></span></div>

        <div class="skill-groups" :data-layout="layout">
          <section v-for="group in skillGroups" :key="group.category" class="card skill-group" :data-category="group.category" :aria-label="`${categoryLabel(group.category)} 下的技能`">
            <header class="skill-group-head">
              <div class="group-heading">
                <span class="group-folder" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5h6l2 2h10v13H3V7Z" /></svg></span>
                <span v-if="!activeCat && group.top !== ROOT_CATEGORY" class="group-top">{{ categoryLabel(group.top) }}</span>
                <h2>{{ group.name }}</h2>
                <span class="group-count">{{ group.skills.length }} 个技能{{ pageCount > 1 ? ' · 本页' : '' }}</span>
                <div v-if="selecting" class="group-selection"><button type="button" :aria-label="`全选目录 ${categoryLabel(group.category)}`" @click="selectCategory(group.category, 'all', true)">全选</button><button type="button" :aria-label="`反选目录 ${categoryLabel(group.category)}`" @click="selectCategory(group.category, 'invert', true)">反选</button></div>
              </div>
              <div v-if="group.path" class="group-directory">
                <div class="group-path"><span>目录</span><code :title="group.path">{{ group.path }}</code></div>
                <div class="group-actions"><button class="btn" type="button" :aria-label="`复制 ${categoryLabel(group.category)} 目录`" @click="copyCategoryDirectory(group.path)">复制路径</button><button class="btn" type="button" :aria-label="`打开 ${categoryLabel(group.category)} 目录`" @click="openCategoryDirectory(group.path)">打开目录 <span aria-hidden="true">↗</span></button></div>
              </div>
            </header>
            <div class="skill-group-rows" :class="{ 'skill-grid': layout !== 'list' }" :style="{ '--skill-columns': layout === 'grid4' ? 4 : 3 }">
              <SkillRow v-for="s in group.skills" :key="s.key" :skill="s" scope="global" :filter-agent="filterAgent" :card="layout !== 'list'" :selectable="selecting" :checked="checkedKeys.has(s.key)" @check="toggleChecked(s.key)" @detail="openDetail" @remove="requestDelete" />
            </div>
          </section>
        </div>
        <nav v-if="pageCount > 1" class="skill-pagination" aria-label="技能分页">
          <span>第 {{ (currentPage - 1) * PAGE_SIZE + 1 }}–{{ Math.min(currentPage * PAGE_SIZE, filtered.length) }} 项，共 {{ filtered.length }} 个</span>
          <button class="btn" type="button" :disabled="currentPage <= 1" @click="changePage(currentPage - 1)">上一页</button>
          <span aria-live="polite">{{ currentPage }} / {{ pageCount }}</span>
          <button class="btn" type="button" :disabled="currentPage >= pageCount" @click="changePage(currentPage + 1)">下一页</button>
        </nav>
      </div>
      <p v-if="!filtered.length" class="empty-hint">没有匹配的技能。<button class="link-btn" @click="resetFilters">清除全部筛选</button></p>
    </template>

    <!-- 详情抽屉 -->
    <Transition name="drawer">
      <div v-if="selected" class="drawer-mask" @click.self="selected = null">
        <aside class="drawer" role="dialog" aria-modal="true" aria-label="技能详情">
          <header class="drawer-head">
            <SkillIcon :name="selected.name" :identity="selected.key" :description="selected.description" :src="skillIcon(selected.path)" />
            <div class="drawer-title">
              <b>{{ selected.name }}</b>
              <code>{{ selected.key }}</code>
            </div>
            <button class="icon-btn" type="button" :title="isStarred(selected.key) ? '取消收藏' : '收藏'" :aria-pressed="isStarred(selected.key)" @click="toggleStar(selected)">{{ isStarred(selected.key) ? "★" : "☆" }}</button>
            <button class="btn ghost" aria-label="关闭" @click="selected = null">✕</button>
          </header>
          <div class="drawer-body">
            <div class="detail-row"><span class="lbl">描述</span><span>{{ showDesc(selected.description) }}</span></div>
            <div class="detail-row"><span class="lbl">分类</span><span>{{ selected.category === ROOT_CATEGORY ? "未分类" : categoryLabel(selected.category) }}</span></div>
            <div class="detail-row"><span class="lbl">路径</span><code class="path">{{ selected.path }}</code></div>
            <div class="detail-row"><span class="lbl">大小 / 修改</span><span>{{ formatBytes(selected.size_bytes) }} · {{ formatTs(selected.modified_ts) }}</span></div>
            <div class="detail-row"><span class="lbl">健康</span><span :style="{ color: selected.healthy ? 'var(--green)' : 'var(--red)' }">{{ selected.healthy ? "SKILL.md 合法" : "SKILL.md 缺失或 frontmatter 不合法" }}</span></div>
            <div class="detail-row" v-if="selected.version"><span class="lbl">版本</span><span>{{ selected.version }}</span></div>
            <div class="detail-row">
              <span class="lbl">标签</span>
              <span class="tag-editor">
                <span v-for="t in skillMeta(selected.key).tags" :key="t" class="tag-chip">{{ t }}<button class="tag-del" @click="removeTag(t)">✕</button></span>
                <input v-model="tagInput" class="tag-input" placeholder="加标签，回车确认" @keyup.enter="addTag()" />
              </span>
            </div>

            <section class="skill-doc">
              <h3 class="section-title">技能说明</h3>
              <p v-if="selectedMdLoading" class="skill-doc-state">正在读取 SKILL.md…</p>
              <p v-else-if="selectedMdError" class="skill-doc-state error">读取失败：{{ selectedMdError }} <button class="link-btn" type="button" @click="loadSelectedMd(selected)">重试</button></p>
              <div v-else-if="selectedMdHtml" class="md-view skill-doc-content" v-html="selectedMdHtml"></div>
              <p v-else class="skill-doc-state">SKILL.md 正文为空。</p>
            </section>

            <h3 class="section-title">部署到 Agent · 点击图标启停</h3>
            <div v-if="!store.agents.length" class="empty-hint">请先在 Agents 页开启本机工具。</div>
            <SkillAssignments :skill-key="selected.key" />
          </div>
          <footer class="drawer-foot">
            <button class="btn" :disabled="detailLoading" @click="openFull()">{{ detailLoading ? "读取中…" : "查看全文" }}</button>
            <button class="btn" @click="openEditor(selected)">编辑</button>
            <button class="btn" @click="openRelocate(selected)">重命名 / 移动</button>
            <button class="btn danger" :disabled="store.assigning" @click="requestDelete(selected)">删除</button>
          </footer>
        </aside>
      </div>
    </Transition>

    <!-- 新建技能 -->
    <div v-if="newOpen" class="modal-mask" @click.self="!creating && (newOpen = false)">
      <div class="modal create-skill-modal" role="dialog" aria-modal="true" aria-label="新建技能">
        <div class="modal-head">
          <b>新建技能</b>
          <button class="btn ghost" :disabled="creating" aria-label="关闭" @click="newOpen = false">✕</button>
        </div>
        <div class="modal-body">
          <label class="field"><span>技能名称</span><input ref="newNameInput" v-model="newName" class="input" aria-label="新技能名称" placeholder="例如：frontend-design" :disabled="creating" /></label>
          <div class="field"><span>分类（最多两级）</span><CategoryPicker v-model="newCategory" :categories="categoryOptions" :disabled="creating" label="新技能分类" /></div>
          <label class="field"><span>一句话描述</span><input v-model="newDesc" class="input" aria-label="新技能描述" placeholder="说明这个技能何时使用" :disabled="creating" /></label>
          <div class="create-content-heading"><label for="new-skill-content">技能正文 <small>Markdown</small></label><button class="btn" type="button" :aria-pressed="newPreview" @click="newPreview = !newPreview">{{ newPreview ? '继续编辑' : '预览正文' }}</button></div>
          <div v-if="newPreview" class="md-view create-preview" v-html="newHtml || '<p>填写正文后可在这里预览。</p>'"></div>
          <textarea v-else id="new-skill-content" v-model="newContent" class="input create-content" aria-label="新技能正文" :disabled="creating" placeholder="写下这个技能的使用场景、执行步骤和要求，支持 Markdown。" spellcheck="false"></textarea>
          <p class="field-hint">名称和描述会自动生成元数据，正文将原样保存到 SKILL.md。</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="creating" @click="newOpen = false">取消</button>
          <button class="btn primary" :disabled="creating || !newName.trim() || !newContent.trim()" @click="doCreate()">{{ creating ? "创建中…" : "创建" }}</button>
        </div>
      </div>
    </div>

    <!-- 新建分类 -->
    <div v-if="categoryOpen" class="modal-mask" @click.self="categoryOpen = false">
      <div class="modal" style="max-width: 480px">
        <div class="modal-head">
          <b>新建分类</b>
          <button class="btn ghost" aria-label="关闭" @click="categoryOpen = false">✕</button>
        </div>
        <div class="modal-body">
          <label class="field"><span>分类名称（最多两级）</span><input v-model="categoryName" class="input" placeholder="例如：01-软件开发/01-编码与工程流程" @keyup.enter="doCreateCategory()" /></label>
          <p class="field-hint">用 / 分隔一级和二级目录，分类下直接放技能。</p>
        </div>
        <div class="modal-foot">
          <button class="btn" @click="categoryOpen = false">取消</button>
          <button class="btn primary" @click="doCreateCategory()">创建</button>
        </div>
      </div>
    </div>

    <!-- 编辑 -->
    <div v-if="editing" class="modal-mask" @click.self="!editSaving && (editing = null)">
      <div class="modal editor-modal">
        <div class="modal-head">
          <span class="detail-head-txt">
            <b>编辑 SKILL.md</b>
            <code class="detail-key">{{ editing.key }}</code>
          </span>
          <div class="editor-head-actions">
            <button class="btn ghost" :class="{ active: !editPreview }" @click="editPreview = false">编辑</button>
            <button class="btn ghost" :class="{ active: editPreview }" @click="editPreview = true">预览</button>
            <button class="btn ghost" :disabled="editSaving" aria-label="关闭" @click="editing = null">✕</button>
          </div>
        </div>
        <div class="modal-body editor-body">
          <div v-if="editLoading" class="empty" style="padding:40px">读取中…</div>
          <textarea v-else-if="!editPreview" v-model="editContent" class="skill-editor" spellcheck="false" aria-label="SKILL.md 正文"></textarea>
          <div v-else class="md-view editor-preview" v-html="editHtml"></div>
        </div>
        <div class="modal-foot">
          <span class="editor-note">保存前会把旧版本备份到 _archive/skill-edits</span>
          <button class="btn" :disabled="editSaving" @click="editing = null">取消</button>
          <button class="btn primary" :disabled="editSaving || editLoading" @click="saveEditor()">{{ editSaving ? "保存中…" : "保存" }}</button>
        </div>
      </div>
    </div>

    <!-- 重命名 / 移动 -->
    <div v-if="relocating" class="modal-mask" @click.self="!relocBusy && (relocating = null)">
      <div class="modal" style="max-width: 520px">
        <div class="modal-head">
          <b>重命名 / 移动技能</b>
          <button class="btn ghost" :disabled="relocBusy" aria-label="关闭" @click="relocating = null">✕</button>
        </div>
        <div class="modal-body">
          <label class="field"><span>目录名（展示名取自 SKILL.md，不会随此处修改）</span><input v-model="relocName" class="input" @keyup.enter="doRelocate()" /></label>
          <div class="field"><span>分类（最多两级）</span><CategoryPicker v-model="relocCategory" :categories="categoryOptions" :disabled="relocBusy" label="移动技能分类" /></div>
          <p class="field-hint">会同步更新 Agent 与项目分配，并清理本工具创建的旧链接；已部署的 Agent 需要重新部署。</p>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="relocBusy" @click="relocating = null">取消</button>
          <button class="btn primary" :disabled="relocBusy" @click="doRelocate()">{{ relocBusy ? "移动中…" : "保存" }}</button>
        </div>
      </div>
    </div>

    <!-- 删除确认 -->
    <div v-if="confirming.length" class="modal-mask" @click.self="deleting ? undefined : (confirming = [])">
      <div ref="deleteDialog" class="modal delete-skill-modal" style="max-width: 540px" role="dialog" aria-modal="true" aria-labelledby="delete-skill-title" @keydown.tab="trapDeleteFocus">
        <div class="modal-head">
          <b id="delete-skill-title" style="font-size: 15px">{{ confirming.length > 1 ? '批量删除技能' : '删除技能' }}</b>
          <button class="btn ghost" aria-label="关闭删除确认" :disabled="deleting" @click="confirming = []">✕</button>
        </div>
        <div class="modal-body">
          <p class="del-title">{{ confirming.length === 1 ? `即将删除「${confirming[0].name}」` : `即将删除 ${confirming.length} 个技能` }}，请核对以下目录：</p>
          <ul class="delete-targets"><li v-for="skill in confirming" :key="skill.key"><b>{{ skill.name }}</b><code class="path">{{ skill.path }}</code><small>{{ assignedCount(skill.key) }} 个全局 Agent · {{ projectAssignedCount(skill.key) }} 项项目分配</small></li></ul>
          <ul class="del-list">
            <li>清理所选技能的托管链接与副本，并取消关联的全局和项目分配</li>
            <li>技能移入应用内回收站，删除后可点击「还原技能」；若当前条目是链接，仅移除链接</li>
          </ul>
          <p v-if="deleting" role="status">正在处理 {{ deleteProgress }} / {{ confirming.length }}…</p>
          <div v-if="deleteFailures.length" class="delete-failures" role="alert"><b>以下技能未完成，可核查后重试：</b><p v-for="failure in deleteFailures" :key="failure">{{ failure }}</p></div>
        </div>
        <div class="modal-foot">
          <button class="btn danger" :disabled="deleting" @click="doDelete()">{{ deleting ? "正在删除…" : "确认删除" }}</button>
          <button class="btn" data-delete-cancel :disabled="deleting" @click="confirming = []">取消</button>
        </div>
      </div>
    </div>

    <!-- 全文预览 -->
    <div v-if="detail" class="modal-mask" @click.self="detail = null">
      <div class="modal" style="max-width: 820px">
        <div class="modal-head">
          <b>{{ detail.key }}</b>
          <button class="btn ghost" @click="detail = null">✕</button>
        </div>
        <div class="modal-body full-body">
          <div v-if="detail.risks.length" class="risk-box">
            <b>⚠ 安全提示（{{ detail.risks.length }}）</b>
            <ul><li v-for="r in detail.risks" :key="r">{{ r }}</li></ul>
          </div>
          <div v-if="secReport && secReport.level !== 'none'" class="risk-box">
            <b>内容安全扫描（{{ secReport.findings.length }} 条命中）</b>
            <div style="margin-top: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
              <span class="badge" :class="{ red: secReport.level === 'high', amber: secReport.level === 'medium', blue: secReport.level === 'low' }">
                {{ secReport.level === 'high' ? '高风险' : secReport.level === 'medium' ? '中风险' : '低风险' }}
              </span>
              <span style="font-size: 12px; color: var(--muted)">扫描 {{ secReport.scanned_files }} 个文件</span>
            </div>
            <div v-for="f in secReport.findings.slice(0, 30)" :key="f.file + f.line" class="finding-row">
              <code>{{ f.file }}{{ f.line > 0 ? ':' + f.line : '' }}</code>
              <span class="badge" :class="{ red: f.level === 'high', amber: f.level === 'medium', blue: f.level === 'low' }" style="margin-left: 6px; font-size: 10px">{{ f.category }}</span>
              <span style="margin-left: 6px; color: var(--muted)">{{ f.pattern }}</span>
            </div>
          </div>
          <div class="md-view" v-html="mdHtml"></div>
          <h3 class="files-title">文件清单（{{ detail.files.length }}）</h3>
          <div class="files-list">
            <div v-for="f in detail.files" :key="f.name" class="file-row" :class="{ risky: f.risky }">
              <span class="file-name">{{ f.is_dir ? "📁" : "📄" }} {{ f.name }}</span>
              <span class="file-size">{{ f.is_dir ? "目录" : formatBytes(f.size_bytes) }}</span>
            </div>
          </div>
        </div>
        <div class="modal-foot"><button class="btn" @click="detail = null">关闭</button></div>
      </div>
    </div>

  </div>
</template>

<style scoped>
.selected-actions { display: flex; flex-wrap: wrap; gap: 7px; margin-left: auto; }
.category-selection-controls { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
.category-selection-controls > span { display: flex; gap: 10px; align-items: center; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); font-size: 11px; }
.category-selection-controls b { font-weight: 500; color: var(--muted); }
.group-selection { display: flex; gap: 10px; margin-left: auto; }
.category-selection-controls button, .group-selection button { padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; cursor: pointer; }
.agent-banner { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:7px 10px; margin:8px 0; border-left:2px solid var(--accent); background:var(--accent-soft); color:var(--muted); font-size:11.5px; }
.agent-banner b { color:var(--text); font-weight:600; }
.agent-banner .btn { padding:3px 8px; font-size:11px; }
.skills-page { width: 100%; min-width: 0; }
.skills-head { position: sticky; top: calc(var(--main-pad-top, 18px) * -1); z-index: 6; margin: calc(var(--main-pad-top, 18px) * -1) calc(var(--main-pad-x, 22px) * -1) 0; padding: var(--main-pad-top, 18px) var(--main-pad-x, 22px) 0; background: var(--bg); }
.page-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.page-heading { min-width: 0; }
.title-line { display: flex; align-items: center; gap: 9px; }
h1 { font-size: 21px; font-weight: 650; line-height: 1.3; letter-spacing: -0.4px; }
.total-count { padding: 1px 7px; border: 1px solid var(--border-soft); border-radius: 6px; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.library-meta { display: flex; align-items: center; gap: 8px; margin-top: 5px; color: var(--faint); font-size: 11px; }
.library-location { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0; border: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; }
.library-location:hover { color: var(--accent); }
.library-location > span { margin-left: 3px; color: var(--faint); }
.head-actions { display: flex; gap: 7px; flex-shrink: 0; }
.library-menu { position: relative; }
.library-menu summary { gap: 8px; list-style: none; cursor: pointer; }
.library-menu summary::-webkit-details-marker { display: none; }
.library-menu > summary::before { display: none; }
.library-menu[open] > summary { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); background: var(--accent-soft); }
.library-menu-chevron { flex-shrink: 0; color: var(--muted); transition: transform .16s ease; }
.library-menu-chevron.expanded { transform: rotate(180deg); }
.library-menu-items { position: absolute; top: calc(100% + 8px); right: 0; z-index: 12; display: grid; width: 248px; max-width: calc(100vw - 36px); padding: 6px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel-solid); box-shadow: var(--shadow-lg), var(--glass-highlight); animation: library-menu-in .14s ease-out; }
.library-menu-heading { padding: 5px 9px 7px; color: var(--faint); font-size: 10.5px; }
.library-menu-items button { display: flex; align-items: center; gap: 10px; padding: 10px 9px; border: 0; border-radius: 7px; background: none; color: var(--text); font: inherit; font-size: 12px; text-align: left; cursor: pointer; transition: background-color .12s; }
.library-menu-items button:hover, .library-menu-items button:focus-visible { background: var(--accent-soft); }
.library-menu-icon { display: grid; place-items: center; width: 31px; height: 31px; flex-shrink: 0; border: 1px solid var(--border-soft); border-radius: 7px; color: var(--accent); background: var(--panel); }
.library-menu-copy { display: grid; gap: 3px; min-width: 0; }
.library-menu-copy b { font-size: 12px; font-weight: 600; }
.library-menu-copy small { color: var(--muted); font-size: 10.5px; }
@keyframes library-menu-in { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
@media (prefers-reduced-motion: reduce) { .library-menu-items { animation: none; } .library-menu-chevron { transition: none; } }
.skills-page .btn { border-radius: 6px; box-shadow: none; }
.create-skill-modal { max-width: 760px; }
.create-skill-modal .modal-head, .create-skill-modal .modal-foot { flex-shrink: 0; }
.create-content-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 14px 0 8px; font-size: 12px; }
.create-content-heading small { margin-left: 8px; color: var(--muted); font-size: 11px; }
.create-content { min-height: 200px; height: 28vh; resize: vertical; line-height: 1.7; font-family: var(--font-mono); }
.create-preview { min-height: 200px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--input-bg); overflow-wrap: anywhere; }

.library-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
.search-field { display: flex; align-items: center; flex: 1; gap: 8px; min-width: 220px; min-height: 34px; padding: 0 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg); color: var(--faint); }
.search-field:focus-within { border-color: var(--accent); outline: 2px solid var(--accent-ring); outline-offset: 0; }
.search-field .search { flex: 1; min-width: 0; padding: 7px 0; border: 0; background: none; box-shadow: none; outline: none; }
.search-clear { display: grid; place-items: center; width: 20px; height: 20px; border: 0; border-radius: 4px; background: none; color: var(--faint); font-size: 17px; cursor: pointer; }
.search-clear:hover { background: var(--bg-soft); color: var(--text); }
.agent-filter { width: 150px; border-radius: 6px; }
.btn.active { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }

.category-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 8px 0 10px; border-bottom: 1px solid var(--border-soft); }
.category-label { margin-right: 5px; color: var(--faint); font-size: 11px; }
.library-category-filter { flex: 0 0 auto; width: 172px; margin-right: 4px; }
.library-category-filter :deep(.category-trigger) { height: 28px; padding: 0 7px 0 9px; border-radius: 6px; font-size: 11.5px; }
.category-chips button { display: inline-flex; align-items: center; gap: 5px; max-width: 230px; padding: 4px 8px; border: 1px solid transparent; border-radius: 5px; background: none; color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; overflow-wrap: anywhere; }
.category-chips button:hover { background: var(--bg-soft); color: var(--text); }
.category-chips button.on { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.category-chips button.ancestor { background: color-mix(in srgb, var(--accent-soft) 55%, transparent); color: var(--accent); }
.category-chips button span { color: var(--faint); font-size: 10px; font-weight: 400; font-variant-numeric: tabular-nums; }
.category-chips button.on span { color: var(--accent); opacity: 0.75; }
.category-chips .category-more { color: var(--faint); border-color: var(--border-soft); }
.active-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 10px 0 2px; }
.active-filter-label { margin-right: 3px; color: var(--faint); font-size: 10.5px; }
.active-filter { display: inline-flex; align-items: center; gap: 7px; max-width: 240px; padding: 3px 7px; border: 1px solid var(--border-soft); border-radius: 5px; background: var(--panel-2); color: var(--muted); font: inherit; font-size: 10.5px; cursor: pointer; }
.active-filter > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.active-filter:hover { border-color: var(--border); color: var(--text); }
.clear-filters { margin-left: 3px; font-size: 10.5px; }
.result-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin: 14px 0 10px; }
.result-line { display: flex; align-items: baseline; gap: 5px; color: var(--muted); font-size: 12px; }
.result-line b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.result-line small { margin-left: 4px; color: var(--faint); font-size: 11px; }
.result-actions { display: flex; align-items: center; gap: 7px; }
.result-actions .btn { display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; font-size: 11.5px; }
.action-count { min-width: 17px; padding-left: 7px; border-left: 1px solid var(--border); color: var(--faint); font-size: 10.5px; font-variant-numeric: tabular-nums; }
.skills-page .skill-list { margin-top: 12px; border: 0; border-radius: 0; background: none; overflow: visible; box-shadow: none; }
.list-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 0 11px; color: var(--muted); font-size: 10.5px; }
.list-head.result-toolbar { margin: 0; }
.list-head .result-line { font-size: 11px; }
.list-head .result-line b { margin-left: 5px; color: var(--muted); }
.skill-groups { display: grid; gap: 16px; min-width: 0; }
.skill-group { container-type: inline-size; min-width: 0; padding: 0; overflow: hidden; }
.skill-group-head { display: grid; gap: 10px; padding: 13px 16px; border-bottom: 1px solid var(--border); background: var(--bg-soft); }
.group-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.group-folder { display: grid; place-items: center; width: 27px; height: 27px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel); color: var(--accent); }
.group-folder svg { width: 16px; height: 16px; }
.group-heading h2 { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.group-top { padding-right: 8px; border-right: 1px solid var(--border); color: var(--muted); font-size: 11px; }
.group-count { color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.group-directory { display: flex; align-items: center; gap: 12px; min-width: 0; }
.group-path { display: flex; align-items: baseline; flex: 1; gap: 8px; min-width: 0; }
.group-path > span { flex-shrink: 0; font-size: 10.5px; color: var(--muted); }
.group-path code { min-width: 0; color: var(--text); font: 10.5px/1.7 "Consolas", "Microsoft YaHei UI", monospace; overflow-wrap: anywhere; user-select: text; }
.group-actions { display: flex; align-items: center; gap: 7px; flex-shrink: 0; }
.group-actions .btn { font-size: 11px; padding: 4px 9px; }
.skill-group-rows { min-width: 0; }
.layout-switch { display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); background: var(--panel-2); }
.layout-switch button { display: inline-flex; align-items: center; gap: 5px; padding: 4px 7px; border: 0; border-radius: 4px; color: var(--muted); background: transparent; font: inherit; font-size: 11px; cursor: pointer; }
.layout-switch button.active { color: var(--accent); background: var(--panel-solid); box-shadow: var(--control-shadow); }
.layout-switch svg { width: 14px; height: 14px; }
.selection-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 10px 14px; margin-bottom: 12px; border: 1px solid var(--accent-ring); border-radius: var(--radius); background: var(--accent-soft); font-size: 12px; }
.select-all { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.select-all input { accent-color: var(--accent); width: 15px; height: 15px; }
.selection-count { flex: 1; color: var(--muted); font-variant-numeric: tabular-nums; }
.skill-grid { display: grid; grid-template-columns: repeat(var(--skill-columns), minmax(0, 1fr)); gap: 12px; padding: 14px; background: var(--bg-soft); }
.skill-pagination { display: flex; align-items: center; justify-content: flex-end; gap: 12px; padding: 18px 0 4px; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.skill-pagination > span:first-child { margin-right: auto; }
.delete-targets { display: grid; gap: 10px; max-height: 240px; overflow: auto; list-style: none; padding: 12px; margin: 12px 0; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); background: var(--bg-soft); }
.delete-targets li { display: grid; gap: 3px; font-size: 12px; }
.delete-targets small { color: var(--muted); font-size: 11px; }
.delete-failures { margin-top: 12px; padding: 10px; border-radius: var(--radius-sm); background: var(--red-soft); color: var(--red); font-size: 12px; overflow-wrap: anywhere; }
.delete-failures p { margin-top: 5px; }
@container (max-width: 920px) { [data-layout="grid4"] .skill-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container (max-width: 740px) { .skill-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (max-width: 440px) { .skill-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 1100px) { .list-head { flex-wrap: wrap; } .result-actions { flex-wrap: wrap; } }
@container (max-width: 620px) { .group-directory { flex-wrap: wrap; gap: 9px; } .group-path { flex-basis: 100%; } .group-actions { margin-left: auto; } }
.empty-hint { margin: 12px 4px; color: var(--faint); font-size: 12px; }
.link-btn { border: 0; background: none; color: var(--accent); font: inherit; font-size: inherit; cursor: pointer; padding: 0; }
.link-btn:hover { text-decoration: underline; }

.empty-guide { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.guide-card { display: flex; flex-direction: column; gap: 6px; padding: 18px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel); color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.guide-card b { font-size: 14px; }
.guide-card p, .guide-card span { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.7; }
.guide-card:not(:first-child):hover { border-color: var(--border); }

/* 抽屉 */
.drawer-mask { position: fixed; inset: var(--titlebar-height) 0 0 0; z-index: 60; display: flex; justify-content: flex-end; background: rgba(15, 23, 42, 0.26); }
.drawer { width: min(660px, 100%); height: 100%; display: flex; flex-direction: column; background: var(--panel-solid); border-left: 1px solid var(--border); box-shadow: var(--shadow-lg); }
.drawer-head { display: flex; align-items: center; gap: 10px; padding: 16px 18px; border-bottom: 1px solid var(--border-soft); }
.drawer-title { display: grid; gap: 2px; min-width: 0; flex: 1; }
.drawer-title b { font-size: 15px; }
.drawer-title code { color: var(--faint); font: 10.5px "Consolas", monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.icon-btn { width: 30px; height: 30px; padding: 0; border: 1px solid var(--border-soft); border-radius: 6px; background: var(--panel-2); color: var(--muted); font-size: 14px; cursor: pointer; }
.icon-btn[aria-pressed="true"] { color: var(--accent); }
.drawer-body { flex: 1; overflow-y: auto; padding: 16px 18px; }
.drawer-foot { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--border-soft); background: var(--panel); }
.drawer-foot .btn { padding: 5px 10px; font-size: 11.5px; }
.detail-row { display: grid; grid-template-columns: 78px minmax(0, 1fr); gap: 10px; padding: 6px 0; font-size: 12.5px; }
.detail-row .lbl { color: var(--faint); }
.path { color: var(--muted); font: 10.5px "Consolas", monospace; overflow-wrap: anywhere; }
.section-title { margin: 16px 0 10px; font-size: 12.5px; color: var(--muted); }
.skill-doc { margin-top: 16px; }
.skill-doc .section-title { margin: 0 0 8px; }
.skill-doc-content { padding: 12px 15px; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); background: var(--panel); }
.skill-doc-state { margin: 0; padding: 12px 14px; border: 1px dashed var(--border); border-radius: var(--radius-sm); color: var(--muted); font-size: 12px; line-height: 1.7; }
.skill-doc-state.error { border-color: color-mix(in srgb, var(--red) 35%, var(--border)); background: var(--red-soft); color: var(--red); overflow-wrap: anywhere; }
.tag-editor { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.tag-chip { display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border-radius: 4px; background: var(--bg-soft); font-size: 11px; }
.tag-del { border: 0; background: none; color: var(--faint); cursor: pointer; font-size: 9px; padding: 0; }
.tag-input { width: 130px; padding: 2px 6px; border: 1px dashed var(--border); border-radius: 6px; background: none; color: var(--text); font: inherit; font-size: 11px; outline: none; }
.drawer-enter-active, .drawer-leave-active { transition: opacity 0.18s ease; }
.drawer-enter-active .drawer, .drawer-leave-active .drawer { transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1); }
.drawer-enter-from, .drawer-leave-to { opacity: 0; }
.drawer-enter-from .drawer, .drawer-leave-to .drawer { transform: translateX(100%); }

.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; font-size: 12px; color: var(--muted); }
.field-hint { color: var(--faint); font-size: 11.5px; line-height: 1.7; }
.editor-modal { max-width: 920px; }
.editor-body { padding: 0 18px 18px; min-height: 420px; display: flex; }
.skill-editor { width: 100%; min-height: 420px; resize: vertical; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--input-bg); color: var(--text); padding: 14px; font: 12.5px/1.7 "Consolas","Microsoft YaHei UI",monospace; outline: none; }
.skill-editor:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-ring); }
.editor-preview { width: 100%; max-height: 60vh; overflow: auto; padding: 4px 8px; }
.editor-head-actions { display: flex; align-items: center; gap: 6px; }
.editor-head-actions .btn.active { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.editor-note { margin-right: auto; color: var(--faint); font-size: 11px; }
.del-title { font-size: 13.5px; font-weight: 600; margin-bottom: 6px; }
.del-list { margin: 10px 0 0; padding-left: 18px; color: var(--muted); font-size: 12px; line-height: 1.8; }
.skills-page button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (max-width: 900px) { .deep-hit { grid-template-columns: 1fr; gap: 2px; } .list-legend { display: none; } }
@media (max-width: 680px) { .page-head { align-items: flex-start; flex-direction: column; gap: 12px; } .head-actions { flex-wrap: wrap; } .search-field { flex-basis: 100%; } .agent-filter { flex: 1; min-width: 130px; } .list-head > span:first-child { padding-left: 0; } }
</style>
