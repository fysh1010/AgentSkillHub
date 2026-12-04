<script setup lang="ts">
import { ui } from "../store";
import { useEsc } from "../composables/useEsc";
import AgentManager from "./AgentManager.vue";

useEsc(() => { ui.agentToolsOpen = false; });
</script>

<template>
  <Teleport to="body">
    <div v-if="ui.agentToolsOpen" class="modal-mask" @click.self="ui.agentToolsOpen = false">
      <section class="modal tools-modal" role="dialog" aria-modal="true" aria-label="Agent 工具与路径">
        <div class="modal-head">
          <div class="tools-title">
            <b>Agent 工具与路径</b>
            <span>确认本机已安装的工具，设置 Skills / MCP 路径与允许配置范围</span>
          </div>
          <button class="btn ghost" aria-label="关闭" @click="ui.agentToolsOpen = false">✕</button>
        </div>
        <div class="modal-body tools-body">
          <AgentManager />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.tools-modal { max-width: 1080px; width: 94vw; max-height: 88vh; }
.tools-title { display: flex; flex-direction: column; gap: 4px; }
.tools-title b { font-size: 16px; }
.tools-title span { color: var(--muted); font-size: 11.5px; }
.tools-body { padding: 20px 24px 24px; }
</style>
