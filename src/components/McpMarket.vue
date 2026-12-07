<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { mcpMarketSources, type McpServer, type McpMarketSource } from '../api/mcp';
import McpIcon from './McpIcon.vue';
import { ensureTranslate } from '../store';
import McpMarketSources from './McpMarketSources.vue';
import { openMarketLink } from '../api/tauri';
import { marketCategory } from '../utils/marketCategories';
import { useMarketScroll } from '../composables/useMarketScroll';
import MarketDescription from './MarketDescription.vue';
import MarketLoading from './MarketLoading.vue';
import { installedMarketServer, marketOrigin, marketServerName, needsLegacyMarketDetail } from '../utils/mcpMarketInstallation';

interface Input { name?: string; description?: string; value?: string; default?: string; isRequired?: boolean; isSecret?: boolean; type?: string; variables?: Record<string, Input>; isRepeated?: boolean }
interface Endpoint { type: string; url: string; headers?: Input[]; variables?: Record<string, Input> }
interface Package { registryType: string; identifier: string; version?: string; transport?: { type: string }; environmentVariables?: Input[]; packageArguments?: Input[]; runtimeArguments?: Input[]; registryBaseUrl?: string }
interface Listing { name: string; title?: string; description?: string; version?: string; remotes?: Endpoint[]; packages?: Package[]; icons?: {src:string}[]; repository?: {url?:string}; config?: Record<string,unknown>; detail_slug?: string; configurations?: McpServer[]; category?: string; stars?: number; downloads?: number; popularity?: number; popularity_label?: string; source_url?: string }
interface Page { servers: { server: Listing; _meta?: Record<string, { status?: string }> }[]; metadata?: { nextCursor?: string; totalCount?: number } }
const emit = defineEmits<{ configure: [server: McpServer] }>();
const props=defineProps<{servers:McpServer[]}>();
const query = ref(''); const items = ref<Listing[]>([]); const busy = ref(false); const error = ref('');
const moreError=ref(''); const totalCount=ref<number>(); const sentinel=ref<HTMLElement|null>(null);
const cursor = ref(''); const activeQuery = ref(''); const chosen = ref<Listing>(); const option = ref(0); const values = ref<Record<string,string>>({});
const formError = ref('');
watch(option, () => { values.value = {}; formError.value = ''; });
const detailBusy = ref('');let detailRequest=0;
const sources=ref<McpMarketSource[]>([]); const sourceId=ref('builtin:modelscope'); const manageSources=ref(false);
const category=ref('');const sortBy=ref('popular');
const functionCategory=(s:Listing)=>marketCategory(s.category,[],s.name+' '+(s.description||''));
const categories=computed(()=>[...new Set(items.value.map(functionCategory))].sort());
const visibleItems=computed(()=>{
  const rows=items.value.filter(s=>!category.value||functionCategory(s)===category.value);
  return sortBy.value==='name'?[...rows].sort((a,b)=>(a.title||a.name).localeCompare(b.title||b.name,'zh')):[...rows].sort((a,b)=>(b.popularity||b.downloads||0)-(a.popularity||a.downloads||0)||(b.stars||0)-(a.stars||0));
});
const source=computed(()=>sources.value.find(s=>s.id===sourceId.value));
const legacyDetails=ref<Record<string,McpServer[]>>({});
const installed=computed(()=>new Map(items.value.map(s=>[s.name,source.value?installedMarketServer(s,source.value,props.servers,legacyDetails.value[s.name]):undefined])));
function configureListing(s:Listing,server:McpServer){if(source.value)emit('configure',{...server,market_origin:marketOrigin(source.value,s)});}
// 旧版未记录来源：只后台读取可能对应本地旧名称的详情，最多两个并发，不阻塞目录。
let legacyRequest=0;
watch([items,()=>props.servers],async()=>{
  const id=++legacyRequest;const sourceIdNow=sourceId.value;
  const candidates=items.value.filter(s=>!installed.value.get(s.name)&&!legacyDetails.value[s.name]&&needsLegacyMarketDetail(s,props.servers));
  const worker=async()=>{while(id===legacyRequest&&candidates.length){const s=candidates.shift()!;try{const result=await invoke<{configurations:McpServer[]}>('mcp_market_detail',{sourceId:sourceIdNow,slug:s.detail_slug});if(id!==legacyRequest)return;legacyDetails.value={...legacyDetails.value,[s.name]:result.configurations};}catch{/* 未确认的旧配置不按名称标为已安装。 */}}};
  await Promise.all([worker(),worker()]);
});
async function openSource() { if(!source.value)return;try{await openMarketLink(source.value.url);}catch(e){error.value=String(e);} }
let request=0;
onUnmounted(()=>{++request;++detailRequest;++legacyRequest;});
function icon(s:Listing) {
  for(const entry of s.icons || []) {
    try {const url=new URL(entry.src,source.value?.url);if(['https:','http:'].includes(url.protocol))return url.href;} catch { /* 继续尝试下一张图片 */ }
  }
  return '';
}
function publisherIcon(s:Listing) {
  try {const url=new URL(s.repository?.url || '');const owner=url.pathname.split('/')[1];if(url.hostname==='github.com' && /^[a-zA-Z0-9-]+$/.test(owner || ''))return `https://github.com/${owner}.png?size=80`;} catch { /* 无发布者图标 */ }
  return '';
}
async function savedSources(rows:McpMarketSource[]) {const added=rows.find(s=>!sources.value.some(old=>old.id===s.id));sources.value=rows;manageSources.value=false;if(added)sourceId.value=added.id;else if(!rows.some(s=>s.id===sourceId.value))sourceId.value='builtin:modelscope';await search();}
const selectedConfig=computed(()=>chosen.value?.configurations?.[option.value]?.config||chosen.value?.config);
const options = computed(() => {
  const s = chosen.value;
  return [
    ...(s?.remotes || []).filter(r => ['streamable-http','sse'].includes(r.type)).map(r => ({ label: r.type === 'sse' ? '远程 SSE' : '远程 HTTP', remote: r, pkg: undefined as Package | undefined })),
    ...(s?.packages || []).filter(p => p.registryType === 'npm' && p.transport?.type === 'stdio' && (!p.registryBaseUrl || p.registryBaseUrl === 'https://registry.npmjs.org') && (!p.runtimeArguments?.length || p.runtimeArguments.every(a=>a.value==='-y'||a.value==='--yes'))).map(p => ({ label: `本地 npm · ${p.identifier}`, remote: undefined as Endpoint | undefined, pkg: p })),
  ];
});
const fields = computed<{key:string;field:Input}[]>(() => {
  const o = options.value[option.value]; const out: {key:string; field:Input}[] = [];
  if(selectedConfig.value){
    const names=[...new Set([...JSON.stringify(selectedConfig.value).matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map(m=>m[1]))];
    return names.map(name=>({key:'config:'+name,field:{name,isRequired:true,isSecret:/key|secret|token|password|\bAK\b|\bSK\b/i.test(name)}}));
  }
  for (const [name,f] of Object.entries(o?.remote?.variables || {})) out.push({key:`url:${name}`,field:{...f,name}});
  for (const f of o?.remote?.headers || o?.pkg?.environmentVariables || []) {
    if (f.variables) { for (const [name,v] of Object.entries(f.variables)) out.push({key:`var:${f.name}:${name}`,field:{...v,name,description:f.description,isRequired:f.isRequired || v.isRequired}}); }
    else out.push({key:`input:${f.name}`,field:f});
  }
  for (const [i,f] of (o?.pkg?.packageArguments || []).entries()) {
    if (f.variables) { for (const [name,v] of Object.entries(f.variables)) out.push({key:`argvar:${i}:${name}`,field:{...v,name,isRequired:f.isRequired || v.isRequired}}); }
    else if (!f.value) out.push({key:`arg:${i}`,field:{...f,name:f.name || f.description || `参数 ${i+1}`}});
  }
  return out;
});
async function search(more = false) {
  if (more && (busy.value||!cursor.value)) return;
  const id=++request;
  ++detailRequest;detailBusy.value='';chosen.value=undefined;
  busy.value = true; moreError.value = '';
  try {localStorage.setItem('ash.mcpMarketSource',sourceId.value);} catch { /* 存储不可用时仍可使用 */ }
  if (!more) { activeQuery.value = query.value.trim(); cursor.value = ''; items.value = []; legacyDetails.value={}; category.value=''; error.value=''; totalCount.value=undefined; }
  if (source.value?.kind === 'directory') { busy.value=false; return; }
  try {
    const page = await invoke<Page>('mcp_market_search', {query:activeQuery.value,cursor:more ? cursor.value : null,sourceId:sourceId.value});
    if(id!==request)return;
    const rows = page.servers.filter(r => !r._meta?.['io.modelcontextprotocol.registry/official']?.status || r._meta['io.modelcontextprotocol.registry/official'].status === 'active').map(r=>r.server);
    const map = new Map((more ? items.value : []).map(s=>[s.name,s])); rows.forEach(s=>map.set(s.name,s));
    items.value = [...map.values()]; cursor.value = page.metadata?.nextCursor || ''; totalCount.value=typeof page.metadata?.totalCount==='number'?page.metadata.totalCount:undefined;
  } catch(e) { if(id===request){if(more)moreError.value=String(e);else error.value=String(e);} } finally { if(id===request)busy.value = false; }
}
useMarketScroll(sentinel,()=>!!cursor.value&&!busy.value&&!moreError.value&&!error.value,()=>void search(true));
async function choose(s: Listing) {
  const saved=installed.value.get(s.name);if(saved){configureListing(s,saved);return;}
  if(s.detail_slug){
    const id=++detailRequest;detailBusy.value=s.name;error.value='';
    try{const result=await invoke<{configurations:McpServer[]}>('mcp_market_detail',{sourceId:sourceId.value,slug:s.detail_slug});if(id!==detailRequest)return;
      legacyDetails.value={...legacyDetails.value,[s.name]:result.configurations};
      const existing=source.value&&installedMarketServer(s,source.value,props.servers,result.configurations);if(existing){configureListing(s,existing);return;}
      if(result.configurations.length===1&&!/\$\{/.test(JSON.stringify(result.configurations[0].config))){configureListing(s,result.configurations[0]);return;}
      chosen.value={...s,configurations:result.configurations};option.value=0;values.value={};formError.value='';
    }catch(e){if(id===detailRequest)error.value=String(e);}finally{if(id===detailRequest)detailBusy.value='';}return;
  }
  if(s.config && typeof s.config==='object' && !Array.isArray(s.config) && !/\$\{/.test(JSON.stringify(s.config))) {configureListing(s,{name:marketServerName(s.name),config:s.config});return;}
  chosen.value=s; option.value=0; values.value={}; formError.value='';
}
function fieldValue(key: string, f: Input) { return values.value[key] ?? f.default ?? f.value ?? ''; }
function configure() {
  try {
    for (const {key,field} of fields.value) if (field.isRequired && !fieldValue(key,field).trim()) throw new Error(`请填写 ${field.name}`);
    if(selectedConfig.value&&chosen.value){
      const replace=(value:unknown):unknown=>typeof value==='string'?value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g,(_,name:string)=>values.value['config:'+name]||''):Array.isArray(value)?value.map(replace):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replace(v)])):value;
      const name=chosen.value.configurations?.[option.value]?.name||chosen.value.name;
      configureListing(chosen.value,{name:marketServerName(name),config:replace(selectedConfig.value) as Record<string,unknown>});chosen.value=undefined;return;
    }
    const o = options.value[option.value]; if (!o || !chosen.value) return;
    const interpolate = (text: string, prefix: string, vars?: Record<string,Input>) => text.replace(/\{([^{}]+)\}/g, (_,name:string)=>{
      const f=vars?.[name]; if (!f) throw new Error(`未定义的变量：${name}`);
      const v=fieldValue(`${prefix}${name}`,f); if (!v && f.isRequired) throw new Error(`请填写 ${name}`); return prefix==='url:' ? encodeURIComponent(v) : v;
    });
    let config: Record<string,unknown>;
    if (o.remote) {
      const url=interpolate(o.remote.url,'url:',o.remote.variables);
      if (!url.startsWith('https://')) throw new Error('市场远程服务必须使用 HTTPS');
      const headers: Record<string,string> = {};
      for (const h of o.remote.headers || []) { const v=h.variables ? interpolate(h.value || '',`var:${h.name}:`,h.variables) : fieldValue(`input:${h.name}`,h); if(v && h.name) headers[h.name]=v; }
      config={type:o.remote.type==='sse'?'sse':'http',url,...(Object.keys(headers).length?{headers}:{})};
    } else {
      const p=o.pkg!;
      if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(p.identifier) || !p.version || !/^[0-9][a-zA-Z0-9.+-]*$/.test(p.version)) throw new Error('包名或固定版本无效，请查看发布者说明');
      const args=['-y',`${p.identifier}@${p.version}`];
      for (const [i,a] of (p.packageArguments || []).entries()) {
        if(a.isRepeated) throw new Error('该服务需要重复参数，请在高级配置中按发布者说明设置');
        const v=a.variables?interpolate(a.value || '',`argvar:${i}:`,a.variables):a.value || fieldValue(`arg:${i}`,a);
        if(v) {if(a.type==='named' && a.name) args.push(a.name); args.push(v);}
      }
      const env: Record<string,string>={}; for(const f of p.environmentVariables || []) {const v=f.variables?interpolate(f.value || '',`var:${f.name}:`,f.variables):fieldValue(`input:${f.name}`,f); if(v && f.name)env[f.name]=v;}
      config={command:'npx',args,...(Object.keys(env).length?{env}:{})};
    }
    configureListing(chosen.value,{name:marketServerName(chosen.value.name),config}); chosen.value=undefined;
  } catch(e) {formError.value=String(e instanceof Error?e.message:e);}
}
onMounted(async()=>{try{sources.value=await mcpMarketSources();const saved=localStorage.getItem('ash.mcpMarketSource');if(saved&&sources.value.some(s=>s.id===saved))sourceId.value=saved;await search();}catch(e){error.value=String(e);}});
</script>

<template>
  <section class="market">
    <div class="intro"><div><h2>MCP 仓库</h2><p>浏览完整聚合目录，配置后分配给已开启的 Agent。</p></div><button class="btn" @click="manageSources=true">管理市场源</button></div>
    <div class="catalog-content">
    <nav class="source-tabs" aria-label="MCP 市场来源"><button v-for="s in sources" :key="s.id" class="btn" :class="{active:sourceId===s.id}" :aria-pressed="sourceId===s.id" @click="sourceId=s.id;search()">{{s.name}}<small>{{s.kind==='directory'?'网站目录':s.kind==='registry'?'Registry':s.kind==='json'?'JSON':'聚合仓库'}}</small></button></nav>
    <div v-if="source?.kind==='directory'" class="directory-card"><McpIcon :name="source.name"/><div><h3>{{source.name}}</h3><p>在来源网站查看服务与安装说明，复制 MCP JSON 配置后回到应用添加。网站目录提供浏览入口。</p><code>{{source.url}}</code></div><button class="btn primary" @click="openSource()">打开目录 ↗</button></div>
    <template v-else><form class="searchbar" @submit.prevent="search()"><input v-model="query" placeholder="搜索服务，例如 filesystem、github、browser" aria-label="搜索 MCP 市场"/><button class="btn primary" :disabled="busy">{{busy?'正在搜索…':'搜索市场'}}</button></form>
    </template>
    <div v-if="error" role="alert" class="error">{{error}} <button class="btn" :disabled="busy" @click="search()">重试</button></div>
    <div v-if="source?.kind!=='directory'" class="market-filters"><label>功能<select v-model="category" aria-label="MCP 功能分类"><option value="">全部功能</option><option v-for="c in categories" :key="c">{{c}}</option></select></label><label title="优先来源调用量或下载量，其次 Star。分类和排序作用于已加载服务。">排序<select v-model="sortBy" aria-label="MCP 市场排序"><option value="popular">热门优先</option><option value="name">按名称</option></select></label><button class="source-link" @click="openSource()">查看仓库 ↗</button><p v-if="items.length" class="catalog-count">已加载 {{items.length}}<template v-if="totalCount!==undefined"> / {{totalCount.toLocaleString()}}</template> 项 · 每页 60 项</p></div>
    <MarketLoading v-if="busy&&!items.length" :key="sourceId" :source="source?.name" />
    <div class="grid" :aria-busy="busy">
      <article v-for="s in visibleItems" :key="s.name" :data-mcp-listing="s.name" :class="{installed:installed.get(s.name)}">
        <div class="listing-heading"><McpIcon :name="s.title||s.name" :config="s.config" :src="icon(s)" :fallback-src="publisherIcon(s)" /><div><div class="listing-labels"><span class="version">{{functionCategory(s)}}</span><span v-if="installed.get(s.name)" class="installed-badge" :title="'已保存到服务库：'+installed.get(s.name)!.name+'。点击管理配置查看分配及连接状态。'">已安装</span></div><h3 :title="s.title||s.name">{{s.title || s.name}}</h3></div></div>
        <code :title="s.name">{{s.name}}</code><MarketDescription :text="s.description||''" :title="s.title||s.name" />
        <div class="listing-stats"><small v-if="s.popularity">{{s.popularity_label||'热度'}} {{s.popularity.toLocaleString()}}</small><small v-if="s.stars">★ {{s.stars.toLocaleString()}}</small></div>
        <footer class="listing-actions"><button v-if="s.source_url||s.repository?.url" class="btn" @click="openMarketLink(s.source_url||s.repository!.url!).catch(e=>error=String(e))">来源说明 ↗</button><button class="btn" :disabled="!!detailBusy" @click="choose(s)">{{detailBusy===s.name?'读取配置…':installed.get(s.name)?'管理配置':'配置安装 →'}}</button></footer>
      </article>
    </div>
    <p v-if="source?.kind!=='directory' && !busy && !error && !items.length">没有匹配的服务，请换个关键词。</p>
    <div ref="sentinel" class="more"><p v-if="moreError" role="alert" class="error">{{moreError}}</p><button v-if="cursor" class="btn" :disabled="busy" @click="search(true)">{{busy?'正在加载…':moreError?'重试加载下一页':'加载更多'}}</button><span v-else-if="busy">正在加载…</span></div>
    </div>
    <McpMarketSources v-if="manageSources" :sources="sources" @close="manageSources=false" @saved="savedSources" />
    <div v-if="chosen" class="mask" @click.self="chosen=undefined"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="market-title">
      <h2 id="market-title"><McpIcon :name="chosen.title||chosen.name" :config="chosen.config" :src="icon(chosen)" :fallback-src="publisherIcon(chosen)"/>配置 {{chosen.title || chosen.name}}</h2><p class="hint">确认服务参数后，选择目标 Agent 并预览写入。</p>
      <template v-if="chosen.config"><p class="hint">{{chosen.description}}</p><label v-for="{key,field} in fields" :key="key">{{field.name}} *<input v-model="values[key]" :type="field.isSecret?'password':'text'" autocomplete="off"/></label></template>
      <template v-else-if="chosen.configurations?.length"><label>发布的配置<select v-model="option"><option v-for="(config,i) in chosen.configurations" :key="i" :value="i">{{config.name}}</option></select></label><pre class="endpoint">{{JSON.stringify(chosen.configurations[option]?.config,null,2)}}</pre><label v-for="{key,field} in fields" :key="key">{{field.name}} *<input v-model="values[key]" :type="field.isSecret?'password':'text'" autocomplete="off"/></label></template>
      <template v-else-if="options.length"><label>安装方式<select v-model="option"><option v-for="(o,i) in options" :key="i" :value="i">{{o.label}}</option></select></label>
      <p v-if="options[option]?.remote" class="endpoint">{{options[option]?.remote?.url}}</p>
      <label v-for="{key,field} in fields" :key="key">{{field.name}} {{field.isRequired?'*':''}}<small>{{ensureTranslate(field.description||'')}}</small><input :value="fieldValue(key,field)" :type="field.isSecret?'password':'text'" autocomplete="off" @input="values[key]=($event.target as HTMLInputElement).value"/></label></template>
      <div v-else><p>该服务未公开可直接安装的配置，可能需要在来源平台登录或开通。获取配置后可在「添加 MCP」中导入。</p><button v-if="chosen.source_url||chosen.repository?.url" class="btn" @click="openMarketLink(chosen.source_url||chosen.repository!.url!).catch(e=>formError=String(e))">前往来源获取配置 ↗</button></div>
      <p v-if="formError" class="error" role="alert">{{formError}}</p><footer><button class="btn" @click="chosen=undefined">取消</button><button v-if="options.length||chosen.configurations?.length||chosen.config" class="btn primary" @click="configure">选择 Agent →</button></footer>
    </section></div>
  </section>
</template>

<style scoped>
.catalog-content{container-type:inline-size}
.source-link{border:0;background:none;color:var(--accent);cursor:pointer;font:inherit;padding:0}.catalog-count{margin:0 0 0 auto;color:var(--faint);font-size:11px;white-space:nowrap}.more{min-height:24px}
.market-filters{display:flex;align-items:center;gap:10px 16px;flex-wrap:wrap;margin:8px 0 12px}.market-filters label{display:flex;align-items:center;gap:7px;white-space:nowrap;font-size:12px}.market-filters select{width:auto;max-width:170px;padding:5px 8px;font-size:12px}.grid small{font-size:10px;color:var(--muted)}
.source-tabs{display:flex;flex-wrap:wrap;gap:7px;margin:10px 0}.source-tabs .btn{display:flex;gap:6px;align-items:center;padding:5px 9px;font-size:12px}.source-tabs small{font-size:10px;color:var(--muted);font-weight:400}.source-tabs .active{border-color:var(--accent);background:var(--accent-soft);color:var(--accent)}.directory-card{display:flex;align-items:flex-start;gap:14px;padding:24px;border:1px solid var(--border);border-radius:12px;background:var(--panel)}.directory-card>div{flex:1;min-width:0}.directory-card h3{font-size:15px;margin:0}.directory-card p{font-size:12px;color:var(--muted);line-height:1.8}.directory-card code{font-size:11px;color:var(--faint);overflow-wrap:anywhere}@media(max-width:620px){.directory-card{flex-wrap:wrap}.directory-card>.btn{margin-left:48px}}
.listing-heading { display: flex; gap: 9px; align-items: center; height:44px;width:100%;flex-shrink:0; }
.listing-heading > div { min-width: 0; }
.listing-labels{display:flex;align-items:center;gap:6px}
.installed-badge{font-size:10px;line-height:16px;padding:0 5px;border-radius:4px;background:var(--green-soft);color:var(--green);white-space:nowrap}
.grid article.installed{border-color:color-mix(in srgb,var(--green) 35%,var(--border))}
.listing-heading h3 { margin-top: 2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.35; }
.intro, .searchbar { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.intro p, .hint { font-size: 12px; line-height: 1.8; color: var(--muted); }
a { font-size: 12px; color: var(--accent); }
.searchbar { margin: 8px 0; }
.searchbar input { flex: 1; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
@container (min-width:780px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@container (min-width:1000px){.grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@container (min-width:1280px){.grid{grid-template-columns:repeat(5,minmax(0,1fr))}}
.grid article {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 12px;
  background: var(--panel);
  box-shadow: var(--shadow-sm), var(--glass-highlight);
  display: flex;
  flex-direction: column;
  align-items: start;
  gap: 6px;
  min-width: 0;
  height:204px;
  content-visibility:auto;
  contain-intrinsic-size:auto 204px;
  transition: border-color 0.18s, box-shadow 0.18s, background-color 0.18s, transform 0.18s;
}
.grid article:hover {
  border-color: color-mix(in srgb, var(--accent) 46%, var(--border));
  background: var(--panel-hover);
  box-shadow: var(--shadow), var(--glass-highlight);
  transform: translateY(-2px);
}
.grid h3 { font-size: 13px; margin: 0; overflow-wrap: anywhere; }
.grid code { font-size: 10px; color: var(--faint);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0; }
.listing-stats{display:flex;align-items:center;gap:10px;min-height:14px;font-size:10px}
.listing-actions{display:flex;align-items:center;justify-content:space-between;gap:7px;width:100%;margin-top:auto}
.listing-actions .btn{font-size:11px;padding:4px 8px;white-space:nowrap}
.version { font-size: 10.5px; font-weight: 600; color: var(--accent); }
input, select { padding: 9px 12px; background: var(--input-bg); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-sm); width: 100%; }
.more { margin: 20px auto; display: block; }
.error { color: var(--red); font-size: 12px; margin: 14px 0; }
.mask { position: fixed; inset: 0; z-index: 110; background: rgba(15, 23, 42, 0.34); backdrop-filter: blur(10px) saturate(140%); -webkit-backdrop-filter: blur(10px) saturate(140%); display: flex; align-items: center; justify-content: center; padding: 24px; }
.dialog { background: var(--modal-bg); backdrop-filter: blur(26px) saturate(185%); -webkit-backdrop-filter: blur(26px) saturate(185%); border: 1px solid var(--glass-rim); border-radius: 20px; box-shadow: var(--shadow-modal), var(--glass-highlight); padding: 26px; width: 620px; max-width: 100%; max-height: 85vh; overflow: auto; }
.dialog label { display: block; margin: 16px 0; font-size: 12px; }
.dialog small { display: block; color: var(--muted); margin: 6px 0; line-height: 1.6; }
.dialog input, .dialog select { margin-top: 8px; }
.dialog footer { display: flex; justify-content: flex-end; gap: 12px; margin-top: 24px; }
.endpoint { font: 11px/1.8 monospace; overflow-wrap: anywhere; color: var(--muted); }
#market-title { display: flex; align-items: center; gap: 12px; }
</style>
