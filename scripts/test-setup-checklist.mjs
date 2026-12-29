import assert from "node:assert/strict";
import { setupChecklist } from "../src/utils/setupChecklist.ts";

const empty = { discovered: false, agents: 0, skills: 0, deployed: 0, projects: 0 };
const fresh = setupChecklist(empty);
assert.equal(fresh.total, 4);
assert.equal(fresh.done, 0);
assert.equal(fresh.complete, false);
assert.equal(fresh.nextStep?.id, "discover");
assert.equal(fresh.steps.length, 5);
assert.equal(fresh.steps.find(s => s.id === "projects")?.optional, true);

// 已发现工具但尚未开启管理：第一步完成。
const discovered = setupChecklist({ ...empty, discovered: true });
assert.equal(discovered.done, 1);
assert.equal(discovered.nextStep?.id, "agents");

// 已开启 Agent 管理也视为已完成发现（快照恢复场景没有 discovery 结果）。
const agents = setupChecklist({ ...empty, discovered: false, agents: 1 });
assert.equal(agents.steps.find(s => s.id === "discover")?.done, true);
assert.equal(agents.nextStep?.id, "skills");

// 只有技能但未部署：下一步是部署。
const skills = setupChecklist({ ...empty, discovered: true, agents: 1, skills: 5 });
assert.equal(skills.done, 3);
assert.equal(skills.nextStep?.id, "deployed");

// 必做完成即视为完成；项目是可选项，不影响 complete。
const done = setupChecklist({ discovered: true, agents: 1, skills: 5, deployed: 2, projects: 0 });
assert.equal(done.done, 4);
assert.equal(done.complete, true);
assert.equal(done.nextStep, null);
assert.equal(done.steps.find(s => s.id === "projects")?.done, false);

const withProject = setupChecklist({ discovered: true, agents: 1, skills: 5, deployed: 2, projects: 1 });
assert.equal(withProject.complete, true);
assert.equal(withProject.steps.find(s => s.id === "projects")?.done, true);
console.log("首次使用引导清单：步骤判定、可选项目与完成条件回归通过");
