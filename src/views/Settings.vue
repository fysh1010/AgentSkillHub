<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { store, loadAll, toast, ui, type SettingsTab } from "../store";
import { prefs, type FontScale } from "../composables/usePreferences";
import { openMarketLink, revealPath, resetAgentDeployModes, setDefaultDeployMode, setTrayEnabled } from "../api/tauri";
import { useEsc } from "../composables/useEsc";
import { deployModeLabel, deployModeOverrides, describeDeployModeOverrides, globalDeployMode } from "../utils/deployMode";
import UpdateSettings from "../components/UpdateSettings.vue";
import Backups from "./Backups.vue";
import { writeStored } from "../utils/storage";
import pkg from "../../package.json";

// 许可证全文体积较大，仅在展开“关于”页的许可详情时按需加载，避免拖慢设置页首开。
const licenseText = ref("");
let licenseLoaded = false;
async function loadLicenseText() {
  if (licenseLoaded) return;
  licenseLoaded = true;
  const [project, notices, lobe, magpie, dependencies] = await Promise.all([
    import("../../LICENSE?raw"),
    import("../../THIRD_PARTY_NOTICES.md?raw"),
    import("../../public/agent-icons/LICENSE.lobe-icons?raw"),
    import("../../public/agent-icons/LICENSE.magpie?raw"),
    import("../../THIRD_PARTY_LICENSES.txt?raw"),
  ]);
  licenseText.value = [project.default, notices.default, lobe.default, magpie.default, dependencies.default].join("\n\n");
}
const licenseOpen = ref(false);
function toggleLicenseDetails(event: Event) {
  licenseOpen.value = (event.target as HTMLDetailsElement).open;
  if (licenseOpen.value) void loadLicenseText();
}

const REPO_URL = "https://github.com/fysh1010/AgentSkillHub";
const tabs: { id: SettingsTab; name: string }[] = [
  { id: "general", name: "通用" },
  { id: "backups", name: "备份与同步" },
  { id: "about", name: "关于" },
];
watch(() => ui.settingsTab, tab => writeStored("ash.settingsTab", tab), { immediate: true });

const deployModeSaving = ref(false);
const deployOverrides = computed(() => deployModeOverrides(store.config));
const deployOverrideSummary = computed(() => describeDeployModeOverrides(deployOverrides.value));
const currentGlobalMode = computed(() => globalDeployMode(store.config));
const pendingDefaultMode = ref<"" | "junction" | "copy">("");
const pendingDefaultLabel = computed(() => (pendingDefaultMode.value ? deployModeLabel(pendingDefaultMode.value) : ""));
const deployModeHint = computed(() => currentGlobalMode.value === "junction"
  ? "软连接（Junction）：零额外磁盘占用，源文件改动实时生效；大多 Windows Agent 可用。"
  : "直接复制（Copy）：完整复制到 Agent 目录，兼容不支持链接的工具；更新技能后需重新部署。");
async function chooseDefaultDeployMode(mode: "junction" | "copy") {
  if (deployModeSaving.value || currentGlobalMode.value === mode) return;
  if (deployOverrides.value.length) { pendingDefaultMode.value = mode; return; }
  await saveDefaultDeployMode(mode, false);
}
async function saveDefaultDeployMode(mode: "junction" | "copy", resetOverrides: boolean) {
  if (deployModeSaving.value) return;
  const overrideCount = deployOverrides.value.length;
  deployModeSaving.value = true;
  try {
    await setDefaultDeployMode(mode);
    if (resetOverrides) await resetAgentDeployModes();
    await loadAll(true);
    const suffix = resetOverrides && overrideCount ? `，并已让 ${overrideCount} 个 Agent 重新跟随全局默认` : "";
    toast(`默认部署方式已设为「${mode === "copy" ? "直接复制" : "软连接（Junction）"}」${suffix}`, "success");
  } catch (e) { toast(String(e), "error"); } finally {
    deployModeSaving.value = false;
    pendingDefaultMode.value = "";
  }
}
async function resetDeployOverrides() {
  if (deployModeSaving.value || !deployOverrides.value.length) return;
  const count = deployOverrides.value.length;
  deployModeSaving.value = true;
  try {
    await resetAgentDeployModes();
    await loadAll(true);
    toast(`已清除 ${count} 个 Agent 的单独部署方式，后续分配统一跟随全局默认`, "success");
  } catch (e) { toast(String(e), "error"); } finally { deployModeSaving.value = false; }
}
useEsc(() => {
  if (deployModeSaving.value) return false;
  pendingDefaultMode.value = "";
  return true;
}, { active: () => !!pendingDefaultMode.value });

// ---------- 外观 / 托盘 ----------
const fontScales: { id: FontScale; name: string }[] = [
  { id: "small", name: "小" }, { id: "normal", name: "标准" }, { id: "large", name: "大" },
];
const traySaving = ref(false);
async function toggleTray() {
  if (traySaving.value) return;
  traySaving.value = true;
  try {
    store.config = await setTrayEnabled(store.config?.tray_enabled === false);
    toast(store.config?.tray_enabled === false ? "已关闭系统托盘图标" : "已启用系统托盘图标", "success");
  } catch (e) { toast(String(e), "error"); } finally { traySaving.value = false; }
}

async function openLibraryFolder() {
  if (!store.config?.skills_root) return;
  try { await revealPath(store.config.skills_root); } catch (e) { toast(String(e), "error"); }
}

async function openProjectPage(path = "") {
  try { await openMarketLink(REPO_URL + path); } catch (e) { toast(String(e), "error"); }
}
</script>

<template>
  <div class="settings">
    <header class="page-head">
      <div><h1>设置</h1><p class="sub">界面偏好、中央仓库、备份与同步、默认部署方式与应用信息；Agent 工具与路径在「Agents」页管理。</p></div>
    </header>
    <nav class="settings-tabs" aria-label="设置分类">
      <button v-for="tab in tabs" :key="tab.id" :class="{ active: ui.settingsTab === tab.id }" @click="ui.settingsTab = tab.id">{{ tab.name }}</button>
    </nav>

    <!-- 通用 -->
    <div v-if="ui.settingsTab === 'general'" class="settings-section">
      <section class="card block library-card" aria-labelledby="library-card-title">
        <div class="block-head">
          <h3 id="library-card-title">中央仓库</h3>
          <span class="badge blue">{{ store.skills.length }} 个技能</span>
        </div>
        <p class="block-desc">技能库、安装与部署都从这个目录读取。修改后重新扫描，不移动原目录中的技能文件。</p>
        <code class="library-path" :title="store.config?.skills_root || ''">{{ store.config?.skills_root || '尚未设置中央仓库目录' }}</code>
        <div class="library-actions">
          <button class="btn primary" type="button" data-library-settings-trigger @click="ui.librarySettingsOpen = true">更改目录…</button>
          <button class="btn" type="button" :disabled="!store.config?.skills_root" @click="openLibraryFolder">打开目录 ↗</button>
        </div>
      </section>

      <section class="card block appearance-card">
        <div class="block-head">
          <h3>外观与体验</h3>
        </div>
        <div class="pref-row">
          <div><b>界面字号</b><p>影响整个应用的字号与密度。</p></div>
          <div class="segmented" role="radiogroup" aria-label="界面字号">
            <button v-for="scale in fontScales" :key="scale.id" :class="{ active: prefs.fontScale === scale.id }" :aria-checked="prefs.fontScale === scale.id" @click="prefs.fontScale = scale.id">{{ scale.name }}</button>
          </div>
        </div>
        <div class="pref-row">
          <div><b>英文描述自动翻译</b><p>技能描述自动转中文；关闭可减少网络请求，完全离线使用。</p></div>
          <label class="pref-toggle"><input v-model="prefs.autoTranslate" type="checkbox" /> 自动翻译</label>
        </div>
        <div class="pref-row">
          <div><b>系统托盘图标</b><p>关闭窗口后可从托盘重新打开；关闭后不显示图标。</p></div>
          <button class="btn" :disabled="traySaving" @click="toggleTray">{{ store.config?.tray_enabled === false ? '已关闭 · 点击开启' : '已开启 · 点击关闭' }}</button>
        </div>
      </section>

      <section class="card block deploy-card">
        <div class="block-head">
          <h3>默认技能部署方式</h3>
          <span class="badge blue">可按 Agent 单独覆盖</span>
        </div>
        <div class="pref-row deploy-row">
          <div>
            <b>新部署默认方式</b>
            <p>单个 Agent 可在「Agents」页单独选择；Google 系 Agent（Gemini、Antigravity 等）可能跳过 Junction，请改用直接复制。</p>
          </div>
          <div class="segmented deploy-segmented" role="radiogroup" aria-label="默认技能部署方式">
            <button type="button" role="radio" :aria-checked="currentGlobalMode === 'junction'" :class="{ active: currentGlobalMode === 'junction' }" :disabled="deployModeSaving" title="零额外磁盘占用，源文件改动实时生效；大多 Windows Agent 可用" @click="chooseDefaultDeployMode('junction')">软连接（Junction）</button>
            <button type="button" role="radio" :aria-checked="currentGlobalMode === 'copy'" :class="{ active: currentGlobalMode === 'copy' }" :disabled="deployModeSaving" title="完整复制到 Agent 目录，兼容不支持链接的工具；更新技能后需重新部署" @click="chooseDefaultDeployMode('copy')">直接复制（Copy）</button>
          </div>
        </div>
        <div v-if="deployOverrides.length" class="deploy-overrides" role="status">
          <div>
            <b>{{ deployOverrides.length }} 个 Agent 单独设置了部署方式</b>
            <p>{{ deployOverrideSummary }}，不受上方全局默认影响；给这些 Agent 分配技能时仍按单独设置落地。</p>
          </div>
          <button class="btn" type="button" :disabled="deployModeSaving" @click="resetDeployOverrides">全部改为跟随全局默认</button>
        </div>
        <p class="deploy-hint">{{ deployModeHint }}</p>
      </section>
    </div>

    <!-- 备份与同步 -->
    <div v-else-if="ui.settingsTab === 'backups'" class="settings-section backups-section">
      <Backups embedded />
    </div>

    <!-- 关于 -->
    <div v-else class="settings-section">
      <UpdateSettings />
      <section class="card block about-card">
        <div class="about-head">
          <img src="/app-icon.svg" alt="" class="about-icon" />
          <div><h3>AgentSkillHub</h3><p class="about-version">v{{ pkg.version }} · MIT License</p></div>
        </div>
        <p class="block-desc">本地 AI Agent 技能与 MCP 统一管理台。技能存放在中央仓库，按全局或项目分配给 Agent；支持软连接与直接复制。</p>
        <div class="about-links">
          <button class="btn" @click="openProjectPage()">GitHub 开源仓库 ↗</button>
          <button class="btn" @click="openProjectPage('/blob/main/LICENSE')">开源协议：MIT ↗</button>
          <button class="btn" @click="openProjectPage('/blob/main/COPYRIGHT.md')">版权与资源来源 ↗</button>
        </div>
        <details class="license-notices" @toggle="toggleLicenseDetails">
          <summary>开源许可与第三方声明（离线）</summary>
          <pre v-if="licenseOpen">{{ licenseText }}</pre>
        </details>
      </section>
    </div>

    <div v-if="pendingDefaultMode" class="modal-mask" @click.self="!deployModeSaving && (pendingDefaultMode = '')">
      <div class="modal deploy-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="deploy-confirm-title">
        <div class="modal-head">
          <b id="deploy-confirm-title">切换默认部署方式</b>
          <button class="btn ghost" type="button" :disabled="deployModeSaving" aria-label="关闭" @click="pendingDefaultMode = ''">✕</button>
        </div>
        <div class="modal-body">
          <p>以下 {{ deployOverrides.length }} 个 Agent 单独设置了部署方式，不受全局默认影响：</p>
          <p class="deploy-confirm-list">{{ deployOverrideSummary }}</p>
          <p>是否将它们一并改为跟随新的全局默认「{{ pendingDefaultLabel }}」？只影响后续新启用的技能，已部署的链接或副本不会被自动转换。</p>
        </div>
        <div class="modal-foot">
          <button class="btn" type="button" :disabled="deployModeSaving" @click="saveDefaultDeployMode(pendingDefaultMode as 'junction' | 'copy', false)">只改全局默认</button>
          <button class="btn primary" type="button" :disabled="deployModeSaving" @click="saveDefaultDeployMode(pendingDefaultMode as 'junction' | 'copy', true)">同时重置这些 Agent</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings { width: 100%; min-width: 0; container-type: inline-size; }
.page-head { margin-bottom: 24px; }
h1 { font-size: 26px; font-weight: 700; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.settings-tabs { display: flex; gap: 28px; border-bottom: 1px solid var(--border); margin-bottom: 26px; }
.settings-tabs button { padding: 0 0 13px; border: 0; border-bottom: 2.5px solid transparent; background: none; color: var(--muted); font-size: 13.5px; cursor: pointer; transition: color 0.15s; }
.settings-tabs button:hover { color: var(--text); }
.settings-tabs button.active { color: var(--text); border-color: var(--accent); font-weight: 650; }
.settings-section { width: 100%; min-width: 0; }
.settings-section.backups-section { display: block; }
.block { margin-bottom: 18px; min-width: 0; }
.block-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin-bottom: 8px; }
.block h3 { font-size: 15px; }
.block-desc { color: var(--muted); font-size: 12px; line-height: 1.8; margin: 8px 0 14px; }
.license-notices { margin-top: 16px; color: var(--muted); font-size: 12px; }
.license-notices summary { cursor: pointer; color: var(--text); padding: 6px 0; }
.license-notices pre { max-height: 320px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; padding: 12px; background: var(--bg-soft); border: 1px solid var(--border); border-radius: var(--radius); font-size: 11px; line-height: 1.6; }
.pref-toggle { display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--muted); cursor: pointer; }
.pref-toggle input { accent-color: var(--accent); width: 15px; height: 15px; }
.pref-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px 20px; padding: 13px 0; border-top: 1px solid var(--border-soft); }
.pref-row > div:first-child { flex: 1 1 220px; min-width: 0; }
.pref-row:first-of-type { border-top: 0; }
.pref-row b { font-size: 13px; font-weight: 600; }
.pref-row p { margin: 4px 0 0; color: var(--muted); font-size: 11.5px; line-height: 1.65; }
.segmented { display: inline-flex; padding: 3px; border: 1px solid var(--border); border-radius: 9px; background: var(--bg-soft); flex-shrink: 0; }
.segmented button { padding: 5px 14px; border: 0; border-radius: 6px; background: none; color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
.segmented button.active { background: var(--panel-solid); color: var(--text); font-weight: 600; box-shadow: var(--shadow-sm); }
.library-path { display: block; margin-bottom: 12px; padding: 9px 11px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg-soft); color: var(--text); font: 11px/1.6 "Consolas", "Microsoft YaHei UI", monospace; overflow-wrap: anywhere; }
.library-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.deploy-row { padding-top: 2px; padding-bottom: 10px; border-top: 0; }
.deploy-row > div:first-child { flex: 1 1 200px; }
.deploy-segmented { flex-wrap: wrap; }
.deploy-hint { margin: 0; padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); background: var(--bg-soft); color: var(--muted); font-size: 11.5px; line-height: 1.6; }
.deploy-overrides { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin: 0 0 10px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--amber) 34%, var(--border)); border-radius: var(--radius-sm); background: var(--amber-soft); }
.deploy-overrides > div { flex: 1 1 260px; min-width: 0; }
.deploy-overrides b { color: var(--text); font-size: 12px; font-weight: 600; }
.deploy-overrides p { margin: 3px 0 0; color: var(--muted); font-size: 11.5px; line-height: 1.6; overflow-wrap: anywhere; }
.deploy-overrides .btn { flex-shrink: 0; }
.deploy-confirm-modal { max-width: 520px; }
.deploy-confirm-list { padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--radius-sm); background: var(--bg-soft); color: var(--text); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.about-head { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; }
.about-icon { width: 44px; height: 44px; border-radius: 12px; box-shadow: var(--shadow-sm); }
.about-version { margin: 4px 0 0; color: var(--faint); font-size: 11.5px; }
.about-links { display: flex; gap: 10px; flex-wrap: wrap; }
@container (min-width: 1180px) {
  .settings-section { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; align-items: start; }
  .settings-section > .block, .settings-section :deep(.updates-card) { min-width: 0; margin-bottom: 0; }
}
@media (max-width: 720px) { .pref-row { align-items: flex-start; flex-direction: column; gap: 10px; } .pref-row > div:first-child { flex: none; } }
</style>
