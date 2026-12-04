<script setup lang="ts">
import { computed, ref } from "vue";
import { deployModeDialog, closeDeployModeDialog } from "../composables/useSkillAssignments";
import { convertAgentDeployMode } from "../api/tauri";
import { assignSkills, loadAll, store, toast } from "../store";
import { useEsc } from "../composables/useEsc";

const working = ref(false);

const agentName = computed(() => {
  const id = deployModeDialog.agentId;
  return store.agents.find((a) => a.agent.id === id)?.agent.name || id;
});

const skillLabel = computed(() => {
  if (deployModeDialog.skillName) return deployModeDialog.skillName;
  const key = deployModeDialog.skillKey;
  return store.skills.find((s) => s.key === key)?.name || key.split("/").pop() || key;
});

const defaultHint = computed<"junction" | "copy">(() => {
  const agent = store.agents.find((a) => a.agent.id === deployModeDialog.agentId);
  return agent?.deploy_mode === "copy" ? "copy" : "junction";
});

function close() {
  if (working.value || store.assigning) return;
  closeDeployModeDialog();
}

useEsc(close);

async function choose(mode: "junction" | "copy") {
  if (working.value || store.assigning || !deployModeDialog.open) return;
  const { agentId, skillKey, intent, currentMode, onDone } = deployModeDialog;
  if (intent === "convert" && currentMode === mode) {
    closeDeployModeDialog();
    return;
  }
  working.value = true;
  try {
    if (intent === "convert") {
      const r = await convertAgentDeployMode(agentId, mode, skillKey);
      await loadAll(true);
      toast(r.summary, r.ok ? "success" : "error");
      closeDeployModeDialog();
      onDone?.(r.ok);
    } else {
      const ok = await assignSkills([
        { agent_id: agentId, skill_key: skillKey, enabled: true, deploy_mode: mode },
      ]);
      closeDeployModeDialog();
      onDone?.(ok);
    }
  } catch (e) {
    toast(String(e), "error");
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <div v-if="deployModeDialog.open" class="modal-mask" @click.self="close">
    <div class="modal mode-picker-modal" role="dialog" aria-modal="true" aria-label="选择技能分配方式">
      <div class="modal-head">
        <b>{{ deployModeDialog.intent === "convert" ? "切换分配方式" : "选择分配方式" }} · {{ skillLabel }}</b>
        <button class="btn ghost" :disabled="working || store.assigning" aria-label="关闭" @click="close">✕</button>
      </div>
      <div class="modal-body">
        <p class="picker-sub">
          <template v-if="deployModeDialog.intent === 'convert'">
            将 <b>{{ agentName }}</b> 中的「{{ skillLabel }}」切换为另一种落地方式，源文件始终保留在技能库中。
          </template>
          <template v-else>
            选择如何将「{{ skillLabel }}」分配给 <b>{{ agentName }}</b>：
          </template>
        </p>
        <div class="picker-options">
          <button
            type="button"
            class="picker-option"
            :class="{ current: deployModeDialog.intent === 'convert' && deployModeDialog.currentMode === 'junction' }"
            :disabled="working || store.assigning"
            @click="choose('junction')"
          >
            <div class="option-head">
              <span class="option-title">软连接（Junction）</span>
              <span v-if="deployModeDialog.intent === 'convert' && deployModeDialog.currentMode === 'junction'" class="badge green">当前方式</span>
              <span v-else-if="deployModeDialog.intent === 'enable' && defaultHint === 'junction'" class="badge blue">推荐</span>
            </div>
            <p>通过 Windows 目录联接指向技能库，零额外磁盘占用，源文件改动实时生效。</p>
          </button>

          <button
            type="button"
            class="picker-option"
            :class="{ current: deployModeDialog.intent === 'convert' && deployModeDialog.currentMode === 'copy' }"
            :disabled="working || store.assigning"
            @click="choose('copy')"
          >
            <div class="option-head">
              <span class="option-title">直接复制（Copy）</span>
              <span v-if="deployModeDialog.intent === 'convert' && deployModeDialog.currentMode === 'copy'" class="badge green">当前方式</span>
              <span v-else-if="deployModeDialog.intent === 'enable' && defaultHint === 'copy'" class="badge blue">推荐</span>
            </div>
            <p>复制实体目录并写入受管标记（不动源文件），兼容 Google Antigravity 等跳过软连接的工具。</p>
          </button>
        </div>
      </div>
      <div class="modal-foot">
        <span class="picker-tip">已分配技能可在行尾徽章查看方式并随时互转</span>
        <button class="btn" :disabled="working || store.assigning" @click="close">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mode-picker-modal {
  max-width: 480px;
}
.picker-sub {
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.7;
  margin-bottom: 14px;
}
.picker-sub b {
  color: var(--text);
}
.picker-options {
  display: grid;
  gap: 10px;
}
.picker-option {
  text-align: left;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--panel-2);
  color: var(--text);
  cursor: pointer;
  box-shadow: var(--glass-highlight);
  transition: border-color 0.16s, background-color 0.16s, transform 0.14s, box-shadow 0.16s;
}
.picker-option:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--nav-active-bg);
  transform: translateY(-1px);
  box-shadow: var(--shadow-sm), var(--glass-highlight);
}
.picker-option.current {
  border-color: color-mix(in srgb, var(--green) 50%, var(--border));
  background: var(--green-soft);
}
.picker-option:disabled {
  opacity: 0.6;
  cursor: wait;
}
.option-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.option-title {
  font-size: 13.5px;
  font-weight: 650;
}
.picker-option p {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.6;
}
.picker-tip {
  margin-right: auto;
  font-size: 11px;
  color: var(--faint);
}
</style>
