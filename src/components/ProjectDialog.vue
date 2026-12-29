<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { pickFolder, removeProject, saveProject } from "../api/tauri";
import { selectScope, store, toast, ui } from "../store";
import { useEsc } from "../composables/useEsc";
import { friendlyError } from "../utils/errors";
import ConfirmDialog from "./ConfirmDialog.vue";

const name = ref("");
const path = ref("");
const editingId = ref("");
const saving = ref(false);
const picking = ref(false);
const removeOpen = ref(false);
const removing = ref(false);
const formError = ref("");
const lastAutoName = ref("");
const busy = computed(() => saving.value || picking.value || removing.value || store.assigning);
const existing = computed(() => (store.config?.projects ?? []).find(project => project.id === editingId.value));

function displayPath(value: string) {
  return value.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}
function folderBaseName(value: string) {
  const normalized = displayPath(value).replace(/[\\/]+$/, "");
  return normalized.split(/[\\/]/).filter(Boolean).pop() || "";
}
function close() {
  if (busy.value) return;
  removeOpen.value = false;
  ui.projectDialogOpen = false;
}
function openFor(id: string) {
  const project = (store.config?.projects ?? []).find(item => item.id === id);
  editingId.value = project?.id || "";
  name.value = project?.name || "";
  path.value = project ? displayPath(project.path) : "";
  removeOpen.value = false;
  formError.value = "";
  lastAutoName.value = "";
}
watch(() => [ui.projectDialogOpen, ui.projectDialogId], ([open]) => {
  if (open) openFor(String(ui.projectDialogId || ""));
}, { immediate: true });
// 新建项目时项目名留空，跟随所选文件夹自动补全；用户手动改过名称后不再覆盖。
watch(path, value => {
  if (!ui.projectDialogOpen || editingId.value) return;
  const base = folderBaseName(value);
  if (!base) return;
  if (!name.value.trim() || name.value === lastAutoName.value) {
    name.value = base;
    lastAutoName.value = base;
  }
});
// 用户修改表单后清除上一次提交留下的内联错误，避免旧提示误导。
watch([name, path], () => { if (formError.value) formError.value = ""; });

async function chooseFolder() {
  if (busy.value) return;
  picking.value = true;
  formError.value = "";
  try {
    const picked = await pickFolder();
    if (picked) path.value = displayPath(picked);
  } catch (error) { formError.value = friendlyError(String(error)); }
  finally { picking.value = false; }
}
async function save() {
  if (busy.value) return;
  formError.value = "";
  const folder = path.value.trim();
  if (!folder) { formError.value = "请选择或填写项目文件夹路径"; return; }
  saving.value = true;
  try {
    const before = new Set((store.config?.projects ?? []).map(project => project.id));
    const wasEditing = !!editingId.value;
    store.config = await saveProject({ id: editingId.value, name: name.value.trim(), path: folder, agents: [] });
    const created = (store.config?.projects ?? []).find(project => !before.has(project.id));
    if (created) selectScope(created.id);
    ui.projectDialogOpen = false;
    toast(wasEditing ? (folder !== displayPath(existing.value?.path || "") ? "项目位置已更新，原有分配已保留" : "项目设置已保存") : `项目「${created?.name || folderBaseName(folder)}」已添加`, "success");
  } catch (error) { formError.value = friendlyError(String(error)); }
  finally { saving.value = false; }
}
async function confirmRemove() {
  if (!existing.value || busy.value) return;
  removing.value = true;
  try {
    const id = existing.value.id;
    store.config = await removeProject(id);
    if (ui.projectId === id) {
      const next = (store.config?.projects ?? [])[0];
      selectScope(next?.id || "");
    }
    removeOpen.value = false;
    ui.projectDialogOpen = false;
    toast("项目已移除，已清理本工具创建的项目链接", "success");
  } catch (error) { toast(String(error), "error"); }
  finally { removing.value = false; }
}
useEsc(() => {
  if (!ui.projectDialogOpen || removeOpen.value) return false;
  close();
  return true;
}, { active: () => ui.projectDialogOpen && !removeOpen.value });
</script>

<template>
  <div v-if="ui.projectDialogOpen" class="modal-mask project-dialog-mask" @click.self="close">
    <form class="modal project-form-modal" role="dialog" aria-modal="true" :aria-label="editingId ? '项目设置' : '新建项目'" @submit.prevent="save">
      <div class="modal-head">
        <div><b>{{ editingId ? '项目设置' : '新建项目' }}</b><small>{{ editingId ? '修改名称、文件夹位置或移除项目' : '为本地文件夹建立项目级技能配置' }}</small></div>
        <button class="btn ghost" type="button" :disabled="busy" aria-label="关闭项目弹窗" @click="close">✕</button>
      </div>
      <div class="modal-body">
        <label class="field"><span>项目名称 <em>可留空，默认使用文件夹名</em></span><input id="project-dialog-name" v-model="name" class="input" :disabled="busy" aria-label="项目名称" placeholder="例如：我的网站" maxlength="120" /></label>
        <div class="field">
          <label for="project-dialog-path">项目文件夹</label>
          <div class="path-row">
            <input id="project-dialog-path" v-model="path" class="input project-path-input" :disabled="busy" aria-label="项目文件夹绝对路径" placeholder="选择本地文件夹，或粘贴完整路径" spellcheck="false" autocomplete="off" />
            <button class="btn" type="button" :disabled="busy" @click="chooseFolder">{{ picking ? '选择中…' : '选择文件夹…' }}</button>
          </div>
          <small class="path-input-hint">可直接粘贴完整路径，或点「选择文件夹…」在系统对话框中选择；技能只写入这个项目的 Agent 子目录，不写入全局配置。</small>
          <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
        </div>
        <p v-if="existing" class="existing-hint">已登记 {{ existing.agents.length }} 个 Agent。修改位置会保留已有分配，之后可重新同步项目链接。</p>
      </div>
      <div class="modal-foot project-dialog-foot">
        <button v-if="existing" class="btn danger project-remove-btn" type="button" :disabled="busy" @click="removeOpen = true">移除项目</button>
        <span class="foot-spacer"></span>
        <button class="btn" type="button" :disabled="busy" @click="close">取消</button>
        <button class="btn primary" type="submit" :disabled="busy">{{
          saving ? '保存中…' : editingId ? '保存设置' : '添加项目'
        }}</button>
      </div>
    </form>
    <ConfirmDialog
      :open="removeOpen"
      title="移除项目"
      :message="`将从 AgentSkillHub 移除「${existing?.name || ''}」并清理本工具在项目里创建的链接与受管副本；项目里其它文件不会被删除。`"
      confirm-text="移除项目"
      danger
      :busy="busy"
      @confirm="confirmRemove()"
      @cancel="removeOpen = false"
    />
  </div>
</template>

<style scoped>
.project-dialog-mask { z-index: 70; }
.project-form-modal { width: min(560px, calc(100vw - 36px)); padding: 0; overflow: hidden; border-radius: 14px; }
.modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 18px 22px 12px; }
.modal-head > div { display: grid; gap: 4px; }
.modal-head b { font-size: 16px; letter-spacing: -.01em; }
.modal-head small { color: var(--faint); font-size: 12px; }
.modal-body { display: grid; gap: 15px; padding: 8px 22px 16px; }
.field { display: grid; gap: 7px; font-size: 12px; color: var(--muted); }
.field > span, .field > label { display: flex; align-items: baseline; gap: 7px; font-weight: 550; color: var(--text); }
.field em { font-style: normal; font-weight: 400; color: var(--faint); font-size: 11px; }
.path-row { display: flex; align-items: stretch; gap: 8px; }
.path-row .input { flex: 1; min-width: 0; }
.path-row .btn { flex-shrink: 0; white-space: nowrap; }
.path-input-hint, .existing-hint { color: var(--faint); font-size: 11px; line-height: 1.65; }
.form-error { margin: 0; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--red) 30%, var(--border)); border-radius: 8px; background: color-mix(in srgb, var(--red) 7%, var(--panel)); color: var(--red); font-size: 11.5px; line-height: 1.6; overflow-wrap: anywhere; }
.existing-hint { margin: 0; padding: 9px 11px; border-radius: 8px; background: var(--bg-soft); color: var(--muted); }
.project-dialog-foot { display: flex; align-items: center; gap: 8px; padding: 14px 22px; border-top: 1px solid var(--border-soft); background: color-mix(in srgb, var(--bg-soft) 55%, var(--panel)); }
.foot-spacer { flex: 1; }
.project-remove-btn { color: var(--red); border-color: color-mix(in srgb, var(--red) 28%, transparent); background: transparent; }
.project-remove-btn:hover { background: color-mix(in srgb, var(--red) 10%, transparent); border-color: var(--red); }
</style>
