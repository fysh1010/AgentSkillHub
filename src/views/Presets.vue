<script setup lang="ts">
import { computed, ref } from "vue";
import { assignSkills, hasExternalSkill, isAssigned, navigate, store, toast } from "../store";
import { deletePreset, savePreset } from "../api/tauri";
import { useEsc } from "../composables/useEsc";
import { categoryLabel, inSkillCategory, ROOT_CATEGORY } from "../utils/skillCategories";
import type { SkillPreset } from "../types";
import AgentIcon from "../components/AgentIcon.vue";

const presets = computed<SkillPreset[]>(() => store.config?.presets || []);

/** 技能包展开成当前技能库里实际存在的 key（分类按前缀匹配，技能删除后自动忽略）。 */
function expand(preset: SkillPreset): string[] {
  const keys = new Set<string>();
  const existing = new Set(store.skills.map(s => s.key));
  for (const key of preset.skills) if (existing.has(key)) keys.add(key);
  for (const category of preset.categories) {
    for (const skill of store.skills) {
      if (inSkillCategory(skill.category, category)) keys.add(skill.key);
    }
  }
  return [...keys];
}

/** 技能包在每个 Agent 上的覆盖度 */
function coverage(preset: SkillPreset) {
  const keys = expand(preset);
  let installed = 0;
  for (const agent of store.agents) {
    if (keys.some(k => isAssigned(agent.agent.id, k))) installed++;
  }
  return { total: store.agents.length, installed };
}

// ---------- 新建技能包 ----------
const createOpen = ref(false);
const createName = ref("");
const createCategory = ref("");
const createKeys = ref<string[]>([]);
const createKeyword = ref("");
const creating = ref(false);
const pickSkills = computed(() => {
  const keyword = createKeyword.value.trim().toLowerCase();
  return keyword ? store.skills.filter(s => `${s.name} ${s.description} ${s.key}`.toLowerCase().includes(keyword)) : store.skills;
});
function selectVisibleSkills() {
  createKeys.value = [...new Set([...createKeys.value, ...pickSkills.value.map(s => s.key)])];
}

const categories = computed(() => {
  const set = new Set<string>();
  for (const s of store.skills) if (s.category && s.category !== ROOT_CATEGORY) set.add(s.category.split("/")[0]);
  return [...set].sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
});

function openCreate() {
  createName.value = "";
  createCategory.value = "";
  createKeys.value = [];
  createKeyword.value = "";
  createOpen.value = true;
}
function toggleKey(key: string) {
  createKeys.value = createKeys.value.includes(key) ? createKeys.value.filter(k => k !== key) : [...createKeys.value, key];
}
async function doCreate() {
  if (creating.value) return;
  const name = createName.value.trim();
  if (!name) { toast("请填写场景包名称", "error"); return; }
  if (!createCategory.value && !createKeys.value.length) { toast("请选择分类或至少一个技能", "error"); return; }
  creating.value = true;
  try {
    store.config = await savePreset("", name, createCategory.value ? [] : createKeys.value, createCategory.value ? [createCategory.value] : []);
    toast(`场景包「${name}」已创建`, "success");
    createOpen.value = false;
  } catch (e) { toast(String(e), "error"); }
  finally { creating.value = false; }
}

// ---------- 应用 ----------
const applying = ref<SkillPreset | null>(null);
const targets = ref<string[]>([]);
const action = ref<"enable" | "disable">("enable");
const busy = ref(false);

function openApply(preset: SkillPreset) {
  applying.value = preset;
  targets.value = [];
  action.value = "enable";
  confirmingDelete.value = false;
}
const applyKeys = computed(() => (applying.value ? expand(applying.value) : []));

function toggleTarget(id: string) {
  targets.value = targets.value.includes(id) ? targets.value.filter(x => x !== id) : [...targets.value, id];
}
const changes = computed(() => {
  const out: { agent_id: string; skill_key: string; enabled: boolean }[] = [];
  for (const agentId of targets.value) {
    for (const key of applyKeys.value) {
      if (hasExternalSkill(agentId, key)) continue;
      const enabled = action.value === "enable";
      if (isAssigned(agentId, key) === enabled) continue;
      out.push({ agent_id: agentId, skill_key: key, enabled });
    }
  }
  return out;
});
const skipped = computed(() => {
  let count = 0;
  for (const agentId of targets.value) for (const key of applyKeys.value) if (hasExternalSkill(agentId, key)) count++;
  return count;
});
async function doApply() {
  if (busy.value || !changes.value.length) return;
  busy.value = true;
  try {
    const ok = await assignSkills(changes.value);
    if (ok) applying.value = null;
  } finally { busy.value = false; }
}

// ---------- 重命名 / 删除 ----------
const renameOpen = ref(false);
const renameName = ref("");
const renaming = ref(false);
function openRename() {
  if (!applying.value) return;
  renameName.value = applying.value.name;
  renameOpen.value = true;
}
async function doRename() {
  if (!applying.value || renaming.value) return;
  const name = renameName.value.trim();
  if (!name) { toast("请填写名称", "error"); return; }
  renaming.value = true;
  try {
    store.config = await savePreset(applying.value.id, name, applying.value.skills, applying.value.categories);
    const updated = store.config?.presets?.find(p => p.id === applying.value!.id);
    if (updated) applying.value = updated;
    renameOpen.value = false;
    toast("场景包已重命名", "success");
  } catch (e) { toast(String(e), "error"); }
  finally { renaming.value = false; }
}
const confirmingDelete = ref(false);
async function doDelete() {
  if (!applying.value || busy.value) return;
  if (!confirmingDelete.value) { confirmingDelete.value = true; return; }
  busy.value = true;
  try {
    store.config = await deletePreset(applying.value.id);
    toast("场景包已删除，已分配的技能不受影响", "success");
    applying.value = null;
    confirmingDelete.value = false;
  } catch (e) { toast(String(e), "error"); }
  finally { busy.value = false; }
}

useEsc(() => {
  if (busy.value) return;
  if (renameOpen.value) renameOpen.value = false;
  else if (applying.value) applying.value = null;
  else if (createOpen.value) createOpen.value = false;
});
</script>

<template>
  <div class="presets">
    <header class="page-head">
      <div>
        <h1>场景包</h1>
        <p class="sub">保存常用技能组合，在这里分配到全局 Agent；项目内应用从工作区进入。</p>
      </div>
      <div class="head-actions">
        <button class="btn" type="button" @click="navigate('workspaces')">在项目中应用 →</button>
        <button class="btn primary" type="button" @click="openCreate">＋ 新建场景包</button>
      </div>
    </header>

    <div v-if="presets.length" class="preset-grid">
      <article v-for="preset in presets" :key="preset.id" class="preset-card">
        <div class="preset-card-head">
          <b>{{ preset.name }}</b>
          <span class="preset-count">{{ expand(preset).length }} 个技能</span>
        </div>
        <p class="preset-detail">
          <template v-if="preset.categories.length">按分类「{{ preset.categories.map(categoryLabel).join("、") }}」记录，新增技能自动包含。</template>
          <template v-else>按具体技能记录。</template>
        </p>
        <div class="preset-coverage">
          <span class="track"><i :style="{ width: coverage(preset).total ? (coverage(preset).installed / coverage(preset).total * 100) + '%' : '0%' }"></i></span>
          <span>{{ coverage(preset).installed }} / {{ coverage(preset).total }} Agent 已部分启用</span>
        </div>
        <div class="preset-card-foot">
          <button class="btn" type="button" @click="openApply(preset)">应用到 Agent</button>
        </div>
      </article>
    </div>
    <div v-else class="empty-panel">
      <b>还没有场景包</b>
      <p>例如把「前端设计」「代码审查」打包成一个组合，换项目时一键启用。</p>
      <button class="btn primary" type="button" @click="openCreate">＋ 新建场景包</button>
    </div>

    <!-- 新建 -->
    <div v-if="createOpen" class="modal-mask" @click.self="!creating && (createOpen = false)">
      <div class="modal" style="max-width: 620px">
        <div class="modal-head">
          <b style="font-size: 15px">新建场景包</b>
          <button class="btn ghost" :disabled="creating" aria-label="关闭" @click="createOpen = false">✕</button>
        </div>
        <div class="modal-body">
          <label class="field"><span>名称</span><input v-model="createName" class="input" placeholder="例如：前端开发必备" @keyup.enter="doCreate()" /></label>
          <label class="field"><span>按分类记录（可留空，留空则按下方勾选的技能记录）</span>
            <select v-model="createCategory" class="input">
              <option value="">不按分类</option>
              <option v-for="c in categories" :key="c" :value="c">{{ categoryLabel(c) }}</option>
            </select>
          </label>
          <div v-if="!createCategory" class="pick-list">
            <div class="pick-head"><span>已选 <b>{{ createKeys.length }}</b> 个技能</span><div class="pick-links"><button type="button" @click="selectVisibleSkills">{{ createKeyword.trim() ? '选择搜索结果' : '全选' }}</button><button type="button" @click="createKeys = []">清空</button></div></div>
            <div class="pick-search"><input v-model="createKeyword" class="input" aria-label="搜索场景包技能" placeholder="搜索名称、描述或路径…" /></div>
            <div class="pick-rows">
              <button v-for="s in pickSkills" :key="s.key" type="button" class="pick-row" :class="{ on: createKeys.includes(s.key) }" :aria-pressed="createKeys.includes(s.key)" @click="toggleKey(s.key)">
                <span class="pick-check">{{ createKeys.includes(s.key) ? "✓" : "" }}</span>
                <span class="pick-name">{{ s.name }}</span>
                <span class="pick-desc">{{ s.description }}</span>
              </button>
              <p v-if="!pickSkills.length" class="empty-hint">没有匹配的技能，换个关键词试试。</p>
            </div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn" :disabled="creating" @click="createOpen = false">取消</button>
          <button class="btn primary" :disabled="creating" @click="doCreate()">{{ creating ? "保存中…" : "保存" }}</button>
        </div>
      </div>
    </div>

    <!-- 应用 -->
    <div v-if="applying" class="modal-mask" @click.self="!busy && (applying = null)">
      <div class="modal" style="max-width: 600px">
        <div class="modal-head">
          <b style="font-size: 15px">应用「{{ applying.name }}」· {{ applyKeys.length }} 个技能</b>
          <div class="head-actions">
            <button class="btn" :disabled="busy" @click="openRename">重命名</button>
            <button class="btn ghost" :disabled="busy" aria-label="关闭" @click="applying = null">✕</button>
          </div>
        </div>
        <div class="modal-body">
          <div v-if="renameOpen" class="rename-row">
            <input v-model="renameName" class="input" placeholder="新的名称" @keyup.enter="doRename()" />
            <button class="btn primary" :disabled="renaming" @click="doRename()">{{ renaming ? "保存中…" : "保存" }}</button>
            <button class="btn" :disabled="renaming" @click="renameOpen = false">取消</button>
          </div>
          <div class="section-head"><span>目标 Agent <b>{{ targets.length }}</b> / {{ store.agents.length }}</span>
            <div class="pick-links"><button type="button" @click="targets = store.agents.map(a => a.agent.id)">全选</button><button type="button" @click="targets = []">清空</button></div>
          </div>
          <div v-if="store.agents.length" class="target-grid">
            <button v-for="agent in store.agents" :key="agent.agent.id" type="button" class="target-chip" :class="{ on: targets.includes(agent.agent.id) }" :aria-pressed="targets.includes(agent.agent.id)" @click="toggleTarget(agent.agent.id)">
              <AgentIcon :id="agent.agent.id" :name="agent.agent.name" :size="16" />
              <span>{{ agent.agent.name }}</span>
            </button>
          </div>
          <p v-else class="empty-hint">还没有已开启的 Agent，请先在 Agents 页管理工具。</p>

          <div class="section-head" style="margin-top: 16px"><span>操作</span></div>
          <div class="action-toggle">
            <button type="button" :class="{ active: action === 'enable' }" @click="action = 'enable'">启用这些技能</button>
            <button type="button" :class="{ active: action === 'disable' }" @click="action = 'disable'">停用这些技能</button>
          </div>
          <p v-if="skipped" class="skip-note">{{ skipped }} 项因 Agent 目录存在同名外部技能会被跳过。</p>
          <p class="summary-note">
            <template v-if="!targets.length">选择目标 Agent 后显示变更数量。</template>
            <template v-else-if="!changes.length">所选 Agent 已符合目标状态，没有需要应用的变更。</template>
            <template v-else>将应用 {{ changes.length }} 项变更，落地方式跟随各 Agent 的部署设置。</template>
          </p>
        </div>
        <div class="modal-foot">
          <button class="btn danger" style="margin-right: auto" :disabled="busy" @click="doDelete()">{{ confirmingDelete ? "确认删除？" : "删除场景包" }}</button>
          <button class="btn" :disabled="busy" @click="applying = null">取消</button>
          <button class="btn primary" :disabled="busy || !changes.length" @click="doApply()">{{ busy ? "应用中…" : `应用 ${changes.length} 项` }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.presets { width: 100%; min-width: 0; }
.page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
h1 { font-size: 22px; font-weight: 650; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.head-actions { display: flex; gap: 8px; }
.preset-grid { border-top: 1px solid var(--border); }
.preset-card { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 20px; padding: 14px 0; border-bottom: 1px solid var(--border); }
.preset-card-head, .preset-detail, .preset-coverage { grid-column: 1; }
.preset-card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.preset-card-head b { font-size: 14px; }
.preset-count { color: var(--faint); font-size: 11px; }
.preset-detail { margin: 0; color: var(--muted); font-size: 11.5px; line-height: 1.65; }
.preset-coverage { display: flex; align-items: center; gap: 8px; color: var(--faint); font-size: 10.5px; }
.track { width: 64px; height: 4px; border-radius: 4px; background: var(--bg-soft); overflow: hidden; }
.track i { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
.preset-card-foot { grid-column: 2; grid-row: 1 / 4; align-self: center; }
.empty-panel { display: grid; gap: 8px; justify-items: start; padding: 24px; border: 1px dashed var(--border); border-radius: 8px; color: var(--muted); font-size: 12.5px; }
.empty-panel b { color: var(--text); font-size: 14px; }
.empty-panel p { margin: 0; }
.pick-list { border: 1px solid var(--border-soft); border-radius: var(--radius-sm); overflow: hidden; }
.pick-head { display: flex; align-items: baseline; justify-content: space-between; padding: 9px 12px; background: var(--bg-soft); font-size: 11.5px; color: var(--muted); }
.pick-head b { color: var(--text); }
.pick-search { padding: 8px 10px; border-top: 1px solid var(--border-soft); }
.pick-search .input { width: 100%; }
.pick-links { display: flex; gap: 12px; }
.pick-links button { border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; cursor: pointer; }
.pick-rows { max-height: 280px; overflow: auto; }
.pick-row { display: flex; align-items: center; gap: 9px; width: 100%; padding: 7px 12px; border: 0; border-top: 1px solid var(--border-soft); background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.pick-row:hover { background: var(--bg-soft); }
.pick-row.on { background: var(--accent-soft); }
.pick-check { width: 15px; height: 15px; display: grid; place-items: center; border: 1px solid var(--border); border-radius: 4px; font-size: 10px; color: var(--accent); flex-shrink: 0; }
.pick-row.on .pick-check { border-color: var(--accent); }
.pick-name { font-size: 12px; font-weight: 600; white-space: nowrap; }
.pick-desc { flex: 1; min-width: 0; color: var(--faint); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rename-row { display: flex; gap: 8px; align-items: center; padding-bottom: 12px; border-bottom: 1px solid var(--border-soft); margin-bottom: 12px; }
.rename-row .input { flex: 1; }
.section-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 8px; font-size: 12px; font-weight: 600; }
.section-head b { margin-left: 4px; font-variant-numeric: tabular-nums; }
.target-grid { display: flex; flex-wrap: wrap; gap: 6px; }
.target-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px 5px 6px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--panel-2); color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.target-chip :deep(.agent-icon) { opacity: 0.5; filter: grayscale(1); }
.target-chip.on { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 36%, var(--border)); color: var(--text); }
.target-chip.on :deep(.agent-icon) { opacity: 1; filter: none; }
.action-toggle { display: inline-flex; gap: 3px; padding: 3px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--bg-soft); }
.action-toggle button { padding: 5px 12px; border: 1px solid transparent; border-radius: 7px; background: none; color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.action-toggle button.active { background: var(--panel); border-color: var(--border); color: var(--text); font-weight: 600; box-shadow: var(--shadow-sm); }
.skip-note { margin-top: 12px; padding: 8px 11px; border-radius: 7px; background: var(--amber-soft); color: var(--amber); font-size: 11px; }
.summary-note { margin-top: 12px; color: var(--faint); font-size: 11.5px; }
.empty-hint { margin: 6px 2px; color: var(--faint); font-size: 12px; }
@media (max-width: 760px) { .page-head { align-items: flex-start; flex-direction: column; } }
</style>
