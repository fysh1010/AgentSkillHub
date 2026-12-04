// Isolated Tauri IPC validation. Online mode reads official catalogs and installs
// one public skill into the fixture library; it never starts MCP services.
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";

export async function verifyIntegratedMarkets({ invoke, root, checks, online = false }) {
  const { config } = await invoke("get_sync_data");
  const relative = path.relative(path.resolve(root), path.resolve(config.skills_root));
  assert(relative && !relative.startsWith("..") && !path.isAbsolute(relative), "市场验证仅允许在隔离 fixture 技能库运行");
  const skillSources = await invoke("market_sources");
  assert(skillSources.some(s => s.id === "skillsmp" && s.kind === "skillsmp"));
  const mcpSources = await invoke("mcp_market_sources");
  assert(mcpSources.some(s => s.id === "builtin:mcp-so" && s.kind === "mcp-so"));
  assert(!mcpSources.some(s => s.id === "builtin:skillsmp"));
  assert.equal(await invoke("market_skillsmp_access"), false, "isolated fixture must begin without credentials");
  try {
    assert.equal(await invoke("market_set_skillsmp_key", { apiKey: "fixture-not-a-real-token" }), true);
    assert.equal(await invoke("market_skillsmp_access"), true);
    await assert.rejects(invoke("market_set_skillsmp_key", { apiKey: 'invalid\nheader' }));
    assert.equal(await invoke("market_skillsmp_access"), true);
  } finally {
    await invoke("market_set_skillsmp_key", { apiKey: "" });
  }
  assert.equal(await invoke("market_skillsmp_access"), false);
  await assert.rejects(invoke("market_skillsmp_search", { query: "", page: 1 }));
  await assert.rejects(invoke("mcp_market_detail", { sourceId: "builtin:mcp-so", slug: "../outside" }));
  checks.push("市场接入：SkillsMP 位于技能源、MCP.so 位于 MCP 源，API Key 保存/重读/清除和非法输入保护");
  if (!online) return;

  const list = await invoke("mcp_market_search", { sourceId: "builtin:mcp-so", query: "", cursor: null });
  assert(list.servers.length >= 10);
  assert(list.servers.every(row => row.server.detail_slug && row.server.title));
  assert(list.metadata.nextCursor, "MCP.so 目录应提供下一页");
  const second = await invoke("mcp_market_search", { sourceId: "builtin:mcp-so", query: "", cursor: list.metadata.nextCursor });
  assert(second.servers.some(row => !list.servers.some(first => first.server.name === row.server.name)), "真实翻页应返回新的服务");
  const search = await invoke("mcp_market_search", { sourceId: "builtin:mcp-so", query: "playwright", cursor: null });
  assert(search.servers.length);
  const detail = await invoke("mcp_market_detail", { sourceId: "builtin:mcp-so", slug: "playwright-mcp" });
  assert(detail.configurations.some(row => row.config.command === "npx" && row.config.args.some(arg => arg.includes("@playwright/mcp"))));
  checks.push(`MCP.so 真实网络：${list.servers.length} 项目录、第二页、关键词检索和 Playwright 发布配置读取`);

  const skills = await invoke("market_skillsmp_search", { query: "pdf", page: 1 });
  assert(skills.skills.length);
  assert(skills.skills.every(skill => skill.owner.startsWith("https://github.com/") && skill.source_kind === "skillsmp"));
  if (skills.has_more) {
    const next = await invoke("market_skillsmp_search", { query: "pdf", page: 2 });
    assert.equal(next.page, 2);
    assert(next.skills.some(skill => !skills.skills.some(first => first.owner === skill.owner)));
  }
  const key = await invoke("market_install", { sourceId: "skillsmp", reference: "find-skills", owner: "https://github.com/vercel-labs/skills/tree/main/skills/find-skills", iconUrl: "", force: false, category: "市场验证/SkillsMP" });
  assert.equal(key, "市场验证/SkillsMP/find-skills");
  assert.match(await readFile(path.join(config.skills_root, key, "SKILL.md"), "utf8"), /name:\s*find-skills/);
  checks.push(`SkillsMP 真实网络：官方 API ${skills.skills.length} 项结果、分页与 GitHub 原分支技能安装到 fixture`);
}
