<script setup lang="ts">
import { onMounted, ref } from "vue";
import { store, loadAll, toast } from "../store";
import { gitBackup, exportManifest, importManifest, latestManifest, revealPath } from "../api/tauri";
import SkillBackup from "../components/SkillBackup.vue";
import SkillSync from "../components/SkillSync.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";

type BackupTask = "local" | "git" | "webdav" | "migration";
const task = ref<BackupTask>("local");
const gitLoaded = ref(false);
const showSnapshot = ref(false);
const backupBusy = ref(false);
const tasks: { id: BackupTask; name: string }[] = [
  { id: "local", name: "本地备份" },
  { id: "git", name: "GitHub / Git 同步" },
  { id: "webdav", name: "WebDAV" },
  { id: "migration", name: "环境迁移" },
];
function chooseTask(value: BackupTask) {
  task.value = value;
  if (value === "git") gitLoaded.value = true;
}
async function openLibrary() {
  if (!store.config?.skills_root) return;
  try { await revealPath(store.config.skills_root); } catch (e) { toast(String(e), "error"); }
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

// ---------- 环境清单 ----------
const exportMsg = ref("");
const manifestPath = ref("");
const importMsg = ref("");
const exporting = ref(false);
const importing = ref(false);
async function doExport() {
  if (exporting.value) return;
  exporting.value = true;
  exportMsg.value = "";
  try {
    const path = await exportManifest();
    exportMsg.value = `清单已导出：${path}`;
    toast("环境清单已导出", "success");
  } catch (e) { toast(String(e), "error"); exportMsg.value = String(e); }
  finally { exporting.value = false; }
}
const importConfirm = ref(false);
function doImport() {
  if (importing.value) return;
  if (!manifestPath.value.trim()) { toast("请输入清单文件路径", "error"); return; }
  importConfirm.value = true;
}
async function runImport() {
  importMsg.value = "";
  importing.value = true;
  try {
    const r = await importManifest(manifestPath.value.trim());
    if (r.ok) {
      await loadAll();
      importMsg.value = `✅ ${r.message}${r.missing_skills > 0 ? `（${r.missing_skills} 条指向缺失技能）` : ""}`;
      toast("清单已导入", "success");
    } else {
      toast("导入失败：请确保路径正确", "error");
    }
  } catch (e) { toast(String(e), "error"); importMsg.value = `❌ ${e}`; }
  finally { importing.value = false; importConfirm.value = false; }
}
async function loadLatest() {
  try {
    const p = await latestManifest();
    if (p) manifestPath.value = p;
  } catch { /* 无清单是正常情况 */ }
}

onMounted(() => { void loadLatest(); });
</script>

<template>
  <div class="backups">
    <header class="page-head">
      <div>
        <h1>备份与同步</h1>
        <p class="sub">本地备份、GitHub 同步与环境迁移。</p>
      </div>
    </header>

    <nav class="task-tabs" aria-label="备份任务">
      <button v-for="item in tasks" :key="item.id" type="button" :class="{ active: task === item.id }" :disabled="backupBusy" :aria-pressed="task === item.id" @click="chooseTask(item.id)">{{ item.name }}</button>
    </nav>

    <div v-show="task === 'local' || task === 'webdav'" class="backup-method primary-backup"><SkillBackup :provider="task === 'webdav' ? 'webdav' : 'local'" @busy-change="backupBusy = $event" /></div>
    <div v-if="gitLoaded" v-show="task === 'git'" class="backup-method"><SkillSync /></div>

    <section v-if="task === 'git'" class="block snapshot-block">
      <button class="snapshot-toggle" type="button" :aria-expanded="showSnapshot" @click="showSnapshot = !showSnapshot"><span>本地 Git 快照</span><span>{{ showSnapshot ? '收起' : '展开' }}</span></button>
      <div v-if="showSnapshot">
      <div class="block-head"><h3>记录当前技能库版本</h3><button class="btn" :disabled="backing" @click="doBackup()">{{ backing ? "备份中…" : "创建本地快照" }}</button></div>
      <p class="block-desc">把中央仓库当前状态提交到本地 Git 仓库（{{ store.config?.skills_root || "未设置" }}，无仓库时自动初始化）。如需撤销改动，请使用 Git 工具查看历史并选择版本。</p>
      <button class="btn open-library" :disabled="!store.config?.skills_root" @click="openLibrary">打开技能库目录 ↗</button>
      <input v-model="backupMsg" class="input" style="margin-bottom: 8px" placeholder="快照说明（可选，如：更新 xxx 前备份）" />
      <div v-if="backupMsgOut" class="hint" :class="backupOk ? 'green' : ''">{{ backupMsgOut }}</div>
      </div>
    </section>

    <section v-if="task === 'migration'" class="block migration-block">
      <p class="block-desc">先通过本地备份或 GitHub 同步迁移技能文件，再导入这里的环境清单，恢复技能分配和收藏。</p>
      <div class="migration-actions"><button class="btn" @click="chooseTask('local')">前往本地备份</button><button class="btn" @click="chooseTask('git')">前往 GitHub / Git 同步</button></div>
      <div class="block-head"><h3>环境清单</h3><button class="btn primary" :disabled="exporting" @click="doExport">导出清单</button></div>
      <p class="block-desc">导出全局与项目 Agent 分配、收藏标签和场景包。清单不包含技能文件、MCP 配置或审计日志；新机器须先准备技能文件并确认允许管理的工具。已有项目保留本机路径，清单中路径不存在的新项目会跳过。</p>
      <div v-if="exportMsg" class="hint" :class="exportMsg.startsWith('✅') ? 'green' : ''" style="word-break: break-all">{{ exportMsg }}</div>
      <div class="row" style="margin-top: 12px">
        <input v-model="manifestPath" class="input" placeholder="清单文件路径" />
        <button class="btn" @click="loadLatest()">探测最新</button>
        <button class="btn primary" :disabled="importing" @click="doImport()">校验并导入</button>
      </div>
      <div v-if="importMsg" class="hint" :class="importMsg.startsWith('✅') ? 'green' : ''" style="word-break: break-all">{{ importMsg }}</div>
    </section>

    <ConfirmDialog
      :open="importConfirm"
      title="导入环境清单"
      message="导入清单将覆盖已允许配置的 Agent 的全局技能分配，导入或更新项目分配，并合并收藏标签与场景包。已有项目保留本机路径，不存在的新项目路径会跳过。技能文件不会被改动。是否继续？"
      confirm-text="校验并导入"
      :busy="importing"
      @confirm="runImport()"
      @cancel="importConfirm = false"
    />
  </div>
</template>

<style scoped>
.backups { width: 100%; min-width: 0; }
.page-head { margin-bottom: 18px; }
h1 { font-size: 22px; font-weight: 650; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.task-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; border-bottom: 1px solid var(--border); }
.task-tabs button { padding: 9px 12px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.task-tabs button.active { color: var(--accent); border-bottom-color: var(--accent); font-weight: 600; }
.migration-actions { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:20px; }
.snapshot-toggle { display:flex; align-items:center; justify-content:space-between; width:100%; padding:4px 0 12px; border:0; background:none; font:inherit; font-size:12px; color:var(--muted); cursor:pointer; }
.snapshot-toggle span:last-child { color:var(--accent); font-size:11px; }
.backup-method :deep(.skill-backup), .backup-method :deep(.sync-card) { margin: 0 0 20px; padding: 14px 0 0; border: 0; border-top: 1px solid var(--border); border-radius: 0; background: none; box-shadow: none; }
.primary-backup :deep(.skill-backup) { border-top: 0; }
.block { margin-bottom: 20px; padding-top: 14px; border-top: 1px solid var(--border); }
.migration-block { border-top:0; }
.block-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 8px; }
.block h3 { font-size: 15px; }
.block-desc { color: var(--muted); font-size: 12px; line-height: 1.8; margin: 8px 0 14px; }
.row { display: flex; gap: 10px; align-items: center; }
.row .input { flex: 1; min-width: 0; }
.hint { color: var(--faint); font-size: 12px; margin-top: 12px; }
.hint.green { color: var(--green); }
.open-library { margin-bottom: 10px; }
@media (max-width: 640px) { .row { flex-wrap: wrap; } .row .input { flex-basis: 100%; } }
</style>
