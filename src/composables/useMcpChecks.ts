import {reactive} from 'vue';
import {listen} from '@tauri-apps/api/event';
import {mcpProbeCheck,mcpProbeCancel} from '../api/mcp';
import type {McpProbeResult,McpServer} from '../api/mcp';
export interface McpCheck {id:string;state:string;phase?:string;cancelRequested?:boolean;result?:McpProbeResult;promise:Promise<McpProbeResult>;resolve:(r:McpProbeResult)=>void}
const checks=reactive<Record<string,McpCheck>>({});
const queue:{server:McpServer;item:McpCheck}[]=[];let active=0;let seq=0;
const MAX_COMPLETED_CHECKS=32;
let progressListener:Promise<unknown>|undefined;
function receiveProgress(){
 return progressListener??=listen<{id:string;phase:string}>('mcp-probe-progress',({payload})=>{
  const item=Object.values(checks).find(item=>item.id===payload.id&&item.state==='checking');
  if(item){item.phase=payload.phase;if(item.cancelRequested)void mcpProbeCancel(item.id).catch(()=>{});}
 }).catch(()=>{progressListener=undefined;});
}
export function mcpCheckKey(server:McpServer){const c={...server.config};if(c.command&&(!c.type||c.type==='stdio'))delete c.type;if(c.url&&(!c.type||c.type==='http'||c.type==='streamable-http'))delete c.type;delete c.disabled;delete c.enabled;for(const k of ['env','headers'])if(c[k]&&Object.keys(c[k] as object).length===0)delete c[k];if(Array.isArray(c.args)&&!c.args.length)delete c.args;return JSON.stringify(c,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);}
function failure(message:string,state='failed'):McpProbeResult{return {state,code:state,phase:'prepare',message,details:'',server_name:'',server_version:'',protocol:'',tool_count:0,tools:[],elapsed_ms:0,checked_at:Date.now()/1000,partial:false};}
function pruneCompleted(){
 const completed=Object.entries(checks).reverse().filter(([,item])=>item.result);
 completed.sort(([,a],[,b])=>b.result!.checked_at-a.result!.checked_at);
 for(const [key] of completed.slice(MAX_COMPLETED_CHECKS))delete checks[key];
}
function pump(){
 while(active<2&&queue.length){const next=queue.shift()!;if(next.item.state==='cancelled')continue;active++;next.item.state='checking';
  void receiveProgress().then(()=>next.item.cancelRequested?failure('已取消检测','cancelled'):mcpProbeCheck(next.item.id,next.server)).catch(e=>failure(String(e))).then(result=>{next.item.state=result.state;next.item.result=result;next.item.resolve(result);pruneCompleted();}).finally(()=>{active--;pump();});
 }
}
export function useMcpChecks(){
 function check(server:McpServer,force=true,priority=false){const key=mcpCheckKey(server),old=checks[key];if(old&&['queued','checking'].includes(old.state)){if(priority&&old.state==='queued'){const index=queue.findIndex(entry=>entry.item===old);if(index>0)queue.unshift(queue.splice(index,1)[0]);}return old.promise;}if(!force&&old?.result&&Date.now()/1000-old.result.checked_at<30)return old.promise;
  let resolve!:(r:McpProbeResult)=>void;const promise=new Promise<McpProbeResult>(r=>resolve=r);const item=reactive<McpCheck>({id:'mcp-check-'+Date.now()+'-'+(++seq),state:'queued',promise,resolve});checks[key]=item;const entry={server:JSON.parse(JSON.stringify(server)),item};if(priority)queue.unshift(entry);else queue.push(entry);pump();return promise;
 }
 function cancel(server:McpServer){const item=checks[mcpCheckKey(server)];if(!item)return;item.cancelRequested=true;if(item.state==='queued'){const index=queue.findIndex(entry=>entry.item===item);if(index>=0)queue.splice(index,1);item.state='cancelled';item.result=failure('已取消排队','cancelled');item.resolve(item.result);pruneCompleted();}else if(item.state==='checking')void mcpProbeCancel(item.id).catch(()=>{});}
 return {checks,check,cancel};
}
