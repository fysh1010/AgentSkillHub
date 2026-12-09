import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';

// 沿用 verify-mcp 的隔离应用与本地协议夹具，不访问个人配置或外部服务。
export async function verifyMcpResponsiveness({invoke,dom,click,waitText,setField,saveEditor,selectAgent,cdp,output,root,checks,probeFixtures}){
 await selectAgent();
 // 延迟真实 IPC 的回包，确定读清单期间既保留旧列表，也能搜索、打开编辑器。
 await dom(()=>{
  window.mcpRefreshFetch=window.fetch;window.mcpRefreshCalls=[];
  window.mcpRefreshHold=new Promise(resolve=>window.releaseMcpRefresh=resolve);
  window.fetch=async(input,options,...rest)=>{
   const url=String(input);
   if(url.includes('mcp_inventory')||url.includes('refresh_discovery'))window.mcpRefreshCalls.push(url);
   const response=await window.mcpRefreshFetch(input,options,...rest);
   if(url.includes('mcp_inventory'))await window.mcpRefreshHold;
   return response;
  };
 });
 try{
  await click('重新扫描');await waitText('正在刷新 MCP 配置');
  assert(await dom(()=>document.querySelectorAll('.service-row').length>0),'刷新不能清空现有列表');
  await setField('input[aria-label="搜索我的 MCP"]','external');
  assert(await dom(()=>!document.querySelector('input[aria-label="搜索我的 MCP"]').disabled));
  assert(await dom(()=>!document.querySelector('.market-entry').disabled),'刷新不能禁用市场');
  assert(await dom(()=>document.querySelector('.scan-btn').disabled),'重复刷新应合并');
  await click('＋ 添加 MCP');await waitText('命令与参数写在一起');await click('关闭编辑器');
  assert.equal(await dom(()=>window.mcpRefreshCalls.filter(url=>url.includes('mcp_inventory')).length),1);
  assert.equal(await dom(()=>window.mcpRefreshCalls.filter(url=>url.includes('refresh_discovery')).length),0,'刷新不应调用整机扫描');
 }finally{
  await dom(()=>{window.releaseMcpRefresh();window.fetch=window.mcpRefreshFetch;delete window.mcpRefreshFetch;delete window.mcpRefreshHold;delete window.releaseMcpRefresh;});
 }
 for(let i=0;i<40&&await dom(()=>!!document.querySelector('.refresh-status'));i++)await pause(50);
 assert(!await dom(()=>!!document.querySelector('.refresh-status')));
 await setField('input[aria-label="搜索我的 MCP"]','');
 checks.push('MCP 刷新：旧列表保留、搜索/市场/添加可用、合并重复请求、不触发整机扫描');

 const {joinMcpCommand}=await import('../src/utils/mcpCommand.ts');
 const configure=async(name,server)=>{
  await click('＋ 添加 MCP');await setField('#mcp-name',name);
  await setField('#mcp-command',joinMcpCommand(server.config.command,server.config.args));
  await setField('#mcp-timeout',String(server.check_timeout_sec));
  await dom(()=>document.querySelectorAll('.agent-picker .agent-chip.selected').forEach(b=>b.click()));
 };
 const slow=probeFixtures.local('stdio-tree',30);
 await configure('fixture-background-cancel',slow);await saveEditor(true);
 await waitText('准备依赖并等待握手');
 assert(!await dom(()=>!!document.querySelector('.mcp-editor')),'后台安装应关闭编辑器');
 assert(await dom(()=>![...document.querySelectorAll('.layout>.sidebar,.layout>.main')].some(e=>e.inert)),'后台安装不能使主界面 inert');
 await setField('input[aria-label="搜索我的 MCP"]','external');
 await click('MCP 市场');await click('← 返回服务清单');
 await configure('fixture-background-cancel',slow);await saveEditor(true);
 await waitText('此服务已有后台安装任务');
 assert.equal(await dom(()=>document.querySelectorAll('[data-installation-id]').length),1,'同名在途安装应去重');
 await click('关闭编辑器');
 await dom(()=>location.hash='#/skills');await pause(350);
 assert(await dom(()=>!!document.querySelector('.mcp-tasks')),'跨页后任务应继续显示');
 await dom(()=>location.hash='#/mcp');await waitText('MCP 服务');
 await pause(900);
 const screenshot=await cdp('Page.captureScreenshot',{format:'png'});
 await writeFile(output.replace(/\.png$/,'-background-install.png'),Buffer.from(screenshot.data,'base64'));
 await click('取消安装');await waitText('已取消，编辑内容已保留');
 const pid=Number(await readFile(slow.config.args[2],'utf8'));
 const child=Number(await readFile(slow.config.args[2]+'.child','utf8'));
 const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
 for(let i=0;i<60&&(alive(pid)||alive(child));i++)await pause(100);
 assert(!alive(pid)&&!alive(child),'取消后本次启动的进程树应结束');
 assert(!(await invoke('mcp_inventory')).servers.some(s=>s.name==='fixture-background-cancel'));
 await click('继续编辑');await waitText('命令与参数写在一起');
 assert.equal(await dom(()=>document.querySelector('#mcp-name').value),'fixture-background-cancel');
 await click('关闭编辑器');await click('关闭任务');
 checks.push('真实慢 MCP 后台安装：握手阶段/计时、搜索/市场/添加/跨页可用、取消清理进程树、草稿恢复且零配置写入');

 // 安装期间其他编辑已保存时，后台结果不能覆盖新定义。
 await selectAgent();
 const delayed=probeFixtures.local('stdio-delayed',8);
 await configure('fixture-background-stale',delayed);await saveEditor(true);await waitText('准备依赖并等待握手');
 const changed={name:'fixture-background-stale',config:{command:'foreign-new-definition'}};
 await invoke('mcp_save_server',{server:changed});
 await waitText('安装期间服务库定义已变化');
 assert.deepEqual((await invoke('mcp_inventory')).servers.find(s=>s.name===changed.name),changed);
 await click('关闭任务');await invoke('mcp_remove_server',{name:changed.name});
 checks.push('后台安装完成保存时重新核对原定义，拒绝覆盖安装期间的新配置');
}
