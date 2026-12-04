<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { store, ui, navigate } from "../store";
import AttentionStrip from "../components/AttentionStrip.vue";
import AgentManager from "../components/AgentManager.vue";
import AgentOwnedSkills from "../components/AgentOwnedSkills.vue";
import AgentConfig from "./AgentConfig.vue";
import DeployAllDialog from "../components/DeployAllDialog.vue";
import { useAttention } from "../composables/useAttention";

// 页签状态放在全局 ui 里：设置页的「管理路径 / 去开启 Agent」需要直接落到「本机工具」，
// 若用组件内局部状态，跳转过去永远停在默认的「部署同步」。
const tab = computed(() => ui.agentTab);
const deployAllOpen = ref(false);
const pathAgentId = ref("");
let pathOpener: HTMLElement | null = null;
function configurePath(agentId: string, opener: EventTarget | null) {
  if (pathAgentId.value) return;
  pathOpener = opener instanceof HTMLElement ? opener : null;
  pathAgentId.value = agentId;
}
async function closePathEditor() {
  pathAgentId.value = "";
  await nextTick();
  if (pathOpener?.isConnected) pathOpener.focus();
  pathOpener = null;
}
watch(tab, () => { if (pathAgentId.value) void closePathEditor(); });
const { unassigned } = useAttention();
function setTab(next: "deploy" | "tools" | "owned") {
  navigate("agents", { agentId: ui.agentId || undefined, agentTab: next });
}
</script>

<template>
  <div class="agents-page">
    <header class="page-head">
      <div>
        <h1>Agents</h1>
        <p class="sub">{{ store.agents.length }} 个已接入 Agent</p>
      </div>
      <div class="head-actions">
        <button v-if="unassigned.length" class="inventory-link" type="button" @click="navigate('skills', { skillsUnassigned: true })">未分配技能 <span>{{ unassigned.length }}</span> →</button>
        <button v-if="store.agents.length && tab === 'deploy'" class="btn" type="button" @click="deployAllOpen = true">全部部署</button>
      </div>
    </header>

    <nav class="agent-tabs" aria-label="Agents 视图">
      <button type="button" :class="{ active: tab === 'deploy' }" :aria-selected="tab === 'deploy'" @click="setTab('deploy')">部署同步 <span>{{ store.agents.length }}</span></button>
      <button type="button" :class="{ active: tab === 'tools' }" :aria-selected="tab === 'tools'" @click="setTab('tools')">本机工具</button>
      <button type="button" :class="{ active: tab === 'owned' }" :aria-selected="tab === 'owned'" @click="setTab('owned')">自有技能</button>
    </nav>

    <template v-if="tab === 'deploy'">
      <AttentionStrip />
      <AgentConfig @configure-path="configurePath" />
    </template>
    <AgentManager v-else-if="tab === 'tools'" />
    <AgentOwnedSkills v-else />

    <AgentManager v-if="pathAgentId" :key="pathAgentId" editor-only :edit-agent-id="pathAgentId" @close="closePathEditor" />
    <DeployAllDialog :open="deployAllOpen" @close="deployAllOpen = false" />
  </div>
</template>

<style scoped>
.page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
h1 { font-size: 26px; font-weight: 700; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.head-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.inventory-link { padding: 5px 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.inventory-link:hover { color: var(--text); }
.inventory-link span { margin: 0 3px; font-variant-numeric: tabular-nums; }
.agent-tabs { display: flex; gap: 4px; padding: 3px; margin-bottom: 16px; border-bottom: 1px solid var(--border); width: fit-content; }
.agent-tabs button { display: inline-flex; align-items: center; gap: 7px; padding: 6px 14px; border: 1px solid transparent; border-radius: 8px; background: none; color: var(--muted); font: inherit; font-size: 12.5px; cursor: pointer; }
.agent-tabs button:hover { color: var(--text); }
.agent-tabs button.active { background: var(--panel-solid); border-color: var(--border); color: var(--text); font-weight: 600; }
.agent-tabs span { color: var(--faint); font-size: 10.5px; }
@media (max-width: 760px) { .page-head { align-items: flex-start; flex-direction: column; } }
</style>
