<script setup lang="ts">
import { computed, ref, watch } from "vue";
const props = withDefaults(defineProps<{ id: string; name: string; size?: number; muted?: boolean }>(), { size: 20, muted: false });
const failed = ref(false);
const sharedIds = new Set(["agents", "agents-shared", "config-agents"]);
// Files under public/agent-icons are tracked with their upstream hash in docs/ASSET_SOURCES.json.
const icons: Record<string, string> = {
  adal: "adal.png", "aider-desk": "aider-desk.png", amp: "amp.svg", antigravity: "antigravity-color.svg",
  astrbot: "astrbot.svg", augment: "augment.svg", autoclaw: "autoclaw.png", "autohand-code": "autohand.svg",
  bob: "bob.png", claude: "claudecode-color.svg", "claude-code": "claudecode-color.svg", claude_code: "claudecode-color.svg", cline: "cline.png", codemaker: "codemaker.png",
  codeartsdoer: "codeartsdoer.png", codebuddy: "codebuddy-color.svg", codex: "codex-color.svg", "command-code": "command_code.svg",
  commandcode: "command_code.svg", continue: "continue.png", copilot: "githubcopilot.svg",
  "github-copilot": "githubcopilot.svg", cortex: "cortex.png", crush: "crush.png", cursor: "cursor.svg",
  deepagents: "deepagents.png", "deepseek-harness": "deepseek_harness.svg", dsh: "deepseek_harness.svg", deepseek: "deepseek_harness.svg", deepseek_harness: "deepseek_harness.svg",
  devin: "devin.svg", droid: "factory.svg", doubao: "doubao-color.svg", easyclaw: "easyclaw.png",
  factory: "factory.svg", firebender: "firebender.svg", forge: "forge.png", freebuff: "freebuff.png",
  gemini: "geminicli-color.svg", "gitlab-duo": "gitlab_duo.svg", goose: "goose.svg", grok: "grok.svg",
  hermes: "hermes.svg", "hermes-agent": "hermes.svg", iflow: "iflow.png", "inference-sh": "inference-sh.svg",
  jazz: "jazz.svg", junie: "junie.png", kilo: "kilocode.svg", "kimi-code": "kimi.svg", kimi: "kimi.svg",
  kimchi: "kimchi.svg", kiro: "kiro-color.svg", kode: "kode.png", lingxi: "lingxi.png",
  mcpjam: "mcpjam.png", "meituan-catpaw": "meituan-catpaw.png", minimax: "minimax_code.png",
  vibe: "mistral_vibe.svg", mux: "mux.png", neovate: "neovate.png", "omp-agent": "oh_my_pi.svg",
  openclaw: "openclaw.svg", clawdbot: "openclaw.svg", opencode: "opencode.svg", openhands: "openhands.png",
  pi: "pi.svg", pochi: "pochi.png", posit: "posit.png", qclaw: "qclaw.png", qoder: "qoder.svg",
  "qoder-cn": "qoder.svg", "qoder-cli": "qoder.svg", qwen: "qwen-color.svg", replit: "replit.png", roo: "roocode.svg",
  "roo-code": "roocode.svg", rovo: "rovo.svg", tabnine: "tabnine.svg", trae: "trae-color.svg",
  "trae-cn": "trae-color.svg", warp: "warp.svg", windsurf: "windsurf.svg", workbuddy: "workbuddy-color.svg",
  "workbuddy-overseas": "workbuddy-color.svg", zencoder: "zencoder.png", zcode: "zcode.png",
};
const normalizedId = computed(() => props.id.toLowerCase());
const file = computed(() => {
  const id = normalizedId.value;
  if (icons[id]) return icons[id];
  return icons[Object.keys(icons).find(key => id.startsWith(key + "-") || id.startsWith(key + "_")) || ""];
});
const src = computed(() => file.value ? "/agent-icons/" + file.value : "");
watch(src, () => { failed.value = false; });

const tones = ["218 88% 54%", "262 74% 58%", "174 68% 36%", "328 72% 52%", "28 88% 52%", "145 58% 40%", "200 80% 44%", "352 70% 52%"];
const tone = computed(() => {
  let hash = 0;
  for (const char of normalizedId.value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return tones[hash % tones.length];
});
const monogram = computed(() => {
  const raw = props.name.replace(/^OpenAI\s+/i, "").replace(/[()（）]/g, "");
  const words = raw.split(/[\s/]+/).filter(Boolean);
  const latin = words.filter(word => /^[A-Za-z]/.test(word));
  if (latin.length >= 2) return (latin[0][0] + latin[1][0]).toUpperCase();
  if (latin.length === 1) return latin[0].slice(0, 2).toUpperCase();
  return raw.slice(0, 1).toUpperCase();
});
</script>

<template>
  <span class="agent-icon" :class="{ muted }" :style="{ width: size + 'px', height: size + 'px' }" aria-hidden="true">
    <svg v-if="sharedIds.has(normalizedId)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h6.5l2 2H21v10.5H3zM3 7V4.5h6l2 2.5"/><circle cx="9" cy="13.5" r="1.4"/><circle cx="15.5" cy="16" r="1.4"/><path d="m10.3 14 3.9 1.5"/></svg>
    <img v-else-if="src && !failed" :src="src" alt="" loading="lazy" decoding="async" @error="failed = true" />
    <span v-else class="agent-monogram" :style="{ '--mono-hue': tone, fontSize: Math.max(9, Math.round(size * 0.36)) + 'px' }">{{ monogram }}</span>
  </span>
</template>

<style scoped>
.agent-icon { display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; vertical-align:middle; border-radius:24%; }
.agent-icon.muted { opacity:.68; }
.agent-icon img { width:100%; height:100%; object-fit:contain; }
.agent-icon svg { width:100%; height:100%; }
.agent-monogram { display:grid; place-items:center; width:100%; height:100%; border-radius:26%; color:#fff; background:linear-gradient(145deg, hsl(var(--mono-hue)) 0%, hsl(var(--mono-hue) / .72) 100%); box-shadow: inset 0 1px 0 rgb(255 255 255 / .32), 0 1px 2px hsl(var(--mono-hue) / .25); font-weight:750; letter-spacing:-.02em; line-height:1; }
</style>
