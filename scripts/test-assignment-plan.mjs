import assert from "node:assert/strict";
import {
  hasPlannedChange, mergePlan, planChange, planChanges, plannedEnabled, planKey, prunePlan, removeFromPlan, summarizePlan,
} from "../src/utils/assignmentPlan.ts";

const change = (agent_id, skill_key, enabled, deploy_mode) => ({ agent_id, skill_key, enabled, ...(deploy_mode ? { deploy_mode } : {}) });

// 合并：同一 Agent + 技能以最后一次选择为准，不同键保留。
let plan = mergePlan([], [change("claude", "a", true), change("codex", "a", true)]);
plan = mergePlan(plan, [change("claude", "a", false), change("claude", "b", true, "copy")]);
assert.equal(plan.length, 3);
assert.deepEqual(plan.find(c => c.agent_id === "claude" && c.skill_key === "a"), change("claude", "a", false));
assert.deepEqual(plan.find(c => c.agent_id === "claude" && c.skill_key === "b"), change("claude", "b", true, "copy"));
assert.equal(planKey("a", "b"), "a\u0000b");

// 单条写入：目标等于已生效配置时不留空操作。
assert.deepEqual(planChange([], change("claude", "a", false), false), []);
assert.deepEqual(planChange([change("claude", "a", true)], change("claude", "a", false), false), []);
assert.deepEqual(planChange([change("claude", "a", true)], change("claude", "a", true), true), []);
assert.deepEqual(planChange([change("claude", "a", false)], change("claude", "a", true), false), [change("claude", "a", true)]);

// 批量写入按各自基线剪枝。
const baseline = new Map([["claude\0a", true], ["codex\0a", false]]);
const batch = planChanges([], [change("claude", "a", true), change("claude", "a", false), change("codex", "a", true)], c => baseline.get(planKey(c.agent_id, c.skill_key)) ?? false);
assert.deepEqual(batch, [change("claude", "a", false), change("codex", "a", true)]);

// 读取计划状态：有规划用规划值，否则回退基线。
assert.equal(plannedEnabled(batch, "claude", "a", true), false);
assert.equal(plannedEnabled(batch, "claude", "b", true), true);
assert.equal(hasPlannedChange(batch, "claude", "a"), true);
assert.equal(hasPlannedChange(batch, "claude", "b"), false);

// 移除已落盘变更。
assert.deepEqual(removeFromPlan(batch, [change("claude", "a", false)]), [change("codex", "a", true)]);

// 剪枝：已不存在的 Agent / 技能，以及已与当前配置一致的变更。
const stale = [change("gone", "a", true), change("claude", "deleted", true), change("claude", "a", true), change("codex", "a", true)];
const pruned = prunePlan(stale, (agentId, skillKey) => agentId === "claude" && skillKey === "a", {
  agents: new Set(["claude", "codex"]),
  skills: new Set(["a"]),
});
assert.deepEqual(pruned, [change("codex", "a", true)]);

// 摘要统计。
assert.deepEqual(summarizePlan([change("claude", "a", true), change("claude", "b", false), change("codex", "a", true)]), {
  total: 3, enable: 2, disable: 1, agentCount: 2, skillCount: 2,
});
assert.deepEqual(summarizePlan([]), { total: 0, enable: 0, disable: 0, agentCount: 0, skillCount: 0 });
console.log("分配待应用计划：合并、基线剪枝、计划状态读取与摘要回归通过");
