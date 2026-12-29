<script setup lang="ts">
import { computed, ref } from "vue";
import { activeProject, ensureTranslate, hasExternalSkill, isEnabled, loadAll, skillIcon, store, toast } from "../store";
import { applyProjectAssignments } from "../api/tauri";
import { applyAssignments, toggleAssignment } from "../composables/useSkillAssignments";
import type { SkillInfo } from "../types";
import SkillIcon from "./SkillIcon.vue";
import AgentIcon from "./AgentIcon.vue";

const props = defineProps<{ skill: SkillInfo; scope: "global" | "project"; filterAgent?: string; card?: boolean; selectable?: boolean; checked?: boolean }>();
const emit = defineEmits<{ detail: [skill: SkillInfo]; remove: [skill: SkillInfo]; check: [] }>();
const busy = ref(false);

/** 整行 / 整卡点击查看详情：忽略内部按钮、复选框与表单控件，批量选择模式下不触发。 */
function openFromRow(event: MouseEvent) {
  if (props.selectable) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("button, a, input, label, select, textarea, summary")) return;
  emit("detail", props.skill);
}

interface Chip { id: string; name: string; on: boolean; title: string; disabled?: boolean }

const project = computed(() => activeProject.value);
const agents = computed<Chip[]>(() => {
  if (props.scope === "project") {
    const p = project.value;
    if (!p) return [];
    return p.agents.map(pa => {
      const def = store.agents.find(a => a.agent.id === pa.agent_id)?.agent
        ?? store.config?.agents.find(a => a.id === pa.agent_id);
      return {
        id: pa.agent_id,
        name: def?.name || pa.agent_id,
        on: pa.enabled_skills.includes(props.skill.key),
        title: `${def?.name || pa.agent_id} · ${pa.enabled_skills.includes(props.skill.key) ? "已配置，点击取消分配" : "未配置，点击分配"} · ${pa.deploy_mode === "copy" ? "直接复制" : pa.deploy_mode === "junction" ? "软连接" : "跟随全局默认"}`,
      };
    });
  }
  return store.agents.map(a => {
    const external = hasExternalSkill(a.agent.id, props.skill.key);
    const on = isEnabled(a.agent.id, props.skill.key);
    const stateText = on ? "已配置" : "未配置";
    return {
      id: a.agent.id,
      name: a.agent.name,
      on,
      title: external ? `${a.agent.name} · 存在同名外部技能，请到 Agent 自有技能处理` : `${a.agent.name} · ${stateText}，点击${on ? "停用" : "启用"}`,
      disabled: external,
    };
  });
});

const targetAgent = computed(() => props.filterAgent ? agents.value.find(agent => agent.id === props.filterAgent) : undefined);
const visibleAgents = computed(() => props.scope === "global" && props.filterAgent ? (targetAgent.value ? [targetAgent.value] : []) : agents.value);
const configured = computed(() => agents.value.filter(agent => agent.on));
const configuredCount = computed(() => configured.value.length);
const configuredNames = computed(() => configured.value.map(agent => agent.name).join("、"));
const description = computed(() => ensureTranslate(props.skill.description) || "暂无描述");

async function changeProjectAgents(changes: { agentId: string; enabled: boolean }[]) {
  const p = project.value;
  if (!p || busy.value || store.assigning) return;
  const plans = changes.filter(change => agents.value.some(a => a.id === change.agentId && a.on !== change.enabled));
  if (!plans.length) { toast("本项目分配已符合选择，无需变更"); return; }
  busy.value = true;
  store.assigning = true;
  let completed = 0;
  try {
    // 所有目标均通过现有目录/同名冲突检查后，再逐一更新项目目录。
    for (const plan of plans) {
      const result = await applyProjectAssignments(p.id, plan.agentId, [{ agent_id: plan.agentId, skill_key: props.skill.key, enabled: plan.enabled }], true);
      if (!result.ok || result.actions.some(a => !a.ok)) throw new Error(result.summary);
    }
    for (const plan of plans) {
      const result = await applyProjectAssignments(p.id, plan.agentId, [{ agent_id: plan.agentId, skill_key: props.skill.key, enabled: plan.enabled }]);
      if (!result.ok || result.actions.some(a => !a.ok)) throw new Error(result.summary);
      completed++;
    }
    toast(`已更新「${props.skill.name}」的 ${completed} 个项目 Agent 分配`, "success");
  } catch (e) {
    toast((completed ? `已更新 ${completed} 个项目 Agent，其余未完成：` : "") + String(e), "error");
  } finally {
    await loadAll(true);
    store.assigning = false;
    busy.value = false;
  }
}

function bulk(mode: "all" | "none" | "invert") {
  if (busy.value || store.assigning) return;
  if (props.scope === "project") {
    void changeProjectAgents(agents.value.map(a => ({ agentId: a.id, enabled: mode === "invert" ? !a.on : mode === "all" })));
  } else {
    const changes = agents.value.filter(a => !a.disabled).flatMap(a => {
      const enabled = mode === "invert" ? !a.on : mode === "all";
      return enabled === a.on ? [] : [{ agent_id: a.id, skill_key: props.skill.key, enabled }];
    });
    void applyAssignments(changes);
  }
}

async function toggle(agentId: string) {
  if (busy.value || store.assigning) return;
  const chip = agents.value.find(a => a.id === agentId);
  if (!chip || chip.disabled) return;
  if (props.scope === "project") {
    await changeProjectAgents([{ agentId, enabled: !chip.on }]);
    return;
  }
  await toggleAssignment(agentId, props.skill.key, props.skill.name);
  if (!chip.on && /gemini|antigravity/i.test(agentId)) {
    toast("提示：Google 系 Agent 可能不支持软连接；若技能未生效，请在 Agents → 分配 → 配置改用直接复制", "info");
  }
}
</script>

<template>
  <article class="skill-row" :class="{ 'project-skill-row': scope === 'project', 'skill-card': card, 'is-selectable': selectable, 'is-checked': checked, 'clickable': !selectable }" @click="openFromRow">
    <label v-if="selectable" class="skill-select"><input type="checkbox" :checked="checked" :aria-label="`选择技能 ${skill.name}`" :disabled="store.assigning" @change="$emit('check')" /></label>
    <SkillIcon class="row-icon" :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" />
    <div class="skill-main">
      <div class="skill-title-line">
        <button class="skill-title" type="button" :title="`查看 ${skill.key} 详情`" @click="$emit('detail', skill)">{{ skill.name }}</button>
        <span v-if="skill.key !== skill.name" class="skill-key" :title="skill.key">{{ skill.key }}</span>
      </div>
      <span class="skill-desc" :title="skill.description">{{ description }}</span>
    </div>
    <div class="skill-assignment" :aria-busy="busy || store.assigning">
      <div v-if="visibleAgents.length" class="skill-allocation">
        <div class="allocation-icons" role="group" :aria-label="`${skill.name} 的${scope === 'project' ? '项目' : ''} Agent 分配，点击图标切换`">
          <button v-for="agent in visibleAgents" :key="agent.id" type="button" class="agent-chip" :class="{ on: agent.on, blocked: agent.disabled }" :data-agent="agent.id" :title="agent.title" :aria-label="agent.title" :aria-pressed="agent.on" :disabled="busy || store.assigning || agent.disabled" @click.stop="toggle(agent.id)">
            <AgentIcon :id="agent.id" :name="agent.name" :size="19" />
          </button>
        </div>
        <div class="allocation-meta">
          <span class="assignment-count" :title="configuredNames || '尚未分配给 Agent'">{{ configuredCount }} 个{{ scope === 'project' ? '项目 ' : '' }}Agent 已配置</span>
          <div class="row-bulk-actions" :title="scope === 'project' ? '只修改本项目已配置的全部 Agent，不影响全局分配' : '作用于全部已启用且没有同名外部技能冲突的 Agent，确认预览后应用'">
            <button v-for="mode in (['all', 'none', 'invert'] as const)" :key="mode" type="button" :data-mode="mode" :disabled="busy || store.assigning" :aria-label="`${mode === 'all' ? '全选' : mode === 'none' ? '全不选' : '反选'}${scope === 'project' ? '项目' : ''} Agent · ${skill.name}`" @click.stop="bulk(mode)">{{ mode === 'all' ? '全选' : mode === 'none' ? '全不选' : '反选' }}</button>
          </div>
        </div>
      </div>
      <span v-else class="agent-empty">{{ filterAgent ? '目标已不可用' : scope === 'project' ? '项目未添加 Agent' : '未接入 Agent' }}</span>
      <button v-if="scope === 'global'" class="row-delete-btn" type="button" :aria-label="`删除技能 ${skill.name}`" :title="`删除 ${skill.name}`" :disabled="busy || store.assigning" @click.stop="$emit('remove', skill)"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6" /></svg></button>
    </div>
  </article>
</template>

<style scoped>
.skill-row { display: grid; grid-template-columns: 30px minmax(160px, 1fr) auto; align-items: center; gap: 11px; min-height: 60px; padding: 9px 12px; border-top: 1px solid var(--border-soft); transition: background-color 0.12s; }
.skill-row:first-child { border-top: 0; }
.skill-row:hover { background: var(--bg-soft); }
.skill-row.clickable { cursor: pointer; }
.skill-row.clickable .skill-desc { transition: color .12s ease; }
.skill-row.clickable:hover .skill-desc { color: var(--text); }
.skill-row > .row-icon { width: 30px; height: 30px; border-radius: 6px; }
.skill-main { display: grid; gap: 4px; min-width: 0; }
.skill-title-line { display: flex; align-items: baseline; gap: 9px; min-width: 0; }
.skill-title { flex-shrink: 1; min-width: 0; padding: 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 12px; font-weight: 600; text-align: left; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.skill-title:hover { color: var(--accent); }
.skill-desc, .skill-key { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 11px; line-height: 1.5; }
.skill-key { flex-shrink: 2; max-width: 210px; color: var(--faint); font: 10px "Consolas", "Microsoft YaHei UI", monospace; }
.skill-assignment { display: flex; align-items: center; justify-content: flex-end; gap: 12px; min-width: 0; }
.skill-allocation { display: grid; gap: 5px; min-width: 0; max-width: 320px; }
.allocation-icons { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.allocation-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; }
.assignment-count { color: var(--faint); font-size: 9.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.row-delete-btn { display: grid; place-items: center; width: 27px; height: 27px; flex-shrink: 0; padding: 0; border: 1px solid transparent; border-radius: 6px; background: none; color: var(--faint); cursor: pointer; transition: color .12s, background-color .12s, border-color .12s; }
.row-delete-btn:hover:not(:disabled), .row-delete-btn:focus-visible { color: var(--red); border-color: color-mix(in srgb, var(--red) 25%, var(--border)); background: var(--red-soft); }
.row-delete-btn:disabled { cursor: wait; opacity: .5; }
.row-bulk-actions { display: inline-flex; align-items: center; gap: 9px; }
.row-bulk-actions button { border: 0; padding: 0; background: none; color: var(--muted); font: inherit; font-size: 9.5px; cursor: pointer; white-space: nowrap; }
.row-bulk-actions button:hover:not(:disabled) { color: var(--accent); }
.row-bulk-actions button:disabled { opacity: .55; cursor: wait; }
.agent-chip { display: grid; place-items: center; width: 27px; height: 27px; flex-shrink: 0; padding: 2px; border: 1px solid var(--border-soft); border-radius: 7px; background: var(--bg-soft); cursor: pointer; transition: border-color 0.12s, background-color 0.12s; }
.agent-chip :deep(.agent-icon) { opacity: 0.4; filter: grayscale(1); transition: opacity 0.12s, filter 0.12s; }
.agent-chip:hover:not(:disabled) { border-color: var(--accent); }
.agent-chip:hover:not(:disabled) :deep(.agent-icon), .agent-chip.on :deep(.agent-icon) { filter: none; opacity: 1; }
.agent-chip.on { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 38%, var(--border)); }
.agent-chip.pending { border-style: dashed; border-color: var(--amber); box-shadow: 0 0 0 2px color-mix(in srgb, var(--amber) 18%, transparent); }
.agent-chip.blocked { cursor: not-allowed; opacity: .65; }
.agent-chip:disabled { cursor: wait; opacity: 0.7; }
.agent-empty { color: var(--faint); font-size: 10.5px; white-space: nowrap; }
.skill-row button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.skill-select { display: grid; place-items: center; cursor: pointer; }
.skill-select input { width: 15px; height: 15px; accent-color: var(--accent); cursor: pointer; }
.skill-row.is-selectable:not(.skill-card) { grid-template-columns: 18px 30px minmax(100px, 1fr) auto; }
.skill-row.is-checked { background: var(--accent-soft); }
.skill-row.skill-card { position: relative; display: grid; grid-template-columns: 36px minmax(0, 1fr); grid-template-rows: auto 1fr auto; align-items: start; gap: 12px; min-height: 174px; padding: 16px; border: 1px solid var(--border-soft); border-radius: var(--radius); background: var(--panel); box-shadow: var(--glass-highlight); }
.skill-card > .row-icon { grid-column: 1; width: 36px; height: 36px; border-radius: 9px; }
.skill-card .skill-main { display: contents; }
.skill-card .skill-title-line { grid-column: 2; display: grid; align-content: center; gap: 3px; min-height: 36px; padding-right: 12px; }
.skill-card .skill-title { font-size: 12.5px; }
.skill-card .skill-key { max-width: 100%; font-size: 9.5px; }
.skill-card .skill-desc { grid-column: 1 / -1; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; height: 34px; overflow-wrap: anywhere; }
.skill-card .skill-assignment { position: relative; grid-column: 1 / -1; align-self: end; display: block; padding-top: 10px; border-top: 1px solid var(--border-soft); }
.skill-card .skill-allocation { max-width: none; }
.skill-card .allocation-icons { gap: 3px; }
.skill-card .agent-chip { width: 23px; height: 23px; padding: 1px; border-radius: 6px; }
.skill-card .allocation-meta { gap: 4px 8px; padding-right: 24px; }
.skill-card .row-delete-btn { position: absolute; right: 0; bottom: -3px; width: 22px; height: 22px; }
.skill-card .skill-select { position: absolute; top: 12px; right: 10px; }
.skill-card.is-checked { border-color: var(--accent); background: var(--accent-soft); }
@media (max-width: 1100px) { .skill-key { display: none; } }
@media (max-width: 760px) { .skill-row { grid-template-columns: 30px minmax(0, 1fr); row-gap: 7px; } .skill-assignment { grid-column: 2; justify-content: flex-start; gap: 10px; } }
</style>
