<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import * as api from "../api/maintenance";
import { revealPath, setSkillsRoot } from "../api/tauri";
import { loadAll, store } from "../store";
import ConfirmDialog from "./ConfirmDialog.vue";

const props = withDefaults(defineProps<{ provider?: "local" | "webdav" }>(), { provider: "local" });
const emit = defineEmits<{ busyChange: [busy: boolean] }>();
const target = reactive<api.SkillBackupTarget>({ location: "", username: "", webdav: false });
const password = ref("");
const passphrase = ref("");
const busy = ref(false);
const message = ref("");
const failed = ref(false);
const snapshots = ref<api.SkillBackupItem[]>([]);
const historyLoaded = ref(false);
const selected = ref("");
const restored = ref("");
const ready = ref(false);
const attempted = ref(false);
const passphraseLength = computed(() => [...passphrase.value].length);
const passphraseBytes = computed(() => new TextEncoder().encode(passphrase.value).length);
const passphraseValid = computed(() => passphraseLength.value >= 12 && passphraseBytes.value <= 1024);
const passphraseHint = computed(() => passphraseBytes.value > 1024 ? "口令过长，请控制在 1024 字节以内。" : passphraseLength.value < 12 ? `至少需要 12 个字符，当前 ${passphraseLength.value} 个，还需 ${12 - passphraseLength.value} 个。` : "口令长度符合要求；恢复时需要输入同一口令。");
const drafts = { local: { location: "", username: "", webdav: false }, webdav: { location: "", username: "", webdav: true } };
watch(busy, value => emit("busyChange", value), { flush: "sync" });

async function run(task: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; failed.value = false; message.value = "";
  try { await task(); }
  catch (e) { failed.value = true; message.value = String(e); }
  finally { busy.value = false; }
}
onMounted(() => run(async () => {
  try {
    const saved = await api.skillBackupTarget();
    Object.assign(drafts[saved.webdav ? "webdav" : "local"], saved);
    Object.assign(target, drafts[props.provider]);
  } finally { ready.value = true; }
}));
watch(() => props.provider, value => {
  if (!ready.value) return;
  Object.assign(drafts[target.webdav ? "webdav" : "local"], target);
  Object.assign(target, drafts[value]);
});
watch(() => [target.location, target.username, target.webdav, password.value], () => {
  snapshots.value = []; selected.value = ""; historyLoaded.value = false;
  restored.value = "";
  message.value = ""; failed.value = false;
});
watch(passphrase, () => { message.value = ""; failed.value = false; });
async function refresh() {
  snapshots.value = await api.skillBackupList({ ...target }, password.value);
  selected.value = snapshots.value[0]?.name || "";
  historyLoaded.value = true;
}
function load() {
  return run(async () => {
    await refresh();
    message.value = snapshots.value.length ? `找到 ${snapshots.value.length} 份备份。` : "这个位置还没有备份。";
  });
}
function chooseFolder() {
  return run(async () => {
    const path = await api.pickBackupFolder();
    if (path) target.location = path;
  });
}
const confirmAction = ref<{ title: string; message: string; run: () => Promise<void> } | null>(null);

function doCreate() {
  return run(async () => {
    const result = await api.skillBackupCreate({ ...target }, password.value, passphrase.value);
    const item = { name: result.name, created: Number(result.name.split("-")[1]) };
    snapshots.value = [item, ...snapshots.value.filter(snapshot => snapshot.name !== item.name)];
    selected.value = item.name;
    historyLoaded.value = true;
    message.value = `已备份 ${result.files} 个文件。`;
    try { await refresh(); } catch { message.value += " 列表暂未刷新，可稍后重试。"; }
  });
}

function validateForm() {
  attempted.value = true;
  const missingLocation = !target.location.trim();
  if (!missingLocation && passphraseValid.value) return true;
  failed.value = true;
  message.value = missingLocation ? `请先${target.webdav ? '填写 WebDAV 文件夹地址' : '选择或填写备份文件夹'}。` : passphraseHint.value;
  document.getElementById(missingLocation ? "backup-location" : "backup-passphrase")?.focus();
  return false;
}

function create() {
  if (busy.value || !validateForm()) return;
  if (!target.webdav) return doCreate();
  confirmAction.value = {
    title: "上传到 WebDAV",
    message: "将向这个 WebDAV 文件夹上传加密技能快照，是否继续？",
    run: () => doCreate(),
  };
}
function restore() {
  if (busy.value || !validateForm()) return;
  return run(async () => {
    const result = await api.skillBackupRestore({ ...target }, password.value, passphrase.value, selected.value);
    restored.value = result.path;
    message.value = `已将 ${result.files} 个文件恢复到新目录，当前技能库未被覆盖。`;
  });
}
function doActivate() {
  return run(async () => { await setSkillsRoot(restored.value); await loadAll(); message.value = "已切换到恢复的技能库。"; });
}

function activate() {
  confirmAction.value = {
    title: "切换技能库",
    message: "将恢复目录设为当前技能库。原目录仍保留，需要时可从侧栏的中央仓库切回。是否继续？",
    run: () => doActivate(),
  };
}

async function runConfirm() {
  const action = confirmAction.value;
  confirmAction.value = null;
  if (action) await action.run();
}
const label = (item: api.SkillBackupItem) => `${new Date(item.created * 1000).toLocaleString()} · ${item.name.split("-")[2]?.slice(0, 6)}`;
</script>

<template>
  <section class="card skill-backup">
    <div class="backup-layout">
      <div class="backup-setup">
        <header class="backup-heading"><h3>加密技能备份</h3><span class="backup-destination">{{ target.webdav ? 'WebDAV' : '本地 / 网盘文件夹' }}</span></header>
        <label for="backup-location">{{ target.webdav ? "WebDAV 文件夹地址" : "备份文件夹" }}</label>
        <div class="backup-field">
          <input id="backup-location" v-model.trim="target.location" class="input" :disabled="busy" :placeholder="target.webdav ? 'https://nas.example.com/dav/skills/' : 'D:/SkillBackups'" />
          <button v-if="!target.webdav" class="btn" :disabled="busy" @click="chooseFolder">选择文件夹</button>
        </div>
        <div v-if="target.webdav" class="backup-credentials">
          <label>账号<input v-model="target.username" class="input" :disabled="busy" autocomplete="off" /></label>
          <label>应用密码<input v-model="password" type="password" class="input" :disabled="busy" autocomplete="off" /></label>
        </div>
        <p v-if="target.webdav">填写服务商提供的 HTTPS 地址，目录需已创建。成功读取后记住地址和账号，密码只在当前页面使用。</p>
        <label for="backup-passphrase">备份口令<input id="backup-passphrase" v-model="passphrase" type="password" class="input" :disabled="busy" :aria-invalid="(attempted || !!passphrase) && !passphraseValid" autocomplete="new-password" aria-describedby="backup-passphrase-hint backup-scope" placeholder="至少 12 个字符；恢复时输入同一口令" /></label>
        <p id="backup-passphrase-hint" class="passphrase-hint" :class="{ invalid: (attempted || !!passphrase) && !passphraseValid }" role="status">{{ passphraseHint }}</p>
        <p id="backup-scope" class="backup-scope"><b>备份范围：</b>技能文件（最多 2 GiB），跳过隐藏文件、常见凭证文件和缓存；不含 Git 历史、MCP 库或 Agent 配置。口令遗失无法恢复。</p>
        <div class="backup-actions create-actions">
          <button class="btn primary" :disabled="busy || !ready" @click="create">创建加密备份</button>
          <span v-if="busy" role="status">正在处理…</span>
        </div>
        <p v-if="message" class="backup-result" role="status" :class="{ failed }">{{ message }}</p>
      </div>
      <div class="backup-versions">
        <section class="backup-history" aria-label="备份历史">
          <header class="history-heading"><div><h4>备份历史与恢复 <span v-if="historyLoaded">{{ snapshots.length }}</span></h4><span v-if="snapshots.length" class="latest-backup">最近：{{ new Date(snapshots[0].created * 1000).toLocaleString() }}</span></div><button class="btn" :disabled="busy || !ready || !target.location" @click="load">读取备份列表</button></header>
          <div v-if="snapshots.length" class="backup-field backup-restore">
            <select v-model="selected" class="input" aria-label="选择备份版本" :disabled="busy">
              <option v-for="item in snapshots" :key="item.name" :value="item.name">{{ label(item) }}</option>
            </select>
            <button class="btn" :disabled="busy || !selected" @click="restore">恢复到新目录</button>
          </div>
          <p v-else class="history-empty">{{ historyLoaded ? '这个位置还没有备份。' : '选择备份位置后，读取已有版本。' }}</p>
        </section>
        <div v-if="restored" class="restored">
          <p>{{ restored }}</p>
          <div class="backup-actions">
            <button class="btn" :disabled="busy" @click="run(() => revealPath(restored))">打开恢复目录</button>
            <button class="btn" :disabled="busy || restored === store.config?.skills_root" @click="activate">设为当前技能库</button>
          </div>
        </div>
      </div>
    </div>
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
.skill-backup { margin-bottom:18px; container-type:inline-size; }
.backup-layout { display:grid; grid-template-columns:minmax(0,1fr); }
.backup-setup,.backup-versions { min-width:0; }
h3 { font-size:15px; }
.backup-heading,.history-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 16px; }
.backup-destination,.latest-backup { color:var(--faint); font-size:11px; }
.provider-options { margin-top:14px; }
p { font-size:12px; line-height:1.8; color:var(--muted); margin:10px 0; overflow-wrap:anywhere; }
label { display:block; font-size:12px; margin:12px 0; }
.input { margin-top:6px; }
.backup-actions,.backup-field { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.backup-field .input { flex:1; min-width:180px; }
.backup-field .btn { white-space:nowrap; }
.backup-credentials { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; }
.backup-scope { font-size:11.5px; }
.backup-scope b { color:var(--muted); font-weight:500; }
.create-actions { margin-top:14px; }
.backup-history,.restored { border-top:1px solid var(--border); margin-top:18px; padding-top:14px; }
.history-heading h4 { margin:0; color:var(--text); font-size:12px; font-weight:600; }
.history-heading h4 span { margin-left:5px; color:var(--faint); font-size:11px; font-weight:400; }
.latest-backup { display:block; margin-top:4px; }
.backup-restore { margin-top:8px; }
.history-empty { font-size:11.5px; color:var(--faint); }
.backup-result { padding:8px 10px; border-radius:5px; background:var(--bg-soft); }
.failed { color:var(--red); }
.passphrase-hint { margin-top:-6px; font-size:11.5px; }
.passphrase-hint.invalid { color:var(--red); }
@container (min-width:1100px) {
  .backup-layout { grid-template-columns:minmax(0,1.2fr) minmax(0,1fr); gap:32px; align-items:start; }
  .backup-versions { border-left:1px solid var(--border); padding-left:32px; }
  .backup-history { border-top:0; margin-top:0; padding-top:0; }
  .history-heading { min-height:26px; }
}
</style>
