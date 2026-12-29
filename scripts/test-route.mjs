import assert from "node:assert/strict";
import { formatRoute, parseRoute } from "../src/utils/route.ts";
import { readStored, readStoredJson, removeStored, writeStored, writeStoredJson } from "../src/utils/storage.ts";

// ---------- 路由格式化 ----------
assert.equal(formatRoute({ page: "dashboard" }), "#/dashboard");
assert.equal(formatRoute({ page: "agents" }), "#/agents");
assert.equal(formatRoute({ page: "agents", agentId: "claude code", agentTab: "tools" }), "#/agents/claude%20code?tab=tools");
assert.equal(formatRoute({ page: "agents", agentId: "codex", agentTab: "deploy" }), "#/agents/codex");
assert.equal(formatRoute({ page: "settings", settingsTab: "backups" }), "#/settings/backups");
assert.equal(formatRoute({ page: "settings" }), "#/settings/general");
assert.equal(formatRoute({ page: "mcp" }), "#/mcp");
assert.equal(formatRoute({ page: "mcp", mcpTab: "market" }), "#/mcp?tab=market");
assert.equal(formatRoute({ page: "mcp", mcpTab: "bogus" }), "#/mcp");
assert.equal(formatRoute({ page: "skills" }), "#/skills");
assert.equal(formatRoute({ page: "skills", skillsUnassigned: true }), "#/skills?unassigned=1");
assert.equal(formatRoute({ page: "skills", category: "开发/前端", skillKey: "dev/fe" }), "#/skills?category=%E5%BC%80%E5%8F%91%2F%E5%89%8D%E7%AB%AF&skill=dev%2Ffe");
assert.equal(formatRoute({ page: "install" }), "#/install");

// ---------- 路由解析与往返 ----------
assert.equal(parseRoute(""), null);
assert.equal(parseRoute("#/unknown"), null);
assert.deepEqual(parseRoute("#/dashboard"), { page: "dashboard" });
assert.deepEqual(parseRoute("#/workspaces"), { page: "workspaces" });
assert.deepEqual(parseRoute("#/agents"), { page: "agents", agentId: undefined, agentTab: "deploy" });
assert.deepEqual(parseRoute("#/agents/claude%20code?tab=owned"), { page: "agents", agentId: "claude code", agentTab: "owned" });
assert.deepEqual(parseRoute("#/agents/codex?tab=bad"), { page: "agents", agentId: "codex", agentTab: "deploy" });
assert.deepEqual(parseRoute("#/settings/backups"), { page: "settings", settingsTab: "backups" });
assert.deepEqual(parseRoute("#/settings/about"), { page: "settings", settingsTab: "about" });
assert.deepEqual(parseRoute("#/settings/zzz"), { page: "settings", settingsTab: "general" });
assert.deepEqual(parseRoute("#/market"), { page: "install" });
assert.deepEqual(parseRoute("#/skills/install"), { page: "install" });
assert.deepEqual(parseRoute("#/backups"), { page: "settings", settingsTab: "backups" });
assert.deepEqual(parseRoute("#/mcp?tab=agents"), { page: "mcp", mcpTab: "agents" });
assert.deepEqual(parseRoute("#/mcp?tab=nope"), { page: "mcp", mcpTab: "" });
assert.deepEqual(parseRoute("#/skills"), { page: "skills" });
assert.deepEqual(parseRoute("#/skills?unassigned=1"), { page: "skills", skillsUnassigned: true });
const skillsRoute = parseRoute("#/skills?unassigned=1&category=%E5%BC%80%E5%8F%91%2F%E5%89%8D%E7%AB%AF&skill=dev%2Ffe");
assert.deepEqual(skillsRoute, { page: "skills", skillsUnassigned: true, category: "开发/前端", skillKey: "dev/fe" });
assert.equal(formatRoute(skillsRoute), "#/skills?unassigned=1&category=%E5%BC%80%E5%8F%91%2F%E5%89%8D%E7%AB%AF&skill=dev%2Ffe");
// 损坏的百分号编码不抛错（查询参数按标准解码，路径段回退原文）。
assert.equal(typeof parseRoute("#/skills?skill=%E0%A4%A")?.skillKey, "string");
assert.equal(parseRoute("#/agents/%E0%A4%A")?.agentId, "%E0%A4%A");

// ---------- 本地存储 ----------
function memoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}
const storage = memoryStorage();
assert.equal(readStored("missing", "fallback", storage), "fallback");
writeStored("k", "v", storage);
assert.equal(readStored("k", "fallback", storage), "v");
removeStored("k", storage);
assert.equal(readStored("k", "fallback", storage), "fallback");
writeStoredJson("list", ["a", "b"], storage);
assert.deepEqual(readStoredJson("list", [], storage), ["a", "b"]);
storage.setItem("broken", "{not json");
assert.deepEqual(readStoredJson("broken", ["safe"], storage), ["safe"]);
assert.equal(readStoredJson("missing", 42, storage), 42);

// 存储抛错（禁用 / 配额不足）时静默回退。
const throwing = {
  getItem() { throw new Error("blocked"); },
  setItem() { throw new Error("quota"); },
  removeItem() { throw new Error("blocked"); },
};
assert.equal(readStored("k", "fallback", throwing), "fallback");
writeStored("k", "v", throwing);
removeStored("k", throwing);
assert.deepEqual(readStoredJson("k", ["fallback"], throwing), ["fallback"]);
assert.equal(readStored("k", "fallback", null), "fallback");
console.log("路由解析/格式化与本地存储安全读写回归通过");
