<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { discoverMachine, discovery, navigate, openAgentSettings, selectScope, store, toast, ui } from "../store";
import { revealPath } from "../api/tauri";
import { mcpInventory } from "../api/mcp";
import { PAGES } from "../navigation";
import { categoryLabel, ROOT_CATEGORY, skillCategories } from "../utils/skillCategories";

interface Entry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  glyph: string;
  search: string;
  run: () => void;
}

const query = ref("");
const active = ref(0);
const inputEl = ref<HTMLInputElement>();
const mcpServers = ref<{ name: string; command: string }[]>([]);

/** 面板打开时顺带刷新 MCP 服务清单，避免每次按键都走 IPC。 */
async function loadMcpServers() {
  try {
    const data = await mcpInventory();
    mcpServers.value = data.servers.map(server => ({
      name: server.name,
      command: typeof server.config.command === "string" ? server.config.command : "",
    }));
  } catch { /* MCP 配置不可读时不阻塞命令面板。 */ }
}

function close() {
  ui.paletteOpen = false;
  query.value = "";
}

function goPage(id: string) {
  navigate(id as Parameters<typeof navigate>[0]);
  close();
}

function entries(): Entry[] {
  const list: Entry[] = [];

  for (const page of PAGES) {
    list.push({
      id: `page:${page.id}`,
      group: "页面",
      label: page.name,
      glyph: "↗",
      search: `${page.name} ${page.keywords.join(" ")}`,
      run: () => goPage(page.id),
    });
  }

  for (const agent of store.agents) {
    list.push({
      id: `agent:${agent.agent.id}`,
      group: "Agents",
      label: agent.agent.name,
      hint: `${agent.assigned_skills.length} 个已启用${agent.drift ? " · 待部署" : ""}`,
      glyph: "◆",
      search: `${agent.agent.name} ${agent.agent.id} agent`,
      run: () => {
        navigate("agents", { agentId: agent.agent.id });
        close();
      },
    });
  }

  const managed = new Set(store.agents.map((a) => a.agent.id));
  for (const agent of discovery.inventory?.agents || []) {
    if (!agent.installed || managed.has(agent.id) || agent.shared) continue;
    list.push({
      id: `agent-off:${agent.id}`,
      group: "Agents",
      label: agent.name,
      hint: "未启用配置 · 去开启",
      glyph: "○",
      search: `${agent.name} ${agent.id} agent 未启用`,
      run: () => {
        openAgentSettings(agent.id);
        close();
      },
    });
  }

  for (const skill of store.skills) {
    list.push({
      id: `skill:${skill.key}`,
      group: "技能",
      label: skill.name,
      hint: skill.category === ROOT_CATEGORY ? "未分类" : categoryLabel(skill.category),
      glyph: "▣",
      search: `${skill.name} ${skill.key} ${skill.description} ${skill.category}`,
      run: () => {
        navigate("skills", { skillKey: skill.key });
        close();
      },
    });
  }

  for (const category of skillCategories(store.skills)) {
    list.push({
      id: `cat:${category}`,
      group: "分类",
      label: categoryLabel(category),
      hint: category,
      glyph: "▤",
      search: `${category} ${categoryLabel(category)} 分类 文件夹`,
      run: () => {
        navigate("skills", { category });
        close();
      },
    });
  }

  for (const server of mcpServers.value) {
    list.push({
      id: `mcp:${server.name}`,
      group: "MCP 服务",
      label: server.name,
      hint: server.command ? `本地进程 · ${server.command.split(/[\\/]/).pop()}` : "MCP 配置",
      glyph: "⌘",
      search: `${server.name} mcp 服务 server`,
      run: () => {
        ui.mcpTab = "mine";
        ui.mcpQuery = server.name;
        navigate("mcp");
        close();
      },
    });
  }

  const actions: { id: string; label: string; hint: string; run: () => void }[] = [
    {
      id: "action:rescan",
      label: "重新扫描本机工具与技能",
      hint: discovery.loading ? "扫描进行中…" : "刷新发现结果",
      run: () => {
        close();
        void discoverMachine();
      },
    },
    {
      id: "action:tool-settings",
      label: "管理 Agent 工具与路径",
      hint: "Agents · 本机工具",
      run: () => {
        close();
        openAgentSettings();
      },
    },
    {
      id: "action:library-settings",
      label: "配置中央仓库目录",
      hint: store.config?.skills_root || "尚未设置",
      run: () => {
        close();
        ui.librarySettingsOpen = true;
      },
    },
    {
      id: "action:new-skill",
      label: "新建技能",
      hint: "技能库 · 创建本地技能",
      run: () => {
        close();
        navigate("skills");
        ui.skillCreate = true;
      },
    },
    {
      id: "action:deploy-all",
      label: "部署全部 Agent",
      hint: "Agents · 部署差异",
      run: () => {
        close();
        navigate("agents", { agentTab: "deploy" });
        ui.deployAllOpen = true;
      },
    },
    {
      id: "action:backups",
      label: "备份与同步",
      hint: "设置 · 本地备份 / Git 同步 / WebDAV / 配置清单",
      run: () => {
        close();
        navigate("settings", { settingsTab: "backups" });
      },
    },
    {
      id: "action:settings-general",
      label: "设置：通用",
      hint: "设置 · 外观与部署偏好",
      run: () => {
        close();
        navigate("settings", { settingsTab: "general" });
      },
    },
    {
      id: "action:settings-about",
      label: "设置：关于与更新",
      hint: "设置 · 版本与更新",
      run: () => {
        close();
        navigate("settings", { settingsTab: "about" });
      },
    },
    {
      id: "action:library-folder",
      label: "打开技能库目录",
      hint: store.config?.skills_root || "尚未设置",
      run: () => {
        close();
        if (store.config?.skills_root) revealPath(store.config.skills_root).catch((e) => toast(String(e), "error"));
      },
    },
    {
      id: "action:hidden-agents",
      label: "查看未启用的 Agent",
      hint: "Agents · 本机工具",
      run: () => {
        close();
        openAgentSettings();
      },
    },
  ];
  for (const action of actions) {
    list.push({ id: action.id, group: "操作", label: action.label, hint: action.hint, glyph: "▶", search: `${action.label} ${action.hint}`, run: action.run });
  }

  for (const project of store.config?.projects || []) {
    list.push({
      id: `project:${project.id}`,
      group: "项目",
      label: `切换项目：${project.name}`,
      hint: project.path,
      glyph: "▤",
      search: `${project.name} ${project.path} project 项目 工作区 切换`,
      run: () => {
        selectScope(project.id);
        navigate("workspaces");
        close();
      },
    });
  }

  if (ui.scope === "project" && ui.projectId) {
    list.push({
      id: "project:global",
      group: "项目",
      label: "切换到全局作用域",
      hint: "取消项目范围",
      glyph: "▤",
      search: "global 全局 作用域 切换 项目",
      run: () => {
        selectScope("");
        close();
      },
    });
  }

  return list;
}

function score(entry: Entry, q: string): number {
  if (!q) return 1;
  const haystack = `${entry.label} ${entry.hint || ""} ${entry.search}`.toLowerCase();
  if (haystack.startsWith(q)) return 100;
  if (entry.label.toLowerCase().includes(q)) return 60;
  if (haystack.includes(q)) return 30;
  let index = 0;
  for (const ch of q) {
    index = haystack.indexOf(ch, index);
    if (index < 0) return 0;
    index++;
  }
  return 8;
}

const results = computed<Entry[]>(() => {
  const q = query.value.trim().toLowerCase();
  const all = entries();
  if (!q) {
    // 无输入时只展示页面、Agents 与操作，避免一屏几百条技能。
    return all.filter((e) => e.group !== "技能" && e.group !== "分类").slice(0, 24);
  }
  return all
    .map((entry) => ({ entry, value: score(entry, q) }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 40)
    .map((x) => x.entry);
});

const groups = computed(() => {
  const map = new Map<string, { name: string; entries: { entry: Entry; index: number }[] }>();
  results.value.forEach((entry, index) => {
    if (!map.has(entry.group)) map.set(entry.group, { name: entry.group, entries: [] });
    map.get(entry.group)!.entries.push({ entry, index });
  });
  return [...map.values()];
});

function run(entry: Entry) {
  entry.run();
}

function move(delta: number) {
  if (!results.value.length) return;
  active.value = (active.value + delta + results.value.length) % results.value.length;
  void nextTick(() => document.getElementById(`cmd-item-${active.value}`)?.scrollIntoView({ block: "nearest" }));
}

function onKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    ui.paletteOpen = !ui.paletteOpen;
    return;
  }
  if (!ui.paletteOpen) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    move(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    move(-1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    const entry = results.value[active.value];
    if (entry) run(entry);
  }
}

watch(query, () => { active.value = 0; });
watch(results, () => { if (active.value >= results.value.length) active.value = 0; });
watch(
  () => ui.paletteOpen,
  (open) => {
    if (open) {
      query.value = "";
      active.value = 0;
      void loadMcpServers();
      void nextTick(() => inputEl.value?.focus());
    }
  }
);

onMounted(() => window.addEventListener("keydown", onKeydown));
onUnmounted(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div v-if="ui.paletteOpen" class="command-mask" @click.self="close">
    <div class="command-panel" role="dialog" aria-modal="true" aria-label="搜索技能、Agent、分类或页面">
      <div class="command-input-row">
        <span class="command-search-icon" aria-hidden="true">⌕</span>
        <input
          ref="inputEl"
          v-model="query"
          class="command-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-autocomplete="list"
          placeholder="搜索技能、Agent、分类或页面…"
        />
        <kbd class="command-esc">Esc</kbd>
      </div>
      <div id="command-results" class="command-results" role="listbox">
        <template v-for="group in groups" :key="group.name">
          <div class="command-group">{{ group.name }}</div>
          <button
            v-for="{ entry, index } in group.entries"
            :id="`cmd-item-${index}`"
            :key="entry.id"
            type="button"
            class="command-item"
            :class="{ active: index === active }"
            role="option"
            :aria-selected="index === active"
            @mouseenter="active = index"
            @click="run(entry)"
          >
            <span class="command-glyph" aria-hidden="true">{{ entry.glyph }}</span>
            <span class="command-label">{{ entry.label }}</span>
            <span v-if="entry.hint" class="command-hint">{{ entry.hint }}</span>
          </button>
        </template>
        <div v-if="!results.length" class="command-empty">没有匹配结果，换个关键词试试。</div>
      </div>
      <div class="command-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 打开</span>
        <span><kbd>Ctrl</kbd><kbd>K</kbd> 关闭</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.command-mask {
  position: fixed;
  inset: 0;
  z-index: 260;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 12vh 20px 20px;
  background: rgba(15, 23, 42, 0.30);
}
.command-panel {
  width: min(620px, 100%);
  max-height: min(70vh, 640px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--panel-solid);
  box-shadow: 0 24px 80px rgba(15, 23, 42, 0.32), var(--glass-highlight);
}
.command-input-row { display: flex; align-items: center; gap: 10px; padding: 13px 15px; border-bottom: 1px solid var(--border); }
.command-search-icon { color: var(--faint); font-size: 17px; }
.command-input { flex: 1; min-width: 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 14px; outline: none; }
.command-input::placeholder { color: var(--faint); }
.command-esc, .command-foot kbd { padding: 1px 5px; border-radius: 4px; border: 1px solid var(--border-soft); background: var(--bg-soft); color: var(--faint); font: 9.5px/1.6 "Consolas", monospace; }
.command-results { overflow: auto; padding: 7px; }
.command-group { padding: 8px 9px 4px; color: var(--faint); font-size: 10px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
.command-item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: 1px solid transparent; border-radius: 8px; background: none; color: var(--text); font: inherit; font-size: 12.5px; text-align: left; cursor: pointer; }
.command-item.active { background: var(--nav-active-bg); border-color: var(--glass-rim); }
.command-glyph { width: 18px; text-align: center; color: var(--faint); font-size: 12px; flex-shrink: 0; }
.command-item.active .command-glyph { color: var(--accent); }
.command-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.command-hint { margin-left: auto; max-width: 46%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); font-size: 10.5px; }
.command-empty { padding: 28px 14px; text-align: center; color: var(--faint); font-size: 12px; }
.command-foot { display: flex; gap: 16px; padding: 8px 14px; border-top: 1px solid var(--border-soft); color: var(--faint); font-size: 10.5px; }
.command-foot span { display: inline-flex; align-items: center; gap: 3px; }
</style>
