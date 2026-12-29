<script setup lang="ts">
import { computed } from "vue";
import { store } from "../store";
import type { Project, ProjectAgent } from "../types";
import AgentIcon from "./AgentIcon.vue";

/**
 * 项目技能卡片底部的只读 Agent 标识组：展示这个技能分配给了哪些项目 Agent。
 * 分配 / 取消分配统一在「分配技能」抽屉里完成，避免同一操作在多个界面重复。
 */
const props = defineProps<{
  project: Project;
  skillKey: string;
  skillName: string;
}>();

const VISIBLE_ICONS = 3;

const assignedAgents = computed(() => props.project.agents.filter(pa => pa.enabled_skills.includes(props.skillKey)));
const visibleAgents = computed(() => assignedAgents.value.slice(0, VISIBLE_ICONS));
const overflow = computed(() => Math.max(0, assignedAgents.value.length - VISIBLE_ICONS));

function agentName(id: string): string {
  return store.config?.agents.find(agent => agent.id === id)?.name
    || store.agents.find(agent => agent.agent.id === id)?.agent.name
    || id;
}
function agentPaused(pa: ProjectAgent): boolean {
  return !!pa.paused;
}
function skillPaused(pa: ProjectAgent): boolean {
  return (pa.disabled_skills ?? []).includes(props.skillKey);
}
function agentState(pa: ProjectAgent): string {
  if (agentPaused(pa)) return "Agent 已停用";
  if (skillPaused(pa)) return "技能已停用";
  return "已启用";
}
function agentTitle(pa: ProjectAgent): string {
  return `${agentName(pa.agent_id)} · ${agentState(pa)}`;
}
function inactive(pa: ProjectAgent): boolean {
  return agentPaused(pa) || skillPaused(pa);
}
const stackLabel = computed(() => assignedAgents.value.length
  ? `${props.skillName} 已分配给：${assignedAgents.value.map(pa => `${agentName(pa.agent_id)}（${agentState(pa)}）`).join("、")}`
  : `${props.skillName} 尚未分配给项目 Agent`);
</script>

<template>
  <div class="skill-agents">
    <span class="agent-stack" role="img" :aria-label="stackLabel" :title="assignedAgents.length ? assignedAgents.map(agentTitle).join('\n') : undefined">
      <span v-for="pa in visibleAgents" :key="pa.agent_id" class="stack-avatar" :class="{ paused: inactive(pa) }" :title="agentTitle(pa)">
        <AgentIcon :id="pa.agent_id" :name="agentName(pa.agent_id)" :size="19" :muted="inactive(pa)" />
        <i class="stack-dot" :class="{ paused: inactive(pa) }"></i>
      </span>
      <span v-if="overflow" class="stack-more" :title="`另有 ${overflow} 个 Agent`">+{{ overflow }}</span>
    </span>
  </div>
</template>

<style scoped>
.skill-agents { display: inline-flex; align-items: center; min-width: 0; }
.agent-stack { display: inline-flex; align-items: center; height: 30px; padding: 2px 6px 2px 4px; border: 1px solid var(--border-soft); border-radius: 999px; background: var(--bg-soft); }
.stack-avatar { position: relative; display: grid; place-items: center; width: 25px; height: 25px; margin-left: -6px; border: 1.5px solid var(--panel); border-radius: 50%; background: var(--panel); }
.stack-avatar:first-child { margin-left: 0; }
.stack-dot { position: absolute; right: -2px; bottom: -2px; width: 9px; height: 9px; border: 1.5px solid var(--panel); border-radius: 50%; background: #22c55e; }
.stack-dot.paused { background: #94a3b8; }
.stack-more { margin-left: 3px; color: var(--muted); font: 650 10px/1 "Consolas", "Microsoft YaHei UI", monospace; }
</style>
