<script setup lang="ts">
import { ref } from "vue";
import { loadAll, store, toast } from "../store";
import { exportManifest, gitBackup, importManifest, latestManifest, revealPath } from "../api/tauri";
import SkillBackup from "../components/SkillBackup.vue";
import SkillSync from "../components/SkillSync.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

/** 嵌入模式：作为「设置 → 备份与同步」页签内容渲染，隐藏独立页面标题。 */
withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });

type BackupTask = "local" | "git" | "webdav" | "manifest";
const task = ref<BackupTask>("local");
const gitLoaded = ref(false);
const showSnapshot = ref(false);
const backupBusy = ref(false);
const tasks: { id: BackupTask; name: string }[] = [
  { id: "local", name: "本地备份" },
  { id: "git", name: "GitHub / Git 同步" },
  { id: "webdav", name: "WebDAV" },
  { id: "manifest", name: "配置清单" },
];
function chooseTask(value: BackupTask) {
  task.value = value;
  if (value === "git") gitLoaded.value = true;
  if (value === "manifest") void refreshLatestManifest();
}
async function openLibrary() {
  if (!store.config?.skills_root) return;
  try { await revealPath(store.config.skills_root); } catch (e) { toast(String(e), "error"); }
}

// ---------- 配置清单（导出 / 导入分配、标签与项目配置） ----------
const manifestPath = ref("");
const manifestExporting = ref(false);
const manifestImporting = ref(false);
const manifestConfirmOpen = ref(false);
const manifestResult = ref("");
const manifestError = ref("");
const manifestMissing = ref(0);
const manifestSkipped = ref(0);

async function refreshLatestManifest() {
  try {
    const latest = await latestManifest();
    if (latest && !manifestPath.value.trim()) manifestPath.value = latest;
  } catch { /* 读取最近清单失败不阻塞其他备份操作。 */ }
}
async function doExportManifest() {
  if (manifestExporting.value) return;
  manifestExporting.value = true;
  manifestError.value = "";
  try {
    const path = await exportManifest();
    manifestPath.value = path;
    manifestResult.value = `已导出到 ${path}`;
    manifestMissing.value = 0;
    manifestSkipped.value = 0;
    toast("配置清单已导出", "success");
  } catch (e) {
    manifestError.value = String(e);
  } finally {
    manifestExporting.value = false;
  }
}
function requestImportManifest() {
  if (!manifestPath.value.trim() || manifestImporting.value) return;
  manifestError.value = "";
  manifestConfirmOpen.value = true;
}
async function doImportManifest() {
  if (manifestImporting.value) return;
  manifestImporting.value = true;
  manifestError.value = "";
  try {
    const result = await importManifest(manifestPath.value.trim());
    manifestResult.value = result.message;
    manifestMissing.value = result.missing_skills ?? 0;
    manifestSkipped.value = result.skipped_projects ?? 0;
    await loadAll(true);
    toast("配置清单已导入", "success");
  } catch (e) {
    manifestError.value = String(e);
  } finally {
    manifestImporting.value = false;
    manifestConfirmOpen.value = false;
  }
}
async function revealManifest() {
  const path = manifestPath.value.trim();
  if (!path) return;
  try { await revealPath(path); } catch (e) { toast(String(e), "error"); }
}

// ---------- Git 快照 ----------
const backing = ref(false);
const backupMsg = ref("");
const backupMsgOut = ref("");
const backupOk = ref(false);
async function doBackup() {
  if (backing.value) return;
  backing.value = true;
  backupMsgOut.value = "";
  try {
    const out = await gitBackup(backupMsg.value);
    backupOk.value = true;
    backupMsgOut.value = `✅ ${out}`;
    backupMsg.value = "";
  } catch (e) { backupOk.value = false; backupMsgOut.value = String(e); }
  finally { backing.value = false; }
}

</script>

<template>
  <div class="backups">
    <header v-if="!embedded" class="page-head">
      <div>
        <h1>备份与同步</h1>
        <p class="sub">本地备份、GitHub 同步与 WebDAV。</p>
      </div>
    </header>
    <p v-else class="sub embedded-sub">本地备份、GitHub 同步与 WebDAV。</p>

    <nav class="task-tabs" aria-label="备份任务">
      <button v-for="item in tasks" :key="item.id" type="button" :class="{ active: task === item.id }" :disabled="backupBusy" :aria-pressed="task === item.id" @click="chooseTask(item.id)">{{ item.name }}</button>
    </nav>

    <div v-show="task === 'local' || task === 'webdav'" class="backup-method primary-backup"><SkillBackup :provider="task === 'webdav' ? 'webdav' : 'local'" @busy-change="backupBusy = $event" /></div>
    <div v-if="gitLoaded" v-show="task === 'git'" class="backup-method"><SkillSync /></div>

    <section v-if="task === 'manifest'" class="block manifest-block" aria-label="配置清单">
      <div class="block-head">
        <h3>配置清单（分配关系与项目设置）</h3>
        <span class="badge blue">不含技能文件</span>
      </div>
      <p class="block-desc">把 Agent 注册表、技能分配关系、收藏标签与项目配置导出为单个 JSON 清单，换机或重装后可导入恢复。技能文件本身由本地备份 / Git 同步 / 加密备份负责，MCP 服务库不包含在清单内。</p>
      <div class="manifest-actions">
        <button class="btn primary" type="button" :disabled="manifestExporting || manifestImporting" @click="doExportManifest">{{ manifestExporting ? "正在导出…" : "导出配置清单" }}</button>
        <button class="btn" type="button" :disabled="!manifestPath.trim() || manifestExporting || manifestImporting" @click="requestImportManifest">{{ manifestImporting ? "正在导入…" : "导入此清单" }}</button>
        <button class="btn" type="button" :disabled="!manifestPath.trim()" @click="revealManifest">打开所在位置 ↗</button>
      </div>
      <label class="field manifest-path-field">
        <span>清单文件路径（导出后自动填入，也可粘贴其他清单路径）</span>
        <input v-model="manifestPath" class="input" type="text" spellcheck="false" autocomplete="off" aria-label="配置清单文件路径" placeholder="例如：~/.agents/skills/agentskillhub-manifest-20260101-120000.json" :disabled="manifestExporting || manifestImporting" />
      </label>
      <p class="block-desc manifest-note">导入会覆盖清单中出现且本机已启用 Agent 的分配关系，收藏标签并入；项目配置按本机已有项目或存在路径合并，路径不存在的项目会被跳过。不会移动或删除任何技能文件。</p>
      <p v-if="manifestError" class="manifest-error" role="alert">{{ manifestError }}</p>
      <div v-if="manifestResult" class="manifest-result" role="status">
        <span>{{ manifestResult }}</span>
        <small v-if="manifestMissing || manifestSkipped">指向缺失技能的分配 {{ manifestMissing }} 条 · 跳过不存在路径的项目 {{ manifestSkipped }} 个</small>
      </div>
    </section>

    <section v-if="task === 'git'" class="block snapshot-block">
      <button class="snapshot-toggle" type="button" :aria-expanded="showSnapshot" @click="showSnapshot = !showSnapshot"><span>本地 Git 快照</span><span>{{ showSnapshot ? '收起' : '展开' }}</span></button>
      <div v-if="showSnapshot">
      <div class="block-head"><h3>记录当前技能库版本</h3><button class="btn" :disabled="backing" @click="doBackup()">{{ backing ? "备份中…" : "创建本地快照" }}</button></div>
      <p class="block-desc">把中央仓库当前状态提交到本地 Git 仓库（{{ store.config?.skills_root || "未设置" }}，无仓库时自动初始化）。如需撤销改动，请使用 Git 工具查看历史并选择版本。</p>
      <button class="btn open-library" :disabled="!store.config?.skills_root" @click="openLibrary">打开技能库目录 ↗</button>
      <input v-model="backupMsg" class="input snapshot-message" placeholder="快照说明（可选，如：更新 xxx 前备份）" />
      <div v-if="backupMsgOut" class="hint" :class="backupOk ? 'green' : ''">{{ backupMsgOut }}</div>
      </div>
    </section>

    <ConfirmDialog
      :open="manifestConfirmOpen"
      title="导入配置清单"
      :message="`将从以下清单覆盖分配关系并合并收藏标签与项目配置：\n${manifestPath.trim()}\n\n技能文件不会移动或删除；导入后可在技能库与 Agents 页检查差异并部署。`"
      confirm-text="确认导入"
      :busy="manifestImporting"
      @confirm="doImportManifest"
      @cancel="manifestConfirmOpen = false"
    />
  </div>
</template>

<style scoped>
.backups { width: 100%; min-width: 0; }
.page-head { margin-bottom: 18px; }
h1 { font-size: 22px; font-weight: 650; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.embedded-sub { margin: 0 0 14px; }
.task-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; border-bottom: 1px solid var(--border); }
.task-tabs button { padding: 9px 12px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.task-tabs button.active { color: var(--accent); border-bottom-color: var(--accent); font-weight: 600; }
.snapshot-toggle { display:flex; align-items:center; justify-content:space-between; width:100%; padding:4px 0 12px; border:0; background:none; font:inherit; font-size:12px; color:var(--muted); cursor:pointer; }
.snapshot-toggle span:last-child { color:var(--accent); font-size:11px; }
.backup-method :deep(.skill-backup), .backup-method :deep(.sync-card) { margin: 0 0 20px; padding: 14px 0 0; border: 0; border-top: 1px solid var(--border); border-radius: 0; background: none; box-shadow: none; }
.primary-backup :deep(.skill-backup) { border-top: 0; }
.block { margin-bottom: 20px; padding-top: 14px; border-top: 1px solid var(--border); }
.block-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 8px; }
.block h3 { font-size: 15px; }
.block-desc { color: var(--muted); font-size: 12px; line-height: 1.8; margin: 8px 0 14px; }
.manifest-block { padding-top: 16px; }
.manifest-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
.manifest-path-field { display: grid; gap: 6px; margin-bottom: 10px; }
.manifest-path-field span { color: var(--muted); font-size: 11.5px; }
.manifest-note { margin-top: 0; }
.manifest-error { margin: 0 0 10px; color: var(--red); font-size: 12px; line-height: 1.7; white-space: pre-wrap; }
.manifest-result { display: grid; gap: 4px; padding: 10px 12px; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); background: var(--bg-soft); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
.manifest-result small { color: var(--muted); font-size: 11px; }
.row { display: flex; gap: 10px; align-items: center; }
.row .input { flex: 1; min-width: 0; }
.snapshot-message { margin-bottom: 8px; }
.hint { color: var(--faint); font-size: 12px; margin-top: 12px; }
.hint.green { color: var(--green); }
.open-library { margin-bottom: 10px; }
@media (max-width: 640px) { .row { flex-wrap: wrap; } .row .input { flex-basis: 100%; } }
</style>
