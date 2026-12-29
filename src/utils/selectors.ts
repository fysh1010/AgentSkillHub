import type { AgentStatus, AppConfig, ProjectAgent, SkillInfo } from "../types";

/**
 * 跨页面共用的派生选择器：同一业务口径只实现一次。
 * 纯函数，不依赖 Vue / Tauri，便于单测。
 */

/** 所有被任意全局或项目 Agent 配置启用的技能 key（「未分配」口径）。 */
export function configuredSkillKeys(config: AppConfig | null | undefined): Set<string> {
  const keys = new Set<string>();
  if (!config) return keys;
  for (const agentConfig of Object.values(config.agent_configs || {})) {
    for (const key of agentConfig.enabled_skills) keys.add(key);
  }
  for (const project of config.projects || []) {
    for (const agent of project.agents) {
      for (const key of agent.enabled_skills) keys.add(key);
    }
  }
  return keys;
}

/** 未在任何全局或项目 Agent 配置中启用的技能。 */
export function unassignedSkills(skills: SkillInfo[], config: AppConfig | null | undefined): SkillInfo[] {
  const keys = configuredSkillKeys(config);
  return skills.filter(skill => !keys.has(skill.key));
}

/** 已实际部署到至少一个 Agent 的技能 key。 */
export function deployedSkillKeys(agents: AgentStatus[]): Set<string> {
  const keys = new Set<string>();
  for (const agent of agents) {
    for (const key of agent.assigned_skills) keys.add(key);
  }
  return keys;
}

/** 某技能已部署到的 Agent 数量。 */
export function deployedSkillCount(agents: AgentStatus[], skillKey: string): number {
  let count = 0;
  for (const agent of agents) {
    if (agent.assigned_skills.includes(skillKey)) count++;
  }
  return count;
}

/** 项目内分配了某技能的 Agent（含已停用）。 */
export function projectAgentsForSkill(agents: ProjectAgent[], skillKey: string): ProjectAgent[] {
  return agents.filter(agent => agent.enabled_skills.includes(skillKey));
}

/** 项目内某技能是否被单独停用。 */
export function isProjectSkillPaused(agent: ProjectAgent, skillKey: string): boolean {
  return (agent.disabled_skills ?? []).includes(skillKey);
}

/** 项目内某技能在该 Agent 上是否实际生效（Agent 未停用且技能未停用）。 */
export function isProjectSkillActive(agent: ProjectAgent, skillKey: string): boolean {
  return !agent.paused && !isProjectSkillPaused(agent, skillKey);
}

/** 项目内某技能的分配 / 生效 / 停用计数（不含磁盘目录缺失判定）。 */
export function projectSkillCounts(
  agents: ProjectAgent[],
  skillKey: string
): { assigned: number; active: number; paused: number } {
  const assigned = projectAgentsForSkill(agents, skillKey);
  const active = assigned.filter(agent => isProjectSkillActive(agent, skillKey)).length;
  return { assigned: assigned.length, active, paused: assigned.length - active };
}
