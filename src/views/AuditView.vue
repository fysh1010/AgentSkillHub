<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { store, toast } from "../store";
import { auditEntries, clearAudit, formatTs } from "../api/tauri";
import type { AuditEntry } from "../types";
import ConfirmDialog from "../components/ConfirmDialog.vue";

/** 嵌入设置页时不再渲染页面级标题。 */
withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });

const PAGE_SIZE = 50;
const entries = ref<AuditEntry[]>([]);
const loading = ref(false);
const expanded = ref<string | null>(null);
const keyword = ref("");
const agentFilter = ref("");
const page = ref(1);

async function refresh() {
  if (loading.value) return;
  loading.value = true;
  try {
    // 后端按时间正序保留最近 200 条，这里反转成最新在前。
    entries.value = (await auditEntries()).slice().reverse();
  } catch (e) {
    toast(String(e), "error");
  } finally {
    loading.value = false;
  }
}
onMounted(refresh);

function agentName(id: string) {
  if (id === "-") return "技能库";
  // 项目内 Agent 的审计条目使用 `project:<项目ID>:<AgentID>` 伪 ID。
  if (id.startsWith("project:")) {
    const [, projectId, agentId] = id.split(":");
    const project = store.config?.projects?.find(p => p.id === projectId);
    const agent = store.config?.agents.find(a => a.id === agentId);
    return `${project?.name || project?.path || "已移除项目"} · ${agent?.name || agentId}`;
  }
  return store.agents.find((a) => a.agent.id === id)?.agent.name || id;
}

const agentOptions = computed(() => {
  const seen = new Map<string, string>();
  for (const e of entries.value) {
    if (!seen.has(e.agent_id)) seen.set(e.agent_id, agentName(e.agent_id));
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
});

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return entries.value.filter(e => (!agentFilter.value || e.agent_id === agentFilter.value)
    && (!kw || `${e.detail} ${agentName(e.agent_id)} ${e.action} ${e.actions.map(a => `${a.kind} ${a.link_path} ${a.target || ""}`).join(" ")}`.toLowerCase().includes(kw)));
});
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / PAGE_SIZE)));
const paged = computed(() => filtered.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE));
watch([keyword, agentFilter], () => { page.value = 1; });
watch(pageCount, count => { if (page.value > count) page.value = count; });

function goPage(target: number) {
  page.value = Math.min(Math.max(1, target), pageCount.value);
}

function tone(e: AuditEntry) {
  if (e.action === "rollback") return "amber";
  if (e.action === "relocate_skill" || e.action === "delete_skill") return "blue";
  return e.actions.every((a) => a.ok) ? "green" : "red";
}

function actionLabel(kind: string) {
  const map: Record<string, string> = {
    create_link: "创建链接",
    remove_link: "移除链接",
    copy_skill: "复制部署",
    remove_copy: "移除副本",
    remove_parent_link: "迁移整目录",
    recycle_dir: "移入回收站",
  };
  return map[kind] || kind;
}

const confirmOpen = ref(false);
const clearing = ref(false);

async function doClear() {
  if (clearing.value) return;
  clearing.value = true;
  try {
    await clearAudit();
    entries.value = [];
    toast("审计日志已清空", "success");
    confirmOpen.value = false;
  } catch (e) {
    toast(String(e), "error");
  } finally {
    clearing.value = false;
  }
}
</script>

<template>
  <div>
    <header v-if="!embedded" class="page-head">
      <div>
        <h1>部署记录</h1>
        <p class="sub">每次部署 / 回滚 / 删除的完整操作明细，可追溯到单条链接</p>
      </div>
      <button class="btn danger" @click="confirmOpen = true">清空记录</button>
    </header>
    <div v-else class="audit-head">
      <p class="audit-note">每次部署 / 回滚 / 删除的完整操作明细，可追溯到单条链接。</p>
      <button class="btn danger" @click="confirmOpen = true">清空记录</button>
    </div>
    <ConfirmDialog
      :open="confirmOpen"
      title="清空部署记录"
      message="确定清空全部部署记录？此操作只删除日志，不影响已部署的链接。"
      confirm-text="清空记录"
      danger
      :busy="clearing"
      @confirm="doClear()"
      @cancel="confirmOpen = false"
    />

    <div class="audit-toolbar">
      <input v-model="keyword" class="input" placeholder="搜索 Agent / 明细 / 路径…" aria-label="搜索部署记录" />
      <select v-model="agentFilter" class="input" aria-label="按 Agent 筛选部署记录">
        <option value="">全部 Agent</option>
        <option v-for="a in agentOptions" :key="a.id" :value="a.id">{{ a.name }}</option>
      </select>
      <button class="btn" type="button" :disabled="loading" @click="refresh">{{ loading ? "加载中…" : "↻ 刷新" }}</button>
      <span class="audit-count" aria-live="polite">共 {{ filtered.length }} 条</span>
    </div>

    <div class="timeline">
      <div v-for="e in paged" :key="e.id" class="card entry">
        <div class="entry-head" @click="expanded = expanded === e.id ? null : e.id">
          <span class="badge" :class="tone(e)">
            {{ e.action === "deploy" ? "部署" : e.action === "delete_skill" ? "删除" : "回滚" }}
          </span>
          <div class="entry-info">
            <b>{{ agentName(e.agent_id) }}</b>
            <span class="entry-detail">{{ e.detail }}</span>
          </div>
          <span class="entry-ts">{{ formatTs(e.ts) }}</span>
        </div>
        <div v-if="expanded === e.id" class="entry-body">
          <div v-for="(a, i) in e.actions" :key="i" class="act-row">
            <span class="badge" :class="a.ok ? 'green' : 'red'">
              {{ a.ok ? "成功" : "失败" }}
            </span>
            <span class="act-kind">{{ actionLabel(a.kind) }}</span>
            <code class="act-path">{{ a.link_path }}</code>
            <span class="act-target" v-if="a.target" :title="a.target">→ {{ a.target }}</span>
          </div>
        </div>
      </div>
      <div v-if="!paged.length" class="card empty">
        <div class="icon">◫</div>
        {{ loading ? "正在读取部署记录…" : entries.length ? "没有匹配的记录，请调整筛选条件。" : "还没有部署记录。在「Agents」或「项目工作区」中部署后，这里会展示每次操作的明细。" }}
      </div>
    </div>

    <nav v-if="pageCount > 1" class="audit-pagination" aria-label="部署记录分页">
      <span>第 {{ (page - 1) * PAGE_SIZE + 1 }}–{{ Math.min(page * PAGE_SIZE, filtered.length) }} 条，共 {{ filtered.length }} 条</span>
      <button class="btn" type="button" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
      <span aria-live="polite">{{ page }} / {{ pageCount }}</span>
      <button class="btn" type="button" :disabled="page >= pageCount" @click="goPage(page + 1)">下一页</button>
    </nav>
  </div>
</template>

<style scoped>
.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 16px;
}
h1 {
  font-size: 26px;
  font-weight: 650;
}
.sub {
  color: var(--muted);
  font-size: 13px;
  margin-top: 2px;
}

.audit-head { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:16px; }
.audit-note { color:var(--muted); font-size:12.5px; }
.audit-toolbar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
.audit-toolbar .input { min-height:32px; padding:5px 9px; font-size:12px; }
.audit-toolbar input { flex:1; min-width:180px; }
.audit-toolbar select { width:200px; flex-shrink:0; }
.audit-count { color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; }
.audit-pagination { display:flex; align-items:center; justify-content:flex-end; gap:12px; margin-top:14px; color:var(--muted); font-size:12px; font-variant-numeric:tabular-nums; }
.audit-pagination > span:first-child { margin-right:auto; }
.timeline {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.entry {
  padding: 14px 18px;
}
.entry:hover {
  border-color: color-mix(in srgb, var(--accent) 40%, var(--border));
  background: var(--panel-hover);
}
.entry-head {
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
}
.entry-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.entry-info b {
  font-size: 13.5px;
}
.entry-detail {
  color: var(--muted);
  font-size: 12.5px;
}
.entry-ts {
  color: var(--faint);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.entry-body {
  margin-top: 12px;
  border-top: 1px dashed var(--border-soft);
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.act-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  flex-wrap: wrap;
}
.act-kind {
  color: var(--text);
  min-width: 64px;
}
.act-path {
  font-family: Consolas, monospace;
  font-size: 11.5px;
  color: var(--accent);
  background: var(--bg-soft);
  padding: 1px 7px;
  border-radius: 4px;
  word-break: break-all;
}
.act-target {
  color: var(--faint);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}
</style>
