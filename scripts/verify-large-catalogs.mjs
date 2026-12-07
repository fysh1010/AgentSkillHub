// 真正的 Tauri IPC / WebView2，使用301项本地 HTTP 仓库验证分页，不启动目录中的命令。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFile,readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import {verifyCatalogLayout} from './verify-catalog-layout.mjs';

export async function verifyLargeCatalogs({invoke,dom,click,waitText,setField,cdp,output,checks,online=false}) {
  const sources=await invoke('mcp_market_sources');
  const custom=sources.filter(s=>s.id!=='official'&&!s.id.startsWith('builtin:'));
  assert(sources.some(s=>s.id==='builtin:modelscope'&&s.kind==='modelscope'));
  assert(sources.some(s=>s.id==='builtin:volcengine-market'&&s.kind==='volcengine'));
  assert(!sources.some(s=>s.kind==='curated'||s.id==='builtin:china'));
  const skills=await invoke('market_sources');
  assert(skills.some(s=>s.kind==='modelscope'));
  assert(!skills.some(s=>['builtin:aliyun','builtin:deerflow','builtin:volcengine','builtin:baidu','builtin:antv','builtin:cloudbase'].includes(s.id)));
  const listings=Array.from({length:301},(_,i)=>({server:{name:`fixture-${String(i).padStart(3,'0')}`,title:`分页工具 ${i}`,description:'完整说明：'+('可检索与分析数据，按条件筛选并返回结果。'.repeat(i===0?100:3)),category:i%2?'database':'browser-automation',stars:301-i,config:{command:'must-not-execute',args:[`fixture-package-${i}`,'${API_KEY}']}}}));
  let failThird=true; const requests=[];
  const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');assert.equal(url.searchParams.get('limit'),'60');const page=Number(url.searchParams.get('cursor')||1);requests.push(page);
    if(page===3&&failThird){res.writeHead(503);res.end('temporary fixture error');return;}
    setTimeout(()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({servers:listings.slice((page-1)*60,page*60),metadata:{totalCount:301,nextCursor:page<6?String(page+1):null}}));},page===1?1400:0);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const source={id:'validation-large-catalog',name:'301项完整测试仓库',kind:'registry',url:`http://127.0.0.1:${server.address().port}/servers`};
  const waitCount=async(selector,count)=>{for(let n=0;n<180;n++){if(await dom((s,c)=>document.querySelectorAll(s).length===c,selector,count))return;await pause(150);}assert.fail(`等待 ${selector} = ${count} 超时：`+await dom(()=>document.body.innerText));};
  const scrollBottom=async()=>{
    await dom(()=>document.querySelector('.main').scrollTop=0);await pause(100);
    const point=await dom(()=>{const el=document.querySelector('.main');const r=el.getBoundingClientRect();return{x:r.left+5,y:r.top+Math.min(150,r.height/2),deltaY:el.scrollHeight+500};});
    await cdp('Input.dispatchMouseEvent',{type:'mouseWheel',x:point.x,y:point.y,deltaX:0,deltaY:point.deltaY});
    await pause(250);
    return true;
  };
  const shot=async suffix=>{const r=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(output.replace(/\.png$/,`-${suffix}.png`),Buffer.from(r.data,'base64'));};
  try {
    await invoke('mcp_save_market_sources',{sources:[...custom,source]});
    await dom(id=>localStorage.setItem('ash.mcpMarketSource',id),source.id);
    await click('MCP 市场');await waitText(source.name);await waitText('首次连接需要一点时间');await waitCount('.market .grid article',60);
    await pause(900);assert.deepEqual(requests,[1],'首屏不得自动预取后续页');
    assert(await dom(()=>document.querySelector('.catalog-count').textContent.includes('301')));
    await shot('catalog-first-page');
    await verifyCatalogLayout({dom,cdp,output,checks});
    assert(await scrollBottom());await waitCount('.market .grid article',120);
    await pause(600);assert.deepEqual(requests,[1,2],'到页面底部才加载一页，追加布局不得继续预取');
    assert(await scrollBottom());await waitText('重试加载下一页');
    assert.equal(await dom(()=>document.querySelectorAll('.market .grid article').length),120,'翻页失败应保留120项');
    failThird=false;await click('重试加载下一页');await waitCount('.market .grid article',180);
    assert.deepEqual(requests,[1,2,3,3]);
    await dom(()=>{const el=document.querySelector('select[aria-label="MCP 功能分类"]');el.value=[...el.options].find(o=>o.value).value;el.dispatchEvent(new Event('change',{bubbles:true}));});
    await pause(400);assert.equal(await dom(()=>document.querySelectorAll('.market .grid article').length),90);
    assert.deepEqual(requests,[1,2,3,3],'筛选的布局变化不能触发查询');
    await dom(()=>{const el=document.querySelector('select[aria-label="MCP 功能分类"]');el.value='';el.dispatchEvent(new Event('change',{bubbles:true}));});
    await dom(()=>document.querySelector('.market .grid article button:last-child').click());
    await click('选择 Agent →');await waitText('请填写 API_KEY');
    await setField('.market .dialog input','fixture-key');await click('选择 Agent →');await waitText('命令与参数写在一起');
    assert(await dom(()=>document.querySelector('#mcp-command').value.includes('fixture-key')));
    await click('关闭编辑器');
    checks.push('301项仓库：首屏60项且不预取、滚动追加、翻页失败保留/重试、分类不触发查询、凭证填写');
    const firstCard='[data-mcp-listing="fixture-000"]';
    await dom(()=>document.querySelector('.main').scrollTop=0);await pause(200);
    assert(!await dom(s=>!!document.querySelector(s+' .installed-badge'),firstCard),'取消编辑不得标记安装');
    const configureFirst=async()=>{await dom(s=>document.querySelector(s+' button:last-child').click(),firstCard);await setField('.market .dialog input','fixture-key');await click('选择 Agent →');await waitText('命令与参数写在一起');};
    await configureFirst();await click('安装并验证');await waitText('安装/连接验证失败');await click('关闭编辑器');
    assert(!await dom(s=>!!document.querySelector(s+' .installed-badge'),firstCard),'失败不得标记安装');
    await configureFirst();await setField('#mcp-name','fixture-renamed-installed');
    await dom(()=>{document.querySelectorAll('.agent-picker .agent-chip.selected').forEach(b=>b.click());document.querySelector('.auto-check input').click();});
    await click('仅保存配置');await waitCount('.mcp-editor',0);await waitText('已安装');
    assert(await dom(s=>document.querySelector(s+' button:last-child').textContent==='管理配置',firstCard));
    let inventory=await invoke('mcp_inventory');const definition=inventory.servers.find(s=>s.name==='fixture-renamed-installed');
    assert.deepEqual(definition.market_origin,{source_id:source.id,source_url:source.url,listing_id:'fixture-000'});
    await dom(s=>document.querySelector(s+' button:last-child').click(),firstCard);await waitText('命令与参数写在一起');
    assert.equal(await dom(()=>document.querySelector('#mcp-name').value),'fixture-renamed-installed','管理入口打开已有名称，不新增重复定义');
    await dom(()=>{document.querySelector('.auto-check input').click();});await click('仅保存配置');await waitCount('.mcp-editor',0);
    assert((await invoke('mcp_inventory')).servers.some(s=>s.name==='fixture-renamed-installed'&&s.market_origin));
    await shot('mcp-installed-badge');
    // Vue 重新挂载并重新读取后端库存，验证状态不是市场页面的临时内存。
    await dom(()=>location.hash='#/skills');await waitCount('.market',0);await dom(()=>location.hash='#/mcp');await waitCount('.market .grid article',60);
    assert(await dom(s=>!!document.querySelector(s+' .installed-badge'),firstCard),'重进页面应保留安装标记');
    await invoke('mcp_remove_server',{name:'fixture-renamed-installed'});
    await dom(()=>location.hash='#/skills');await waitCount('.market',0);await dom(()=>location.hash='#/mcp');await waitCount('.market .grid article',60);
    assert(!await dom(s=>!!document.querySelector(s+' .installed-badge'),firstCard),'删除后不得保留安装标记');
    // 旧版没有市场关联：按配置识别，单独的同名错误定义不能误报。
    await invoke('mcp_save_server',{server:{name:'legacy-other-name',config:{...listings[0].server.config,args:['fixture-package-0','old-token'],type:'stdio'}}});
    await invoke('mcp_save_server',{server:{name:'fixture-001',config:{command:'unrelated-command'}}});
    await dom(()=>location.hash='#/skills');await waitCount('.market',0);await dom(()=>location.hash='#/mcp');await waitCount('.market .grid article',60);
    assert(await dom(s=>!!document.querySelector(s+' .installed-badge'),firstCard),'旧版定义应按参数占位模板匹配');
    assert(!await dom(()=>!!document.querySelector('[data-mcp-listing="fixture-001"] .installed-badge')),'同名但不同配置不得误报');
    await invoke('mcp_remove_server',{name:'legacy-other-name'});await invoke('mcp_remove_server',{name:'fixture-001'});
    checks.push('MCP安装标记：取消/失败不标记、改名保存即时显示、管理已有配置不重复安装、重进读取持久状态、删除清除、旧配置兼容和同名隔离');
    if(online) {
      for(const id of ['builtin:modelscope','builtin:volcengine-market']){
        await dom(id=>[...document.querySelectorAll('.source-tabs button')].find(b=>b.textContent.includes(id==='builtin:modelscope'?'阿里魔搭':'火山引擎')).click(),id);
        await waitCount('.market .grid article',60);
        const count=await dom(()=>document.querySelector('.catalog-count').textContent);assert.match(count,/\/\s*[\d,]+/);
        const total=Number(count.match(/\/\s*([\d,]+)/)[1].replaceAll(',',''));assert(total>=100);
        await pause(600);assert.equal(await dom(()=>document.querySelectorAll('.market .grid article').length),60);
        await scrollBottom();await waitCount('.market .grid article',120);
        await shot(id==='builtin:modelscope'?'modelscope-mcp':'volcengine-mcp');
        checks.push(`${id} 真实仓库共 ${total} 项，首屏60项、滚动到120项`);
      }
      const started=performance.now();
      const first=await invoke('market_browse_page',{sourceId:'builtin:modelscope-skills',query:'',page:1});
      const elapsed=Math.round(performance.now()-started);
      const second=await invoke('market_browse_page',{sourceId:'builtin:modelscope-skills',query:'',page:2});
      assert.equal(first.skills.length,60);assert.equal(second.skills.length,60);assert(first.total>=100&&first.has_more);
      assert(second.skills.some(s=>!first.skills.some(a=>a.owner===s.owner)),'Skills第二页需要新条目');
      const detail=await invoke('market_modelscope_detail',{path:'iic/fun-denoise'});assert(detail.skill_md.includes('name:'));
      const key=await invoke('market_install',{sourceId:'builtin:modelscope-skills',reference:'fun-denoise',owner:'iic/fun-denoise',iconUrl:'',force:false,category:'市场验证/魔搭'});
      assert.equal(key,'市场验证/魔搭/fun-denoise');
      const {config}=await invoke('get_sync_data');
      assert.match(await readFile(path.join(config.skills_root,key,'SKILL.md'),'utf8'),/fun-denoise/);
      checks.push(`魔搭 Skills 真实仓库 ${first.total} 项，两页各60项，首屏IPC耗时 ${elapsed}ms，详情及隔离库实际下载安装成功`);
      const tencent=await invoke('market_browse_page',{sourceId:'tencent-skillhub',query:'',page:1});
      const tencentNext=await invoke('market_browse_page',{sourceId:'tencent-skillhub',query:'',page:2});
      assert.equal(tencent.skills.length,60);assert.equal(tencentNext.skills.length,60);
      assert(tencentNext.skills.some(s=>!tencent.skills.some(a=>a.owner===s.owner&&a.reference===s.reference)));
      checks.push('腾讯 SkillHub 实际分页：两页各60项，第二页返回新条目');
      await dom(()=>{
        window.fixtureCatalogCalls=[];window.fixtureCatalogFetch=window.fetch;
        window.fetch=(input,options)=>{if(String(input).includes('market_browse_page')){try{const args=JSON.parse(options.body);if(args.sourceId==='builtin:modelscope-skills')window.fixtureCatalogCalls.push(args.page);}catch{ /* 记录器只读取普通JSON IPC */ }}return window.fixtureCatalogFetch(input,options);};
        location.hash='#/install';
      });
      try {
        await waitText('阿里魔搭 Skills 仓库');
        await dom(()=>[...document.querySelectorAll('.source-pill')].find(b=>b.textContent.includes('阿里魔搭')).click());
        await waitCount('.card.mk',60);await pause(900);
        assert.deepEqual(await dom(()=>window.fixtureCatalogCalls),[1],'Skills首屏只允许请求第一页');
        await shot('modelscope-skills-first-page');
        assert(await scrollBottom());await waitCount('.card.mk',120);await pause(600);
        assert.deepEqual(await dom(()=>window.fixtureCatalogCalls),[1,2],'Skills滚动一次只取下一页');
        await shot('modelscope-skills-second-page');
        checks.push('Skills原生界面：首屏60项/单次查询，滚动追加到120项且不连拉全库');
      } finally {
        await dom(()=>{window.fetch=window.fixtureCatalogFetch;delete window.fixtureCatalogFetch;delete window.fixtureCatalogCalls;});
      }
    }
    // 先退出真实技能页，保证延迟夹具的首次挂载会重新请求。
    await dom(()=>location.hash='#/skills');await waitCount('.skill-market',0);
    // 技能列表延迟夹具只替换读取IPC；覆盖加载提示、紧凑布局与离屏翻译，安装仍由真实后端处理。
    await dom(()=>{
      window.fixtureSkillsFetch=window.fetch;window.fixtureSkillsCalls=[];window.fixtureVisibleTranslations=[];
      window.fetch=async(input,options,...rest)=>{
        const command=String(input).split('/').at(-1);
        if(command==='translate_text'){
          const args=JSON.parse(options.body);window.fixtureVisibleTranslations.push(args.text);
          return new Response(JSON.stringify('中文说明：'+args.text),{headers:{'Content-Type':'application/json','Tauri-Response':'ok'}});
        }
        if(command==='market_browse_page'){
          const args=JSON.parse(options.body);window.fixtureSkillsCalls.push(args);
          if(args.sourceId==='skills-sh')await new Promise(resolve=>setTimeout(resolve,9000));
          const skills=Array.from({length:60},(_,i)=>({name:`fixture-skill-${args.page}-${i}`,display_name:`技能 ${i}`,description:`Skill ${i} searches documents and analyzes structured data. `.repeat(i===0?60:3),downloads:1000-i,updated_ts:0,installed:false,reference:`fixture-${args.page}-${i}`,owner:'fixture',icon:'',version:'',topics:['testing','catalog'],featured:false,owner_image:'',source_kind:'skillhub',security:'',icon_url:'',category:i%2?'dev-programming':'data-analysis',stars:0}));
          window.fixtureSkillsResponseAt=performance.now();
          return new Response(JSON.stringify({skills,has_more:args.page<5,total:301}),{headers:{'Content-Type':'application/json','Tauri-Response':'ok'}});
        }
        return window.fixtureSkillsFetch(input,options,...rest);
      };
      location.hash='#/install';
    });
    try {
      await waitText('安装技能');await waitCount('.card.mk',60);
      const render=await dom(()=>Math.round(performance.now()-window.fixtureSkillsResponseAt));
      await pause(600);assert.equal((await dom(()=>window.fixtureSkillsCalls)).length,1,'Skills首屏只请求一页');
      await verifyCatalogLayout({dom,cdp,output,checks,skills:true});
      const translations=await dom(()=>window.fixtureVisibleTranslations.length);
      assert(translations>0&&translations<60,`只翻译进入视口的卡片：${translations}`);
      await scrollBottom();await waitCount('.card.mk',120);
      assert.deepEqual(await dom(()=>window.fixtureSkillsCalls.map(r=>r.page)),[1,2]);
      await dom(()=>{document.querySelector('.main').scrollTop=0;[...document.querySelectorAll('.source-pill')].find(b=>b.textContent.includes('skills.sh')).click();});
      await waitText('首次连接需要一点时间');await waitText('来源响应较慢');
      assert(await dom(()=>document.querySelector('.market-loading[role="status"]')?.textContent.includes('已等待')));
      await shot('slow-source-loading');await waitCount('.card.mk',60);
      assert(!await dom(()=>!!document.querySelector('.market-loading')),'完成后应清理加载状态');
      checks.push(`Skills延迟夹具：首屏60项、滚动120项，慢源计时/骨架/完成状态，渲染观察${render}ms；视口内翻译${translations}/60项`);
    } finally {
      await dom(()=>{window.fetch=window.fixtureSkillsFetch;delete window.fixtureSkillsFetch;delete window.fixtureSkillsCalls;delete window.fixtureVisibleTranslations;delete window.fixtureSkillsResponseAt;});
    }
  } finally {
    await invoke('mcp_save_market_sources',{sources:custom});
    await dom(()=>localStorage.removeItem('ash.mcpMarketSource'));
    await new Promise(resolve=>server.close(resolve));
  }
}
