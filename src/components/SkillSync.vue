<script lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue";
import * as api from "../api/maintenance";
import { loadAll, store, toast } from "../store";

// 保留同步状态，切换设置页签再回来也能看到当前阶段和最终结果。
const busy = ref(false);
const message = ref("");
const failed = ref(false);
const progress = ref<api.SkillSyncProgress>();
const phase = ref("");
const elapsed = ref(0);
const logs = ref<{ time: string; level: string; message: string }[]>([]);
function appendLog(level: string, text: string) {
  logs.value.push({ time: new Date().toLocaleTimeString(), level, message: text });
  if (logs.value.length > 300) logs.value.splice(0, logs.value.length - 300);
}
</script>

<script setup lang="ts">
import ConfirmDialog from "./ConfirmDialog.vue";

const settings = reactive<api.SkillSyncSettings>({ repository: "", branch: "main", whole_repository: false });
const ready = ref(false);
const logPanel = ref<HTMLElement | null>(null);
const statusLabel = computed(() => progress.value?.label ?? phase.value);
watch(() => logs.value[logs.value.length - 1], async () => {
  await nextTick();
  if (logPanel.value) logPanel.value.scrollTop = logPanel.value.scrollHeight;
});
onMounted(async () => {
  try { Object.assign(settings, await api.skillSyncSettings()); }
  catch (e) { message.value = String(e); failed.value = true; appendLog("error", message.value); }
  finally { ready.value = true; }
});
async function run(label: string, action: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  failed.value = false;
  message.value = "";
  progress.value = undefined;
  phase.value = label;
  elapsed.value = 0;
  logs.value = [];
  appendLog("info", label);
  const start = performance.now();
  const tick = () => { elapsed.value = Math.floor((performance.now() - start) / 1000); };
  const timer = window.setInterval(tick, 1000);
  try { await action(); appendLog("success", message.value || "操作完成"); }
  catch (e) {
    message.value = `${statusLabel.value}失败：${String(e)}`;
    failed.value = true;
    appendLog("error", message.value);
    toast(message.value, "error");
  } finally {
    window.clearInterval(timer);
    tick();
    busy.value = false;
  }
}
async function save() {
  await api.saveSkillSyncSettings({ ...settings, repository: settings.repository.trim(), branch: settings.branch.trim() });
}
async function saveSettings() {
  await run("保存仓库设置", async () => {
    await save();
    message.value = "仓库设置已保存。两台电脑使用同一仓库和分支即可共享技能。";
  });
}
async function detect(repository?: string) {
  await run(repository ? "读取远端分支" : "读取本地仓库", async () => {
    Object.assign(settings, await api.detectSkillGit(repository));
    message.value = `已读取分支 ${settings.branch}，可以直接推送或拉取。`;
  });
}
const confirmAction = ref<{ title: string; message: string; run: () => Promise<void> } | null>(null);

async function doSync(operation: "connect" | "push" | "pull") {
  await run("保存仓库设置", async () => {
    await save();
    appendLog("info", "仓库设置已保存，开始执行同步。");
    message.value = await api.skillSyncRun(operation, (update) => {
      progress.value = update;
      appendLog("info", `第 ${update.step} / ${update.total} 步 · ${update.label}`);
    }, entry => appendLog(entry.level, entry.message));
    toast(message.value, "success");
    if (operation !== "connect") void loadAll();
  });
}

function sync(operation: "connect" | "push" | "pull") {
  if (operation !== "connect") {
    const target = `${settings.repository}（${settings.branch}）`;
    const warning = settings.whole_repository
      ? operation === "push"
        ? `将按 Git 规则把 ${store.config?.skills_root} 的仓库改动推送到 ${target}。已跟踪的本机配置也会同步，请确认仓库访问权限和待推送内容。`
        : `将从 ${target} 拉取整个仓库到 ${store.config?.skills_root}，已跟踪的配置也会随远端更新。遇到文件冲突或分支分叉时停止。`
      : operation === "push"
        ? `将把 ${store.config?.skills_root} 中的技能提交并推送到 ${target}。请确认技能文件及 Git 历史中没有密钥或私人资料。`
        : `将从 ${target} 拉取技能到 ${store.config?.skills_root}。遇到文件冲突或分支分叉时停止。`;
    confirmAction.value = {
      title: operation === "push" ? "推送到远端仓库" : "从远端仓库拉取",
      message: `${warning}是否继续？`,
      run: () => doSync(operation),
    };
    return;
  }
  void doSync(operation);
}

async function runConfirm() {
  const action = confirmAction.value;
  confirmAction.value = null;
  if (action) await action.run();
}
async function copyLogs() {
  try {
    await navigator.clipboard.writeText(logs.value.map(entry => `[${entry.time}] [${entry.level}] ${entry.message}`).join("\n"));
    toast("已复制脱敏日志", "success");
  } catch (e) { toast(`复制日志失败：${String(e)}`, "error"); }
}
</script>

<template>
  <section class="card sync-card">
    <h3>GitHub / Git 同步</h3>
    <p>支持 GitHub、GitLab、Gitea 和其他 HTTPS / SSH Git 服务器。已有仓库可以直接读取地址和分支；新电脑只需填写相同的仓库地址。</p>
    <label>仓库地址<input v-model="settings.repository" class="input" placeholder="owner/my-skills 或 HTTPS / SSH 地址" :disabled="busy || !ready" /></label>
    <div class="sync-actions">
      <button class="btn" :disabled="busy || !ready" @click="detect()">读取本地仓库</button>
      <button class="btn" :disabled="busy || !ready || !settings.repository.trim()" @click="detect(settings.repository)">读取远端分支</button>
    </div>
    <label>分支<input v-model="settings.branch" class="input" placeholder="main" :disabled="busy || !ready" /></label>
    <label class="sync-mode"><input v-model="settings.whole_repository" type="checkbox" :disabled="busy || !ready" />按 Git 同步整个仓库</label>
    <p v-if="settings.whole_repository">适合自己的私有仓库。使用现有 Git 忽略规则；已跟踪的配置照常同步，工具不再过滤文件。推送前会先拉取能安全应用的远端更新，遇到冲突或分叉会停止。</p>
    <p v-else>仅同步技能并检查常见凭证。已有仓库如果跟踪了其他文件，可以勾选「按 Git 同步整个仓库」继续使用。</p>
    <div class="sync-actions">
      <button class="btn" :disabled="busy || !ready" @click="saveSettings">保存仓库</button>
      <button class="btn" :disabled="busy || !ready || !settings.repository.trim()" @click="sync('connect')">连接 / 登录</button>
      <button class="btn primary" :disabled="busy || !ready || !settings.repository.trim()" @click="sync('push')">{{ settings.whole_repository ? '推送仓库' : '推送技能' }} ↑</button>
      <button class="btn" :disabled="busy || !ready || !settings.repository.trim()" @click="sync('pull')">{{ settings.whole_repository ? '拉取仓库' : '拉取技能' }} ↓</button>
    </div>
    <div v-if="busy" class="sync-progress">
      <div class="sync-progress-label">
        <span role="status">{{ progress ? `第 ${progress.step} / ${progress.total} 步 · ` : "" }}{{ statusLabel }}…</span>
        <span>已用 {{ elapsed }} 秒</span>
      </div>
      <progress v-if="progress && progress.total > 1" :value="progress.step - 1" :max="progress.total" aria-label="已完成的同步步骤" />
      <progress v-else aria-label="正在处理" />
      <p v-if="elapsed >= 15">仍在等待当前步骤完成。Git 单条命令等待超过 90 秒会报超时。</p>
    </div>
    <p v-if="!busy && message" class="sync-result" :class="{ failed }" role="status">{{ message }}<span v-if="elapsed"> · 用时 {{ elapsed }} 秒</span></p>
    <section class="sync-log" aria-label="同步日志">
      <header><b>执行日志</b><span>显示操作步骤与已脱敏的 Git 信息</span><div class="log-actions"><button class="btn ghost" :disabled="!logs.length" @click="copyLogs">复制日志</button><button class="btn ghost" :disabled="busy || !logs.length" @click="logs = []">清空日志</button></div></header>
      <div ref="logPanel" class="sync-log-lines" role="log" aria-live="polite" aria-relevant="additions text" tabindex="0">
        <p v-if="!logs.length" class="log-empty">连接、推送或拉取后，这里会显示执行步骤与失败原因。</p>
        <div v-for="(entry,index) in logs" :key="index" class="sync-log-line" :class="entry.level"><time>{{ entry.time }}</time><pre>{{ entry.message }}</pre></div>
      </div>
    </section>
    <ConfirmDialog
      :open="!!confirmAction"
      :title="confirmAction?.title || '确认操作'"
      :message="confirmAction?.message || ''"
      confirm-text="继续"
      :busy="busy"
      @confirm="runConfirm()"
      @cancel="confirmAction = null"
    />
  </section>
</template>

<style scoped>
.sync-card { margin-bottom:18px; }.sync-card h3 { font-size:15px; }.sync-card p { font-size:12px; line-height:1.8; color:var(--muted); margin:10px 0; }.sync-card label { display:block; font-size:12px; margin:12px 0; }.sync-card input { margin-top:6px; }.sync-card .sync-mode { display:flex; align-items:center; gap:8px; }.sync-card .sync-mode input { margin-top:0; flex:0 0 auto; }.sync-actions { display:flex; align-items:center; flex-wrap:wrap; gap:10px; }.sync-result { white-space:pre-wrap; overflow-wrap:anywhere; }.sync-result.failed { color:var(--red); }
.sync-progress { margin-top:14px; }
.sync-progress-label { display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px 12px; font-size:12px; color:var(--muted); }
.sync-progress progress { display:block; width:100%; height:8px; margin-top:8px; accent-color:var(--accent); }
.sync-log { margin-top:20px; border:1px solid var(--border); border-radius:8px; overflow:hidden; background:var(--bg-soft); }
.sync-log header { display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px; padding:8px 12px; border-bottom:1px solid var(--border); font-size:12px; }
.sync-log header span { font-size:11px; color:var(--muted); }
.sync-log header .log-actions { display:flex; gap:6px; margin-left:auto; }
.sync-log header .btn { padding:3px 6px; font-size:11px; }
.sync-log-lines { min-height:92px; max-height:250px; overflow:auto; padding:8px 12px; }
.sync-log-line { display:grid; grid-template-columns:70px minmax(0,1fr); gap:10px; padding:4px 0; font-size:11px; line-height:1.7; }
.sync-log-line time { color:var(--faint); }
.sync-log-line pre { margin:0; font:11px/1.7 Consolas,"Microsoft YaHei UI",monospace; white-space:pre-wrap; overflow-wrap:anywhere; }
.sync-log-line.command { color:var(--muted); }
.sync-log-line.error { color:var(--red); }
.sync-log-line.success { color:var(--green); }
</style>
