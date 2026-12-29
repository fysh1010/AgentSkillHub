import assert from "node:assert/strict";
import {
  agentDeployOverride,
  deployModeOverrides,
  deployModePreferenceLabel,
  describeDeployModeOverrides,
  effectiveAgentDeployMode,
  globalDeployMode,
} from "../src/utils/deployMode.ts";

const base = {
  default_deploy_mode: "junction",
  agents: [
    { id: "codex", name: "Codex" },
    { id: "claude-code", name: "Claude Code" },
    { id: "gemini", name: "Gemini CLI" },
  ],
  agent_preferences: {
    codex: { deploy_mode: "copy" },
    "claude-code": { deploy_mode: "" },
    gemini: { deploy_mode: "unknown" },
    orphan: { deploy_mode: "junction" },
  },
};

assert.equal(globalDeployMode(base), "junction");
assert.equal(globalDeployMode({ default_deploy_mode: "copy" }), "copy");
assert.equal(globalDeployMode({}), "junction");
assert.equal(globalDeployMode(undefined), "junction");

assert.equal(agentDeployOverride(base, "codex"), "copy");
assert.equal(agentDeployOverride(base, "claude-code"), "");
assert.equal(agentDeployOverride(base, "gemini"), "");
assert.equal(agentDeployOverride(base, "missing"), "");

assert.equal(effectiveAgentDeployMode(base, "codex"), "copy");
assert.equal(effectiveAgentDeployMode(base, "claude-code"), "junction");
assert.equal(effectiveAgentDeployMode(base, "gemini"), "junction");
assert.equal(effectiveAgentDeployMode({ ...base, default_deploy_mode: "copy" }, "claude-code"), "copy");
assert.equal(effectiveAgentDeployMode({ ...base, default_deploy_mode: "copy" }, "codex"), "copy");

const overrides = deployModeOverrides(base);
assert.deepEqual(overrides, [
  { id: "codex", name: "Codex", mode: "copy" },
  { id: "orphan", name: "orphan", mode: "junction" },
]);
assert.equal(describeDeployModeOverrides(overrides), "Codex（直接复制）、orphan（软连接）");
assert.deepEqual(deployModeOverrides({ ...base, default_deploy_mode: "copy" }), overrides);
assert.deepEqual(deployModeOverrides({ default_deploy_mode: "junction" }), []);

assert.equal(deployModePreferenceLabel(""), "跟随全局默认（软连接）");
assert.equal(deployModePreferenceLabel("", "copy"), "跟随全局默认（直接复制）");
assert.equal(deployModePreferenceLabel("copy"), "直接复制");
assert.equal(deployModePreferenceLabel("junction"), "软连接");

console.log("部署方式解析：全局默认、按 Agent 覆盖、优先级与覆盖列表通过");
