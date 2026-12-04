<script setup lang="ts">
import { computed, ref } from "vue";
import { assignSkills, hasExternalSkill, isAssigned, store } from "../store";
import AgentIcon from "./AgentIcon.vue";

const props = defineProps<{ skillKey: string }>();
const expanded = ref(false);
const busy = ref(false);

const agents = computed(() => store.agents);
const visible = computed(() => (expanded.value ? agents.value : agents.value.slice(0, 6)));
const extra = computed(() => Math.max(0, agents.value.length - 6));

async function toggle(agentId: string) {
  if (busy.value || store.assigning) return;
  if (hasExternalSkill(agentId, props.skillKey)) return;
  busy.value = true;
  try {
    await assignSkills([
      { agent_id: agentId, skill_key: props.skillKey, enabled: !isAssigned(agentId, props.skillKey) },
    ]);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="agents.length" class="badge-strip" @click.stop>
    <span class="strip-label">Agent</span>
    <button
      v-for="agent in visible"
      :key="agent.agent.id"
      type="button"
      class="badge-agent"
      :class="{ on: isAssigned(agent.agent.id, skillKey), external: hasExternalSkill(agent.agent.id, skillKey) }"
      :title="hasExternalSkill(agent.agent.id, skillKey)
        ? `${agent.agent.name} · 存在同名外部技能，请到 Agent 自有技能查看`
        : `${agent.agent.name} · ${isAssigned(agent.agent.id, skillKey) ? '已启用，点击停用' : '未启用，点击启用'}`"
      :aria-pressed="isAssigned(agent.agent.id, skillKey)"
      :disabled="busy || store.assigning"
      @click="toggle(agent.agent.id)"
    >
      <AgentIcon :id="agent.agent.id" :name="agent.agent.name" :size="15" />
      <i v-if="isAssigned(agent.agent.id, skillKey)" class="dot"></i>
    </button>
    <button v-if="extra" type="button" class="strip-more" :title="expanded ? '收起' : `还有 ${extra} 个 Agent`" @click="expanded = !expanded">
      {{ expanded ? '收起' : `+${extra}` }}
    </button>
  </div>
</template>

<style scoped>
.badge-strip { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--border-soft); }
.strip-label { margin-right: 3px; color: var(--faint); font-size: 9.5px; letter-spacing: 0.04em; }
.badge-agent { position: relative; display: grid; place-items: center; width: 24px; height: 24px; padding: 3px; border: 1px solid var(--border-soft); border-radius: 7px; background: var(--bg-soft); cursor: pointer; transition: background-color 0.14s, border-color 0.14s, transform 0.14s; }
.badge-agent:hover:not(:disabled) { transform: translateY(-1px); border-color: var(--border); }
.badge-agent :deep(.agent-icon) { opacity: 0.4; filter: grayscale(1); transition: opacity 0.14s, filter 0.14s; }
.badge-agent.on { background: var(--green-soft); border-color: color-mix(in srgb, var(--green) 38%, var(--border)); }
.badge-agent.on :deep(.agent-icon), .badge-agent:hover:not(:disabled) :deep(.agent-icon) { opacity: 1; filter: none; }
.badge-agent.external { background: var(--amber-soft); border-color: color-mix(in srgb, var(--amber) 34%, var(--border)); }
.badge-agent:disabled { cursor: wait; opacity: 0.6; }
.dot { position: absolute; right: 1px; bottom: 1px; width: 4px; height: 4px; border-radius: 50%; background: var(--green); border: 1px solid var(--panel-solid); }
.strip-more { padding: 2px 5px; border: 1px solid var(--border-soft); border-radius: 6px; background: none; color: var(--faint); font: inherit; font-size: 9.5px; cursor: pointer; }
.strip-more:hover { color: var(--text); border-color: var(--border); }
</style>
