import { computed, reactive } from "vue";
import {
  assignSkills,
  hasExternalSkill,
  isEnabled,
  store,
  toast,
} from "../store";
import type { SkillAssignment } from "../types";

/** 保留给旧弹窗组件的状态；当前分配入口均为点击即应用，不再写入待应用计划。 */
export const assignmentDialog = reactive({ title: "", changes: [] as SkillAssignment[] });

/** 分类/筛选结果批量分配对话框（行内一次完成目标与方式选择）。 */
export const bulkAssignDialog = reactive({
  open: false,
  title: "",
  skillKeys: [] as string[],
});

export function openBulkAssign(title: string, skillKeys: string[]) {
  if (store.assigning || !skillKeys.length) return;
  bulkAssignDialog.open = true;
  bulkAssignDialog.title = title;
  bulkAssignDialog.skillKeys = [...skillKeys];
}

export function closeBulkAssign() {
  if (store.assigning) return;
  bulkAssignDialog.open = false;
  bulkAssignDialog.skillKeys = [];
}

export const assignmentAgents = computed(() => {
  return store.agents.map(a => ({ id:a.agent.id, name:a.agent.name, writable:true, installed:true }));
});

export function assignmentChanges(agentIds: string[], skillKeys: string[], mode: "all" | "none" | "invert"): SkillAssignment[] {
  return agentIds.flatMap(agent_id => skillKeys.flatMap(skill_key => {
    if (hasExternalSkill(agent_id, skill_key)) return [];
    const current = isEnabled(agent_id, skill_key);
    const enabled = mode === "invert" ? !current : mode === "all";
    if (enabled === current) return [];
    return [{ agent_id, skill_key, enabled }];
  }));
}

/** 统一分配入口：直接写入配置并落地到 Agent 目录；失败时后端回滚并返回错误。 */
export async function applyAssignments(changes: SkillAssignment[]): Promise<boolean> {
  if (store.assigning) return false;
  if (!changes.length) {
    toast("当前分配已符合选择，无需变更");
    return false;
  }
  return await assignSkills(changes);
}

/** 兼容旧调用名：不再弹出预览，直接应用整批变更。 */
export function previewAssignments(changes: SkillAssignment[], _title = ""): void {
  void applyAssignments(changes);
}

/** 行内启停：点击后立即分配/取消分配。 */
export async function toggleAssignment(agentId: string, skillKey: string, _skillName = ""): Promise<boolean> {
  if (store.assigning || hasExternalSkill(agentId, skillKey)) return false;
  const enabled = !isEnabled(agentId, skillKey);
  return await assignSkills([{ agent_id: agentId, skill_key: skillKey, enabled }]);
}

/** 行内快速启停（兼容入口）。 */
export async function quickToggleAssignment(agentId: string, skillKey: string): Promise<boolean> {
  return await toggleAssignment(agentId, skillKey);
}
