<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { store, loadAll, toast, discoverMachine, discovery, ensureTranslate, skillIcon } from "../store";
import { adoptAgentSkill, revealPath } from "../api/tauri";
import type { AgentOwnedSkill } from "../types";
import AgentIcon from "./AgentIcon.vue";
import ChevronIcon from "./ChevronIcon.vue";
import SkillIcon from "./SkillIcon.vue";
import { previewSkillLink, previewRestoreSkill } from '../composables/useSkillLinks';
const backups = computed(() => (store.config?.skill_link_backups || []).filter(b=>store.agents.some(a=>a.agent.id===b.agent_id)));
const keyword = ref("");
const agent = ref("");
const adopting = ref("");
const checked = ref<string[]>([]);
const expandedGroups = ref<string[]>([]);
const filtering = computed(() => !!keyword.value.trim() || !!agent.value);
function groupExpanded(id: string) {
  return filtering.value || expandedGroups.value.includes(id);
}
function toggleGroup(id: string) {
  const index = expandedGroups.value.indexOf(id);
  if (index >= 0) expandedGroups.value.splice(index, 1);
  else expandedGroups.value.push(id);
}
const agents = computed(() => [...new Map(store.ownedSkills.map(s => [s.agent_id, s.agent_name])).entries()]);
const visible = computed(() => store.ownedSkills.filter(s => (!agent.value || s.agent_id === agent.value) && `${s.skill.name} ${s.skill.description} ${s.agent_name}`.toLowerCase().includes(keyword.value.trim().toLowerCase())));
const importable = computed(() => visible.value.filter(row => !row.library_key));
const rowId = (row: AgentOwnedSkill) => row.agent_id + ":" + row.skill.key;
const groups = computed(() => agents.value
  .map(([id, name]) => ({
    id,
    name,
    path: store.agents.find(item => item.agent.id === id)?.agent.skills_dir
      || store.config?.agents.find(item => item.id === id)?.skills_dir
      || discovery.inventory?.agents.find(item => item.id === id)?.skills_dir
      || "",
    rows: visible.value.filter(row => row.agent_id === id),
  }))
  .filter(group => group.rows.length));

watch(importable, rows => {
  const ids = new Set(rows.map(rowId));
  checked.value = checked.value.filter(id => ids.has(id));
});
watch(agents, rows => {
  if (agent.value && !rows.some(([id]) => id === agent.value)) agent.value = "";
  expandedGroups.value = expandedGroups.value.filter(id => rows.some(([agentId]) => agentId === id));
});

function relativePath(row: AgentOwnedSkill, root: string): string {
  const path = row.skill.path.replace(/\\/g, "/");
  const prefix = root.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  return root && path.toLowerCase().startsWith(prefix.toLowerCase()) ? path.slice(prefix.length) : row.skill.key;
}

async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(path);
    toast("技能目录已复制", "success");
  } catch { toast("复制失败，请手动选择目录路径复制", "error"); }
}

async function adopt(row: AgentOwnedSkill) {
  if (adopting.value) return;
  adopting.value = rowId(row);
  try {
    const key = await adoptAgentSkill(row.agent_id, row.skill.key);
    await loadAll(true);
    toast(`已导入「${key}」，原 Agent 目录保留，可分配给其他 Agent`, "success");
  } catch (e) { toast(String(e), "error"); }
  finally { adopting.value = ""; }
}

async function adoptChecked() {
  if (adopting.value || !checked.value.length) return;
  adopting.value = "bulk";
  let ok = 0;
  const failures: string[] = [];
  for (const row of importable.value.filter(item => checked.value.includes(rowId(item)))) {
    try {
      await adoptAgentSkill(row.agent_id, row.skill.key);
      ok++;
    } catch (e) {
      failures.push(String(e));
    }
  }
  adopting.value = "";
  checked.value = [];
  await loadAll(true);
  toast(`已导入 ${ok} 个技能${failures.length ? `，${failures.length} 个失败` : ""}`, failures.length ? "error" : "success");
}

function toggleAll() {
  const ids = importable.value.map(rowId);
  checked.value = checked.value.length === ids.length ? [] : ids;
}
async function open(path: string) {
  try { await revealPath(path); } catch (e) { toast(String(e), "error"); }
}
</script>

<template>
  <section class="owned-skills">
    <header class="owned-header"><div class="owned-heading"><h2>Agent 自带技能</h2><b>{{ store.ownedSkills.length }}</b></div><button class="btn ghost" @click="discoverMachine()">重新扫描</button></header>
      <p class="owned-note">识别其他工具安装的实体文件夹和库外链接。导入会复制到技能库，原 Agent 的文件保留；同名内容单独列出，避免覆盖。</p>
      <div v-if="store.ownedSkills.length" class="owned-filters"><input v-model="keyword" class="input" placeholder="搜索 Agent 自有技能…" aria-label="搜索 Agent 自有技能" /><select v-model="agent" class="input" aria-label="筛选技能所属 Agent"><option value="">全部 Agent</option><option v-for="[id,name] in agents" :key="id" :value="id">{{ name }}</option></select></div>
      <div v-if="importable.length" class="owned-bulk">
        <label><input type="checkbox" :checked="checked.length === importable.length && !!importable.length" @change="toggleAll" /> 全选可导入</label>
        <span>已选 {{ checked.length }}</span>
        <button class="btn" :disabled="!checked.length || !!adopting" @click="adoptChecked">{{ adopting === 'bulk' ? '导入中…' : '导入所选' }}</button>
      </div>
      <section v-for="group in groups" :key="group.id" class="card owned-list" :data-agent-id="group.id" :aria-label="`${group.name} 的自有技能`">
        <header class="owned-directory">
          <button class="directory-owner" type="button" :aria-expanded="groupExpanded(group.id)" :disabled="filtering" :title="filtering ? '搜索或筛选时自动展开' : (groupExpanded(group.id) ? '折叠该工具的自有技能' : '展开该工具的自有技能')" @click="toggleGroup(group.id)">
            <ChevronIcon class="directory-chevron" :expanded="groupExpanded(group.id)" />
            <AgentIcon :id="group.id" :name="group.name" :size="23" /><b>{{ group.name }}</b><span>{{ group.rows.length }} 个技能</span>
          </button>
          <div v-if="group.path" class="directory-location">
            <div class="directory-path"><span>技能目录</span><code :title="group.path">{{ group.path }}</code></div>
            <div class="directory-actions"><button class="btn" type="button" :aria-label="`复制 ${group.name} 的技能目录`" @click="copyPath(group.path)">复制路径</button><button class="btn" type="button" :aria-label="`打开 ${group.name} 的技能目录`" @click="open(group.path)">打开目录 <span aria-hidden="true">↗</span></button></div>
          </div>
          <p v-else class="directory-unavailable">未找到技能根目录，可点击技能的子目录打开。</p>
        </header>
        <div v-show="groupExpanded(group.id)" class="owned-rows">
          <div v-for="row in group.rows" :key="row.agent_id + ':' + row.skill.key" class="owned-row">
            <label v-if="!row.library_key" class="owned-check"><input v-model="checked" type="checkbox" :value="rowId(row)" :aria-label="'选择 ' + row.skill.name" /></label>
            <span v-else class="owned-check" />
            <SkillIcon :name="row.skill.name" :identity="row.skill.path" :description="row.skill.description" :src="skillIcon(row.skill.path)" />
            <div class="owned-info"><b>{{ row.skill.name }}</b><span :title="row.skill.description">{{ ensureTranslate(row.skill.description) || '暂无描述' }}</span><button class="owned-path" type="button" :title="row.skill.path" :aria-label="`打开 ${row.skill.name} 的目录：${row.skill.path}`" @click="open(row.skill.path)">{{ relativePath(row, group.path) }} <span aria-hidden="true">↗</span></button></div>
            <span class="badge gray">{{ row.linked ? '外部链接' : '实体目录' }}</span>
            <span v-if="row.library_key" class="badge" :class="row.same_content ? 'green' : 'amber'" :title="row.same_content ? '与技能库同名条目的 SKILL.md 内容一致' : '与技能库同名条目的 SKILL.md 内容不同'">{{ row.same_content ? '内容相同' : '内容不同' }}</span>
            <button v-if="row.library_key && !row.linked" class="btn" @click="previewSkillLink(row.agent_id,row.library_key,row.skill.key)">备份并转为链接</button>
            <button v-if="!row.library_key" class="btn" :disabled="!!adopting" title="复制到统一技能库，保留原目录" @click="adopt(row)">{{ adopting === rowId(row) ? '导入中…' : '导入技能库' }}</button>
          </div>
        </div>
      </section>
      <div v-if="!visible.length" class="card empty">{{ store.ownedSkills.length ? '没有匹配的自有技能' : '未发现技能库之外的用户技能。其他工具安装技能后，这里会自动更新。' }}</div>
      <details v-if="backups.length" class="backup-list"><summary>原目录备份 · {{backups.length}}</summary><div v-for="b in backups" :key="b.id" class="owned-row"><div class="owned-info"><b>{{b.skill_key}} · {{store.agents.find(a=>a.agent.id===b.agent_id)?.agent.name}}</b><button class="owned-path" @click="open(b.backup_path)">{{b.backup_path}} ↗</button></div><button class="btn" @click="previewRestoreSkill(b)">恢复原目录</button></div></details>
  </section>
</template>

<style scoped>
.owned-skills { min-width:0; }
.owned-header { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; }
.owned-heading { display:flex; gap:10px; align-items:center; color:var(--text); }
.owned-heading h2 { font-size:15px; font-weight:600; }
.owned-heading b { font-size:11px; padding:1px 7px; background:var(--panel-2); color:var(--muted); border-radius:5px; }
.owned-note { color:var(--muted); font-size:12px; margin:8px 0 16px; }
.owned-filters { display:flex; flex-wrap:wrap; gap:10px; margin-bottom:12px; }
.owned-filters input { flex:1; min-width:180px; max-width:340px; }
.owned-filters select { width:auto; min-width:140px; }
.owned-bulk { display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:10px; font-size:12px; color:var(--muted); }
.owned-bulk label { display:flex; align-items:center; gap:6px; cursor:pointer; }
.owned-bulk input, .owned-check input { accent-color:var(--accent); }
.owned-bulk .btn { margin-left:auto; }
.owned-check { width:16px; display:flex; align-items:center; flex-shrink:0; }
.owned-list { container-type: inline-size; padding: 0; margin-bottom:14px; overflow: hidden; }
.owned-directory { display:grid; gap:10px; padding:14px 18px; border-bottom:1px solid var(--border); background:var(--bg-soft); }
.directory-owner { display:flex; align-items:center; flex-wrap:wrap; gap:8px; min-width:0; width:fit-content; max-width:100%; padding:0; border:0; background:transparent; color:var(--text); font:inherit; text-align:left; cursor:pointer; }
.directory-owner:disabled { cursor:default; }
.directory-owner b { font-size:12.5px; font-weight:600; }
.directory-owner > span { color:var(--muted); font-size:11px; }
.directory-chevron { color:var(--muted); flex-shrink:0; }
.owned-rows { border-top:0; }
.directory-location { display:flex; align-items:center; gap:12px; min-width:0; }
.directory-path { display:flex; align-items:baseline; flex:1; gap:9px; min-width:0; }
.directory-path > span { color:var(--muted); font-size:11px; white-space:nowrap; }
.directory-path code { min-width:0; font:11px/1.7 Consolas,monospace; color:var(--text); overflow-wrap:anywhere; user-select:text; }
.directory-actions { display:flex; flex-shrink:0; gap:7px; }
.directory-actions .btn { white-space:nowrap; font-size:11px; }
.directory-unavailable { color:var(--muted); font-size:11px; }
.owned-row { display: flex; gap: 12px; align-items: center; padding: 13px 18px; border-bottom: 1px solid var(--border-soft); transition: background-color 0.15s; }
.owned-row:hover { background: var(--bg-soft); }
.owned-row:last-child { border-bottom: 0; }
.owned-info { display:grid; gap:2px; flex:1; min-width:100px; }
.owned-info b { font-size:13px; font-weight:600; }
.owned-info > span { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere; font-size:11.5px; line-height:1.6; color:var(--muted); }
.owned-path { padding:0; width:100%; text-align:left; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; border:0; background:none; color:var(--faint); cursor:pointer; font-family:inherit; font-size:10px; }
.owned-row > .btn { flex-shrink:0; white-space:nowrap; }
.owned-row > .badge { flex-shrink:0; }
@container (max-width: 740px) {
  .owned-directory { padding:12px 14px; }
  .directory-location { align-items:flex-start; flex-wrap:wrap; gap:8px; }
  .directory-path { flex-basis:100%; }
  .owned-row { flex-wrap:wrap; gap:8px 10px; padding:12px 14px; }
  .owned-info { flex-basis:calc(100% - 90px); min-width:0; }
  .owned-row > .btn { margin-left:auto; }
}
</style>
