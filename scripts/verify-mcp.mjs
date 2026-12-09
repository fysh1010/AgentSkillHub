// Windows 桌面集成检查：Node 24 内置 WebSocket，无额外依赖。
// 测试二进制需以 TAURI_CONFIG 覆盖 identifier=com.agentskillhub.validation，
// 并通过 additionalBrowserArgs 设置调试端口 9237（新 WebView2 不接受提权进程的环境变量覆盖）。
// 使用临时目标文件与独立应用标识，不改动真实 Agent 配置。
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const maintenanceOnly = process.argv.includes("--maintenance-only");
// --offline 只跳过外部 Registry 搜索；部署、暂停、恢复及本地握手仍走真实后端。
const offline = process.argv.includes("--offline");
const catalogOnline = process.argv.includes("--catalog-online");
const catalogOnly = process.argv.includes("--catalog-only");
const args = process.argv.slice(2).filter(arg => !["--build", "--maintenance-only", "--offline", "--catalog-online", "--catalog-only"].includes(arg));
const exe = path.resolve(args[0] || "src-tauri/target/debug/agentskillhub.exe");
const output = path.resolve(args[1] || path.join(tmpdir(), "agentskillhub-mcp-ui.png"));
const validationId = process.env.MCP_VALIDATION_ID || "com.agentskillhub.validation";
const cleanupValidationApp = validationId.startsWith("com.agentskillhub.validation.codex-");
const root = await mkdtemp(path.join(tmpdir(), "agentskillhub-mcp-test-"));
const home = path.join(root, "home");
const roaming = path.join(root, "roaming");
const codex = path.join(home, ".codex");
const app = path.join(process.env.APPDATA, validationId);
const knownApp = path.join(home, "AppData", "Roaming", validationId);
await Promise.all([mkdir(path.join(codex, "skills"), { recursive: true }), mkdir(app, { recursive: true }), mkdir(knownApp, { recursive: true }), mkdir(path.dirname(output), { recursive: true })]);
const configFile = path.join(codex, "config.toml");
const original = '# fixture comment\nmodel = "fixture-model"\n[mcp_servers.external]\ncommand = "do-not-run"\n';
await writeFile(configFile, original);
const fixtureConfig = JSON.stringify({
  skills_root: path.join(home, "library"),
  agents: [{ id: "mcp-fixture", name: "MCP 验证工具", skills_dir: path.join(codex, "skills"), builtin: true }, { id: "mcp-fixture-two", name: "MCP 验证工具 · 二", skills_dir: path.join(home,"second-agent","skills"), builtin: true }],
  agent_preferences: { "mcp-fixture": { enabled: true, executable_path: exe, manual_confirmed: true }, "mcp-fixture-two": { enabled: true, executable_path: exe, manual_confirmed: true } },
  agent_configs: { "mcp-fixture": { enabled_skills: [] } }, audit: [],
});
await Promise.all([writeFile(path.join(app, "config.json"), fixtureConfig), writeFile(path.join(knownApp, "config.json"), fixtureConfig)]);
await Promise.all([writeFile(path.join(app, "mcp-library.json"), "{}"), writeFile(path.join(knownApp, "mcp-library.json"), "{}")]);
await Promise.all([writeFile(path.join(app, "update-settings.json"), '{"check_on_start":true}'), writeFile(path.join(knownApp, "update-settings.json"), '{"check_on_start":true}')]);
const { version: fixtureVersion } = JSON.parse(await readFile("package.json", "utf8"));
const updateFixture = JSON.stringify({ current_version: fixtureVersion, latest_version: "v999.0.0", available: true,
  release_url: "https://github.com/fysh1010/AgentSkillHub/releases/tag/v999.0.0",
  download_url: "https://github.com/fysh1010/AgentSkillHub/releases/download/v999.0.0/fixture-portable.zip",
  notes: "Isolated update fixture", checked_at: Math.floor(Date.now() / 1000) });
await Promise.all([writeFile(path.join(app, "update-check.json"), updateFixture), writeFile(path.join(knownApp, "update-check.json"), updateFixture)]);
const port = 9237;
if (process.argv.includes("--build")) {
  const config = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"));
  const override = { identifier: validationId, app: { windows: config.app.windows.map(w => ({ ...w, additionalBrowserArgs: `--remote-debugging-port=${port}`, dataDirectory: path.join(root, "webview") })) } };
  const build = spawn("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml"], { env: { ...process.env, CARGO_INCREMENTAL: "0", TAURI_CONFIG: JSON.stringify(override) }, stdio: "inherit", windowsHide: true });
  await new Promise((resolve, reject) => { build.once("error", reject); build.once("exit", code => code ? reject(new Error(`测试构建失败 ${code}`)) : resolve()); });
}
const childEnv = { ...process.env, MCP_TEST_EXE: exe };
const launcher = spawn("powershell.exe", ["-NoProfile", "-Command", 'Start-Process -FilePath $env:MCP_TEST_EXE -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id'], { env: childEnv, windowsHide: true });
let pidText = "";
launcher.stdout.on("data", bytes => { pidText += bytes; });
await new Promise((resolve, reject) => { launcher.once("error", reject); launcher.once("exit", code => code ? reject(new Error(`启动失败 ${code}`)) : resolve()); });
const appPid = Number(pidText.trim());
assert(appPid > 0, "缺少测试进程 PID");
let socket;
const checks = [];
try {
  let page;
  let lastStatus = "";
  for (let attempt = 0; attempt < 40; attempt++) {
    try { const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json(); lastStatus = JSON.stringify(pages.map(p => ({ type: p.type, hasSocket: !!p.webSocketDebuggerUrl }))); page = pages.find(p => p.webSocketDebuggerUrl && p.type !== "service_worker"); } catch (e) { lastStatus = String(e); }
    if (page) break;
    await pause(300);
  }
  assert(page, `WebView2 调试页面未就绪：${lastStatus}`);
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = event => {
    const result = JSON.parse(event.data);
    if (!result.id) return;
    const request = pending.get(result.id); if (!request) return;
    pending.delete(result.id);
    if (result.error) request.reject(new Error(result.error.message)); else request.resolve(result.result);
  };
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.exception?.value || r.exceptionDetails.text);
    return r.result?.value;
  };
  const invoke = (command, args = {}) => evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)},${JSON.stringify(args)})`);
  for(let i=0;i<100;i++){if(await evaluate('typeof window.__TAURI_INTERNALS__?.invoke === "function"'))break;await pause(100);}
  const { verifyMarketSources } = await import('./verify-market-sources.mjs');
  await verifyMarketSources({ invoke, root, checks });
  const { verifyIntegratedMarkets } = await import('./verify-integrated-markets.mjs');
  await verifyIntegratedMarkets({ invoke, root, checks, online: !offline });
  const {verifyProbeBackend}=await import("./verify-mcp-probe.mjs");
  const probeFixtures=maintenanceOnly||catalogOnly ? null : await verifyProbeBackend({invoke,root,checks});
  const click = async text => {
    const ok = await evaluate(`(()=>{const b=[...document.querySelectorAll('button,summary,input[role="switch"]')].find(b=>b.getClientRects().length&&(b.textContent.trim()=== ${JSON.stringify(text)} || b.getAttribute("aria-label")===${JSON.stringify(text)})); if(!b || b.disabled)return false; b.click();return true})()`);
    if (!ok) {
      const buttons = await evaluate(`JSON.stringify([...document.querySelectorAll('button,summary')].filter(b=>b.getClientRects().length).map(b=>({t:b.textContent.trim(),d:b.disabled})).filter(b=>b.t))`);
      assert.fail(`按钮不可点击：${text}\n可见按钮：${buttons}`);
    }
    await pause(160);
  };
  const waitText = async text => {
    for (let i = 0; i < 160; i++) { if (await evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`)) return; await pause(200); }
    throw new Error(`等待界面文字超时：${text}\n`+await evaluate('document.body.innerText'));
  };
  const dom = (fn, ...args) => evaluate("(" + fn.toString() + ")(" + args.map(a=>JSON.stringify(a)).join(",") + ")");
  const applyChanges=async()=>{await waitText("确认应用变更");await click("确认应用变更");for(let i=0;i<100;i++){if(!await dom(()=>!!document.querySelector("#preview-title,.inline-preview")))return;await pause(100);}throw new Error("配置未完成："+await dom(()=>document.querySelector(".workspace-dialog,.inline-preview")?.innerText));};
  const setField = async (selector,value) => {assert(await dom((selector,value)=>{const el=document.querySelector(selector);if(!el)return false;el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));return true;},selector,value),"找不到字段 "+selector);await pause(50);};
  const saveEditor = async (verify) => {
    await dom(verify=>{const c=document.querySelector('.auto-check input');if(c.checked!==verify)c.click();},verify);
    await click(verify?'安装并验证':'仅保存配置');
  };
  const selectAgent = async (name = "") => {
    if (await dom(() => !!document.querySelector('.market-back'))) await click("← 返回服务清单");
    for (let i = 0; i < 100; i++) {
      const changed = await dom(name => {
        const select = document.querySelector('select[aria-label="按 Agent 筛选 MCP"]');
        if (!select || select.disabled) return false;
        const option = [...select.options].find(option => name ? option.textContent.trim() === name : option.value === "");
        if (!option) return false;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }, name);
      if (changed) { await pause(160); return; }
      await pause(100);
    }
    throw new Error("无法筛选 MCP Agent：" + (name || "全部 Agent"));
  };
  if (catalogOnly) {
    await click("MCP 服务");
    const {verifyLargeCatalogs}=await import("./verify-large-catalogs.mjs");
    await verifyLargeCatalogs({invoke,dom,click,waitText,setField,cdp,output,checks,online:catalogOnline});
  }
  if (!maintenanceOnly&&!catalogOnly) {
  await waitText("MCP 服务");
  const sync = await invoke("get_sync_data");
  assert.equal(sync.config.skills_root,path.join(home,"library"),"未使用隔离配置，禁止写入");
  await invoke("refresh_discovery");
  await invoke("mcp_save_binding",{binding:{agent_id:"mcp-fixture",path:configFile,format:"codex"}});
  const secondDir=path.join(home,"second-agent");
  await mkdir(secondDir,{recursive:true});
  const secondFile=path.join(secondDir,"opencode.jsonc");
  const secondOriginal='// fixture comment\n{"theme":"dark","mcp":{}}\n';
  await writeFile(secondFile,secondOriginal);
  await invoke("mcp_save_binding",{binding:{agent_id:"mcp-fixture-two",path:secondFile,format:"opencode"}});
  await click("MCP 服务");
  await waitText("MCP 服务");
  await waitText("external");
  const inventory=await invoke("mcp_inventory");
  assert(inventory.guides.length>=64,"应逐项提供内置 Agent 的配置核查记录");
  const builtinNames=inventory.sources.filter(s=>s.kind==="builtin").flatMap(s=>s.servers.map(s=>s.name));
  assert(!await dom(()=>!!document.querySelector('.source-block')),"默认页面不能显示内置来源列表");
  assert(!await dom(names=>[...document.querySelectorAll('.service-row h3')].some(h=>names.includes(h.childNodes[0]?.textContent.trim())),builtinNames),"内置服务不能混入我的 MCP");
  assert.equal(await readFile(configFile,"utf8"),original);
  checks.push("默认仅展示已开启工具的用户服务，内置来源隔离");

  assert(!await dom(()=>!!document.querySelector('.workspace-summary,.workspace-tabs,.agent-sidebar')),"MCP 不应保留重复统计、页签和 Agent 侧栏");
  assert(await dom(()=>{const button=document.querySelector('.market-entry');return !!button?.getClientRects().length&&button.textContent.trim()==='MCP 市场'&&!button.closest('details');}),"MCP 市场应有直接可见入口");
  assert(await dom(()=>{const row=document.querySelector('.service-row');return !!row?.querySelector('.service-actions .check-action')&&!row.querySelector('.service-identity .check-action');}),"检测应位于服务行右侧操作区");
  assert(await dom(async()=>{for(let i=0;i<120;i++){const input=document.querySelector('.service-row[data-mcp-name="external"] .allocation-agent input');if(input&&!input.disabled)return true;await new Promise(resolve=>setTimeout(resolve,50));}return false;}),"Agent 图标分配开关应默认可见");
  assert(await dom(()=>{const row=document.querySelector('.service-row[data-mcp-name="external"]');const agents=[...row.querySelectorAll('.allocation-agent')];return agents.length===2&&agents.every(a=>!!a.querySelector('.agent-icon'))&&row.getBoundingClientRect().height<96;}),"MCP 行应紧凑，且默认显示全部 Agent 图标");
  assert(await dom(()=>{const input=document.querySelector('.allocation-agent input[aria-label="MCP 验证工具 · 二 · external"]');return input?.disabled&&input.closest('label').title.includes('来自其他 Agent 的原配置');}),"原 Agent 配置不得被误跨 Agent 分配");
  await dom(()=>{const input=document.querySelector('.allocation-agent input[aria-label="MCP 验证工具 · external"]');input.focus();input.click();});
  await waitText('确认应用变更');
  assert(await dom(()=>{const preview=document.querySelector('.inline-preview');return !!preview&&preview.closest('.service-row')?.dataset.mcpName==='external'&&!document.querySelector('.mcp-overlay')&&!document.querySelector('.layout > .main').inert&&document.activeElement===preview.querySelector('.inline-confirm')&&!document.querySelector('.allocation-agent input[aria-label="MCP 验证工具 · 二 · external"]').checked;}),"图标分配应在当前行预览，无额外抽屉；未确认开关维持当前状态");
  const assignmentShot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(output.replace(/\.png$/,'-assignment.png'),Buffer.from(assignmentShot.data,'base64'));
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});await pause(100);
  assert(await dom(()=>!document.querySelector('.inline-preview')&&document.activeElement?.getAttribute('aria-label')==='MCP 验证工具 · external'&&document.activeElement.checked),"Esc 取消后应返回原图标且保留启用状态");
  assert.equal(await readFile(configFile,'utf8'),original,"取消行内预览不得写入原 Agent");
  assert.equal(await readFile(secondFile,'utf8'),secondOriginal,"取消行内预览不得写入其他 Agent");
  checks.push('MCP 紧凑列表、默认 Agent 图标开关、禁止跨 Agent 原配置分配与行内取消零写入');
  await click('MCP 验证工具 · external');await waitText('确认应用变更');
  await selectAgent('MCP 验证工具');
  assert(!await dom(()=>!!document.querySelector('.inline-preview,#preview-title')),'切换 Agent 应撤销未确认的行内计划');
  assert.equal(await readFile(configFile,'utf8'),original,'切换筛选不得提交未确认的变更');
  await selectAgent();
  await click('MCP 验证工具 · external');await applyChanges();
  assert(!(await readFile(configFile,'utf8')).includes('do-not-run'));
  assert(await dom(()=>!document.querySelector('.allocation-agent input[aria-label="MCP 验证工具 · external"]').checked),'确认暂停后图标应熄灭');
  await click('MCP 验证工具 · external');await applyChanges();
  const inlineRestored=await readFile(configFile,'utf8');
  assert(inlineRestored.includes('do-not-run')&&inlineRestored.includes('# fixture comment')&&inlineRestored.includes('fixture-model'),'行内重新启用应保留其他字段和注释');
  assert.equal(await readFile(secondFile,'utf8'),secondOriginal,'对一个 Agent 的行内变更不得改写另一 Agent');
  assert(await dom(()=>document.querySelector('.allocation-agent input[aria-label="MCP 验证工具 · external"]').checked),'确认启用后图标应点亮');
  assert.equal(await dom(()=>document.activeElement?.getAttribute('aria-label')),'MCP 验证工具 · external','暂停/恢复重建行后应归还焦点到原 Agent 图标');
  checks.push('MCP 图标行内暂停/重新启用、配置注释和无关字段保留');
  await selectAgent("MCP 验证工具");
  const beforeAgentPause=await readFile(configFile,"utf8");
  await click("暂停 external");await waitText("暂停此 Agent 中的服务");
  assert.equal(await readFile(configFile,"utf8"),beforeAgentPause,"暂停预览不得改配置");
  await applyChanges();await waitText("已暂停 · 定义已保留");
  assert(!(await readFile(configFile,"utf8")).includes("do-not-run"));
  let inv=await invoke("mcp_inventory");
  assert(inv.sources.some(s=>s.kind==="paused"&&s.agent_id==="mcp-fixture"&&s.servers.some(s=>s.name==="external")));
  await click("启用 external");await applyChanges();
  await waitText("本地进程 · do-not-run");
  let baseline=await readFile(configFile,"utf8");
  assert(baseline.includes("# fixture comment")&&baseline.includes("fixture-model")&&baseline.includes("do-not-run"));
  checks.push("用户自配服务暂停、定义保留、重新启用，预览不写入");

  assert(await dom(()=>{const row=[...document.querySelectorAll('.agent-service')].find(r=>r.textContent.includes('external'));[...row.querySelectorAll('button')].find(b=>b.textContent==='编辑').click();return true;}));
  await waitText("命令与参数写在一起");
  await setField("#mcp-command",'fixture-edited-command --fixture "value with spaces"');
  await dom(()=>{const c=document.querySelector('.auto-check input');if(c.checked)c.click();});await click('预览修改');await waitText("确认修改服务配置");
  assert.equal(await readFile(configFile,"utf8"),baseline);
  await applyChanges();await waitText("本地进程 · fixture-edited-command");
  assert((await readFile(configFile,"utf8")).includes("value with spaces"));
  await click("恢复上次修改");await click("确认");
  await waitText("本地进程 · do-not-run");
  assert.equal(await readFile(configFile,"utf8"),baseline);
  checks.push("表单编辑原生用户服务与恢复原始字节");

  await click("＋ 添加 MCP");await waitText("命令与参数写在一起");
  assert(await dom(()=>[...document.querySelectorAll('.mcp-editor .agent-chip')].every(chip=>!!chip.querySelector('.agent-icon'))),"编辑器 Agent 选项应复用真实图标组件");
  await setField("#mcp-name","fixture-service");await setField("#mcp-command",'fixture-never-executed --test "D:/path with spaces"');
  await dom(async()=>{for(const row of document.querySelectorAll('.mcp-editor .agent-chip'))if(row.textContent.includes('MCP 验证工具')&&!row.classList.contains('selected')){row.click();await new Promise(r=>setTimeout(r,30));}});
  await saveEditor(false);await waitText("确认分配与启用");
  assert.equal(await readFile(configFile,"utf8"),baseline);assert.equal(await readFile(secondFile,"utf8"),secondOriginal);
  assert.equal(await dom(()=>document.querySelectorAll('.preview-agent').length),2,"应同时预览两个 Agent");
  await applyChanges();

  let deployed=await readFile(configFile,"utf8");
  let second=await readFile(secondFile,"utf8");
  assert(deployed.includes("fixture-never-executed")&&deployed.includes("do-not-run")&&deployed.includes("# fixture comment"));
  assert(second.includes("// fixture comment")&&second.includes('"theme":"dark"'));
  const secondDoc=JSON.parse(second.replace("// fixture comment",""));
  assert.deepEqual(secondDoc.mcp["fixture-service"].command,["fixture-never-executed","--test","D:/path with spaces"]);
  checks.push("一份定义分配两个 Agent，TOML 与 OpenCode JSONC 自动转换");

  await selectAgent();
  const beforeBulk=await readFile(configFile,'utf8');
  const beforeBulkSecond=await readFile(secondFile,'utf8');
  await click('全不选 fixture-service 的 Agent');await waitText('确认应用变更');
  assert.equal(await dom(()=>document.querySelectorAll('.inline-preview .inline-plan').length),2,'全不选应逐一预览两个可配置 Agent');
  assert.equal(await readFile(configFile,'utf8'),beforeBulk,'全不选预览不得提前写入TOML');
  assert.equal(await readFile(secondFile,'utf8'),beforeBulkSecond,'全不选预览不得提前写入JSONC');
  await applyChanges();
  assert(await dom(()=>[...document.querySelectorAll('.service-row[data-mcp-name="fixture-service"] .allocation-agent input')].every(i=>!i.checked)),'全不选后所有 Agent 图标应熄灭');
  await click('反选 fixture-service 的 Agent');await applyChanges();
  assert(await dom(()=>[...document.querySelectorAll('.service-row[data-mcp-name="fixture-service"] .allocation-agent input')].every(i=>i.checked)),'反选应重新启用两个 Agent');
  assert((await readFile(configFile,'utf8')).includes('fixture-model')&&(await readFile(secondFile,'utf8')).includes('"theme":"dark"'),'批量分配开关应保留无关字段');
  const beforeNoop=await readFile(configFile,'utf8');
  await click('全选 fixture-service 的 Agent');
  assert(!await dom(()=>!!document.querySelector('.inline-preview')),'全选已启用项不应留下空预览');
  assert.equal(await readFile(configFile,'utf8'),beforeNoop,'无变更全选不得写入');
  checks.push('MCP 行内全选/全不选/反选、多 Agent 预览和无变更零写入');
  assert(await dom(()=>{const row=[...document.querySelectorAll('.service-row')].find(r=>r.querySelector('h3')?.textContent.startsWith('fixture-service'));[...row.querySelectorAll('button')].find(b=>b.textContent==='编辑').click();return true;}));
  await setField("#mcp-command",'fixture-command-v2 --test "D:/path with spaces"');
  await saveEditor(false);await waitText("确认分配与启用");
  await applyChanges();
  assert((await readFile(configFile,"utf8")).includes("fixture-command-v2"));
  assert((await readFile(secondFile,"utf8")).includes("fixture-command-v2"));
  checks.push("服务库编辑后同步到所有已分配 Agent");

  await selectAgent("MCP 验证工具");
  await click("暂停 fixture-service");await applyChanges();await waitText("已暂停 · 定义已保留");
  await click("启用 fixture-service");await applyChanges();
  await waitText("本地进程 · fixture-command-v2");
  inv=await invoke("mcp_inventory");
  assert(inv.targets.find(t=>t.agent_id==="mcp-fixture").managed.includes("fixture-service"),"暂停再启用应保留管理归属");
  checks.push("已分配服务暂停再启用仍保留归属");

  const rejectCall=async(command,args,expected)=>{let failure="";try{await invoke(command,args);}catch(e){failure=String(e);}assert(failure.includes(expected),command+" 应拒绝 "+expected+"，实际 "+failure);};
  const directSource=inv.sources.find(s=>s.agent_id==="mcp-fixture"&&s.kind==="user");
  const external=directSource.servers.find(s=>s.name==="external");
  const changeArgs={agentId:"mcp-fixture",path:configFile,format:"codex",name:"external",operation:"pause",config:null,expected:external.config};
  const preview=await invoke("mcp_preview_change",{request:changeArgs});
  deployed=await readFile(configFile,"utf8");
  await writeFile(configFile,deployed+"\n# external edit\n");
  await rejectCall("mcp_apply",{ticket:preview.ticket},"配置已变化");
  await writeFile(configFile,deployed);
  const libPreview=await invoke("mcp_preview",{agentId:"mcp-fixture",names:["fixture-service"]});
  await invoke("mcp_save_server",{server:{name:"fixture-service",config:{command:"fixture-command-v3"}}});
  await rejectCall("mcp_apply",{ticket:libPreview.ticket},"统一库已变化");
  await invoke("mcp_save_server",{server:{name:"fixture-service",config:{command:"fixture-command-v2",args:["--test","D:/path with spaces"]}}});
  await invoke("set_agent_management",{agentId:"mcp-fixture",enabled:false});
  await rejectCall("mcp_preview_change",{request:changeArgs},"关闭配置");
  await invoke("set_agent_management",{agentId:"mcp-fixture",enabled:true});
  checks.push("文件外部变化、库变化及关闭管理时的写入保护");

  // 完整 JSON 导入，不要求用户拆开各服务再粘贴。
  await click("＋ 添加 MCP");await click("JSON 导入 / 编辑");
  await setField("#mcp-config",JSON.stringify({mcpServers:{"fixture-http":{type:"http",url:"https://example.com/mcp",headers:{Authorization:"Bearer fixture-token"}},"fixture-extra":{command:"fixture-extra-never-run"}}}));
  await dom(()=>{const c=document.querySelector(".auto-check input");if(c.checked)c.click();});
  await saveEditor(false);await selectAgent();await waitText("fixture-http");await waitText("fixture-extra");
  assert(!await dom(()=>document.body.innerText.includes('Bearer fixture-token')),"主列表不应显示凭证");
  checks.push("完整 mcpServers JSON 批量导入和默认凭证隐藏");

  assert(!await dom(()=>[...document.querySelectorAll('.workspace-tabs button')].some(b=>b.textContent.includes('发现与导入'))),"重复的发现与导入应移除");
  assert(!await dom(()=>!!document.querySelector('.discovery-switch')), "不应保留插件深扫入口");
  assert(!await dom(()=>[...document.querySelectorAll('.workspace-tabs button')].some(b=>b.textContent.includes('配置指南'))));
  await selectAgent();
  await evaluate("document.querySelectorAll('.toast-close').forEach(b=>b.click())");
  await pause(150);
  let screenshot=await cdp("Page.captureScreenshot",{format:"png"});await writeFile(output,Buffer.from(screenshot.data,"base64"));
  await cdp("Emulation.setDeviceMetricsOverride",{width:1080,height:760,deviceScaleFactor:1,mobile:false});
  assert(await dom(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"窄窗口出现横向溢出");
  await dom(()=>document.querySelector('.appearance-trigger').click());await pause(120);
  assert(await dom(()=>{const b=document.querySelector('.appearance-menu button[data-theme="oled"]');if(!b)return false;b.click();return true;}));await pause(350);
  const darkOutput=output.replace(/\.png$/,"-dark-1080.png");screenshot=await cdp("Page.captureScreenshot",{format:"png"});await writeFile(darkOutput,Buffer.from(screenshot.data,"base64"));
  await selectAgent("MCP 验证工具");
  assert(await dom(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Agent 视图出现横向溢出");
  screenshot=await cdp("Page.captureScreenshot",{format:"png"});await writeFile(output.replace(/\.png$/,"-agent.png"),Buffer.from(screenshot.data,"base64"));
  await click("＋ 添加 MCP");await waitText("命令与参数写在一起");
  await dom(async()=>{await Promise.all(document.querySelector('.mcp-editor').getAnimations().map(animation=>animation.finished));});
  assert(await dom(()=>{const r=document.querySelector(".mcp-editor").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;}),"编辑器在窄窗口超出可视区域");
  await click("关闭编辑器");
  await dom(()=>document.querySelector('.appearance-trigger').click());await pause(100);
  assert(await dom(()=>{const b=document.querySelector('.appearance-menu button[data-theme="fluent"]');if(!b)return false;b.click();return true;}));
  for (const [width,height] of [[1920,1080],[2560,1440]]) {
    await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
    await selectAgent();
    const geometry=await dom(()=>{const main=document.querySelector('.main');const page=document.querySelector('.mcp-workspace');const a=main.getBoundingClientRect();const b=page.getBoundingClientRect();const style=getComputedStyle(main);return {left:b.left,right:b.right,expectedLeft:a.left+main.clientLeft+parseFloat(style.paddingLeft),expectedRight:a.left+main.clientLeft+main.clientWidth-parseFloat(style.paddingRight),scroll:main.scrollWidth,width:main.clientWidth};});
    assert(Math.abs(geometry.left-geometry.expectedLeft)<=2 && Math.abs(geometry.right-geometry.expectedRight)<=2,"宽屏 MCP 未使用完整主区 "+JSON.stringify(geometry));
    assert(geometry.scroll<=geometry.width+2,"宽屏 MCP 横向溢出");
    screenshot=await cdp("Page.captureScreenshot",{format:"png"});
    await writeFile(output.replace(/\.png$/,"-wide-"+width+".png"),Buffer.from(screenshot.data,"base64"));
  }
  checks.push("1920×1080 和 2560×1440 MCP 主区完整伸展，无横向溢出");
  await cdp("Emulation.clearDeviceMetricsOverride");
  checks.push("明确用户配置发现、无插件深扫入口、配置设置集中管理与主界面视觉检查");

  if (!offline) {
  const registry=await invoke("mcp_market_search",{query:"filesystem",cursor:null});
  assert(registry.servers.length,"官方市场应返回真实搜索结果");
  await click("MCP 市场");await waitText("MCP 官方 Registry");
  await dom(()=>[...document.querySelectorAll('.source-tabs button')].find(b=>b.textContent.includes('MCP 官方 Registry')).click());await waitText("配置安装 →");
  await setField(".searchbar input","io.github.Digital-Defiance/mcp-filesystem");await click("搜索市场");await waitText("io.github.Digital-Defiance/mcp-filesystem");
  await click("配置安装 →");await waitText("WORKSPACE_ROOT");await click("选择 Agent →");await waitText("请填写 WORKSPACE_ROOT");
  await setField(".dialog input",root);await click("选择 Agent →");await waitText("命令与参数写在一起");
  await setField("#mcp-name","fixture-market");
  await dom(()=>{const c=document.querySelector(".auto-check input");if(c.checked)c.click();const chips=[...document.querySelectorAll(".mcp-editor .agent-chip")];for(const c of chips)if(c.classList.contains("selected"))c.click();});await pause(80);
  await dom(()=>{const row=[...document.querySelectorAll(".mcp-editor .agent-chip")].find(r=>r.textContent.includes("MCP 验证工具 · 二"));row.click();});
  await saveEditor(false);await applyChanges();

  checks.push("真实市场搜索、必填校验、参数表单与安装到指定 Agent");
  } else {
    // 使用公开安装命令的本地夹具，不执行 npx，不将联网结果冒充验证通过。
    await invoke('mcp_save_server',{server:{name:'fixture-market',config:{command:'npx',args:['-y','fixture-mcp@1.0.0'],env:{WORKSPACE_ROOT:root}}}});
    const beforeMarket=await invoke('mcp_inventory');
    const target=beforeMarket.targets.find(t=>t.agent_id==='mcp-fixture-two');
    const plan=await invoke('mcp_preview',{agentId:target.agent_id,names:[...target.managed,'fixture-market']});
    await invoke('mcp_apply',{ticket:plan.ticket});
    checks.push('离线夹具部署到指定 Agent（跳过外部市场联网搜索）');
  }

  second=JSON.parse((await readFile(secondFile,"utf8")).replace("// fixture comment",""));
  assert.equal(second.mcp["fixture-market"].command[0],"npx");
  assert.equal(second.mcp["fixture-market"].environment.WORKSPACE_ROOT,root);

  // 暂停后从库中移除定义，再恢复为原 Agent 的独立用户服务，不能留下失效的库引用。
  inv=await invoke("mcp_inventory");
  let marketSource=inv.sources.find(s=>s.agent_id==='mcp-fixture-two'&&s.kind==='user');
  let marketServer=marketSource.servers.find(s=>s.name==='fixture-market');
  let marketChange={agentId:marketSource.agent_id,path:marketSource.path,format:marketSource.format,name:marketServer.name,operation:'pause',config:null,expected:marketServer.config,kind:'user'};
  let marketPlan=await invoke('mcp_preview_change',{request:marketChange});await invoke('mcp_apply',{ticket:marketPlan.ticket});
  await invoke('mcp_remove_server',{name:'fixture-market'});
  inv=await invoke('mcp_inventory');marketSource=inv.sources.find(s=>s.agent_id==='mcp-fixture-two'&&s.kind==='paused');marketServer=marketSource.servers.find(s=>s.name==='fixture-market');
  marketPlan=await invoke('mcp_preview_change',{request:{...marketChange,operation:'resume',kind:'paused',expected:marketServer.config}});await invoke('mcp_apply',{ticket:marketPlan.ticket});
  inv=await invoke('mcp_inventory');
  assert(!inv.targets.find(t=>t.agent_id==='mcp-fixture-two').managed.includes('fixture-market'));
  assert(inv.sources.some(s=>s.kind==='user'&&s.agent_id==='mcp-fixture-two'&&s.servers.some(s=>s.name==='fixture-market')));
  checks.push('暂停后移除库定义再恢复，不残留失效分配');

  const {verifyMcpResponsiveness}=await import('./verify-mcp-responsiveness.mjs');
  await verifyMcpResponsiveness({invoke,dom,click,waitText,setField,saveEditor,selectAgent,cdp,output,root,checks,probeFixtures});

  // 后台安装失败必须保留草稿，不保存库定义，也不改写目标 Agent。
  await selectAgent();await click('＋ 添加 MCP');
  await setField('#mcp-name','fixture-install-failed');
  await setField('#mcp-command','agentskillhub-nonexistent-install-fixture');
  const failedBefore=await readFile(configFile,'utf8');
  await saveEditor(true);await waitText('安装/连接验证失败');
  assert(!await dom(()=>!!document.querySelector('.mcp-editor')));
  await click('继续编辑');
  await waitText('命令与参数写在一起');
  assert(await dom(()=>!!document.querySelector('.mcp-editor')));
  assert.equal(await dom(()=>document.querySelector('#mcp-name').value),'fixture-install-failed');
  assert(!(await invoke('mcp_inventory')).servers.some(s=>s.name==='fixture-install-failed'));
  assert.equal(await readFile(configFile,'utf8'),failedBefore);
  await click('关闭编辑器');
  await click('关闭任务');
  checks.push('安装失败保留编辑内容，不保存服务库或目标 Agent 配置');

  // 新弹窗完成参数、Agent 选择、保存、真实自动检测，无需去其他客户端验证握手。
  await selectAgent();await click('＋ 添加 MCP');
  await setField('#mcp-name','fixture-auto-check');
  const {joinMcpCommand}=await import('../src/utils/mcpCommand.ts');
  await setField('#mcp-command',joinMcpCommand(process.execPath,[probeFixtures.fixture,'stdio',path.join(root,'auto-check.pid')]));
  await setField('#mcp-timeout','3');await click('＋ 添加');
  await setField('input[aria-label="参数 1 名称"]','MCP_FIXTURE_TOKEN');await setField('input[aria-label="参数 1 值"]','fixture-ui-private-token');
  await dom(()=>{const chip=[...document.querySelectorAll('.mcp-editor .agent-chip')].find(c=>c.textContent.includes('MCP 验证工具 · 二'));if(!chip.classList.contains('selected'))chip.click();});
  await saveEditor(true);await waitText('已安装，已保存到服务库');await click('预览分配');await applyChanges();await click('关闭任务');await selectAgent();
  for(let i=0;i<120;i++){if(await dom(()=>[...document.querySelectorAll('.service-row')].some(r=>r.querySelector('h3')?.textContent.startsWith('fixture-auto-check')&&r.querySelector('.mcp-check.ok'))))break;await pause(100);}
  assert(await dom(()=>[...document.querySelectorAll('.service-row')].some(r=>r.querySelector('h3')?.textContent.startsWith('fixture-auto-check')&&r.textContent.includes('已发现 2 个工具'))),'保存后未自动完成真实检测');
  assert(!await dom(()=>document.body.innerText.includes('fixture-ui-private-token')));
  await dom(()=>{const row=[...document.querySelectorAll('.service-row')].find(r=>r.querySelector('h3')?.textContent.startsWith('fixture-auto-check'));[...row.querySelectorAll('button')].find(b=>b.textContent==='编辑').click();});
  await dom(async()=>{await Promise.all(document.querySelector('.mcp-editor').getAnimations().map(animation=>animation.finished));});
  assert(await dom(()=>{const r=document.querySelector('.mcp-editor')?.getBoundingClientRect();return !!r&&Math.abs(r.left-(innerWidth-r.width))<2&&Math.abs(r.right-innerWidth)<2&&r.top>=0&&Math.abs(r.bottom-innerHeight)<2;}),"MCP 编辑器应从右侧展开并占满可用窗口高度");
  assert.equal(await dom(()=>document.querySelector('#mcp-timeout').value),'3','检测超时设置未保存');
  assert(await dom(()=>document.querySelector('.mcp-editor .agent-chip.selected')?.textContent.includes('MCP 验证工具 · 二')),'Agent 选择未保留');
  await evaluate("document.querySelectorAll('.toast-close').forEach(b=>b.click())");await pause(120);
  screenshot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(output.replace(/\.png$/,'-editor.png'),Buffer.from(screenshot.data,'base64'));
  await dom(()=>document.querySelector('.mcp-editor .check-message').click());await waitText('first_tool');await waitText('second_tool');
  screenshot=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(output.replace(/\.png$/,'-tools.png'),Buffer.from(screenshot.data,'base64'));
  await click('关闭检测结果');
  await click('关闭编辑器');
  checks.push('截图式配置弹窗、完整引号命令、凭证遮蔽、Agent 选择与保存后自动检测');
  checks.push('检测超时设置持久化，以及在应用内查看已发现工具');

  const {verifyLargeCatalogs}=await import('./verify-large-catalogs.mjs');
  await verifyLargeCatalogs({invoke,dom,click,waitText,setField,cdp,output,checks,online:catalogOnline});

  assert.equal(await readFile(configFile,"utf8"),deployed);
  }
  const { verifyMaintenance } = await import("./verify-maintenance.mjs");
  if(!catalogOnly)await verifyMaintenance({ invoke, root, checks, click, waitText, dom, setField, cdp, output });

  // 所有写入均限于独立 validation 配置与临时夹具。
  console.log(JSON.stringify({passed:checks.length,checks,screenshot:output,fixture:root,fixtureApp:app,fixtureAppWillBeRemoved:cleanupValidationApp},null,2));
} finally {
  socket?.close();
  // Windows 上残留的测试进程会一直占用 exe，后续 cargo build 会以「文件被占用」失败。
  // 结束整个进程树，并等到 PID 真正消失后再返回。
  try { execFileSync("taskkill", ["/F", "/T", "/PID", String(appPid)], { windowsHide: true, stdio: "ignore" }); } catch { /* 已自行退出 */ }
  for (let i = 0; i < 50; i++) {
    try { process.kill(appPid, 0); } catch { break; }
    await pause(100);
  }
  if (cleanupValidationApp) await rm(app, { recursive: true, force: true });
}
