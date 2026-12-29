import assert from "node:assert/strict";
import {
  configuredSkillKeys, deployedSkillCount, deployedSkillKeys, isProjectSkillActive, isProjectSkillPaused,
  projectAgentsForSkill, projectSkillCounts, unassignedSkills,
} from "../src/utils/selectors.ts";
import { filterSkills, matchesSkillKeyword } from "../src/utils/skillFilter.ts";
import { ROOT_CATEGORY } from "../src/utils/skillCategories.ts";

const skill = (key, name, description, category) => ({ key, name, description, category });

// ---------- 选择器 ----------
const skills = [
  skill("s1", "前端设计", "UI 设计规范", "开发/前端"),
  skill("s2", "后端接口", "API 设计", "开发/后端"),
  skill("s3", "周报助手", "写周报", ROOT_CATEGORY),
];
const config = {
  agent_configs: {
    claude: { enabled_skills: ["s1"] },
    codex: { enabled_skills: ["s2"] },
  },
  projects: [
    { id: "p1", path: "D:/proj", name: "proj", agents: [{ agent_id: "claude", skills_subdir: ".claude/skills", deploy_mode: "", enabled_skills: ["s1", "s2"], disabled_skills: ["s2"] }] },
  ],
};
assert.deepEqual([...configuredSkillKeys(config)].sort(), ["s1", "s2"]);
assert.deepEqual([...configuredSkillKeys(null)], []);
assert.deepEqual(unassignedSkills(skills, config).map(s => s.key), ["s3"]);
assert.deepEqual(unassignedSkills(skills, null).map(s => s.key), ["s1", "s2", "s3"]);

const agents = [
  { agent: { id: "claude" }, assigned_skills: ["s1", "s2"] },
  { agent: { id: "codex" }, assigned_skills: ["s2"] },
];
assert.deepEqual([...deployedSkillKeys(agents)].sort(), ["s1", "s2"]);
assert.equal(deployedSkillCount(agents, "s1"), 1);
assert.equal(deployedSkillCount(agents, "s2"), 2);
assert.equal(deployedSkillCount(agents, "s3"), 0);

const projectAgents = [
  { agent_id: "claude", enabled_skills: ["s1", "s2"], disabled_skills: ["s2"] },
  { agent_id: "codex", enabled_skills: ["s1"], disabled_skills: [], paused: true },
  { agent_id: "cursor", enabled_skills: [], disabled_skills: [] },
];
assert.deepEqual(projectAgentsForSkill(projectAgents, "s1").map(a => a.agent_id), ["claude", "codex"]);
assert.equal(isProjectSkillPaused(projectAgents[0], "s2"), true);
assert.equal(isProjectSkillActive(projectAgents[0], "s1"), true);
assert.equal(isProjectSkillActive(projectAgents[0], "s2"), false);
assert.equal(isProjectSkillActive(projectAgents[1], "s1"), false);
assert.deepEqual(projectSkillCounts(projectAgents, "s1"), { assigned: 2, active: 1, paused: 1 });
assert.deepEqual(projectSkillCounts(projectAgents, "s2"), { assigned: 1, active: 0, paused: 1 });
assert.deepEqual(projectSkillCounts(projectAgents, "missing"), { assigned: 0, active: 0, paused: 0 });

// ---------- 筛选 ----------
assert.equal(matchesSkillKeyword(skills[0], "  UI "), true);
assert.equal(matchesSkillKeyword(skills[0], "后端"), false);
assert.equal(matchesSkillKeyword(skills[0], ""), true);
assert.deepEqual(filterSkills(skills, { category: "开发" }).map(s => s.key), ["s1", "s2"]);
assert.deepEqual(filterSkills(skills, { category: "开发/前端" }).map(s => s.key), ["s1"]);
assert.deepEqual(filterSkills(skills, { category: ROOT_CATEGORY }).map(s => s.key), ["s3"]);
assert.deepEqual(filterSkills(skills, { keyword: "API" }).map(s => s.key), ["s2"]);
assert.deepEqual(filterSkills(skills, { state: "assigned", assignedKeys: new Set(["s1", "s3"]) }).map(s => s.key), ["s1", "s3"]);
assert.deepEqual(filterSkills(skills, { state: "unassigned", assignedKeys: new Set(["s1", "s3"]) }).map(s => s.key), ["s2"]);
assert.deepEqual(filterSkills(skills, { onlyKeys: new Set(["s2"]) }).map(s => s.key), ["s2"]);
assert.deepEqual(filterSkills(skills, { onlyKeys: new Set() }).map(s => s.key), []);
assert.deepEqual(filterSkills(skills, { excludeKeys: new Set(["s1"]) }).map(s => s.key), ["s2", "s3"]);
assert.deepEqual(filterSkills(skills, { category: "开发", keyword: "前端", state: "assigned", assignedKeys: new Set(["s1"]) }).map(s => s.key), ["s1"]);
// 空分类按未分类处理。
const legacy = [{ ...skill("s4", "旧技能", "无分类", ""), category: "" }];
assert.deepEqual(filterSkills(legacy, { category: ROOT_CATEGORY }).map(s => s.key), ["s4"]);
console.log("派生选择器与技能筛选：未分配、部署计数、项目计数与组合筛选回归通过");
