import type { SkillInfo } from "../types";
import { inSkillCategory, ROOT_CATEGORY } from "./skillCategories.ts";

/** 技能关键词匹配：名称、描述、key、分类任一命中即视为匹配。 */
export function matchesSkillKeyword(skill: SkillInfo, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return true;
  return (
    skill.name.toLowerCase().includes(kw) ||
    skill.description.toLowerCase().includes(kw) ||
    skill.key.toLowerCase().includes(kw) ||
    skill.category.toLowerCase().includes(kw)
  );
}

export interface SkillFilterOptions {
  keyword?: string;
  category?: string;
  /** 按分配状态筛选；配合 assignedKeys 使用。 */
  state?: "all" | "assigned" | "unassigned";
  /** 视为「已分配」的技能 key 集合。 */
  assignedKeys?: Set<string>;
  /** 仅保留这些 key（为空集合表示没有匹配项；undefined 表示不限制）。 */
  onlyKeys?: Set<string>;
  /** 排除这些 key（如「未分配」筛选排除已配置技能）。 */
  excludeKeys?: Set<string>;
}

/** 技能列表通用筛选：分类（含父分类子树）、关键词、分配状态、白/黑名单。 */
export function filterSkills(skills: SkillInfo[], options: SkillFilterOptions = {}): SkillInfo[] {
  const { keyword = "", category = "", state = "all", assignedKeys, onlyKeys, excludeKeys } = options;
  return skills.filter(skill => {
    const normalized = skill.category || ROOT_CATEGORY;
    if (!inSkillCategory(normalized, category)) return false;
    if (onlyKeys && !onlyKeys.has(skill.key)) return false;
    if (excludeKeys && excludeKeys.has(skill.key)) return false;
    if (state !== "all" && assignedKeys) {
      const assigned = assignedKeys.has(skill.key);
      if (state === "assigned" ? !assigned : assigned) return false;
    }
    return matchesSkillKeyword(skill, keyword);
  });
}
