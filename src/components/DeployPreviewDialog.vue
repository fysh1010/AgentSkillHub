<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { DiffItem } from "../types";

/**
 * 部署预览弹窗：全局 Agent 与项目 Agent 共用同一套「差异 → 干跑 → 确认部署 → 回滚」流程。
 * 关闭与 Esc 由宿主控制，这里只负责内容、焦点归还与回滚二次确认。
 */
const props = defineProps<{ open: boolean; title: string; diff: DiffItem[]; busy: boolean; mode: "junction" | "copy" }>();
const emit = defineEmits<{ close: []; dryRun: []; deploy: []; rollback: [] }>();
const panel = ref<HTMLElement | null>(null);
const rollbackArmed = ref(false);
let opener: HTMLElement | null = null;

const actionable = computed(() => props.diff.filter(item => item.kind !== "keep" && item.kind !== "external" && item.kind !== "skip"));

watch(() => props.open, async open => {
  if (open) {
    rollbackArmed.value = false;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    await nextTick();
    panel.value?.querySelector<HTMLElement>("button")?.focus();
    return;
  }
  await nextTick();
  if (opener?.isConnected) opener.focus();
  opener = null;
});

function requestRollback() {
  if (props.busy) return;
  if (!rollbackArmed.value) {
    rollbackArmed.value = true;
    return;
  }
  rollbackArmed.value = false;
  emit("rollback");
}

function diffLabel(kind: string): string {
  const map: Record<string, string> = {
    to_create: "待创建",
    to_remove: "待移除",
    to_replace: "待替换",
    keep: "保持",
    external: "外部保留",
    conflict: "冲突",
    expand_parent_link: "迁移整目录",
    skip: "跳过",
  };
  return map[kind] || kind;
}

function diffTone(kind: string): string {
  if (kind === "to_create" || kind === "to_replace") return "blue";
  if (kind === "to_remove") return "red";
  if (kind === "external" || kind === "skip") return "gray";
  if (kind === "conflict") return "amber";
  if (kind === "expand_parent_link") return "amber";
  return "green";
}
</script>

<template>
  <div v-if="open" class="modal-mask" @click.self="!busy && emit('close')">
    <div ref="panel" class="modal deploy-preview-modal" role="dialog" aria-modal="true" aria-label="技能部署预览">
      <div class="modal-head">
        <b>{{ title }}</b>
        <button class="btn ghost" :disabled="busy" aria-label="关闭部署预览" @click="emit('close')">✕</button>
      </div>
      <div class="modal-body">
        <div class="preview-note">
          <template v-if="mode === 'copy'">
            以下操作将以「直接复制」方式同步「技能配置」到 Agent 的 skills 目录（复制受管副本并写入标记，不改写源文件；不会触碰用户的外部实体目录）。
          </template>
          <template v-else>
            以下操作将以「软连接（Junction）」方式同步「技能配置」到 Agent 的 skills 目录（创建/删除目录联接，源文件不动）。
          </template>
        </div>
        <table class="diff-table">
          <thead>
            <tr>
              <th>操作</th>
              <th>技能</th>
              <th>链接路径 / 说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in diff" :key="index" :class="item.kind">
              <td><span class="badge" :class="diffTone(item.kind)">{{ diffLabel(item.kind) }}</span></td>
              <td>{{ item.skill_key }}</td>
              <td class="cell-path" :title="item.link_path">
                {{ item.link_path }}
                <div v-if="item.current_target" class="cell-sub">当前: {{ item.current_target }}</div>
                <div v-if="item.expected_target" class="cell-sub">目标: {{ item.expected_target }}</div>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!actionable.length" class="empty" style="padding: 24px">
          配置已与实况一致，无需部署。
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn danger" style="margin-right: auto" :disabled="busy" :title="rollbackArmed ? '再次点击确认回滚到上次部署前' : '把该 Agent 的部署恢复到上次部署前'" @click="requestRollback">
          {{ rollbackArmed ? "确认回滚？" : "回滚上次部署" }}
        </button>
        <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn" :disabled="busy" @click="emit('dryRun')">仅预览（干跑）</button>
        <button class="btn primary" :disabled="busy" @click="emit('deploy')">确认部署</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.deploy-preview-modal { max-width: 720px; }
.preview-note { margin-bottom: 12px; padding: 8px 10px; border-radius: 6px; background: var(--bg-soft); color: var(--muted); font-size: 12px; line-height: 1.6; }
.diff-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.diff-table th { padding: 7px 8px; border-bottom: 1px solid var(--border); color: var(--faint); font-weight: 500; text-align: left; }
.diff-table td { padding: 7px 8px; border-bottom: 1px solid var(--border-soft); vertical-align: top; }
.diff-table tr.to_remove td { background: var(--red-soft); }
.diff-table tr.to_create td, .diff-table tr.to_replace td { background: var(--accent-soft); }
.diff-table tr.conflict td { background: var(--amber-soft); }
.cell-path { font: 11px Consolas, monospace; overflow-wrap: anywhere; }
.cell-sub { margin-top: 3px; color: var(--faint); }
</style>
