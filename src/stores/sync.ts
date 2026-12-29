import { computed, markRaw, reactive } from "vue";
import * as api from "../api/tauri";
import { store } from "./state";
import { toast } from "./toasts";
import { friendlyError } from "../utils/errors";
import type { AgentTokenStats, DeleteResult, DeployResult, SkillAssignment } from "../types";

/** 技能 key → 安全级别（high/medium/low/none），后台扫描汇总填充 */
export const secLevels = reactive<Record<string, string>>({});

export async function loadSecuritySummary(): Promise<void> {
  try {
    const items = await api.scanSecuritySummary();
    for (const k of Object.keys(secLevels)) delete secLevels[k];
    for (const it of items) secLevels[it.skill_key] = it.level;
  } catch (e) {
    console.warn("安全扫描汇总失败", e);
  }
}

/** agentId → token 统计 */
export const tokenStats = reactive<Record<string, AgentTokenStats>>({});

export async function refreshTokenStats(): Promise<void> {
  try {
    const list = await api.tokenStats();
    for (const k of Object.keys(tokenStats)) delete tokenStats[k];
    for (const s of list) tokenStats[s.agent_id] = s;
  } catch (e) {
    console.warn("token 统计失败", e);
  }
}

/** 某技能的用户标注（收藏/标签），无记录时返回默认值 */
export function skillMeta(key: string): { starred: boolean; tags: string[] } {
  const m = store.config?.skill_meta?.[key];
  return { starred: m?.starred ?? false, tags: m?.tags ?? [] };
}

/** 更新收藏/标签（写后端持久化） */
export async function updateSkillMeta(
  key: string,
  starred: boolean,
  tags: string[]
): Promise<void> {
  try {
    store.config = markRaw(await api.setSkillMeta(key, starred, tags));
  } catch (e) {
    toast(String(e), "error");
  }
}

// 预建 O(1) 响应式索引，避免每个技能卡片/列表行在渲染时线性扫描 agents 与 ownedSkills
const enabledIndex = computed(() => {
  const map = new Map<string, Set<string>>();
  const configs = store.config?.agent_configs;
  if (configs) {
    for (const [id, ac] of Object.entries(configs)) {
      map.set(id, new Set(ac.enabled_skills));
    }
  }
  return map;
});

const assignedIndex = computed(() => {
  const map = new Map<string, Set<string>>();
  for (const a of store.agents) {
    map.set(a.agent.id, new Set(a.assigned_skills || []));
  }
  return map;
});

const assignedModeIndex = computed(() => {
  const map = new Map<string, Record<string, "junction" | "copy">>();
  for (const a of store.agents) {
    if (a.assigned_modes) map.set(a.agent.id, a.assigned_modes);
  }
  return map;
});

const externalIndex = computed(() => {
  const set = new Set<string>();
  for (const s of store.ownedSkills) {
    if (s.library_key) set.add(`${s.agent_id}\0${s.library_key}`);
  }
  return set;
});

let syncRequest = 0;

/** 当前同步请求序号：其他模块据此判断后台读取是否已被更新的写入丢弃。 */
export function syncRequestToken(): number {
  return syncRequest;
}

export async function loadAll(silent = false): Promise<void> {
  const request = ++syncRequest;
  if (!silent) store.loading = true;
  try {
    const data = await api.getSyncData();
    if (request !== syncRequest) return;
    applySyncData(data);
  } catch (e) {
    toast(String(e), "error");
  } finally {
    if (request === syncRequest) store.loading = false;
  }
}

function applySyncData(data: Awaited<ReturnType<typeof api.getSyncData>>): void {
  // 后端快照整体替换、不就地修改；markRaw 避免 Vue 为每条技能/图标创建深层 Proxy 占用堆内存
  store.skills = markRaw(data.skills);
  store.agents = markRaw(data.agents);
  store.config = markRaw(data.config);
  const managed = new Set(data.agents.map(a => a.agent.id));
  store.ownedSkills = markRaw((data.owned_skills || []).filter(s => managed.has(s.agent_id)));
  store.revision++;
  // 上下文预算统计由后端按 mtime 缓存估算，刷新失败不影响主流程。
  void refreshTokenStats();
}

/**
 * 首屏优先吃磁盘快照，窗口能立即显示；真实数据随后在后台重新扫描替换。
 * 没有快照（首次启动、缓存损坏或技能库根变化）时走原来的全量加载。
 */
export async function loadInitial(): Promise<boolean> {
  const request = ++syncRequest;
  store.loading = true;
  let cached: Awaited<ReturnType<typeof api.getStartupSyncData>> = null;
  try {
    cached = await api.getStartupSyncData();
  } catch (e) {
    console.warn("启动快照读取失败", e);
  }
  if (request !== syncRequest) return false;
  if (!cached) {
    await loadAll();
    return false;
  }
  applySyncData(cached);
  store.loading = false;
  return true;
}

export function isEnabled(agentId: string, skillKey: string): boolean {
  return enabledIndex.value.get(agentId)?.has(skillKey) ?? false;
}

export function isAssigned(agentId: string, skillKey: string): boolean {
  return assignedIndex.value.get(agentId)?.has(skillKey) ?? false;
}

export function assignedMode(agentId: string, skillKey: string): "junction" | "copy" | null {
  return assignedModeIndex.value.get(agentId)?.[skillKey] ?? null;
}

export function hasExternalSkill(agentId: string, skillKey: string): boolean {
  return externalIndex.value.has(`${agentId}\0${skillKey}`);
}

/** 所有即时开关复用同一个批次入口，后端只落盘指定技能。 */
export async function assignSkills(changes: SkillAssignment[]): Promise<boolean> {
  if (store.assigning || !changes.length) return false;
  store.assigning = true;
  ++syncRequest; // 丢弃写入前启动的后台读取。
  try {
    const result = await api.applySkillAssignments(changes);
    toast(result.summary, "success");
    return true;
  } catch (e) {
    toast(String(e), "error");
    return false;
  } finally {
    await loadAll(true);
    store.assigning = false;
  }
}

export async function toggleSkill(agentId: string, skillKey: string, enabled: boolean) {
  try {
    store.config = markRaw(await api.toggleSkill(agentId, skillKey, enabled));
  } catch (e) {
    toast(String(e), "error");
  }
}

export async function deploy(agentId: string, dryRun: boolean): Promise<DeployResult | null> {
  try {
    const r = await api.deployAgent(agentId, dryRun);
    await loadAll();
    return r;
  } catch (e) {
    toast(String(e), "error");
    return null;
  }
}

/** 顺序复用单项删除与受管清理；整批完成后只刷新一次，避免每项都全量扫描。 */
export async function deleteSkills(keys: string[], onProgress?: (done: number) => void): Promise<{
  results: DeleteResult[];
  failures: { key: string; error: string }[];
}> {
  const results: DeleteResult[] = [];
  const failures: { key: string; error: string }[] = [];
  if (store.assigning) return { results, failures: keys.map(key => ({ key, error: "其他分配操作正在进行，请稍后重试" })) };
  store.assigning = true;
  try {
    for (const key of new Set(keys)) {
      try { results.push(await api.deleteSkill(key)); }
      catch (error) { failures.push({ key, error: friendlyError(String(error)) }); }
      onProgress?.(results.length + failures.length);
    }
    return { results, failures };
  } finally {
    await loadAll(true);
    store.assigning = false;
  }
}
