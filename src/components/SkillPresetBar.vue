<script setup lang="ts">
import { computed, ref } from "vue";
import { assignSkills, hasExternalSkill, isAssigned, store, toast } from "../store";
import { deletePreset, savePreset } from "../api/tauri";
import { useEsc } from "../composables/useEsc";
import { categoryLabel, inSkillCategory, ROOT_CATEGORY } from "../utils/skillCategories";
import type { SkillInfo, SkillPreset } from "../types";
import AgentIcon from "./AgentIcon.vue";

const props = defineProps<{ skills: SkillInfo[]; category: string }>();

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

// ---------- 保存当前筛选为技能包 ----------

const saving = ref(false);
const saveOpen = ref(false);
const presetName = ref("");

function openSave() {
  const label = props.category && props.category !== ROOT_CATEGORY ? categoryLabel(props.category) : "";
  presetName.value = label ? `${label} 技能包` : "";
  saveOpen.value = true;
}

async function doSave() {
  if (saving.value) return;
  const name = presetName.value.trim();
  if (!name) {
    toast("请填写技能包名称", "error");
    return;
  }
  if (!props.skills.length) {
    toast("当前筛选结果为空，无法保存技能包", "error");
    return;
  }
  saving.value = true;
  try {
    const category = props.category && props.category !== ROOT_CATEGORY ? props.category : "";
    const categories = category ? [category] : [];
    store.config = await savePreset("", name, category ? [] : props.skills.map(s => s.key), categories);
    toast(`技能包「${name}」已保存（${props.skills.length} 个技能）`, "success");
    saveOpen.value = false;
  } catch (e) {
    toast(String(e), "error");
  } finally {
    saving.value = false;
  }
}

// ---------- 应用技能包到 Agent ----------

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
const applyAgents = computed(() => store.agents);

function toggleTarget(id: string) {
  targets.value = targets.value.includes(id)
    ? targets.value.filter(x => x !== id)
    : [...targets.value, id];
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
  for (const agentId of targets.value) {
    for (const key of applyKeys.value) if (hasExternalSkill(agentId, key)) count++;
  }
  return count;
});

const groupedChanges = computed(() => {
  const map = new Map<string, { name: string; enable: string[]; disable: string[] }>();
  for (const agentId of targets.value) {
    const agent = applyAgents.value.find(a => a.agent.id === agentId);
    const row = { name: agent?.agent.name || agentId, enable: [] as string[], disable: [] as string[] };
    for (const key of applyKeys.value) {
      if (hasExternalSkill(agentId, key)) continue;
      const want = action.value === "enable";
      if (isAssigned(agentId, key) === want) continue;
      (want ? row.enable : row.disable).push(key);
    }
    if (row.enable.length || row.disable.length) map.set(agentId, row);
  }
  return [...map.values()];
});

// ---------- 重命名技能包 ----------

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
  if (!name) {
    toast("请填写技能包名称", "error");
    return;
  }
  renaming.value = true;
  try {
    store.config = await savePreset(applying.value.id, name, applying.value.skills, applying.value.categories);
    const updated = store.config?.presets?.find(p => p.id === applying.value!.id);
    if (updated) applying.value = updated;
    renameOpen.value = false;
    toast(`技能包已重命名为「${name}」`, "success");
  } catch (e) {
    toast(String(e), "error");
  } finally {
    renaming.value = false;
  }
}

async function doApply() {
  if (busy.value || !changes.value.length) return;
  busy.value = true;
  try {
    const ok = await assignSkills(changes.value);
    if (ok) applying.value = null;
  } finally {
    busy.value = false;
  }
}

const confirmingDelete = ref(false);

async function doDelete() {
  if (!applying.value || busy.value) return;
  if (!confirmingDelete.value) {
    confirmingDelete.value = true;
    return;
  }
  busy.value = true;
  try {
    store.config = await deletePreset(applying.value.id);
    toast("技能包已删除，已分配的技能不受影响", "success");
    applying.value = null;
    confirmingDelete.value = false;
  } catch (e) {
    toast(String(e), "error");
  } finally {
    busy.value = false;
  }
}

useEsc(() => {
  if (busy.value) return;
  if (renameOpen.value) renameOpen.value = false;
  else if (applying.value) applying.value = null;
  else if (saveOpen.value) saveOpen.value = false;
});
</script>

<template>
  <div class="preset-bar">
    <span class="preset-label">技能包</span>
    <button
      v-for="preset in presets"
      :key="preset.id"
      type="button"
      class="preset-chip"
      :title="`${preset.name} · ${expand(preset).length} 个技能，点击应用到 Agent`"
      @click="openApply(preset)"
    >
      <span class="chip-name">{{ preset.name }}</span>
      <span class="chip-count">{{ expand(preset).length }}</span>
    </button>
    <span v-if="!presets.length" class="preset-empty">把常用组合存成技能包，一次分配给多个 Agent</span>
    <button type="button" class="preset-save" :disabled="!skills.length" @click="openSave">
      ＋ 保存当前筛选
    </button>
  </div>

  <!-- 保存技能包 -->
  <div v-if="saveOpen" class="modal-mask" @click.self="!saving && (saveOpen = false)">
    <div class="modal" style="max-width: 460px">
      <div class="modal-head">
        <b style="font-size: 15px">保存为技能包</b>
        <button class="btn ghost" :disabled="saving" aria-label="关闭" @click="saveOpen = false">✕</button>
      </div>
      <div class="modal-body">
        <p class="preset-note">
          将当前筛选的 {{ skills.length }} 个技能保存为一个组合。
          <template v-if="category && category !== ROOT_CATEGORY">以分类「{{ categoryLabel(category) }}」记录，新增技能后自动包含。</template>
          <template v-else>按具体技能记录，之后可在任意 Agent 上一键启用。</template>
        </p>
        <input v-model="presetName" class="input" placeholder="技能包名称，例如：前端开发必备" @keyup.enter="doSave()" />
      </div>
      <div class="modal-foot">
        <button class="btn" :disabled="saving" @click="saveOpen = false">取消</button>
        <button class="btn primary" :disabled="saving" @click="doSave()">{{ saving ? "保存中…" : "保存" }}</button>
      </div>
    </div>
  </div>

  <!-- 应用技能包 -->
  <div v-if="applying" class="modal-mask" @click.self="!busy && (applying = null)">
    <div class="modal" style="max-width: 600px">
      <div class="modal-head">
        <b style="font-size: 15px">应用「{{ applying.name }}」· {{ applyKeys.length }} 个技能</b>
        <div class="preset-head-actions">
          <button class="btn" :disabled="busy" @click="openRename">重命名</button>
          <button class="btn ghost" :disabled="busy" aria-label="关闭" @click="applying = null">✕</button>
        </div>
      </div>
      <div class="modal-body">
        <div v-if="renameOpen" class="preset-rename">
          <input v-model="renameName" class="input" placeholder="新的技能包名称" @keyup.enter="doRename()" />
          <button class="btn primary" :disabled="renaming" @click="doRename()">{{ renaming ? "保存中…" : "保存名称" }}</button>
          <button class="btn" :disabled="renaming" @click="renameOpen = false">取消</button>
        </div>
        <div class="preset-section-head"><span>目标 Agent <b>{{ targets.length }}</b> / {{ applyAgents.length }}</span>
          <div class="preset-links">
            <button type="button" @click="targets = applyAgents.map(a => a.agent.id)">全选</button>
            <button type="button" @click="targets = []">清空</button>
          </div>
        </div>
        <div v-if="applyAgents.length" class="preset-agents">
          <button
            v-for="agent in applyAgents"
            :key="agent.agent.id"
            type="button"
            class="preset-agent"
            :class="{ on: targets.includes(agent.agent.id) }"
            :aria-pressed="targets.includes(agent.agent.id)"
            @click="toggleTarget(agent.agent.id)"
          >
            <AgentIcon :id="agent.agent.id" :name="agent.agent.name" :size="16" />
            <span>{{ agent.agent.name }}</span>
          </button>
        </div>
        <p v-else class="empty" style="padding: 14px">还没有已开启的 Agent，请先在 Agents 页管理工具。</p>

        <div class="preset-section-head" style="margin-top: 16px"><span>操作</span></div>
        <div class="preset-actions">
          <button type="button" :class="{ active: action === 'enable' }" @click="action = 'enable'">启用这些技能</button>
          <button type="button" :class="{ active: action === 'disable' }" @click="action = 'disable'">停用这些技能</button>
        </div>

        <p v-if="skipped" class="preset-skip">{{ skipped }} 项因 Agent 目录存在同名外部技能会被跳过。</p>
        <p class="preset-summary">
          <template v-if="!targets.length">选择目标 Agent 后显示变更数量。</template>
          <template v-else-if="!changes.length">所选 Agent 已符合目标状态，没有需要应用的变更。</template>
          <template v-else>将应用 {{ changes.length }} 项变更，落地方式跟随各 Agent 的部署设置。</template>
        </p>
        <details v-if="groupedChanges.length" class="preset-changes">
          <summary>查看变更明细（{{ changes.length }}）</summary>
          <div v-for="row in groupedChanges" :key="row.name" class="preset-change-row">
            <b>{{ row.name }}</b>
            <span v-for="key in row.enable.slice(0, 8)" :key="'e' + key" class="badge green">启用 {{ key }}</span>
            <span v-if="row.enable.length > 8" class="preset-more">…等 {{ row.enable.length }} 项</span>
            <span v-for="key in row.disable.slice(0, 8)" :key="'d' + key" class="badge amber">停用 {{ key }}</span>
            <span v-if="row.disable.length > 8" class="preset-more">…等 {{ row.disable.length }} 项</span>
          </div>
        </details>
      </div>
      <div class="modal-foot">
        <button class="btn danger" style="margin-right: auto" :disabled="busy" @click="doDelete()">
          {{ confirmingDelete ? "确认删除？" : "删除技能包" }}
        </button>
        <button class="btn" :disabled="busy" @click="applying = null">取消</button>
        <button class="btn primary" :disabled="busy || !changes.length" @click="doApply()">
          {{ busy ? "应用中…" : `应用 ${changes.length} 项` }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.preset-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 9px 12px;
  margin-bottom: 12px;
  border: 1px solid var(--border-soft);
  border-radius: var(--radius-sm);
  background: var(--panel-2);
  box-shadow: var(--glass-highlight);
}
.preset-label { color: var(--faint); font-size: 11px; font-weight: 600; letter-spacing: 0.4px; }
.preset-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--text);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background-color 0.15s;
}
.preset-chip:hover { border-color: var(--accent); color: var(--accent); }
.chip-count { color: var(--faint); font: 10px "Consolas", monospace; }
.preset-empty { color: var(--faint); font-size: 11px; }
.preset-save {
  margin-left: auto;
  padding: 4px 10px;
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.preset-save:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
.preset-save:disabled { opacity: 0.5; cursor: not-allowed; }

.preset-note { margin-bottom: 12px; color: var(--muted); font-size: 12px; line-height: 1.75; }
.preset-section-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 8px; color: var(--text); font-size: 12px; font-weight: 600; }
.preset-section-head b { margin-left: 4px; font-variant-numeric: tabular-nums; }
.preset-links { display: flex; gap: 12px; }
.preset-links button { padding: 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 11px; font-weight: 400; cursor: pointer; }
.preset-links button:hover { color: var(--accent); }
.preset-agents { display: flex; flex-wrap: wrap; gap: 6px; }
.preset-agent { display: inline-flex; align-items: center; gap: 6px; padding: 5px 9px 5px 6px; border: 1px solid var(--border-soft); border-radius: 8px; background: var(--panel-2); color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.preset-agent :deep(.agent-icon) { opacity: 0.5; filter: grayscale(1); }
.preset-agent.on { background: var(--green-soft); border-color: color-mix(in srgb, var(--green) 36%, var(--border)); color: var(--text); }
.preset-agent.on :deep(.agent-icon) { opacity: 1; filter: none; }
.preset-actions { display: inline-flex; gap: 3px; padding: 3px; border: 1px solid var(--border-soft); border-radius: 9px; background: var(--bg-soft); }
.preset-actions button { padding: 5px 12px; border: 1px solid transparent; border-radius: 7px; background: none; color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.preset-actions button.active { background: var(--panel); border-color: var(--border); color: var(--text); font-weight: 600; box-shadow: var(--shadow-sm); }
.preset-skip { margin-top: 12px; padding: 8px 11px; border-radius: 7px; background: var(--amber-soft); color: var(--amber); font-size: 11px; }
.preset-summary { margin-top: 12px; color: var(--faint); font-size: 11.5px; }
.preset-head-actions { display: flex; align-items: center; gap: 8px; }
.preset-rename { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-bottom: 1px solid var(--border-soft); margin-bottom: 4px; }
.preset-rename .input { flex: 1; }
.preset-changes { margin-top: 12px; border-top: 1px solid var(--border-soft); padding-top: 10px; }
.preset-changes summary { cursor: pointer; color: var(--muted); font-size: 11.5px; }
.preset-change-row { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; margin-top: 8px; font-size: 11px; }
.preset-change-row > b { margin-right: 4px; font-size: 11.5px; }
.preset-more { color: var(--faint); font-size: 10.5px; }
</style>
