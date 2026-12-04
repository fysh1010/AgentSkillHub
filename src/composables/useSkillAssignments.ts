import { computed, reactive } from "vue";
import { assignSkills, hasExternalSkill, isAssigned, store, toast } from "../store";
import type { SkillAssignment } from "../types";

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

export const deployModeDialog = reactive({
  open: false,
  intent: "enable" as "enable" | "convert",
  agentId: "",
  skillKey: "",
  skillName: "",
  currentMode: null as "junction" | "copy" | null,
  onDone: null as ((ok: boolean) => void) | null,
});

export function openEnableModePicker(
  agentId: string,
  skillKey: string,
  skillName = "",
  onDone?: (ok: boolean) => void
) {
  if (store.assigning) return;
  deployModeDialog.open = true;
  deployModeDialog.intent = "enable";
  deployModeDialog.agentId = agentId;
  deployModeDialog.skillKey = skillKey;
  deployModeDialog.skillName = skillName;
  deployModeDialog.currentMode = null;
  deployModeDialog.onDone = onDone ?? null;
}

export function openConvertModePicker(
  agentId: string,
  skillKey: string,
  currentMode: "junction" | "copy",
  skillName = "",
  onDone?: (ok: boolean) => void
) {
  if (store.assigning) return;
  deployModeDialog.open = true;
  deployModeDialog.intent = "convert";
  deployModeDialog.agentId = agentId;
  deployModeDialog.skillKey = skillKey;
  deployModeDialog.skillName = skillName;
  deployModeDialog.currentMode = currentMode;
  deployModeDialog.onDone = onDone ?? null;
}

export function closeDeployModeDialog() {
  deployModeDialog.open = false;
  deployModeDialog.onDone = null;
}

export const assignmentAgents = computed(() => {
  return store.agents.map(a => ({ id:a.agent.id, name:a.agent.name, writable:true, installed:true }));
});

export function assignmentChanges(agentIds: string[], skillKeys: string[], mode: "all" | "none" | "invert"): SkillAssignment[] {
  return agentIds.flatMap(agent_id => skillKeys.flatMap(skill_key => {
    if (hasExternalSkill(agent_id, skill_key)) return [];
    const current = isAssigned(agent_id, skill_key);
    const enabled = mode === "invert" ? !current : mode === "all";
    return enabled === current ? [] : [{ agent_id, skill_key, enabled }];
  }));
}

export function previewAssignments(changes: SkillAssignment[], title: string) {
  if (store.assigning) return;
  if (!changes.length) { toast("当前分配已符合选择，无需变更"); return; }
  assignmentDialog.title = title;
  assignmentDialog.changes = changes;
}

export async function toggleAssignment(agentId: string, skillKey: string, _skillName = "") {
  if (hasExternalSkill(agentId, skillKey)) return;
  // 行内启停沿用 Agent 的部署策略；需要临时选方式时用批量预览。
  await assignSkills([{ agent_id: agentId, skill_key: skillKey, enabled: !isAssigned(agentId, skillKey) }]);
}

/**
 * 行内快速启停：沿用该 Agent 已设置的部署方式（或全局默认），不再弹出选择框。
 * 单一技能需要换落地方式时，在该 Agent 的部署设置里统一调整后重新启用。
 */
export async function quickToggleAssignment(agentId: string, skillKey: string): Promise<boolean> {
  if (store.assigning || hasExternalSkill(agentId, skillKey)) return false;
  const enabled = !isAssigned(agentId, skillKey);
  return assignSkills([{ agent_id: agentId, skill_key: skillKey, enabled }]);
}
