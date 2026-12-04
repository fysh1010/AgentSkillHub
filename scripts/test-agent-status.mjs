import assert from "node:assert/strict";
import { agentDisplayStatus } from "../src/utils/agentStatus.ts";

// 首次尚未创建目录不应因为后端 drift 快照而误报。
for (const drift of [false, true]) {
  assert.deepEqual(agentDisplayStatus({ dir_ok: false, enabled_count: 0, drift }), {
    kind: "waiting", tone: "gray", label: "等待首次部署", needsAttention: false,
  });
}

// 已配置技能的目录消失时，错误级别优先于漂移快照。
for (const drift of [false, true]) {
  assert.deepEqual(agentDisplayStatus({ dir_ok: false, enabled_count: 2, drift }), {
    kind: "missing", tone: "red", label: "目录不可用", needsAttention: true,
  });
}

// 零启用技能也可能有待移除链接，目录存在时不能把漂移降为首次部署。
for (const enabled_count of [0, 2]) {
  assert.deepEqual(agentDisplayStatus({ dir_ok: true, enabled_count, drift: true }), {
    kind: "drift", tone: "amber", label: "待同步", needsAttention: true,
  });
  assert.deepEqual(agentDisplayStatus({ dir_ok: true, enabled_count, drift: false }), {
    kind: "synced", tone: "green", label: "已同步", needsAttention: false,
  });
}

const snapshot = [
  { dir_ok: false, enabled_count: 0, drift: true },
  { dir_ok: false, enabled_count: 1, drift: false },
  { dir_ok: true, enabled_count: 0, drift: true },
  { dir_ok: true, enabled_count: 2, drift: false },
];
assert.equal(snapshot.filter(agent => agentDisplayStatus(agent).needsAttention).length, 2);
console.log("Agent 首次部署、目录异常、真实漂移与待处理计数回归通过");
