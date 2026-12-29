import type { SkillAssignment } from "../types";

/**
 * 待应用分配计划：所有分配入口先写入同一份「计划」，再由预览确认统一落盘。
 * 纯函数，不依赖 Vue / Tauri，便于单测。
 */
export interface PlanSummary {
  total: number;
  enable: number;
  disable: number;
  agentCount: number;
  skillCount: number;
}

export function planKey(agentId: string, skillKey: string): string {
  return `${agentId}\u0000${skillKey}`;
}

function clone(change: SkillAssignment): SkillAssignment {
  const copy: SkillAssignment = { agent_id: change.agent_id, skill_key: change.skill_key, enabled: change.enabled };
  if (change.deploy_mode) copy.deploy_mode = change.deploy_mode;
  return copy;
}

/** 把新变更并入计划：同一 Agent + 技能以最后一次选择为准。 */
export function mergePlan(current: SkillAssignment[], incoming: SkillAssignment[]): SkillAssignment[] {
  const map = new Map<string, SkillAssignment>();
  for (const change of current) map.set(planKey(change.agent_id, change.skill_key), clone(change));
  for (const change of incoming) map.set(planKey(change.agent_id, change.skill_key), clone(change));
  return [...map.values()];
}

/**
 * 写入单个变更并与已生效配置对齐：
 * - 目标状态等于已生效配置 → 从计划中移除（不留空操作）；
 * - 否则覆盖写入。
 */
export function planChange(current: SkillAssignment[], change: SkillAssignment, configured: boolean): SkillAssignment[] {
  const key = planKey(change.agent_id, change.skill_key);
  const rest = current.filter(item => planKey(item.agent_id, item.skill_key) !== key);
  if (change.enabled === configured) return rest;
  return [...rest, clone(change)];
}

/** 批量并入并按各自基线剪枝。 */
export function planChanges(
  current: SkillAssignment[],
  incoming: SkillAssignment[],
  configuredOf: (change: SkillAssignment) => boolean
): SkillAssignment[] {
  let next = current;
  for (const change of incoming) next = planChange(next, change, configuredOf(change));
  return next;
}

/** 移除已落盘或不再需要的变更。 */
export function removeFromPlan(current: SkillAssignment[], applied: SkillAssignment[]): SkillAssignment[] {
  const keys = new Set(applied.map(item => planKey(item.agent_id, item.skill_key)));
  return current.filter(item => !keys.has(planKey(item.agent_id, item.skill_key)));
}

export interface PlanPruneScope {
  /** 仍存在的 Agent id 集合；传入后不在集合内的变更会被丢弃。 */
  agents?: Set<string>;
  /** 仍存在的技能 key 集合；传入后不在集合内的变更会被丢弃。 */
  skills?: Set<string>;
}

/** 根据最新快照剪掉空操作、已不存在 Agent / 技能的变更。 */
export function prunePlan(
  current: SkillAssignment[],
  configuredOf: (agentId: string, skillKey: string) => boolean,
  scope: PlanPruneScope = {}
): SkillAssignment[] {
  return current.filter(change => {
    if (scope.agents && !scope.agents.has(change.agent_id)) return false;
    if (scope.skills && !scope.skills.has(change.skill_key)) return false;
    return change.enabled !== configuredOf(change.agent_id, change.skill_key);
  });
}

/** 读取某 Agent + 技能在计划中的目标状态；未规划时返回基线。 */
export function plannedEnabled(
  current: SkillAssignment[],
  agentId: string,
  skillKey: string,
  baseline: boolean
): boolean {
  const key = planKey(agentId, skillKey);
  const planned = current.find(item => planKey(item.agent_id, item.skill_key) === key);
  return planned ? planned.enabled : baseline;
}

/** 某 Agent + 技能是否有待应用变更。 */
export function hasPlannedChange(current: SkillAssignment[], agentId: string, skillKey: string): boolean {
  const key = planKey(agentId, skillKey);
  return current.some(item => planKey(item.agent_id, item.skill_key) === key);
}

export function summarizePlan(changes: SkillAssignment[]): PlanSummary {
  const agents = new Set<string>();
  const skills = new Set<string>();
  let enable = 0;
  let disable = 0;
  for (const change of changes) {
    agents.add(change.agent_id);
    skills.add(change.skill_key);
    if (change.enabled) enable++;
    else disable++;
  }
  return { total: changes.length, enable, disable, agentCount: agents.size, skillCount: skills.size };
}
