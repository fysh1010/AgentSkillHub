import type { SkillInfo, SkillPreset } from '../types';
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
