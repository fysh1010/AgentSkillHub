<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { formatBytes, readSkillDetail, revealPath, scanSkillSecurity } from "../api/tauri";
import { skillIcon, toast } from "../store";
import type { SecurityReport, SkillDetail, SkillInfo } from "../types";
import { renderMarkdown } from "../utils/markdown";
import SkillIcon from "./SkillIcon.vue";

const props = defineProps<{ skill: SkillInfo | null; context?: string; layer?: number }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement | null>(null);
const detail = ref<SkillDetail | null>(null);
const security = ref<SecurityReport | null>(null);
const loading = ref(false);
const error = ref("");
const securityError = ref("");
const content = computed(() => renderMarkdown(detail.value?.content || ""));
let request = 0;
let opener: HTMLElement | null = null;
const background = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();

function restoreBackground() {
  for (const [element, state] of background) {
    element.inert = state.inert;
    if (state.ariaHidden === null) element.removeAttribute("aria-hidden");
    else element.setAttribute("aria-hidden", state.ariaHidden);
  }
  background.clear();
}

async function load(key: string) {
  const id = ++request;
  loading.value = true;
  error.value = "";
  securityError.value = "";
  detail.value = null;
  security.value = null;
  const [body, report] = await Promise.allSettled([readSkillDetail(key), scanSkillSecurity(key)]);
  if (id !== request || props.skill?.key !== key) return;
  if (body.status === "fulfilled") detail.value = body.value;
  else error.value = String(body.reason);
  if (report.status === "fulfilled") security.value = report.value;
  else securityError.value = String(report.reason);
  loading.value = false;
}

watch(() => props.skill, async (skill, previous) => {
  if (!skill) {
    request++;
    loading.value = false;
    detail.value = null;
    security.value = null;
    restoreBackground();
    await nextTick();
    if (!props.skill && opener?.isConnected) opener.focus();
    return;
  }
  if (!previous) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    loading.value = true;
    await nextTick();
    if (props.skill?.key !== skill.key) return;
    panel.value?.querySelector<HTMLElement>('[aria-label="关闭技能详情"]')?.focus();
    for (const element of document.querySelectorAll<HTMLElement>(".layout > .main, .layout > .sidebar")) {
      if (!background.has(element)) background.set(element, { inert: element.inert, ariaHidden: element.getAttribute("aria-hidden") });
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
    }
  }
  if (!previous || skill.key !== previous.key || skill.modified_ts !== previous.modified_ts || skill.path !== previous.path) void load(skill.key);
}, { immediate: true });

async function openDirectory() {
  if (!props.skill) return;
  try { await revealPath(props.skill.path); }
  catch (cause) { toast(String(cause), "error"); }
}

function handleKey(event: KeyboardEvent) {
  if (!props.skill) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    emit("close");
    return;
  }
  if (event.key !== "Tab") return;
  const items = [...(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], summary, [tabindex="0"]') || [])].filter(element => element.getClientRects().length);
  const first = items[0], last = items[items.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && (document.activeElement === first || !panel.value?.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !panel.value?.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}

onMounted(() => document.addEventListener("keydown", handleKey, true));
onUnmounted(() => {
  request++;
  document.removeEventListener("keydown", handleKey, true);
  restoreBackground();
});
</script>

<template>
  <Teleport to="body">
    <Transition name="skill-detail">
      <div v-if="skill" class="skill-detail-mask" :style="layer ? { zIndex: layer } : undefined" @click.self="emit('close')">
        <aside ref="panel" class="skill-detail-drawer" :data-skill-key="skill.key" role="dialog" aria-modal="true" aria-labelledby="skill-readonly-title" tabindex="-1">
          <header class="skill-detail-head">
            <SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" />
            <div><span class="detail-context">{{ context ? `项目技能 · ${context}` : '技能详情' }}</span><h2 id="skill-readonly-title">{{ skill.name }}</h2><code>{{ skill.key }}</code></div>
            <button class="detail-close" type="button" aria-label="关闭技能详情" @click="emit('close')">×</button>
          </header>
          <div class="skill-detail-body" :aria-busy="loading">
            <p v-if="loading" class="detail-message" role="status">正在读取技能正文和扫描结果…</p>
            <div v-else-if="error" class="detail-error" role="alert"><p>{{ error }}</p><button class="btn" type="button" @click="load(skill.key)">重新读取</button></div>
            <template v-else-if="detail">
              <section v-if="detail.risks.length" class="detail-risks"><h3>安全提示</h3><ul><li v-for="risk in detail.risks" :key="risk">{{ risk }}</li></ul></section>
              <p v-if="securityError" class="detail-error" role="alert">安全扫描未完成：{{ securityError }} <button class="btn" type="button" @click="load(skill.key)">重试</button></p>
              <details v-if="security?.findings.length" class="detail-risks"><summary>内容扫描命中 {{ security.findings.length }} 项 · {{ security.level === 'high' ? '高风险' : security.level === 'medium' ? '中风险' : '低风险' }}</summary><ul><li v-for="(finding, index) in security.findings" :key="`${finding.file}:${finding.line}:${index}`"><code>{{ finding.file }}{{ finding.line ? `:${finding.line}` : '' }}</code> · {{ finding.category }} · {{ finding.pattern }}</li></ul></details>
              <p v-else-if="security" class="scan-summary">已扫描 {{ security.scanned_files }} 个文件，未发现内容扫描命中。</p>
              <article v-if="detail.content" class="skill-detail-content" v-html="content"></article>
              <p v-else class="detail-message">SKILL.md 正文为空。</p>
              <details class="skill-detail-files"><summary>文件清单（{{ detail.files.length }}）</summary><div v-for="file in detail.files" :key="file.name" class="detail-file" :class="{ risky: file.risky }"><span>{{ file.name }}{{ file.is_dir ? '/' : '' }}</span><small>{{ file.is_dir ? '目录' : formatBytes(file.size_bytes) }}</small></div></details>
            </template>
          </div>
          <footer class="skill-detail-foot"><button class="btn" type="button" :title="skill.path" @click="openDirectory">打开技能目录 ↗</button><button class="btn" type="button" @click="emit('close')">完成</button></footer>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.skill-detail-mask { position: fixed; inset: 0; z-index: 80; display: flex; justify-content: flex-end; background: rgba(15, 23, 42, .25); }
.skill-detail-drawer { display: flex; flex-direction: column; width: min(900px, 90vw); height: 100%; min-width: 0; background: var(--panel-solid); color: var(--text); border-left: 1px solid var(--border); box-shadow: var(--shadow-drawer); outline: none; }
.skill-detail-head { display: flex; align-items: flex-start; justify-content: space-between; flex-shrink: 0; gap: 14px; padding: 20px 24px 16px; border-bottom: 1px solid var(--border); }
.skill-detail-head > div { min-width: 0; flex: 1; }
.detail-context { color: var(--faint); font-size: 11px; }
.skill-detail-head h2 { margin: 5px 0; font-size: 20px; line-height: 1.4; overflow-wrap: anywhere; }
.skill-detail-head code { color: var(--muted); font: 11px Consolas, monospace; overflow-wrap: anywhere; }
.detail-close { flex-shrink: 0; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--muted); font-size: 23px; cursor: pointer; }
.detail-close:hover { background: var(--bg-soft); color: var(--text); }
.skill-detail-body { flex: 1; min-height: 0; overflow: auto; padding: 20px 24px; }
.skill-detail-foot { display: flex; flex-shrink: 0; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 24px; border-top: 1px solid var(--border); }
.detail-message, .scan-summary { color: var(--muted); font-size: 12px; line-height: 1.7; }
.scan-summary { margin: 0 0 16px; }
.detail-error { color: var(--red); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
.detail-error p { margin: 0 0 12px; }
.detail-risks { margin-bottom: 16px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--amber-soft); color: var(--text); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
.detail-risks h3 { margin: 0; font-size: 12px; }
.detail-risks ul { margin: 7px 0 0; padding-left: 18px; }
.detail-risks summary, .skill-detail-files summary { cursor: pointer; }
.skill-detail-content { font-size: 13px; line-height: 1.8; overflow-wrap: anywhere; }
.skill-detail-content :deep(h1) { margin: 18px 0 12px; font-size: 22px; line-height: 1.45; }
.skill-detail-content :deep(h2) { margin: 18px 0 10px; font-size: 18px; line-height: 1.5; }
.skill-detail-content :deep(h3), .skill-detail-content :deep(h4) { margin: 16px 0 8px; font-size: 15px; }
.skill-detail-content :deep(p), .skill-detail-content :deep(ul), .skill-detail-content :deep(ol) { margin: 10px 0; }
.skill-detail-content :deep(ul), .skill-detail-content :deep(ol) { padding-left: 22px; }
.skill-detail-content :deep(a) { color: var(--accent); }
.skill-detail-content :deep(pre) { max-width: 100%; overflow: auto; padding: 12px; border-radius: 6px; background: var(--bg-soft); font: 11.5px/1.7 Consolas, monospace; }
.skill-detail-content :deep(code) { font-family: Consolas, monospace; }
.skill-detail-content :deep(blockquote) { margin: 12px 0; padding-left: 12px; border-left: 3px solid var(--border); color: var(--muted); }
.skill-detail-content :deep(table) { display: block; max-width: 100%; overflow: auto; border-collapse: collapse; }
.skill-detail-content :deep(th), .skill-detail-content :deep(td) { padding: 6px 10px; border: 1px solid var(--border); text-align: left; }
.skill-detail-content :deep(hr) { margin: 16px 0; border: 0; border-top: 1px solid var(--border); }
.skill-detail-files { margin-top: 22px; padding-top: 14px; border-top: 1px solid var(--border); font-size: 12px; }
.skill-detail-files summary { margin-bottom: 10px; color: var(--muted); }
.detail-file { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px solid var(--border-soft); }
.detail-file span { min-width: 0; overflow-wrap: anywhere; }
.detail-file small { flex-shrink: 0; color: var(--faint); font-size: 10.5px; }
.detail-file.risky { color: var(--amber); }
.skill-detail-drawer button:focus-visible, .skill-detail-drawer summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.skill-detail-enter-active, .skill-detail-leave-active { transition: opacity .2s ease; }
.skill-detail-enter-active .skill-detail-drawer, .skill-detail-leave-active .skill-detail-drawer { transition: transform .22s cubic-bezier(.2, .7, .2, 1); }
.skill-detail-enter-from, .skill-detail-leave-to { opacity: 0; }
.skill-detail-enter-from .skill-detail-drawer, .skill-detail-leave-to .skill-detail-drawer { transform: translateX(100%); }
@media (max-width: 640px) { .skill-detail-head, .skill-detail-body, .skill-detail-foot { padding-left: 18px; padding-right: 18px; } }
@media (prefers-reduced-motion: reduce) { .skill-detail-enter-active, .skill-detail-leave-active, .skill-detail-enter-active .skill-detail-drawer, .skill-detail-leave-active .skill-detail-drawer { transition: none; } }
</style>
