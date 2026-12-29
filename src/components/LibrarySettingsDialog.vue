<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from "vue";
import { defaultSkillsRoot, revealPath, setSkillsRoot } from "../api/tauri";
import { loadAll, store, toast } from "../store";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const root = ref("");
const defaultRoot = ref("");
const busy = ref(false);
const error = ref("");
const input = ref<HTMLInputElement>();
let opener: HTMLElement | null = null;
const background = new Map<HTMLElement, boolean>();

function restoreBackground() {
  for (const [element, inert] of background) element.inert = inert;
  background.clear();
}

watch(() => props.open, async open => {
  if (!open) {
    restoreBackground();
    await nextTick();
    if (!props.open) {
      const fallback = document.querySelector<HTMLElement>("[data-library-settings-trigger], .nav-settings");
      const target = opener?.isConnected && opener !== document.body ? opener : fallback;
      target?.focus();
    }
    return;
  }
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  root.value = store.config?.skills_root || "";
  error.value = "";
  void defaultSkillsRoot().then(value => { defaultRoot.value = value; }).catch(() => { /* 默认路径不影响手动配置。 */ });
  await nextTick();
  if (!props.open) return;
  input.value?.focus();
  for (const element of document.querySelectorAll<HTMLElement>(".layout > .main, .layout > .sidebar")) {
    background.set(element, element.inert);
    element.inert = true;
  }
}, { immediate: true });

function close() { if (!busy.value) emit("close"); }
async function useDefaultRoot() {
  root.value = defaultRoot.value;
  await nextTick();
  input.value?.focus();
}
async function save() {
  if (busy.value) return;
  if (!root.value.trim()) { error.value = "中央仓库目录不能为空"; return; }
  busy.value = true;
  error.value = "";
  try {
    const saved = await setSkillsRoot(root.value.trim());
    store.config = saved;
    const revision = store.revision;
    await loadAll();
    if (store.revision === revision || store.config?.skills_root !== saved.skills_root) {
      error.value = "目录已保存，但技能列表刷新未完成。请再次保存并重新扫描。";
      return;
    }
    toast("中央仓库已更新并重新扫描", "success");
    emit("close");
  } catch (cause) { error.value = String(cause); }
  finally { busy.value = false; }
}
async function openFolder() {
  if (!store.config?.skills_root) return;
  try { await revealPath(store.config.skills_root); }
  catch (cause) { error.value = String(cause); }
}
onUnmounted(restoreBackground);
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-mask" @click.self="close" @keydown.esc.stop.prevent="close">
      <form class="modal library-settings-modal" role="dialog" aria-modal="true" aria-labelledby="library-settings-title" @submit.prevent="save">
        <div class="modal-head">
          <b id="library-settings-title">中央仓库</b>
          <button class="btn ghost" type="button" :disabled="busy" aria-label="关闭中央仓库配置" @click="close">✕</button>
        </div>
        <div class="modal-body">
          <p>技能库、安装和部署都从此目录读取。更换后重新扫描，不移动原目录中的技能文件。</p>
          <label for="library-root-path">中央仓库目录</label>
          <input id="library-root-path" ref="input" v-model="root" class="input" aria-label="中央仓库目录" :disabled="busy" :aria-invalid="!!error" placeholder="中央仓库绝对路径" required />
          <div class="library-default">
            <span>默认：<code>{{ defaultRoot || '当前用户目录/.agents/skills' }}</code></span>
            <button v-if="defaultRoot && root !== defaultRoot" class="link-btn" type="button" :disabled="busy" @click="useDefaultRoot">使用默认路径</button>
          </div>
          <p class="library-count">当前 {{ store.skills.length }} 个技能</p>
          <p v-if="error" class="library-error" role="alert">{{ error }}</p>
        </div>
        <div class="modal-foot">
          <button class="btn open-library-folder" type="button" :disabled="busy || !store.config?.skills_root" @click="openFolder">打开当前目录 ↗</button>
          <button class="btn" type="button" :disabled="busy" @click="close">取消</button>
          <button class="btn primary" type="submit" :disabled="busy">{{ busy ? '保存并扫描中…' : '保存并重新扫描' }}</button>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.library-settings-modal { max-width:640px; }
.modal-body p { color:var(--muted); font-size:12px; line-height:1.8; margin-bottom:16px; }
label { display:block; margin-bottom:6px; font-size:12px; }
.library-default { display:flex; align-items:baseline; flex-wrap:wrap; gap:6px 12px; margin-top:10px; color:var(--faint); font-size:11px; }
.library-default span { min-width:0; overflow-wrap:anywhere; }
.library-default code { font:inherit; }
.link-btn { border:0; padding:0; background:none; color:var(--accent); font:inherit; cursor:pointer; }
.link-btn:hover { text-decoration:underline; }
.modal-body .library-count { margin:12px 0 0; color:var(--faint); }
.modal-body .library-error { margin:12px 0 0; color:var(--red); overflow-wrap:anywhere; }
.modal-foot { flex-wrap:wrap; }
.open-library-folder { margin-right:auto; }
</style>
