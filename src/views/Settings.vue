<script setup lang="ts">
import { ref, watch } from "vue";
import { store, loadAll, toast, ui, type SettingsTab } from "../store";
import { prefs, type FontScale } from "../composables/usePreferences";
import { appearanceOptions, useAppearance, type Appearance } from "../composables/useAppearance";
import { openMarketLink, setDefaultDeployMode, setTrayEnabled } from "../api/tauri";
import UpdateSettings from "../components/UpdateSettings.vue";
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
  { id: "about", name: "关于" },
];
watch(() => ui.settingsTab, tab => {
  try { localStorage.setItem("ash.settingsTab", tab); } catch { /* 本地存储不可用时忽略。 */ }
}, { immediate: true });

const { appearance, setAppearance } = useAppearance();
function chooseAppearance(event: Event) {
  setAppearance((event.target as HTMLSelectElement).value as Appearance);
}
function themeKeydown(event: KeyboardEvent, index: number) {
  const last = appearanceOptions.length - 1;
  let next: number;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % appearanceOptions.length;
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + last) % appearanceOptions.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = last;
  else return;
  event.preventDefault();
  setAppearance(appearanceOptions[next].id);
  (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>(`[data-theme="${appearanceOptions[next].id}"]`)?.focus();
}

const deployModeSaving = ref(false);
async function chooseDefaultDeployMode(mode: "junction" | "copy") {
  if (deployModeSaving.value || (store.config?.default_deploy_mode || "junction") === mode) return;
  deployModeSaving.value = true;
  try {
    await setDefaultDeployMode(mode);
    await loadAll(true);
    toast(mode === "copy" ? "默认部署方式已设为「直接复制」" : "默认部署方式已设为「软连接（Junction）」", "success");
  } catch (e) { toast(String(e), "error"); } finally { deployModeSaving.value = false; }
}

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

async function openProjectPage(path = "") {
  try { await openMarketLink(REPO_URL + path); } catch (e) { toast(String(e), "error"); }
}
</script>

<template>
  <div class="settings">
    <header class="page-head">
      <div><h1>设置</h1><p class="sub">外观、默认部署方式与应用信息；Agent 工具与路径在「Agents」页管理。</p></div>
    </header>
    <nav class="settings-tabs" aria-label="设置分类">
      <button v-for="tab in tabs" :key="tab.id" :class="{ active: ui.settingsTab === tab.id }" @click="ui.settingsTab = tab.id">{{ tab.name }}</button>
    </nav>

    <section v-if="ui.settingsTab === 'general'" class="card block theme-gallery" aria-labelledby="theme-gallery-title">
      <div class="block-head">
        <div><h3 id="theme-gallery-title">主题风格</h3><p class="theme-hint">选择后立即应用，并在下次启动时保留。</p></div>
        <select id="settings-appearance" class="input theme-select" :value="appearance" aria-label="界面主题" @change="chooseAppearance">
          <option v-for="option in appearanceOptions" :key="option.id" :value="option.id">{{ option.name }}</option>
        </select>
      </div>
      <div class="theme-grid" role="radiogroup" aria-label="选择主题风格">
        <button v-for="(option, index) in appearanceOptions" :key="option.id" class="theme-option" :class="{ active: appearance === option.id }" :data-theme="option.id" type="button" role="radio" :aria-checked="appearance === option.id" :tabindex="appearance === option.id ? 0 : -1" @click="setAppearance(option.id)" @keydown="themeKeydown($event, index)">
          <span class="theme-sample" :data-appearance="option.id" aria-hidden="true">
            <span class="sample-sidebar"><i></i><i></i><i></i></span>
            <span class="sample-main"><span class="sample-heading"></span><span class="sample-cards"><i></i><i></i></span><span class="sample-list"><i></i><i></i></span><span class="sample-action"></span></span>
          </span>
          <span class="theme-name">{{ option.name }}<span class="theme-check" aria-hidden="true">{{ appearance === option.id ? '✓' : '' }}</span></span>
          <span class="theme-description">{{ option.description }}</span>
        </button>
      </div>
    </section>

    <!-- 通用 -->
    <div v-if="ui.settingsTab === 'general'" class="settings-section">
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

      <section class="card block">
        <div class="block-head">
          <h3>默认技能部署方式</h3>
          <span class="badge blue">可按 Agent 单独覆盖</span>
        </div>
        <p class="block-desc">全局默认。单个 Agent 可在「Agents」页单独选择；Google 系 Agent（Gemini、Antigravity 等）可能跳过 Junction，请改用直接复制。</p>
        <div class="mode-cards" role="radiogroup" aria-label="默认技能部署方式">
          <button type="button" class="mode-card" role="radio" :aria-checked="(store.config?.default_deploy_mode || 'junction') === 'junction'" :class="{ active: (store.config?.default_deploy_mode || 'junction') === 'junction' }" :disabled="deployModeSaving" @click="chooseDefaultDeployMode('junction')">
            <div class="mode-card-head"><b>软连接（Junction）</b><span class="badge green">推荐</span></div>
            <p>零额外磁盘占用，源文件改动实时生效。大多 Windows Agent 可用。</p>
          </button>
          <button type="button" class="mode-card" role="radio" :aria-checked="store.config?.default_deploy_mode === 'copy'" :class="{ active: store.config?.default_deploy_mode === 'copy' }" :disabled="deployModeSaving" @click="chooseDefaultDeployMode('copy')">
            <div class="mode-card-head"><b>直接复制（Copy）</b><span class="badge blue">兼容性最佳</span></div>
            <p>完整复制到 Agent 目录，兼容不支持链接的工具；更新技能后需重新部署。</p>
          </button>
        </div>
      </section>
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
.block { margin-bottom: 18px; min-width: 0; }
.block-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin-bottom: 8px; }
.block h3 { font-size: 15px; }
.block-desc { color: var(--muted); font-size: 12px; line-height: 1.8; margin: 8px 0 14px; }
.license-notices { margin-top: 16px; color: var(--muted); font-size: 12px; }
.license-notices summary { cursor: pointer; color: var(--text); padding: 6px 0; }
.license-notices pre { max-height: 320px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; padding: 12px; background: var(--bg-soft); border: 1px solid var(--border); border-radius: var(--radius); font-size: 11px; line-height: 1.6; }
.theme-select { width: 156px; max-width: 100%; padding: 6px 10px; font-size: 12px; }
.theme-hint { color: var(--muted); font-size: 11.5px; margin-top: 3px; }
.theme-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-top: 16px; }
.theme-option { display: flex; flex-direction: column; min-width: 0; padding: 7px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-solid); color: var(--text); text-align: left; cursor: pointer; font: inherit; transition: border-color .15s, box-shadow .15s; }
.theme-option:hover { border-color: var(--accent); box-shadow: var(--shadow-sm); }
.theme-option.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.theme-option:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.theme-name { display: flex; justify-content: space-between; align-items: center; gap: 5px; padding: 8px 3px 1px; font-size: 12px; font-weight: 600; }
.theme-check { color: var(--accent); min-width: 14px; }
.theme-description { padding: 1px 3px 3px; color: var(--muted); font-size: 10.5px; line-height: 1.6; }
.theme-sample { display: flex; height: 86px; width: 100%; overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); background-image: var(--bg-mesh); }
.sample-sidebar { display: flex; flex-direction: column; gap: 5px; width: 24%; padding: 12px 6px; background: var(--sidebar-bg); border-right: 1px solid var(--border); }
.sample-sidebar i { height: 5px; border-radius: 2px; background: var(--border); }
.sample-sidebar i:first-child { background: var(--accent); }
.sample-main { display: flex; flex-direction: column; flex: 1; min-width: 0; padding: 9px; gap: 6px; }
.sample-heading { width: 34%; height: 4px; border-radius: 1px; background: var(--text); }
.sample-cards { display: flex; gap: 6px; }
.sample-cards i { flex: 1; height: 20px; border: 1px solid var(--border); border-radius: min(var(--radius), 8px); background: var(--panel); box-shadow: var(--shadow-sm); }
.sample-list { display: flex; flex-direction: column; gap: 5px; padding: 5px; border: 1px solid var(--border-soft); border-radius: min(var(--radius), 6px); background: var(--panel); }
.sample-list i { height: 2px; width: 75%; background: var(--border); }
.sample-action { align-self: flex-end; width: 25%; height: 6px; border-radius: 2px; background: var(--grad); }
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
.mode-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.mode-card { text-align: left; padding: 14px 16px; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--panel-2); color: var(--text); cursor: pointer; transition: border-color 0.16s, background-color 0.16s, box-shadow 0.16s, transform 0.14s; box-shadow: var(--glass-highlight); }
.mode-card:hover:not(:disabled) { border-color: var(--accent); transform: translateY(-1px); }
.mode-card.active { border-color: var(--accent); background: var(--nav-active-bg); box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 42%, transparent), var(--shadow-sm), var(--glass-highlight); }
.mode-card:disabled { opacity: 0.65; cursor: wait; }
.mode-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; font-size: 13px; }
.mode-card p { margin: 0; color: var(--muted); font-size: 11.5px; line-height: 1.65; }
.about-head { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; }
.about-icon { width: 44px; height: 44px; border-radius: 12px; box-shadow: var(--shadow-sm); }
.about-version { margin: 4px 0 0; color: var(--faint); font-size: 11.5px; }
.about-links { display: flex; gap: 10px; flex-wrap: wrap; }
@container (min-width: 1180px) {
  .settings-section { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; align-items: start; }
  .settings-section > .block, .settings-section :deep(.updates-card) { min-width: 0; margin-bottom: 0; }
}
@container (max-width: 780px) { .theme-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 720px) { .mode-cards { grid-template-columns: 1fr; } .pref-row { align-items: flex-start; flex-direction: column; gap: 10px; } .pref-row > div:first-child { flex: none; } }
</style>
