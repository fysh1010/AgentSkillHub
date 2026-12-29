import { computed, reactive } from "vue";
import type { SkillAssignment } from "../types";
import {
  hasPlannedChange,
  mergePlan,
  planChange,
  planChanges,
  plannedEnabled,
  prunePlan,
  removeFromPlan,
  summarizePlan,
} from "../utils/assignmentPlan";
import { store } from "./state";
import { isEnabled } from "./sync";

/**
 * 全局技能分配的「待应用变更」计划。
 * 所有分配入口（技能行开关、详情抽屉、批量分配、右键/全选）先写这里，
 * 再由顶部/底部「待应用」条统一预览确认后落盘。
 */
export const assignmentPlan = reactive({ changes: [] as SkillAssignment[] });

export const planSummary = computed(() => summarizePlan(assignmentPlan.changes));

/** 某 Agent + 技能是否存在待应用变更。 */
export function isPlanned(agentId: string, skillKey: string): boolean {
  return hasPlannedChange(assignmentPlan.changes, agentId, skillKey);
}

/** 某 Agent + 技能在「计划 + 当前配置」下的目标启用状态。 */
export function plannedState(agentId: string, skillKey: string): boolean {
  return plannedEnabled(assignmentPlan.changes, agentId, skillKey, isEnabled(agentId, skillKey));
}

/** 写入单条分配变更；回到当前配置时自动从计划中移除。 */
export function queueAssignmentChange(change: SkillAssignment, configured?: boolean): void {
  const baseline = configured ?? isEnabled(change.agent_id, change.skill_key);
  assignmentPlan.changes = planChange(assignmentPlan.changes, change, baseline);
}

/** 批量写入分配变更；未提供基线时按当前配置判断。 */
export function queueAssignmentChanges(
  changes: SkillAssignment[],
  configuredOf?: (change: SkillAssignment) => boolean
): void {
  const baseline = configuredOf ?? ((change: SkillAssignment) => isEnabled(change.agent_id, change.skill_key));
  assignmentPlan.changes = planChanges(assignmentPlan.changes, changes, baseline);
}

/** 合并外部来源的变更（保留 deploy_mode 等附加字段）。 */
export function mergeAssignmentPlan(changes: SkillAssignment[]): void {
  assignmentPlan.changes = mergePlan(assignmentPlan.changes, changes);
}

/** 已通过其他入口落盘的变更从计划中移除。 */
export function removePlannedChanges(changes: SkillAssignment[]): void {
  assignmentPlan.changes = removeFromPlan(assignmentPlan.changes, changes);
}

export function discardAssignmentPlan(): void {
  assignmentPlan.changes = [];
}

/** 根据最新快照剪掉空操作、已不存在的 Agent 与技能。 */
export function refreshAssignmentPlan(): void {
  const scope = {
    agents: new Set(store.agents.map(agent => agent.agent.id)),
    skills: new Set(store.skills.map(skill => skill.key)),
  };
  assignmentPlan.changes = prunePlan(
    assignmentPlan.changes,
    (agentId, skillKey) => isEnabled(agentId, skillKey),
    scope
  );
}
