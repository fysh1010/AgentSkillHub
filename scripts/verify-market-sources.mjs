// 由隔离标识的桌面验证器传入真实 IPC；只保存 fixture 来源，不安装市场技能或 MCP。
import assert from "node:assert/strict";
import { createServer } from "node:http";

export async function verifyMarketSources({ invoke, checks }) {
  const skillSources = await invoke("market_sources");
  assert(skillSources.some(s => s.id === "skills-sh" && s.kind === "skills-sh"));
  assert(skillSources.some(s => s.id === "skillsmp" && s.kind === "skillsmp"));
  const skill = { id: "validation-github", kind: "github", name: "团队技能 · 中文", repo: "validation-only/example", subpath: "skills/中文" };
  const website = { id: "validation-website", kind: "directory", name: "技能网站目录", repo: "https://example.org/skills?category=tools", subpath: "" };
  const mcpBefore = await invoke("mcp_market_sources");
  const builtins = new Set(["official", "builtin:mcp-so", "builtin:skillsmp"]);
  const customBefore = mcpBefore.filter(s => !builtins.has(s.id));
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ servers: [
      { name: "fixture-remote", title: "中文测试服务", description: "公开 JSON 源验证", icons: [{ src: "https://example.org/icon.png" }], config: { type: "http", url: "https://example.org/mcp" } },
      { name: "fixture-local", config: { command: "must-not-execute" } },
    ] }));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try {
    await invoke("market_save_source", { source: skill });
    let saved = (await invoke("market_sources")).find(s => s.id === skill.id);
    assert.equal(saved.name, skill.name);
    assert.equal(saved.subpath, "skills/中文");
    await invoke("market_save_source", { source: { ...skill, name: "已编辑", subpath: "new-skills" } });
    saved = (await invoke("market_sources")).filter(s => s.id === skill.id);
    assert.equal(saved.length, 1); assert.equal(saved[0].name, "已编辑"); assert.equal(saved[0].subpath, "new-skills");
    await invoke("market_save_source", { source: website });
    assert.equal((await invoke("market_sources")).find(s => s.id === website.id).kind, "directory");
    await assert.rejects(invoke("market_save_source", { source: { ...website, repo: "javascript:alert(1)" } }));
    await assert.rejects(invoke("market_save_source", { source: { ...skill, subpath: "../outside" } }));
    await assert.rejects(invoke("market_save_source", { source: { ...skill, id: "skills-sh" } }));
    await assert.rejects(invoke("market_list_ex", { sourceId: website.id, query: "", page: 1 }), e => String(e).includes("网站目录"));
    checks.push("技能自定义源：GitHub / 网站目录保存、编辑、重读和非法输入保护");

    // 旧版允许用户选择 mcp-so 标识；新增内置目录不得遮蔽或删除它。
    const jsonSource = { id: "mcp-so", name: "本机公开清单", kind: "json", url: `http://127.0.0.1:${server.address().port}/mcp.json` };
    const directory = { id: "validation-mcp-directory", name: "自定义 MCP 目录", kind: "directory", url: "https://example.org/servers" };
    await invoke("mcp_save_market_sources", { sources: [...customBefore, jsonSource, directory] });
    const after = await invoke("mcp_market_sources");
    assert.equal(after.find(s => s.id === directory.id).kind, "directory");
    assert(after.some(s => s.id === "builtin:mcp-so" && s.kind === "mcp-so"));
    assert(!after.some(s => s.id === "builtin:skillsmp"));
    const page = await invoke("mcp_market_search", { sourceId: jsonSource.id, query: "中文", cursor: null });
    assert.equal(page.servers.length, 1); assert.equal(page.servers[0].server.config.url, "https://example.org/mcp");
    assert.equal(page.servers[0].server.icons[0].src, "https://example.org/icon.png");
    await invoke("mcp_save_market_sources", { sources: [...customBefore, { ...jsonSource, name: "已修改的清单" }] });
    const edited = await invoke("mcp_market_sources");
    assert.equal(edited.find(s => s.id === jsonSource.id).name, "已修改的清单");
    assert(!edited.some(s => s.id === directory.id));
    await assert.rejects(invoke("mcp_save_market_sources", { sources: [{ ...jsonSource, url: "file:///private/config" }] }));
    assert.equal((await invoke("mcp_market_sources")).find(s => s.id === jsonSource.id).name, "已修改的清单");
    checks.push("MCP 自定义源：目录 / JSON持久化、编辑删除、真实本机HTTP搜索与图标");
  } finally {
    await invoke("market_remove_source", { id: skill.id });
    await invoke("market_remove_source", { id: website.id });
    await invoke("mcp_save_market_sources", { sources: customBefore });
    await new Promise(resolve => server.close(resolve));
  }
  assert(!(await invoke("market_sources")).some(s => [skill.id, website.id].includes(s.id)));
  assert.deepEqual((await invoke("mcp_market_sources")).map(s => s.id), mcpBefore.map(s => s.id));
  checks.push("来源验证清理完成：保留内置及原有自定义来源，未安装或执行任何市场服务");
}
