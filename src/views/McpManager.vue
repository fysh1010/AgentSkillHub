<script setup lang="ts">
import {computed,nextTick,onMounted,onUnmounted,ref,watch} from 'vue';
import * as api from '../api/mcp';
import type {McpInventory,McpServer,McpSource,McpTarget,McpPreview} from '../api/mcp';
import {toast,openAgentSettings,openSkillAllocation,store,ui} from '../store';
import McpMarket from '../components/McpMarket.vue';
import McpEditor from '../components/McpEditor.vue';
import McpCheckStatus from '../components/McpCheckStatus.vue';
import {useMcpChecks} from '../composables/useMcpChecks';
import {mcpInstallations,startMcpInstallation,installationWorking,type McpInstallation} from '../composables/useMcpInstallations';
import AgentIcon from '../components/AgentIcon.vue';
import McpIcon from '../components/McpIcon.vue';
import ChevronIcon from '../components/ChevronIcon.vue';
import {assignmentAgents} from '../composables/useSkillAssignments';

const props=defineProps<{embeddedAgentId?:string}>();
const embedded=computed(()=>!!props.embeddedAgentId);
interface Instance {source:McpSource;server:McpServer}
interface Entry {id:string;server:McpServer;library:boolean;instances:Instance[]}
interface Pending {agent:string;agentId?:string;preview:McpPreview;done?:boolean;error?:string;probe?:McpServer}
const {check}=useMcpChecks();
const editorAgents=ref<string[]>([]);
const data=ref<McpInventory>({servers:[],sources:[],targets:[],warnings:[],guides:[]});
const tab=ref(embedded.value?'agents':ui.mcpTab==='agents'||ui.mcpTab==='market'?ui.mcpTab:'mine');
const busy=ref(false);const error=ref('');const search=ref('');const filter=ref('all');
const refreshing=ref(false);
let refreshTask:Promise<void>|undefined;
let refreshAgain=false;
let disposed=false;
const embeddedFilter=ref('all');
const marketBackTab=ref('mine');
watch(()=>ui.mcpTab,t=>{if(!embedded.value&&(t==='mine'||t==='agents'||t==='market'))tab.value=t;});
watch(tab,t=>{if(!embedded.value){ui.mcpTab=t;if(t==='agents'&&filter.value==='saved')filter.value='all';}});
// 命令面板选中某个 MCP 服务时，回到「我的 MCP」并直接过滤。
watch(()=>ui.mcpQuery,q=>{
 if(embedded.value||!q)return;
 tab.value='mine';
 filter.value='all';
 search.value=q;
 ui.mcpQuery='';
}, {immediate:true});
const agentId=ref(props.embeddedAgentId || ui.agentId || '');
// 仅兼容首次打开的旧「按 Agent」入口；明确选择的目标失效后不能换成其他 Agent。
let initializeAgent=!embedded.value&&tab.value==='agents'&&!agentId.value;
// 从 Agent 工作台跳转时保留目标，避免切到 MCP 后再次选择同一个工具。
watch(()=>ui.agentId,id=>{if(!embedded.value&&id&&targets.value.some(t=>t.agent_id===id))agentId.value=id;});
const editorOpen=ref(false);const editServer=ref<McpServer>();const editInstance=ref<Instance>();const editorError=ref('');
const editorExisting=ref(false);const suggestedAgent=ref('');
const assignEntry=ref<Entry>();const selected=ref<string[]>([]);const assignmentError=ref('');
const inlinePlanEntryId=ref('');
let inlineOpener:HTMLElement|null=null;
let inlineOpenerLabel='';
let inlineServiceName='';
const pending=ref<Pending[]>([]);const previewTitle=ref('');const removeEntry=ref<Entry>();const restoreTarget=ref<McpTarget>();
const enabledIds=computed(()=>new Set(assignmentAgents.value.map(a=>a.id)));
const query=(s:string)=>s.toLowerCase().includes(search.value.trim().toLowerCase());
const hosted=(s:McpServer)=>!!s.config._hub_hosted;
const paused=(i:Instance)=>i.source.kind==='paused';
const disabled=(s:McpServer)=>s.config.disabled===true||s.config.enabled===false;
const transport=(s:McpServer)=>hosted(s)?'托管':s.config.command?'STDIO':s.config.type==='sse'?'SSE':'HTTP';
const canonical=(config:Record<string,unknown>)=>{const c={...config};if(c.command&&(!c.type||c.type==='stdio'||c.type==='local')||c.url&&(!c.type||c.type==='http'||c.type==='streamable-http'))delete c.type;delete c.enabled;delete c.disabled;for(const key of ['env','headers'])if(c[key]&&Object.keys(c[key] as object).length===0)delete c[key];if(Array.isArray(c.args)&&!c.args.length)delete c.args;return JSON.stringify(c,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);};
const same=(a:McpServer,b:McpServer)=>a.name===b.name&&canonical(a.config)===canonical(b.config);
const summary=(s:McpServer)=>hosted(s)?'由原应用管理授权':s.config.command?'本地进程 · '+String(s.config.command).split(/[\\/]/).pop():'远程 MCP 服务';
const userSources=computed(()=>data.value.sources.filter(s=>enabledIds.value.has(s.agent_id)&&(s.kind==='user'||s.kind==='paused')));
const sourceErrors=computed(()=>userSources.value.filter(s=>s.error));
const sourceErrorsOpen=ref(false);
const entries=computed(()=>{
 const out:Entry[]=data.value.servers.map(s=>({id:'library:'+s.name,server:s,library:true,instances:[]}));
 for(const source of userSources.value)for(const server of source.servers){
  let row=out.find(e=>same(e.server,server));if(!row){row={id:source.id+':'+server.name,server,library:false,instances:[]};out.push(row);}
  if(!row.instances.some(i=>i.source.agent_id===source.agent_id&&i.source.path===source.path&&i.source.kind===source.kind))row.instances.push({source,server});
 }
 return out.sort((a,b)=>a.server.name.localeCompare(b.server.name));
});
const visibleEntries=computed(()=>entries.value.filter(e=>query(e.server.name+' '+e.instances.map(i=>i.source.agent_name).join(' '))&&(filter.value==='all'||filter.value==='active'&&e.instances.some(i=>!paused(i)&&!disabled(i.server))||filter.value==='saved'&&!e.instances.length||filter.value==='paused'&&e.instances.some(paused))));
const target=computed(()=>targets.value.find(t=>t.agent_id===agentId.value));
const targets=computed(()=>data.value.targets.filter(t=>enabledIds.value.has(t.agent_id)));
const selectedAgentId=computed({get:()=>tab.value==='agents'?agentId.value:'',set:(id:string)=>{agentId.value=id;if(id)ui.agentId=id;tab.value=id?'agents':'mine';}});
const toolInstances=computed(()=>userSources.value.filter(s=>s.agent_id===agentId.value).flatMap(source=>source.servers.map(server=>({source,server}))));
const visibleToolInstances=computed(()=>toolInstances.value.filter(i=>query(i.server.name+' '+i.source.agent_name)&&(filter.value==='all'||filter.value==='active'&&!paused(i)&&!disabled(i.server)||filter.value==='paused'&&paused(i))));
const assignTargets=computed(()=>embedded.value?targets.value.filter(t=>t.agent_id===props.embeddedAgentId):targets.value);
const embeddedInstances=computed(()=>toolInstances.value.filter(i=>query(i.server.name)));
const embeddedLibrary=computed(()=>entries.value.filter(e=>e.library&&query(e.server.name)&&!toolInstances.value.some(i=>same(i.server,e.server))));
const hasOpenDialog=computed(()=>editorOpen.value||!!pending.value.length&&!inlinePlanEntryId.value||!!removeEntry.value||!!restoreTarget.value);
const dialogKey=computed(()=>editorOpen.value?'editor':pending.value.length&&!inlinePlanEntryId.value?'preview':removeEntry.value?'remove':restoreTarget.value?'restore':'');
defineExpose({hasOpenDialog,dialogKey,busy});
const actionNames:Record<string,string>={add:'新增配置',update:'更新配置',remove:'移出配置',keep:'保留配置',pause:'暂停服务',resume:'重新启用',activate:'启用服务',edit:'编辑配置'};
function instanceFor(e:Entry,t:McpTarget){
 const matching=e.instances.find(i=>i.source.agent_id===t.agent_id&&i.source.kind==='user')||e.instances.find(i=>i.source.agent_id===t.agent_id);
 if(matching)return matching;
 // 库定义更新后，已托管 Agent 中可能仍是旧版本。读取真实实例，不能只看历史归属。
 if(e.library&&t.managed.includes(e.server.name)){
  for(const source of [...userSources.value].sort((a,b)=>Number(a.kind==='paused')-Number(b.kind==='paused'))){if(source.agent_id!==t.agent_id)continue;const server=source.servers.find(s=>s.name===e.server.name);if(server)return {source,server};}
 }
}
function enabledOn(e:Entry,t:McpTarget){const i=instanceFor(e,t);return !!i&&!paused(i)&&!disabled(i.server);}
function canAssign(t:McpTarget){return t.writable&&!!t.binding&&!t.app_managed;}
function mcpPath(t:McpTarget){return t.binding?.path||t.guide_path||'由原工具设置管理';}
function targetNotice(t:McpTarget){
 if(t.blocked_reason)return t.blocked_reason;
 if(t.app_managed)return t.guide?.notes||'此工具目前只能在原应用内配置 MCP，本工具仅提供配置说明。';
 if(!t.installed)return '尚未确认安装此工具。';
 if(!t.binding)return '该工具尚无已验证的 MCP 配置文件位置，可在「Agents → 本机工具」中确认或手动绑定。';
 return '请先在「Agents → 本机工具」中允许管理此工具。';
}
function conflicting(e:Entry,t:McpTarget){return userSources.value.some(s=>s.agent_id===t.agent_id&&s.servers.some(server=>server.name===e.server.name&&!same(server,e.server)));}
function assignmentBlocked(e:Entry,t:McpTarget){
 if(hosted(e.server))return '此服务的授权由原应用管理';
 if(!e.library&&e.instances.length&&!instanceFor(e,t))return '此服务来自其他 Agent 的原配置；另存到服务库后才能分配';
  if(!canAssign(t))return t.blocked_reason||(t.app_managed?'此工具仅支持在原应用内配置 MCP':!t.installed?'尚未确认安装':!t.binding?'请先绑定适配的配置文件':'请在「Agents → 本机工具」中开启「允许配置」');
 if(disabled(e.server)&&!instanceFor(e,t))return '源定义已禁用，请先启用源 Agent 或编辑服务定义';
 if(conflicting(e,t)&&!(e.library&&t.managed.includes(e.server.name)))return '存在同名的不同配置，请选择对应 Agent 后确认';
 const saved=data.value.servers.find(s=>s.name===e.server.name);
 if(saved&&!same(saved,e.server))return '服务库存在同名的不同配置，请另存为新名称';
 return '';
}
function configuredAgents(e:Entry){const agents=new Map<string,{id:string;name:string}>();for(const i of e.instances)if(!paused(i)&&!disabled(i.server))agents.set(i.source.agent_id,{id:i.source.agent_id,name:i.source.agent_name});return [...agents.values()];}
function configuredNames(e:Entry){return configuredAgents(e).map(a=>a.name);}
function allocationLabel(e:Entry){const count=configuredNames(e).length;return count?count+' 个 Agent 已配置':e.instances.some(paused)?'已暂停':e.instances.length?'原配置已禁用':'未分配';}
function assignmentTitle(e:Entry,t:McpTarget){return t.name+' · '+(assignmentBlocked(e,t)||(enabledOn(e,t)?'已启用，点击暂停':'未启用，点击分配'));}
function previewToggle(e:Entry,t:McpTarget,event:Event){
 (event.currentTarget as HTMLInputElement).checked=enabledOn(e,t);
 (event.currentTarget as HTMLInputElement).focus();
 void quickAssignments(e,'invert',t.agent_id);
}
function previewNewAssignment(e:Entry,t:McpTarget,event:Event){
 (event.currentTarget as HTMLInputElement).checked=false;
 void quickAssignments(e,'all',t.agent_id);
}
function previewInstanceChange(i:Instance,event:Event){
 (event.currentTarget as HTMLInputElement).checked=!paused(i)&&!disabled(i.server);
 void directChange(i,paused(i)?'resume':disabled(i.server)?'activate':'pause');
}
async function quickAssignments(e:Entry,mode:'all'|'none'|'invert',agent?:string){
 if(busy.value||pending.value.length||editorOpen.value)return;
 const eligible=assignTargets.value.filter(t=>(!agent||t.agent_id===agent)&&!assignmentBlocked(e,t));
 if(!eligible.length)return;
 openAssign(e);
 if(!embedded.value&&tab.value==='mine'){inlineOpener=document.activeElement as HTMLElement|null;inlineOpenerLabel=inlineOpener?.getAttribute('aria-label')||'';inlineServiceName=e.server.name;inlinePlanEntryId.value=e.id;}
 for(const t of eligible){const on=enabledOn(e,t),next=mode==='invert'?!on:mode==='all';selected.value=selected.value.filter(id=>id!==t.agent_id);if(next)selected.value.push(t.agent_id);}
 await prepareAssignments(false,false,eligible.map(t=>t.agent_id));
 if(assignmentError.value){toast(assignmentError.value,'info');assignEntry.value=undefined;inlinePlanEntryId.value='';inlineOpener=null;inlineOpenerLabel='';inlineServiceName='';}
 else if(inlinePlanEntryId.value){await nextTick();document.querySelector<HTMLElement>('.inline-preview .inline-confirm')?.focus();}
}
async function closeInlinePlan(){
 if(busy.value)return;
 pending.value=[];inlinePlanEntryId.value='';
 await nextTick();restoreInlineFocus();
}
function restoreInlineFocus(){
 const replacement=[...document.querySelectorAll<HTMLElement>('.service-row')].find(row=>row.dataset.mcpName===inlineServiceName);
 const matching=[...(replacement?.querySelectorAll<HTMLElement>('button,input')||[])].find(element=>element.getAttribute('aria-label')===inlineOpenerLabel);
 const element=inlineOpener?.isConnected&&inlineOpener.getClientRects().length?inlineOpener:matching?.getClientRects().length?matching:document.querySelector<HTMLElement>('.mcp-workspace .heading-actions button');
 element?.focus();inlineOpener=null;inlineOpenerLabel='';inlineServiceName='';
}
function refresh(afterChange=false){
 if(refreshTask){if(afterChange)refreshAgain=true;return refreshTask;}
 refreshTask=(async()=>{do{refreshAgain=false;await readInventory();}while(refreshAgain&&!disposed);})().finally(()=>{refreshTask=undefined;});
 return refreshTask;
}
async function readInventory(){
 const previewedEntry=entries.value.find(e=>e.id===inlinePlanEntryId.value);
 refreshing.value=true;error.value='';
 try{
  const inventory=await api.mcpInventory();
  if(disposed)return;
  data.value=inventory;
  if(previewedEntry&&pending.value.length){const row=entries.value.find(e=>same(e.server,previewedEntry.server));if(row)inlinePlanEntryId.value=row.id;else{pending.value=[];inlinePlanEntryId.value='';toast('服务定义已变化，请重新检查分配。','info');}}
  if(embedded.value)agentId.value=props.embeddedAgentId!;
  else if(!targets.value.some(t=>t.agent_id===agentId.value)){
   agentId.value=initializeAgent&&tab.value==='agents'&&!agentId.value?targets.value[0]?.agent_id||'':'';
   if(!agentId.value){if(tab.value==='agents')tab.value='mine';marketBackTab.value='mine';}
  }
  initializeAgent=false;
 }
 catch(e){if(!disposed)error.value=String(e);}finally{refreshing.value=false;}
}
function openEditor(server?:McpServer,instance?:Instance,existing=false){if(pending.value.length)return;editorBatch.value=undefined;editServer.value=server;editInstance.value=instance;editorExisting.value=existing;suggestedAgent.value=(embedded.value||tab.value==='agents'||tab.value==='market'&&marketBackTab.value==='agents')&&target.value?.writable?agentId.value:'';const e=server?entries.value.find(e=>e.library&&e.server.name===server.name):undefined;editorAgents.value=embedded.value?(suggestedAgent.value?[suggestedAgent.value]:[]):instance?[instance.source.agent_id]:e?data.value.targets.filter(t=>enabledOn(e,t)).map(t=>t.agent_id):suggestedAgent.value?[suggestedAgent.value]:[];editorError.value='';editorOpen.value=true;}
function openMarket(){marketBackTab.value=tab.value==='agents'?'agents':'mine';tab.value='market';}
function closeMarket(){tab.value=marketBackTab.value==='agents'&&target.value?'agents':'mine';}
function addFromMarket(server:McpServer){const saved=data.value.servers.find(s=>s.name===server.name&&canonical(s.config)===canonical(server.config));openEditor(server,undefined,!!saved);}
function autoDetect(server:McpServer){if(!disabled(server)&&!hosted(server))void check(server,false);}
function checkAll(){if(tab.value==='agents'){for(const i of toolInstances.value)if(!paused(i)&&!disabled(i.server))autoDetect(i.server);}else for(const e of entries.value)if(!disabled(e.server)&&(!e.instances.length||e.instances.some(i=>!paused(i))))autoDetect(e.server);}
function removeFromEditor(){const i=editInstance.value;editorOpen.value=false;if(i)void directChange(i,'remove');else removeEntry.value=entries.value.find(e=>e.library&&e.server.name===editServer.value?.name);}
async function saveEditor(servers:McpServer[],assign:boolean,agentIds:string[],autoCheck:boolean){
 editorError.value='';
 try{
  if(!editInstance.value)for(const server of servers){
   const exists=data.value.servers.find(s=>s.name===server.name);
   if(exists&&!editorExisting.value)throw new Error('服务库已有同名 MCP：'+server.name+'，请修改名称后保存');
  }
  // 安装与握手独立于页面操作，配置分配仍由用户预览确认。
  if(autoCheck){
   startMcpInstallation({servers,agents:assign?agentIds:[],existing:editorExisting.value,previous:servers.map(s=>data.value.servers.find(old=>old.name===s.name)||null),direct:editInstance.value});
   editorOpen.value=false;
   return;
  }
  busy.value=true;
  if(editInstance.value){const i=editInstance.value;const preview=await api.mcpPreviewChange(i.source,i.server,'edit',servers[0].config);editorOpen.value=false;pending.value=[{agent:i.source.agent_name,agentId:i.source.agent_id,preview,probe:autoCheck&&!paused(i)?servers[0]:undefined}];previewTitle.value='确认修改服务配置';}
  else{
   for(const server of servers)await api.mcpSaveServer(server);
   editorOpen.value=false;await refresh(true);toast('已保存 '+servers.length+' 个 MCP 服务','success');
   if(assign&&servers.length===1){const e=entries.value.find(e=>e.library&&e.server.name===servers[0].name);if(e){openAssign(e);selected.value=[...agentIds];await prepareAssignments(true,autoCheck);}}
   else if(servers.length>1)tab.value='mine';
  }
 }catch(e){editorError.value=String(e);}finally{busy.value=false;}
}
async function continueInstallation(task:McpInstallation){
 if(installationWorking(task)||busy.value||hasOpenDialog.value)return;
 await refresh(true);
 if(disposed)return;
 try{
  if(task.state==='failed'||task.state==='cancelled'){
   openEditor(task.draft.servers[0],task.draft.direct,task.draft.existing);
   editorBatch.value=task.draft.servers.length>1?task.draft.servers:undefined;
   editorAgents.value=[...task.draft.agents];editorError.value=task.error;
  }else if(task.draft.direct){
   const i=task.draft.direct;
   const preview=await api.mcpPreviewChange(i.source,i.server,'edit',task.draft.servers[0].config);
   pending.value=[{agent:i.source.agent_name,agentId:i.source.agent_id,preview}];previewTitle.value='确认修改服务配置';
   task.acknowledged=true;
  }else{
   const e=entries.value.find(e=>e.library&&same(e.server,task.draft.servers[0]));
   if(!e)throw new Error('服务库定义已变化，请重新检查后分配');
   openAssign(e);selected.value=[...task.draft.agents];await prepareAssignments(true,false);
   if(assignmentError.value)throw new Error(assignmentError.value);
   task.acknowledged=true;
  }
 }catch(e){toast(String(e),'error');}
}
const editorBatch=ref<McpServer[]>();
watch([()=>ui.mcpInstallationId,hasOpenDialog,busy],([id,dialog,working])=>{
 if(embedded.value||!id||dialog||working)return;
 const task=mcpInstallations.find(t=>t.id===id);
 ui.mcpInstallationId='';
 if(task)void continueInstallation(task);
},{immediate:true});
function openAssign(e:Entry){assignEntry.value=e;selected.value=(embedded.value?assignTargets.value:data.value.targets).filter(t=>enabledOn(e,t)).map(t=>t.agent_id);assignmentError.value='';}
function needsSync(e:Entry,t:McpTarget){return e.library&&t.managed.includes(e.server.name)&&userSources.value.some(s=>s.agent_id===t.agent_id&&s.kind==='user'&&s.servers.some(s=>s.name===e.server.name&&!same(s,e.server)));}
async function prepareAssignments(fromEditor=false,autoCheck=true,scope?:string[]){
 const e=assignEntry.value;if(!e)return;busy.value=true;assignmentError.value='';
 const plans:Pending[]=[];
 try{
  const saved=data.value.servers.find(s=>s.name===e.server.name);
  if(saved&&!same(saved,e.server))throw new Error('服务库中已有同名但不同配置的服务。请先另存为新名称，再分配。');
  const used=new Set<string>();
  for(const t of assignTargets.value){
   if(scope&&!scope.includes(t.agent_id))continue;
   const next=selected.value.includes(t.agent_id),current=enabledOn(e,t),i=instanceFor(e,t);
   if(next===current&&!(next&&needsSync(e,t)))continue;
   if(!canAssign(t))throw new Error(t.name+'：'+(t.blocked_reason||'请先绑定已适配的配置文件'));
   const path=i?.source.path||t.binding!.path;if(used.has(path))throw new Error('多个 Agent 共用 '+path+'，请分别应用以免重复修改');
   used.add(path);
   let preview:McpPreview;
   if(i&&(!next||paused(i)||disabled(i.server)))preview=await api.mcpPreviewChange(i.source,i.server,next?(disabled(i.server)&&!paused(i)?'activate':'resume'):'pause');
   else{
    if(!saved)throw new Error('服务库定义已失效，请重新扫描后再分配。');
    const names=t.managed.filter(n=>n!==e.server.name);if(next)names.push(e.server.name);
    preview=await api.mcpPreview(t.agent_id,names);
   }
   plans.push({agent:t.name,agentId:t.agent_id,preview,probe:autoCheck&&next?e.server:undefined});
  }
  if(!plans.length){if(fromEditor){assignEntry.value=undefined;if(tab.value!=='market')tab.value='mine';}else assignmentError.value='尚未改变分配。已有服务需要更新时，请选择对应 Agent 后编辑配置。';return;}
  assignEntry.value=undefined;pending.value=plans;previewTitle.value='确认分配与启用';
 }catch(err){assignmentError.value=String(err);}finally{busy.value=false;}
}
async function directChange(i:Instance,operation:string){
 busy.value=true;
 try{const preview=await api.mcpPreviewChange(i.source,i.server,operation);pending.value=[{agent:i.source.agent_name,agentId:i.source.agent_id,preview,probe:['resume','activate'].includes(operation)?{...i.server,config:{...i.server.config,disabled:false,enabled:true}}:undefined}];previewTitle.value=operation==='pause'?'暂停此 Agent 中的服务':operation==='resume'?'重新启用服务':operation==='activate'?'启用此 Agent 中的服务':'确认移除服务';}
 catch(e){toast(String(e),'error');}finally{busy.value=false;}
}
async function applyPlans(){
 busy.value=true;
 try{
  for(const p of pending.value){if(p.done)continue;try{await api.mcpApply(p.preview.ticket);p.done=true;p.error='';if(p.probe)autoDetect(p.probe);}catch(e){p.error=String(e);}}
  const failed=pending.value.filter(p=>!p.done);
  if(!failed.length){const detecting=pending.value.some(p=>p.probe);pending.value=[];inlinePlanEntryId.value='';toast(detecting?'配置已应用，连接状态见检测结果；目标 Agent 可能需要重新加载或授权':'配置已应用（未验证连接）；目标 Agent 可能需要重新加载','success');}
  await refresh();
 }finally{busy.value=false;if(!pending.value.length&&inlineOpener){await nextTick();restoreInlineFocus();}}
}
async function copyDefinition(i:Instance){const existing=data.value.servers.some(s=>s.name===i.server.name);openEditor({...i.server,name:existing?i.server.name+'-copy':i.server.name});}
async function removeLibrary(){if(!removeEntry.value)return;busy.value=true;try{await api.mcpRemoveServer(removeEntry.value.server.name);removeEntry.value=undefined;await refresh();toast('已从服务库移除','success');}catch(e){toast(String(e),'error');}finally{busy.value=false;}}
async function restore(){if(!restoreTarget.value)return;busy.value=true;try{toast(await api.mcpRestore(restoreTarget.value.agent_id),'success');restoreTarget.value=undefined;await refresh();}catch(e){toast(String(e),'error');}finally{busy.value=false;}}
let dialogOpener:HTMLElement|null=null;
const background=new Map<HTMLElement,boolean>();
function restoreBackground(){for(const [element,inert] of background)element.inert=inert;background.clear();}
function activeDialog(){return [...document.querySelectorAll<HTMLElement>('.mcp-overlay [role="dialog"], .mcp-editor-overlay [role="dialog"]')].filter(el=>el.getClientRects().length).pop();}
watch(dialogKey,async (key,previous)=>{
 if(embedded.value)return;
 if(key&&!previous)dialogOpener=document.activeElement as HTMLElement|null;
 await nextTick();
 if(key&&dialogKey.value){
  for(const element of document.querySelectorAll<HTMLElement>('.layout > .sidebar, .layout > .main')){if(!background.has(element))background.set(element,element.inert);element.inert=true;}
  activeDialog()?.querySelector<HTMLElement>('[autofocus]:not(:disabled), button:not(:disabled), input:not(:disabled)')?.focus();
 }else if(!dialogKey.value){restoreBackground();if(dialogOpener?.isConnected&&!dialogOpener.closest('[inert]'))dialogOpener.focus();else document.querySelector<HTMLElement>('.mcp-workspace .heading-actions button, .mcp-workspace .market-back')?.focus();dialogOpener=null;}
});
function handleDialogKey(event:KeyboardEvent){
 if(inlinePlanEntryId.value&&event.key==='Escape'&&!document.querySelector('.check-dialog')){event.preventDefault();event.stopImmediatePropagation();void closeInlinePlan();return;}
 if(!dialogKey.value||document.querySelector('.check-dialog'))return;
 const layer=activeDialog();if(!layer)return;
 if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();if(!busy.value){editorOpen.value=false;assignEntry.value=undefined;pending.value=[];removeEntry.value=undefined;restoreTarget.value=undefined;}return;}
 if(embedded.value||event.key!=='Tab')return;
 const items=[...layer.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]')].filter(el=>el.getClientRects().length);
 const first=items[0],last=items[items.length-1];if(!first||!last)return;
 if(event.shiftKey&&(document.activeElement===first||!layer.contains(document.activeElement))){event.preventDefault();last.focus();}
 else if(!event.shiftKey&&(document.activeElement===last||!layer.contains(document.activeElement))){event.preventDefault();first.focus();}
}
watch(()=>props.embeddedAgentId,id=>{if(!id)return;agentId.value=id;search.value='';embeddedFilter.value='all';});
watch([search,filter,tab],()=>{if(inlinePlanEntryId.value&&!busy.value)void closeInlinePlan();});
onMounted(()=>{void refresh();document.addEventListener('keydown',handleDialogKey,true);});
onUnmounted(()=>{disposed=true;document.removeEventListener('keydown',handleDialogKey,true);restoreBackground();});
// 外部编辑后更新清单；编辑、差异确认期间保留用户正在审阅的状态。
watch(()=>store.revision,()=>{if(!busy.value&&!editorOpen.value&&!assignEntry.value&&!pending.value.length&&!removeEntry.value&&!restoreTarget.value)void refresh(true);});
</script>

<template>
<section class="mcp-workspace" :class="{'is-embedded':embedded}" :data-agent-id="embedded?embeddedAgentId:undefined">
 <header v-if="!embedded" class="page-head">
  <div><h1>MCP 服务 <span class="page-count">{{entries.length}}</span></h1></div>
  <div v-if="tab!=='market'" class="heading-actions"><button class="btn scan-btn" :disabled="busy||refreshing" title="刷新 MCP 配置" aria-label="重新扫描" @click="refresh()"><span :class="{spinning:refreshing}">↻</span></button><button v-if="entries.length" class="btn" :disabled="busy" @click="checkAll()">{{tab==='agents'?'检测此 Agent':'检测全部'}}</button><button class="btn market-entry" :disabled="busy" @click="openMarket()"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 8h14v9H3zM2 8l2-5h12l2 5M7 17v-5h6v5M2 8c0 2 4 2 4 0 0 2 4 2 4 0 0 2 4 2 4 0 0 2 4 2 4 0"/></svg>MCP 市场</button><button class="btn primary" :disabled="busy||!!pending.length" title="手动配置或导入 JSON" @click="openEditor()">＋ 添加 MCP</button></div>
  <button v-else class="btn market-back" type="button" @click="closeMarket()">← 返回服务清单</button>
 </header>
 <div v-if="!embedded&&tab!=='market'" class="list-toolbar">
  <div class="search-field"><span>⌕</span><input v-model="search" :disabled="busy" placeholder="搜索服务或 Agent…" aria-label="搜索我的 MCP"/></div>
  <select v-model="filter" class="state-filter" aria-label="按状态筛选 MCP" :disabled="busy"><option value="all">全部状态</option><option value="active">已启用</option><option v-if="tab==='mine'" value="saved">未分配</option><option value="paused">已暂停</option></select>
  <select v-model="selectedAgentId" class="mcp-agent-filter" aria-label="按 Agent 筛选 MCP" :disabled="busy"><option value="">全部 Agent</option><option v-for="t in targets" :key="t.agent_id" :value="t.agent_id">{{t.name}}</option></select>
 </div>
 <p v-if="refreshing" class="refresh-status" role="status">正在刷新 MCP 配置… 可继续操作</p>
 <div v-if="error" class="workspace-error" role="alert">{{error}} <button @click="refresh()">重试</button></div>

 <template v-if="embedded">
  <div class="embedded-toolbar">
   <div class="search-field"><span>⌕</span><input v-model="search" placeholder="搜索 MCP 服务…" aria-label="搜索当前 Agent 的 MCP"/></div>
   <button class="btn compact" :disabled="busy||refreshing" @click="refresh()">刷新</button>
   <button class="btn compact" :disabled="busy||!target||!canAssign(target)" @click="openEditor()">＋ 添加服务</button>
  </div>
  <div class="embedded-filters" aria-label="当前 Agent 的 MCP 筛选">
   <button v-for="item in [{id:'all',name:'全部'},{id:'configured',name:'已配置'},{id:'library',name:'服务库'}]" :key="item.id" type="button" :class="{active:embeddedFilter===item.id}" :aria-pressed="embeddedFilter===item.id" @click="embeddedFilter=item.id">{{item.name}}</button>
   <span>选择变更后预览确认</span>
  </div>
  <p v-if="refreshing&&!data.targets.length" class="embedded-hint" role="status">正在读取 MCP 配置…</p>
  <template v-if="target">
   <p v-if="!canAssign(target)" class="workspace-error" :class="{ 'guide-note': target.app_managed }" role="status">{{targetNotice(target)}}</p>
   <div v-for="s in sourceErrors.filter(s=>s.agent_id===agentId)" :key="s.id" class="workspace-error" role="alert">{{s.error}} · {{s.path}}</div>
   <section v-if="embeddedFilter!=='library'" class="embedded-section">
    <div class="embedded-section-head"><h3>已配置服务 <span>{{toolInstances.length}}</span></h3><button v-if="target.can_restore" class="text-action" :disabled="busy||!target.writable" @click="restoreTarget=target">恢复上次修改</button></div>
    <article v-for="i in embeddedInstances" :key="i.source.id+':'+i.server.name" class="embedded-service" :data-mcp-name="i.server.name">
     <McpIcon :name="i.server.name" :config="i.server.config"/><div class="embedded-service-info"><h4>{{i.server.name}} <span class="transport-tag">{{transport(i.server)}}</span></h4><p :title="i.source.path">{{paused(i)?'已暂停 · 定义已保留':disabled(i.server)?'原配置已禁用':summary(i.server)}}</p><McpCheckStatus :server="i.server" :disabled="paused(i)||disabled(i.server)" presentation="status"/></div>
     <div class="embedded-service-actions"><McpCheckStatus :server="i.server" :disabled="busy||hosted(i.server)||paused(i)||disabled(i.server)" presentation="action"/><button class="text-action" :disabled="busy||!target.writable" @click="openEditor(i.server,i)">编辑</button><input class="toggle-input" type="checkbox" role="switch" :checked="!paused(i)&&!disabled(i.server)" :aria-label="(paused(i)||disabled(i.server)?'启用 ':'暂停 ')+i.server.name" :disabled="busy||!target.writable" @change="previewInstanceChange(i,$event)"/><button class="text-action danger" :disabled="busy||!target.writable" @click="directChange(i,'remove')">移除</button></div>
    </article>
    <p v-if="!embeddedInstances.length" class="embedded-empty">{{search?'没有匹配的已配置服务。':'尚未配置服务，可从下方服务库选择或添加自己的服务。'}}</p>
   </section>
   <section v-if="embeddedFilter!=='configured'" class="embedded-section">
    <div class="embedded-section-head"><h3>从服务库分配 <span>{{embeddedLibrary.length}}</span></h3></div>
    <article v-for="e in embeddedLibrary" :key="e.id" class="embedded-service embedded-library-row" :data-mcp-name="e.server.name">
     <McpIcon :name="e.server.name" :config="e.server.config"/><div class="embedded-service-info"><h4>{{e.server.name}} <span class="transport-tag">{{transport(e.server)}}</span></h4><p>{{summary(e.server)}}</p><p v-if="assignmentBlocked(e,target)" class="embedded-blocked">{{assignmentBlocked(e,target)}}</p></div>
     <input class="toggle-input embedded-assign" type="checkbox" role="switch" :checked="false" :disabled="busy||!!assignmentBlocked(e,target)" :title="assignmentBlocked(e,target)||'预览向 '+target.name+' 分配此服务'" :aria-label="'分配 MCP '+e.server.name+' 到 '+target.name" @change="previewNewAssignment(e,target,$event)"/>
    </article>
    <p v-if="!embeddedLibrary.length" class="embedded-empty">{{search?'没有匹配的服务库定义。':data.servers.length?'服务库中的服务均已配置。':'服务库还没有定义，点击「添加服务」保存并分配。'}}</p>
   </section>
   <p class="embedded-hint">{{target.reload_notice||'配置变更后，目标 Agent 可能需要重新加载或授权。'}} 启用表示配置已保存，运行状态需在原工具确认。</p>
  </template>
  <p v-else-if="!refreshing&&!error" class="embedded-empty">未找到该 Agent 的 MCP 配置目标，请在本机工具中确认配置管理已开启。</p>
 </template>

 <template v-if="!embedded&&tab==='mine'">
  <details v-if="sourceErrors.length" class="info-card" :open="sourceErrorsOpen" @toggle="sourceErrorsOpen=($event.currentTarget as HTMLDetailsElement).open"><summary><ChevronIcon :expanded="sourceErrorsOpen"/>{{sourceErrors.length}} 个用户配置读取失败 · 查看详情</summary><p v-for="s in sourceErrors" :key="s.id">{{s.agent_name}} · {{s.path}}<br/>{{s.error}}</p><button class="text-action" @click="openAgentSettings()">前往 Agents → 本机工具 →</button></details>
  <div v-if="entries.length" class="services-table">
   <div class="table-labels"><span>服务 / 连接方式</span><span title="点击 Agent 图标切换分配，确认变更后保存">分配到 Agent · 点击图标切换</span><span>管理</span></div>
   <article v-for="e in visibleEntries" :key="e.id" class="service-row" :data-mcp-name="e.server.name">
    <div class="service-identity"><McpIcon :name="e.server.name" :config="e.server.config"/><div><h3>{{e.server.name}} <span class="transport-tag">{{transport(e.server)}}</span><span class="origin-label">{{e.library?'服务库':'用户配置'}}</span></h3><div class="service-meta"><span class="service-summary" :title="summary(e.server)">{{summary(e.server)}}</span><McpCheckStatus :server="e.server" :disabled="disabled(e.server)||(!e.library&&e.instances.every(i=>paused(i)))" presentation="status"/></div></div></div>
    <div class="service-allocation">
     <div class="allocation-icons" role="group" :aria-label="'为 '+e.server.name+' 分配 Agent'">
      <label v-for="t in assignTargets" :key="t.agent_id" class="allocation-agent" :class="{on:enabledOn(e,t),blocked:!!assignmentBlocked(e,t)}" :title="assignmentTitle(e,t)">
       <input type="checkbox" role="switch" :checked="enabledOn(e,t)" :aria-label="t.name+' · '+e.server.name" :disabled="busy||!!pending.length||!!assignmentBlocked(e,t)" @change="previewToggle(e,t,$event)"/>
       <AgentIcon :id="t.agent_id" :name="t.name" :size="19"/>
      </label>
     </div>
     <div class="allocation-meta"><span>{{allocationLabel(e)}}</span><div v-if="assignTargets.some(t=>!assignmentBlocked(e,t))" class="allocation-bulk" title="作用于全部已启用、支持此服务且无同名冲突的 Agent"><button type="button" :disabled="busy||!!pending.length" :aria-label="'全选 '+e.server.name+' 的 Agent'" @click="quickAssignments(e,'all')">全选</button><button type="button" :disabled="busy||!!pending.length" :aria-label="'全不选 '+e.server.name+' 的 Agent'" @click="quickAssignments(e,'none')">全不选</button><button type="button" :disabled="busy||!!pending.length" :aria-label="'反选 '+e.server.name+' 的 Agent'" @click="quickAssignments(e,'invert')">反选</button></div></div>
    </div>
    <div class="service-actions"><McpCheckStatus :server="e.server" :disabled="busy||!!pending.length||hosted(e.server)||disabled(e.server)||(!e.library&&e.instances.every(i=>paused(i)))" presentation="action"/><button class="text-action" :disabled="busy||!!pending.length" @click="e.library?openEditor(e.server,undefined,true):openEditor(e.server,e.instances[0])">编辑</button><button v-if="e.library" class="text-action danger" :disabled="busy||!!pending.length" @click="removeEntry=e">移除</button></div>
    <section v-if="inlinePlanEntryId===e.id&&pending.length" class="inline-preview" aria-label="MCP 分配变更预览" @keydown.esc.stop.prevent="closeInlinePlan()">
     <div class="inline-preview-plans"><div v-for="p in pending" :key="p.preview.ticket" class="inline-plan"><span><AgentIcon v-if="p.agentId" :id="p.agentId" :name="p.agent" :size="16"/><b>{{p.agent}}</b><small v-if="p.done" class="success-text">已应用</small><span v-for="a in p.preview.actions" :key="a.name" class="inline-plan-action">{{actionNames[a.kind]||a.kind}} {{a.name}}</span></span><code :title="p.preview.path">{{p.preview.path}}</code><p v-if="p.error" role="alert" class="inline-plan-error">{{p.error}}</p></div></div>
     <div class="inline-preview-actions"><span>确认后保存，修改前自动备份</span><button type="button" class="btn compact" :disabled="busy" @click="closeInlinePlan()">{{pending.some(p=>p.error)?'关闭':'取消'}}</button><button type="button" class="btn primary compact inline-confirm" :disabled="busy||pending.some(p=>p.error)" @click="applyPlans()">{{busy?'保存中…':'确认应用变更'}}</button></div>
    </section>
   </article>
   <div v-if="!visibleEntries.length" class="empty-state small"><h3>没有符合条件的服务</h3><p>试试其他关键词或筛选条件。</p></div>
  </div>
  <div v-else-if="!refreshing" class="empty-state"><div class="empty-plug">⌘</div><h2>还没有 MCP 服务</h2><p>从「MCP 市场」查找服务，或点击「添加 MCP」填写已有配置。</p><button v-if="!targets.length" class="text-action" @click="openAgentSettings()">先允许管理 Agent →</button></div>
  <div v-if="entries.length" class="subtle-note"><span>ⓘ</span> 已配置表示定义已写入；连接状态以检测结果为准。分配变更经预览确认后保存，目标 Agent 可能需要重载或授权。</div>
 </template>

 <div v-if="!embedded&&tab==='agents'" class="agent-workspace">
  <div v-if="target" class="agent-panel">
   <div class="agent-context"><span class="target-agent"><AgentIcon :id="target.agent_id" :name="target.name" :size="22"/><b>{{target.name}}</b></span><code :title="mcpPath(target)">{{ mcpPath(target) }}</code><button class="text-action" @click="openAgentSettings(target.agent_id)">管理配置位置</button><button v-if="target.can_restore" class="text-action" :disabled="busy||!target.writable" @click="restoreTarget=target">恢复上次修改</button><button class="btn compact" :disabled="busy" @click="openSkillAllocation(target.agent_id,'mcp')">分配服务</button></div>
    <p v-if="!canAssign(target)" class="workspace-error" :class="{ 'guide-note': target.app_managed }" role="status">{{targetNotice(target)}}</p>
   <div v-for="s in sourceErrors.filter(s=>s.agent_id===agentId)" :key="s.id" class="workspace-error" role="alert">{{s.error}} · {{s.path}}</div>
   <article v-for="i in visibleToolInstances" :key="i.source.id+':'+i.server.name" class="agent-service">
    <div class="service-identity"><McpIcon :name="i.server.name" :config="i.server.config"/><div><h3>{{i.server.name}} <span class="transport-tag">{{transport(i.server)}}</span></h3><p>{{paused(i)?'已暂停 · 定义已保留':disabled(i.server)?'原配置已禁用':summary(i.server)}}</p><McpCheckStatus :server="i.server" :disabled="paused(i)||disabled(i.server)" presentation="status"/></div></div>
    <div class="agent-service-actions"><McpCheckStatus :server="i.server" :disabled="busy||hosted(i.server)||paused(i)||disabled(i.server)" presentation="action"/><button class="text-action" :disabled="busy||!target.writable" @click="openEditor(i.server,i)">编辑</button><button class="text-action" :disabled="busy||hosted(i.server)" @click="copyDefinition(i)">另存到服务库</button><input class="toggle-input" type="checkbox" role="switch" :checked="!paused(i)&&!disabled(i.server)" :aria-label="(paused(i)||disabled(i.server)?'启用 ':'暂停 ')+i.server.name" :disabled="busy||!target.writable" @change="previewInstanceChange(i,$event)"/><button class="text-action danger" :disabled="busy||!target.writable" @click="directChange(i,'remove')">移除</button></div>
   </article>
   <div v-if="!visibleToolInstances.length" class="empty-state small"><h3>{{toolInstances.length?'没有符合条件的服务':'这个 Agent 还没有用户 MCP'}}</h3><p>{{toolInstances.length?'试试其他关键词或状态。':'使用上方「分配服务」从服务库选择，或添加自己的配置。'}}</p></div>
   <section v-if="filter==='all'" class="agent-library-section">
    <div class="embedded-section-head"><h3>从服务库分配 <span>{{embeddedLibrary.length}}</span></h3><span class="library-note">先预览，再确认配置</span></div>
    <article v-for="e in embeddedLibrary" :key="e.id" class="agent-service library-service" :data-mcp-name="e.server.name">
     <McpIcon :name="e.server.name" :config="e.server.config"/>
     <div class="library-service-info"><h3>{{e.server.name}} <span class="transport-tag">{{transport(e.server)}}</span></h3><p>{{assignmentBlocked(e,target)||summary(e.server)}}</p></div>
     <button class="btn compact" :disabled="busy||!!assignmentBlocked(e,target)" :title="assignmentBlocked(e,target)||'预览分配到 '+target.name" :aria-label="'分配 MCP '+e.server.name+' 到 '+target.name" @click="quickAssignments(e,'all',target.agent_id)">分配</button>
    </article>
    <p v-if="!embeddedLibrary.length" class="embedded-empty">{{search?'没有匹配的服务库定义。':data.servers.length?'服务库中的服务均已配置。':'服务库还是空的，可从 MCP 市场添加，或手动填写配置。'}}</p>
   </section>
   <div class="subtle-note">{{target.reload_notice||'授权、信任与运行状态请在原工具中确认。'}} 修改和开关变更均先预览，再确认保存。</div>
  </div><div v-else class="empty-state"><h3>尚无可管理的 Agent</h3><p>在「Agents → 本机工具」中允许管理后，即可筛选对应配置。</p><button class="text-action" @click="openAgentSettings()">管理本机工具 →</button></div>
 </div>

 <McpMarket v-if="!embedded&&tab==='market'" :servers="data.servers" @configure="addFromMarket"/>

 <Teleport to="body">
 <McpEditor v-if="editorOpen" :key="(editInstance?.source.id||'library')+':'+(editServer?.name||'new')" :server="editServer" :initial-servers="editorBatch" :direct="!!editInstance" :lock-name="editorExisting" :targets="embedded?assignTargets:targets" :initial-agents="editorAgents" :busy="busy" :error="editorError" @close="editorOpen=false" @remove="removeFromEditor" @save="saveEditor"/>
 <div v-if="pending.length&&!inlinePlanEntryId" class="mcp-overlay assignment-overlay" @click.self="!busy&&(pending=[])"><section class="workspace-dialog assignment-dialog preview-dialog" role="dialog" aria-modal="true" aria-labelledby="preview-title"><header><div><span class="eyebrow">确认配置变更</span><h2 id="preview-title">{{previewTitle}}</h2><p>确认后写入对应配置。其他服务保持原样，修改前自动备份。</p></div><button class="icon-close" :disabled="busy" aria-label="关闭预览" @click="pending=[]">×</button></header><div class="dialog-body"><section v-for="p in pending" :key="p.preview.ticket" class="preview-agent"><h3><AgentIcon v-if="p.agentId" :id="p.agentId" :name="p.agent" :size="22"/>{{p.agent}} <span v-if="p.done" class="success-text">已应用</span></h3><code>{{p.preview.path}}</code><div v-for="a in p.preview.actions" :key="a.name" class="preview-action"><span :class="a.kind">{{actionNames[a.kind]||a.kind}}</span><b>{{a.name}}</b></div><p v-if="p.error" class="workspace-error">{{p.error}}</p></section><p v-if="pending.some(p=>p.error)" class="info-card">部分操作未应用。已成功的配置会保留，请关闭预览、重新扫描后处理其余服务。</p></div><footer><span>仅修改上方列出的配置</span><button class="btn" :disabled="busy" @click="pending=[]">{{pending.some(p=>p.error)?'关闭':'取消'}}</button><button class="btn primary" :disabled="busy||pending.some(p=>p.error)" @click="applyPlans()">确认应用变更</button></footer></section></div>
 <div v-if="removeEntry||restoreTarget" class="mcp-overlay"><section class="workspace-dialog compact-dialog" role="dialog" aria-modal="true"><header><div><h2>{{restoreTarget?'恢复上次修改':'移除服务库定义'}}</h2><p>{{restoreTarget?'恢复 '+restoreTarget.name+' 上次修改前的完整配置。文件有外部变化时会停止。':'从服务库移除 '+removeEntry?.server.name+'。已有分配需先暂停，原 Agent 的外部配置不会被删除。'}}</p></div></header><footer><button class="btn" :disabled="busy" @click="removeEntry=undefined;restoreTarget=undefined">取消</button><button class="btn primary" :disabled="busy" @click="restoreTarget?restore():removeLibrary()">确认</button></footer></section></div>
 </Teleport>
</section>
</template>

<style scoped>
.refresh-status { margin: 8px 0; font-size: 11px; color: var(--muted); }
.mcp-workspace { width: 100%; min-width: 0; padding: 0 0 35px; }
.page-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.eyebrow { font-size: 10px; font-weight: 600; letter-spacing: 2px; color: var(--accent); opacity: 0.9; }
h1 { font-size: 26px; font-weight: 700; letter-spacing: -0.4px; margin: 0; line-height: 1.2; }
.page-count { display: inline-block; margin-left: 4px; padding: 3px 6px; border: 1px solid var(--border); border-radius: 5px; color: var(--faint); font: 10.5px Consolas, monospace; vertical-align: middle; }
.heading-actions { display: flex; align-items: center; gap: 8px; }
.scan-btn > span { font-size: 16px; display: inline-block; }
.spinning { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }

.list-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 14px; }
.list-toolbar .search-field { flex: 1; width: auto; min-width: 140px; }
.list-toolbar .state-filter { width: 124px; }
.list-toolbar .mcp-agent-filter { width: 190px; min-width: 0; }

.search-field { display: flex; gap: 8px; align-items: center; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--input-bg); padding: 0 11px; width: 260px; transition: border-color 0.16s, box-shadow 0.16s; }
.search-field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-ring); background: var(--panel-hover); }
.search-field > span { color: var(--faint); font-size: 18px; }
.search-field input { min-width: 0; width: 100%; background: none; border: 0; padding: 8px 0; color: var(--text); outline: none; font-size: 12px; }

.services-table {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--panel);
  box-shadow: var(--shadow-sm), var(--glass-highlight);
}
.table-labels, .service-row { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(230px, .85fr) 144px; gap: 18px; align-items: center; }
.table-labels { padding: 9px 14px; color: var(--faint); font-size: 10.5px; font-weight: 500; background: var(--bg-soft); border-bottom: 1px solid var(--border-soft); }
.table-labels > span:last-child { text-align: right; }
.service-row { padding: 10px 14px; border-bottom: 1px solid var(--border-soft); transition: background-color 0.15s; }
.service-row:last-child { border-bottom: 0; }
.service-row:hover { background: var(--bg-soft); }
.service-identity { display: flex; gap: 10px; align-items: center; min-width: 0; }
.service-identity > div { min-width: 0; }
.service-identity h3 { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12px; font-weight: 600; margin: 0 0 4px; overflow-wrap: anywhere; }
.service-identity p { font-size: 11px; line-height: 1.6; color: var(--faint); margin: 0; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.transport-tag { font: 9.5px Consolas, monospace; padding: 2px 6px; border: 1px solid var(--border); background: var(--panel-2); border-radius: 999px; color: var(--muted); white-space: nowrap; }
.origin-label { font-size: 9px; font-weight: 400; color: var(--faint); }
.service-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; min-width: 0; }
.service-summary { color: var(--faint); font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
.service-meta :deep(.mcp-check) { margin-top: 0; font-size: 9.5px; }
.service-meta :deep(.check-message) { max-width: 200px; }
.service-actions { display: flex; flex-wrap: wrap; gap: 12px; justify-content: flex-end; align-items: center; }
.service-allocation { display: grid; gap: 5px; min-width: 0; color: var(--muted); font-size: 10px; }
.allocation-icons { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.allocation-agent { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 27px; height: 27px; border: 1px solid var(--border-soft); border-radius: 7px; background: var(--bg-soft); cursor: pointer; transition: border-color .15s, background-color .15s; }
.allocation-agent input { position: absolute; inset: 0; appearance: none; -webkit-appearance: none; z-index: 1; width: 100%; height: 100%; margin: 0; border: 0; border-radius: inherit; background: transparent; cursor: inherit; }
.allocation-agent :deep(.agent-icon) { opacity: .38; filter: grayscale(1); transition: opacity .15s, filter .15s; }
.allocation-agent.on { border-color: color-mix(in srgb, var(--accent) 38%, var(--border)); background: var(--accent-soft); }
.allocation-agent.on :deep(.agent-icon), .allocation-agent:hover:not(.blocked) :deep(.agent-icon) { opacity: 1; filter: none; }
.allocation-agent:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.allocation-agent input:focus-visible { outline: 0; }
.allocation-agent.blocked { cursor: not-allowed; opacity: .65; }
.allocation-agent:has(input:disabled):not(.blocked) { cursor: wait; }
.allocation-agent input:disabled { opacity: 1; }
.allocation-meta { display: flex; align-items: center; gap: 12px; color: var(--faint); font-size: 9.5px; }
.allocation-bulk { display: flex; align-items: center; gap: 9px; }
.allocation-bulk button { border: 0; padding: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; }
.allocation-bulk button:hover:not(:disabled) { color: var(--accent); }
.inline-preview { grid-column: 1 / -1; min-width: 0; padding: 12px; border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--border)); border-radius: 8px; background: var(--accent-soft); }
.inline-preview-plans { display: grid; gap: 10px; }
.inline-plan > span { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 11px; }
.inline-plan b { font-weight: 600; }
.inline-plan-action { color: var(--muted); }
.inline-plan > code { display: block; font: 10px/1.7 Consolas, 'Microsoft YaHei', sans-serif; color: var(--muted); margin: 4px 0 0 23px; overflow-wrap: anywhere; }
.inline-plan-error { margin: 6px 0 0; color: var(--red); font-size: 11px; overflow-wrap: anywhere; }
.inline-preview-actions { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.inline-preview-actions > span { margin-right: auto; color: var(--muted); font-size: 10px; }
.btn.compact { font-size: 11px; padding: 6px 11px; white-space: nowrap; }
.text-action { font-size: 11px; border: 0; padding: 0; background: none; color: var(--muted); cursor: pointer; white-space: nowrap; transition: color 0.15s; }
.text-action:hover { color: var(--accent); }
.text-action.danger:hover { color: var(--red); }
.subtle-note { display: flex; gap: 8px; font-size: 11px; line-height: 1.8; color: var(--faint); padding: 16px 2px; }
.empty-state { border: 1px dashed var(--border); border-radius: var(--radius); background: var(--panel); box-shadow: var(--glass-highlight); min-height: 220px; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; padding: 24px; }
.empty-state h2 { font-size: 17px; margin: 12px 0 8px; font-weight: 600; }
.empty-state h3 { font-size: 14px; margin: 0 0 9px; }
.empty-state p { color: var(--muted); font-size: 12.5px; line-height: 1.8; margin: 0 0 21px; }
.empty-plug { font-size: 24px; border: 1px solid var(--border); border-radius: 8px; background: var(--accent-soft); width: 40px; height: 40px; display: grid; place-items: center; color: var(--accent); }
.empty-state.small { min-height: 180px; border: 0; background: transparent; box-shadow: none; padding: 30px 20px; }

.agent-workspace {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel);
  overflow: hidden;
}
.agent-panel { min-width: 0; }
.agent-context { display: flex; align-items: center; gap: 13px; padding: 11px 14px; border-bottom: 1px solid var(--border-soft); background: var(--bg-soft); }
.agent-context > code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 10.5px Consolas, monospace; color: var(--faint); }
.agent-context > button { flex-shrink: 0; }
.agent-panel > .subtle-note { padding: 12px 14px; }
.agent-panel > .workspace-error { margin: 12px 14px; }
.permission-card, .info-card { font-size: 11.5px; color: var(--muted); line-height: 1.8; padding: 12px 15px; border: 1px solid var(--border-soft); background: var(--bg-soft); border-radius: var(--radius-sm); margin: 14px 0; }
.permission-card { display: flex; justify-content: space-between; align-items: center; gap: 13px; background: var(--accent-soft); }
.agent-service { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 14px; border-bottom: 1px solid var(--border-soft); }
.agent-service-actions { display: flex; gap: 10px; align-items: center; flex-shrink: 0; }
button:disabled { opacity: 0.45; cursor: not-allowed; }
select { border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--input-bg); color: var(--text); font-size: 11.5px; padding: 8px 12px; }

.mcp-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(15, 23, 42, 0.28);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.workspace-dialog {
  width: 660px;
  max-width: 100%;
  max-height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--modal-bg);
  border: 1px solid var(--glass-rim);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-modal), var(--glass-highlight);
  overflow: hidden;
}
.workspace-dialog > header { display: flex; justify-content: space-between; align-items: flex-start; gap: 15px; padding: 22px 26px 18px; }
.workspace-dialog h2 { font-size: 20px; margin: 6px 0 8px; font-weight: 650; overflow-wrap: anywhere; }
.workspace-dialog header p { font-size: 12px; line-height: 1.75; color: var(--muted); margin: 0; }
.icon-close { border: 0; background: none; font-size: 24px; color: var(--muted); cursor: pointer; }
.dialog-body { padding: 0 26px 20px; overflow: auto; }
.workspace-dialog > footer { border-top: 1px solid var(--border-soft); background: var(--bg-soft); padding: 16px 26px; display: flex; justify-content: flex-end; align-items: center; gap: 9px; }
.workspace-dialog > footer > span { margin-right: auto; font-size: 10.5px; color: var(--faint); }
.preview-agent { padding: 16px 0; border-top: 1px solid var(--border-soft); }
.preview-agent h3 { display: flex; align-items: center; gap: 8px; font-size: 13px; margin: 0 0 8px; }
.preview-agent > code { display: block; font: 10px/1.7 Consolas, monospace; color: var(--faint); overflow-wrap: anywhere; margin-bottom: 10px; }
.preview-action { display: flex; gap: 12px; align-items: center; padding: 8px 0; font-size: 11.5px; }
.preview-action > span { border-radius: 999px; font-size: 10px; background: var(--bg-soft); padding: 3px 9px; color: var(--muted); }
.preview-action .add, .preview-action .resume { color: var(--green); background: var(--green-soft); }
.preview-action .pause, .preview-action .remove { color: var(--amber); background: var(--amber-soft); }
.preview-action b { font-weight: 550; overflow-wrap: anywhere; }
.success-text { color: var(--green); font-size: 11px; font-weight: 500; margin-left: 8px; }
.workspace-error { background: var(--red-soft); border: 1px solid color-mix(in srgb, var(--red) 28%, transparent); color: var(--red); font-size: 11.5px; line-height: 1.8; padding: 12px 14px; border-radius: var(--radius-sm); margin: 12px 0; }
.workspace-error button { border: 0; background: none; color: var(--red); cursor: pointer; text-decoration: underline; }
.workspace-error.guide-note { background: var(--accent-soft); border-color: var(--border); color: var(--muted); }
.compact-dialog { width: 500px; }
.mcp-workspace.is-embedded { max-width: none; margin: 0; padding: 0; }
.embedded-toolbar { display: flex; align-items: center; gap: 8px; }
.embedded-toolbar .search-field { flex: 1; width: auto; min-width: 0; }
.embedded-toolbar .btn { flex-shrink: 0; }
.embedded-filters { display: flex; align-items: center; gap: 5px; padding: 12px 0 16px; }
.embedded-filters button { border: 0; border-radius: 5px; padding: 4px 10px; background: none; color: var(--muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.embedded-filters button.active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.embedded-filters > span { margin-left: auto; color: var(--faint); font-size: 10.5px; }
.embedded-section + .embedded-section { margin-top: 20px; }
.embedded-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-bottom: 9px; border-bottom: 1px solid var(--border); }
.embedded-section-head h3 { margin: 0; font-size: 12px; font-weight: 600; }
.embedded-section-head h3 span { margin-left: 5px; color: var(--faint); font-size: 10.5px; font-weight: 400; font-variant-numeric: tabular-nums; }
.embedded-service { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--border-soft); }
.embedded-service-info { flex: 1; min-width: 0; }
.embedded-service-info h4 { display: flex; align-items: baseline; gap: 7px; margin: 0 0 4px; font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
.embedded-service-info p { margin: 0; font-size: 11px; line-height: 1.6; color: var(--muted); overflow-wrap: anywhere; }
.embedded-service-info .embedded-blocked { margin-top: 4px; color: var(--amber); font-size: 10.5px; }
.embedded-service-info :deep(.mcp-check) { margin-top: 5px; font-size: 10px; }
.embedded-service-actions { display: flex; align-items: center; flex-shrink: 0; gap: 12px; }
.embedded-assign { flex-shrink: 0; }
.embedded-empty { margin: 0; padding: 17px 0; color: var(--faint); font-size: 11.5px; line-height: 1.8; }
.embedded-hint { margin: 17px 0 0; color: var(--faint); font-size: 10.5px; line-height: 1.85; }
@media (max-width: 560px) { .embedded-toolbar { flex-wrap: wrap; } .embedded-toolbar .search-field { flex-basis: 100%; } .embedded-filters > span { display: none; } .embedded-service { flex-wrap: wrap; } .embedded-service-actions { margin-left: auto; } }
button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (max-width: 1150px) {
  .table-labels, .service-row { grid-template-columns: minmax(180px, 1fr) minmax(180px, .9fr) 130px; gap: 12px; }
}
@media (max-width: 950px) {
  .agent-service { flex-wrap: wrap; }
  .agent-service-actions { margin-left: 44px; }
}
@media (max-width: 680px) {
  .page-head { flex-wrap: wrap; }
  .list-toolbar { flex-wrap: wrap; }
  .list-toolbar .search-field { flex-basis: 100%; }
  .list-toolbar .mcp-agent-filter { flex: 1; }
  .table-labels, .service-row { grid-template-columns: minmax(0, 1fr) auto; }
  .table-labels > span:nth-child(2) { display: none; }
  .service-allocation { grid-column: 1; }
  .service-actions { grid-column: 2; grid-row: 1/3; }
  .agent-context { flex-wrap: wrap; }
  .agent-context > code { flex-basis: 100%; }
}

.market-entry { display: inline-flex; align-items: center; gap: 7px; }
.market-entry svg { width: 16px; height: 16px; }
.heading-actions { flex-wrap: wrap; justify-content: flex-end; }
.target-agent { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; font-size: 12px; }
.agent-library-section { margin: 18px 14px 0; }
.library-note { color: var(--faint); font-size: 10.5px; }
.library-service { padding-left: 0; padding-right: 0; }
.library-service-info { flex: 1; min-width: 0; }
.library-service-info h3 { font-size: 12.5px; font-weight: 600; display: flex; align-items: center; gap: 7px; margin: 0 0 5px; overflow-wrap: anywhere; }
.library-service-info p { margin: 0; font-size: 11px; color: var(--muted); line-height: 1.65; overflow-wrap: anywhere; }
.assignment-overlay { top: var(--titlebar-height); justify-content: flex-end; padding: 0; backdrop-filter: none; -webkit-backdrop-filter: none; }
.assignment-dialog { width: min(720px, 100%); height: 100%; max-height: 100%; min-width: 0; border-radius: 0; border: 0; border-left: 1px solid var(--border); background: var(--panel-solid); backdrop-filter: none; -webkit-backdrop-filter: none; box-shadow: -10px 0 35px rgba(15,23,42,.1); animation: mcp-slide-in .2s cubic-bezier(.2,.7,.2,1); }
.workspace-dialog > header, .workspace-dialog > footer { flex-shrink: 0; }
.dialog-body { flex: 1; min-height: 0; }
.assignment-dialog > header { border-bottom: 1px solid var(--border-soft); padding: 22px 24px; }
.assignment-dialog .dialog-body { padding: 0 24px 20px; }
.assignment-dialog > footer { padding: 15px 24px; flex-wrap: wrap; }
.assignment-dialog .eyebrow { color: var(--muted); letter-spacing: 0; font-weight: 500; font-size: 11px; }
.assignment-dialog h2 { font-size: 20px; }
.mcp-workspace details.info-card > summary { list-style: none; }
.mcp-workspace details.info-card > summary::before { display: none; }
@keyframes mcp-slide-in { from { transform: translateX(100%); opacity: .7; } to { transform: translateX(0); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .assignment-dialog { animation: none; } }
@media (max-width: 680px) { .service-actions { max-width: 160px; gap: 8px; } .agent-service-actions { flex-wrap: wrap; } }
@media (max-width: 450px) { .assignment-dialog > header { padding: 18px; } .assignment-dialog .dialog-body { padding-left: 18px; padding-right: 18px; } }
</style>
