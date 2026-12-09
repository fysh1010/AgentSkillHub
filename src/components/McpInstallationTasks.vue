<script setup lang="ts">
import {computed,onUnmounted,ref,watch} from 'vue';
import {mcpInstallations,installationWorking,cancelMcpInstallation,dismissMcpInstallation,openInstallation} from '../composables/useMcpInstallations';
import {mcpCheckKey,useMcpChecks} from '../composables/useMcpChecks';
const {checks}=useMcpChecks();
const now=ref(Date.now());const expanded=ref(true);
const working=computed(()=>mcpInstallations.filter(installationWorking));
let timer:ReturnType<typeof setInterval>|undefined;
watch(()=>working.value.length,count=>{if(timer)clearInterval(timer);if(count)timer=setInterval(()=>now.value=Date.now(),1000);},{immediate:true});
onUnmounted(()=>{if(timer)clearInterval(timer);});
const phaseNames:Record<string,string>={prepare:'检查配置与运行环境',connect:'启动服务',initialize:'准备依赖并等待握手',tools:'读取工具清单',complete:'验证完成'};
function status(task:typeof mcpInstallations[number]){
 if(task.state==='checking'){const current=checks[mcpCheckKey(task.draft.servers[task.current])];return current?.state==='queued'?'排队中':phaseNames[current?.phase||'initialize']||'下载依赖 / 验证连接';}
 return {saving:'正在保存配置',completed:'已安装，已保存到服务库',ready:'验证通过，等待预览确认',failed:'安装失败，编辑内容已保留',cancelled:'已取消，编辑内容已保留'}[task.state];
}
</script>
<template>
 <aside v-if="mcpInstallations.length" class="mcp-tasks" aria-label="MCP 后台安装任务">
  <header><button :aria-expanded="expanded" @click="expanded=!expanded">MCP 安装任务 <span>{{working.length?working.length+' 个进行中':mcpInstallations.length+' 项结果'}}</span></button><small v-if="working.length">可继续操作其他页面</small></header>
  <div v-if="expanded" class="task-list">
   <article v-for="task in mcpInstallations" :key="task.id" :data-installation-id="task.id" :class="task.state">
    <div class="task-title"><b>{{task.draft.servers.map(s=>s.name).join('、')}}</b><small v-if="installationWorking(task)">{{Math.max(0,Math.floor((now-task.started)/1000))}} 秒</small></div>
    <p role="status">{{status(task)}}<span v-if="task.draft.servers.length>1"> · {{task.current+1}} / {{task.draft.servers.length}}</span></p>
    <p v-if="task.error" class="task-error">{{task.error}}</p>
    <footer><button v-if="task.state==='checking'" @click="cancelMcpInstallation(task)">取消安装</button><template v-if="!installationWorking(task)"><button v-if="['failed','cancelled'].includes(task.state)" @click="openInstallation(task)">继续编辑</button><button v-else-if="!task.acknowledged&&(task.draft.direct||task.draft.agents.length)" @click="openInstallation(task)">{{task.draft.direct?'预览修改':'预览分配'}}</button><button @click="dismissMcpInstallation(task)">关闭任务</button></template></footer>
   </article>
  </div>
 </aside>
</template>
<style scoped>
.mcp-tasks{position:fixed;right:18px;bottom:18px;z-index:90;width:min(370px,calc(100vw - 36px));border:1px solid var(--border);border-radius:10px;background:var(--panel-solid);box-shadow:var(--shadow-lg);color:var(--text);font-size:12px}
header{padding:10px 12px;border-bottom:1px solid var(--border-soft)}header button{display:flex;align-items:center;justify-content:space-between;width:100%;font-weight:600}button{font:inherit;border:0;background:none;padding:0;color:var(--accent);cursor:pointer}header span,header small{font-size:10px;color:var(--muted)}header small{display:block;margin-top:5px}.task-list{max-height:320px;overflow:auto}article{padding:10px 12px;border-bottom:1px solid var(--border-soft)}.task-title{display:flex;align-items:center;gap:8px}.task-title b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}.task-title small{font-size:10px;color:var(--faint)}p{margin:6px 0;color:var(--muted);font-size:11px}p.task-error{white-space:pre-wrap;overflow-wrap:anywhere;max-height:96px;overflow:auto;color:var(--red)}.completed p,.ready p{color:var(--green)}footer{display:flex;justify-content:flex-end;gap:14px;margin-top:9px}
</style>
