import type { AgentStatus, AppConfig, SkillInfo, SkillPreset } from '../types';
import { inSkillCategory } from './skillCategories.ts';

/** 场景包成员只有一份展开规则，显式技能与分类取并集，忽略已不存在的技能。 */
export function presetSkills(preset: SkillPreset, skills: SkillInfo[]): SkillInfo[] {
  const explicit = new Set(preset.skills);
  return skills.filter(skill => explicit.has(skill.key) || preset.categories.some(category => inSkillCategory(skill.category, category)));
}
export function presetCoverage(keys: string[], assigned: Iterable<string>) {
  const enabled = new Set(assigned);
  const count = keys.filter(key => enabled.has(key)).length;
  return { count, total: keys.length, full: keys.length > 0 && count === keys.length, partial: count > 0 && count < keys.length };
}

/** 一个可能被场景包引用的目标：全局 Agent 或某个项目里的项目 Agent。 */
export interface PresetUsageTarget {
  /** 全局 `global:<agentId>`，项目 `<projectId>:<agentId>`，保证跨范围唯一。 */
  id: string;
  agentId: string;
  name: string;
  /** 引用范围说明：全局或项目名。 */
  context: string;
  projectId: string;
  skills: string[];
}

/** 场景包可能被引用的全部目标：全局 Agent + 所有项目的项目 Agent。 */
export function presetUsageTargets(agents: AgentStatus[], config: AppConfig | null): PresetUsageTarget[] {
  const targets: PresetUsageTarget[] = agents.map(agent => ({
    id: `global:${agent.agent.id}`,
    agentId: agent.agent.id,
    name: agent.agent.name,
    context: '全局',
    projectId: '',
    skills: agent.assigned_skills || [],
  }));
  for (const project of config?.projects ?? []) {
    for (const pa of project.agents) {
      targets.push({
        id: `${project.id}:${pa.agent_id}`,
        agentId: pa.agent_id,
        name: config?.agents.find(def => def.id === pa.agent_id)?.name || pa.agent_id,
        context: project.name || project.path,
        projectId: project.id,
        skills: pa.enabled_skills,
      });
    }
  }
  return targets;
}

/** 某个场景包在全部目标上的引用情况；referenced 为至少分配了一个成员的目標。 */
export function presetUsage(keys: string[], targets: PresetUsageTarget[]) {
  const rows = targets.map(target => ({ ...target, coverage: presetCoverage(keys, target.skills) }));
  return { targets: rows, referenced: rows.filter(row => row.coverage.count > 0) };
}
