<script setup lang="ts">
import { computed } from "vue";
import { discovery, ensureTranslate, isEnabled, navigate, openSkillAllocation, skillIcon, store } from "../store";
import { useAttention } from "../composables/useAttention";
import { agentDisplayStatus } from "../utils/agentStatus";
import { deployedSkillKeys } from "../utils/selectors";
import { setupChecklist, type SetupStepId } from "../utils/setupChecklist";
import AgentIcon from "../components/AgentIcon.vue";
import AttentionList from "../components/AttentionList.vue";
import SkillIcon from "../components/SkillIcon.vue";

const { items: attention, unassigned } = useAttention();

const totalSkills = computed(() => store.skills.length);
const agents = computed(() => store.agents);

/** 已部署到至少一个 Agent 的技能数 */
const deployedSkills = computed(() => deployedSkillKeys(store.agents).size);

const unassignedCount = computed(() => unassigned.value.length);

const checklist = computed(() => setupChecklist({
  discovered: !!discovery.inventory,
  agents: store.agents.length,
  skills: store.skills.length,
  deployed: deployedSkills.value,
  projects: store.config?.projects?.length ?? 0,
}));

function openSetupStep(id: SetupStepId) {
  if (id === "discover" || id === "agents") navigate("agents", { agentTab: "tools" });
  else if (id === "skills") navigate("install");
  else if (id === "deployed") navigate("skills", { skillsUnassigned: true });
  else navigate("workspaces");
}

const attentionAgents = computed(() => store.agents.filter(a => agentDisplayStatus(a).needsAttention));

/** 最近 8 个技能，按修改时间倒序，作为「最近技能」 */
const recent = computed(() => [...store.skills].sort((a, b) => b.modified_ts - a.modified_ts).slice(0, 8));

const tokenTotal = computed(() => {
  let sum = 0;
  for (const a of store.agents) {
    // 每个 Agent 的常驻开销由 backend tokenStats 提供；这里只统计已部署数量作为轻量指标。
    sum += a.assigned_skills.length;
  }
  return sum;
});

const cards = computed(() => [
  { label: "中央仓库技能", value: totalSkills.value, hint: store.config?.skills_root || "未设置目录", tone: "" },
  { label: "已部署技能", value: deployedSkills.value, hint: `覆盖 ${agents.value.length} 个 Agent`, tone: "blue" },
  { label: "未分配", value: unassignedCount.value, hint: unassignedCount.value ? "可按需选择，无需全部启用" : "全部已分配", tone: "" },
  { label: "待处理 Agent", value: attentionAgents.value.length, hint: attentionAgents.value.length ? "检查目录或部署差异" : "暂无待处理项", tone: attentionAgents.value.length ? "amber" : "green" },
]);

function openAgent(id: string) {
  const agent = agents.value.find(a => a.agent.id === id);
  openSkillAllocation(id, agent && agentDisplayStatus(agent).needsAttention ? "settings" : "skills");
}
function openSkill(key: string) { navigate("skills", { skillKey: key }); }
function openStat(label: string) {
  if (label === "待处理 Agent") navigate("agents", { agentTab: "deploy" });
  else navigate("skills", { skillsUnassigned: label === "未分配" });
}
</script>

<template>
  <div class="dashboard">
    <header class="page-head">
      <div>
        <h1>仪表盘</h1>
        <p class="sub">管理技能、连接 Agent，让每个项目用上合适的能力。</p>
      </div>
      <div class="head-actions">
        <button class="btn" type="button" @click="navigate('workspaces')">工作区</button>
        <button class="btn primary" type="button" @click="navigate('install')">安装技能</button>
      </div>
    </header>

    <div class="stat-grid">
      <button v-for="card in cards" :key="card.label" class="stat-card" :class="card.tone" type="button" @click="openStat(card.label)">
        <b>{{ card.value }}</b>
        <span class="stat-label">{{ card.label }}</span>
        <small :title="card.hint">{{ card.hint }}</small>
      </button>
    </div>

    <section v-if="!checklist.complete" class="dash-block setup-block" aria-label="开始使用">
      <div class="block-head"><h2>开始使用</h2><span class="muted">{{ checklist.done }} / {{ checklist.total }} 必做步骤</span></div>
      <div class="setup-list">
        <button
          v-for="step in checklist.steps"
          :key="step.id"
          type="button"
          class="setup-step"
          :class="{ done: step.done, current: checklist.nextStep?.id === step.id }"
          @click="openSetupStep(step.id)"
        >
          <span class="setup-check" aria-hidden="true">{{ step.done ? "✓" : "○" }}</span>
          <span class="setup-copy"><b>{{ step.label }}</b><small>{{ step.hint }}</small></span>
          <span v-if="step.optional" class="setup-tag">可选</span>
          <span v-else-if="step.done" class="setup-tag done">已完成</span>
        </button>
      </div>
    </section>

    <section v-if="attention.length" class="dash-block">
      <div class="block-head"><h2>需要处理</h2><span class="muted">{{ attention.length }} 项</span></div>
      <AttentionList :items="attention" />
    </section>

    <div class="dash-columns">
      <section class="dash-block">
        <div class="block-head"><h2>Agent 状态</h2><button class="link-btn" type="button" @click="navigate('agents')">全部 →</button></div>
        <div v-if="agents.length" class="agent-list">
          <button v-for="a in agents" :key="a.agent.id" class="agent-row" type="button" @click="openAgent(a.agent.id)">
            <AgentIcon :id="a.agent.id" :name="a.agent.name" :size="22" />
            <span class="agent-copy"><b>{{ a.agent.name }}</b><small>{{ a.assigned_skills.length }} 个技能 · {{ a.deploy_mode === "copy" ? "复制" : "软连接" }}</small></span>
            <span class="status-pill" :class="agentDisplayStatus(a).tone">
              {{ agentDisplayStatus(a).label }}
            </span>
          </button>
        </div>
        <div v-else class="dash-empty">
          <p>还没有开启任何 Agent。</p>
          <button class="btn" type="button" @click="navigate('agents')">去发现本机工具</button>
        </div>
      </section>

      <section class="dash-block">
        <div class="block-head"><h2>最近技能</h2><button class="link-btn" type="button" @click="navigate('skills')">技能库 →</button></div>
        <div v-if="recent.length" class="recent-list">
          <button v-for="s in recent" :key="s.key" class="recent-row" type="button" @click="openSkill(s.key)">
            <SkillIcon :name="s.name" :identity="s.key" :description="s.description" :src="skillIcon(s.path)" />
            <span class="recent-copy"><b>{{ s.name }}</b><small :title="s.description">{{ ensureTranslate(s.description) || "暂无描述" }}</small></span>
            <span class="recent-count">{{ store.agents.filter(a => isEnabled(a.agent.id, s.key)).length }} Agent</span>
          </button>
        </div>
        <div v-else class="dash-empty">
          <p>中央仓库还没有技能。</p>
          <button class="btn" type="button" @click="navigate('install')">安装技能</button>
        </div>
      </section>
    </div>

    <section class="dash-block footer-note">
      <span>中央仓库：<code>{{ store.config?.skills_root || "未设置" }}</code></span>
      <span>{{ discovery.loading ? "正在发现本机工具…" : `${agents.length} 个 Agent 已接入 · ${tokenTotal} 条技能分配` }}</span>
    </section>
  </div>
</template>

<style scoped>
.dashboard { width: 100%; min-width: 0; }
.page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
h1 { font-size: 21px; font-weight: 650; letter-spacing: -.4px; }
.sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.head-actions { display: flex; gap: 8px; }

.stat-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 20px; }
.stat-card { display: grid; gap: 3px; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); color: var(--text); text-align: left; cursor: pointer; box-shadow: var(--glass-highlight); }
.stat-card b { font-size: 26px; font-weight: 700; font-variant-numeric: tabular-nums; }
.stat-card.blue b { color: var(--accent); }
.stat-card.amber b { color: var(--amber); }
.stat-card.green b { color: var(--green); }
.stat-label { font-size: 12.5px; font-weight: 600; }
.stat-card small { color: var(--faint); font-size: 11px; }

.dash-block { padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); box-shadow: var(--glass-highlight); margin-bottom: 16px; }
.block-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
.block-head h2 { font-size: 14px; font-weight: 650; }
.muted { color: var(--faint); font-size: 11.5px; }
.link-btn { border: 0; background: none; color: var(--accent); font: inherit; font-size: 11.5px; cursor: pointer; }
.link-btn:hover { text-decoration: underline; }

.dash-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
.agent-list, .recent-list { display: grid; gap: 4px; }
.agent-row, .recent-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 9px; border: 1px solid transparent; border-radius: 8px; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.agent-row:hover, .recent-row:hover { background: var(--bg-soft); }
.agent-copy, .recent-copy { display: grid; gap: 1px; min-width: 0; flex: 1; }
.agent-copy b, .recent-copy b { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agent-copy small, .recent-copy small { color: var(--faint); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status-pill { flex-shrink: 0; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 600; }
.status-pill.green { background: var(--green-soft); color: var(--green); }
.status-pill.amber { background: var(--amber-soft); color: var(--amber); }
.status-pill.red { background: var(--red-soft); color: var(--red); }
.status-pill.gray { background: var(--bg-soft); color: var(--muted); }
.recent-count { flex-shrink: 0; color: var(--faint); font-size: 10.5px; }
.dash-empty { display: grid; gap: 8px; justify-items: start; padding: 10px 2px; color: var(--muted); font-size: 12px; }
.dash-empty p { margin: 0; }
.setup-list { display: grid; gap: 6px; }
.setup-step { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: 1px solid var(--border-soft); border-radius: 8px; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; transition: background 0.15s; }
.setup-step:hover { background: var(--bg-soft); }
.setup-step.current { border-color: var(--glass-rim); background: var(--nav-active-bg); }
.setup-step.done .setup-copy b { color: var(--muted); }
.setup-check { width: 18px; flex-shrink: 0; text-align: center; color: var(--faint); font-size: 12px; }
.setup-step.done .setup-check { color: var(--green); }
.setup-step.current .setup-check { color: var(--accent); }
.setup-copy { display: grid; gap: 1px; min-width: 0; flex: 1; }
.setup-copy b { font-size: 12.5px; font-weight: 600; }
.setup-copy small { color: var(--faint); font-size: 10.5px; }
.setup-tag { flex-shrink: 0; padding: 1px 7px; border-radius: 999px; background: var(--bg-soft); color: var(--muted); font-size: 10px; font-weight: 600; }
.setup-tag.done { background: var(--green-soft); color: var(--green); }
.footer-note { display: flex; flex-wrap: wrap; gap: 16px; color: var(--faint); font-size: 11px; }
.footer-note code { font: 10.5px "Consolas", monospace; }
@media (max-width: 1000px) { .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .dash-columns { grid-template-columns: 1fr; } }
@media (max-width: 700px) { .page-head { flex-direction: column; align-items: flex-start; } }
</style>
