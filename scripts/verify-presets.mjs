import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function verifyPresets({invoke,dom,wait,click,setField,navigation,pressEscape,cdp,checks,openAssignment,closeAssignment}) {
  const before = await invoke('get_sync_data');
  const project = before.config.projects[0];
  const allKeys = before.skills.map(s => s.key);
  const initialPresets = new Set(before.config.presets.map(p => p.id));
  const clearToasts = () => dom(() => document.querySelectorAll('.toast-close').forEach(b => b.click()));
  const shot = async name => { await clearToasts(); await writeFile('_tmp/' + name + '.png',Buffer.from((await cdp('Page.captureScreenshot',{format:'png'})).data,'base64')); };
  const member = async name => { assert(await dom(name => { const input = document.querySelector(`input[aria-label="包含技能 ${name}"]`); if (!input || input.disabled) return false; input.click(); return true; }, name)); };
  const editorOpen = () => wait(()=>!!document.querySelector('.preset-editor'),'场景包编辑器未打开');
  const closed = () => wait(()=>!document.querySelector('.preset-editor'),'编辑器未关闭');

  // 分类只筛选，实际成员由明确勾选决定；反选只改变当前筛选。
  await navigation('场景包'); await click('＋ 新建场景包'); await editorOpen();
  await setField('input[aria-label="场景包名称"]','分类选择回归');
  assert(!await dom(()=>document.querySelector('.category-picker')), '不应再提供按分类自动包含');
  await setField('select[aria-label="按场景包技能分类筛选"]','05-文档知识库');
  assert.equal(await dom(()=>document.querySelectorAll('.pick-row').length),1);
  assert.equal(await dom(()=>document.querySelectorAll('.pick-row input:checked').length),0,'筛选分类不能自动勾选');
  await dom(()=>[...document.querySelectorAll('.pick-head button')].find(b=>b.textContent==='全选').click());
  await setField('select[aria-label="按场景包技能分类筛选"]','包一层/再包一层/01-开发工程');
  await member('web-design');
  await setField('select[aria-label="按场景包技能分类筛选"]','');
  await member('dev-assistant');
  await dom(()=>document.querySelector('.selected-filter input').click());
  assert.equal(await dom(()=>document.querySelectorAll('.pick-row').length),3);
  await dom(()=>document.querySelector('.selected-filter input').click());
  const geometry=[];
  for (const [width,height] of [[1080,720],[1320,840],[1920,1080],[2560,1440]]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    const g=await dom(()=>{const r=document.querySelector('.preset-editor').getBoundingClientRect(),f=document.querySelector('.preset-editor .modal-foot').getBoundingClientRect(),list=document.querySelector('.pick-rows').getBoundingClientRect();return {width:innerWidth,height:innerHeight,left:r.left,right:r.right,bottom:f.bottom,listBottom:list.bottom,footerTop:f.top,overflow:document.documentElement.scrollWidth>innerWidth};});
    assert(!g.overflow && g.left>=0 && g.right<=width && g.bottom<=height && g.listBottom<=g.footerTop,'编辑器和保存按钮不可裁切');
    geometry.push(g);
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:1320,height:840,deviceScaleFactor:1,mobile:false});
  await shot('v144-preset-editor');
  await writeFile('_tmp/preset-editor-layouts.json',JSON.stringify(geometry,null,2));
  await click('保存场景包'); await closed();
  let sync=await invoke('get_sync_data');
  const preset=sync.config.presets.find(p=>!initialPresets.has(p.id));
  assert.deepEqual([...preset.skills].sort(),[...allKeys].sort());
  assert.deepEqual(preset.categories,[],'保存显式技能，不保存分类规则');
  assert.deepEqual(sync.config.projects,before.config.projects);
  await navigation('项目工作区');
  await click('全局技能');
  await navigation('场景包');
  const card='.preset-card[data-preset-id="' + preset.id + '"]';
  const compactCards=await dom(()=>{const grid=document.querySelector('.preset-grid');const card=grid?.querySelector('.preset-card');return{columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,cardHeight:card?.getBoundingClientRect().height,heroHeight:document.querySelector('.presets-hero')?.getBoundingClientRect().height};});
  assert(compactCards.columns>=4&&compactCards.cardHeight<250&&compactCards.heroHeight<100,'场景包页应紧凑到一行至少四张卡片 '+JSON.stringify(compactCards));
  // 场景包页只做模板管理：不再提供 Agent 图标分配与应用弹窗，分配统一在 Agent 面板完成。
  assert(await dom(s=>!document.querySelector(s+' .assigned-row, '+s+' .card-actions')&&!!document.querySelector(s+' .usage-badge'),card),'场景包卡片只保留引用标记，不再提供直接分配入口');
  assert.equal(await dom(()=>document.querySelectorAll('.preset-apply-dialog').length),0,'不应再保留场景包应用弹窗');
  checks.push('场景包卡片不再承担分配：只保留引用标记与模板管理入口');

  // 三点菜单真实展开，编辑保留原ID；删除取消不写入。
  assert(!await dom(s=>[...document.querySelectorAll(s+' button')].some(b=>b.textContent.trim()==='查看 / 编辑'),card),'卡片上不应常驻编辑入口');
  await click('场景包菜单 分类选择回归'); await click('查看 / 编辑'); await editorOpen();
  await setField('select[aria-label="按场景包技能分类筛选"]','05-文档知识库');
  await dom(()=>[...document.querySelectorAll('.pick-head button')].find(b=>b.textContent==='反选').click());
  await setField('select[aria-label="按场景包技能分类筛选"]','');
  assert.equal(await dom(()=>document.querySelectorAll('.pick-row input:checked').length),2,'分类反选不得影响其他分类');
  await setField('input[aria-label="场景包名称"]','分类选择已修改');
  await click('保存场景包'); await closed();
  sync=await invoke('get_sync_data');
  assert.equal(sync.config.presets.length,before.config.presets.length+1);
  assert.equal(sync.config.presets.find(p=>p.id===preset.id).skills.length,2);
  await click('场景包菜单 分类选择已修改'); await click('删除场景包'); await click('取消');
  assert((await invoke('get_sync_data')).config.presets.some(p=>p.id===preset.id));
  await shot('v144-presets');

  // 旧分类包编辑时展开成员，保存后固定名单。
  const legacy=await invoke('save_preset',{id:'',name:'旧分类兼容',skills:[],categories:['05-文档知识库']});
  const legacyPreset=legacy.presets.find(p=>p.name==='旧分类兼容');
  await navigation('技能库'); await navigation('场景包'); await cdp('Page.reload');
  await wait(()=>!!document.querySelector('[aria-label="场景包菜单 旧分类兼容"]'),'外部创建的旧分类包未重读');
  await click('场景包菜单 旧分类兼容'); await click('查看 / 编辑'); await editorOpen();
  assert.equal(await dom(()=>document.querySelectorAll('.pick-row input:checked').length),1,'旧分类成员必须保留');
  await click('保存场景包'); await closed();
  sync=await invoke('get_sync_data');
  assert.deepEqual(sync.config.presets.find(p=>p.id===legacyPreset.id).categories,[]);
  assert.deepEqual(sync.config.presets.find(p=>p.id===legacyPreset.id).skills,['05-文档知识库/data-analysis']);

  // 全局抽屉可勾选整包；未分配包也可见；取消及重叠状态同步。
  await navigation('Agents'); await openAssignment('claude');
  const group='.agent-assignment-drawer [data-preset-id="' + legacyPreset.id + '"]';
  assert(await dom(s=>document.querySelector(s+' input[type=checkbox]')!=null,group),'场景包要有真实复选框');
  await dom(s=>document.querySelector(s+' input').click(),group);
  await wait(()=>document.querySelector('.agent-assignment-drawer .assign-list')?.getAttribute('aria-busy')==='false','整包保存未完成');
  assert((await invoke('get_sync_data')).config.agent_configs.claude.enabled_skills.includes('05-文档知识库/data-analysis'));
  await dom(s=>document.querySelector(s+' input').click(),group);
  await wait(()=>document.querySelector('.agent-assignment-drawer .assign-list')?.getAttribute('aria-busy')==='false','取消整包未完成');
  assert(!(await invoke('get_sync_data')).config.agent_configs.claude.enabled_skills.includes('05-文档知识库/data-analysis'));
  await shot('v144-agent-presets'); await closeAssignment('claude');

  // 项目页面直接在主内容区勾选技能或包；搜索不更改目标。
  await navigation('项目工作区');
  await dom(()=>document.querySelector('.project-agent-line[data-agent-id="claude"] .project-agent-select').click());
  await wait(()=>document.querySelector('.project-assignment-inline .project-assignment-drawer')?.dataset.agentId==='claude','内嵌分配未锁定Agent');
  await setField('input[aria-label="搜索项目"]','不存在');
  assert.equal(await dom(()=>document.querySelectorAll('.project-item').length),0);
  assert.equal(await dom(()=>document.querySelector('.project-head h2').textContent),project.name);
  await setField('input[aria-label="搜索项目"]','');
  await dom(()=>[...document.querySelectorAll('.resource-tabs button')].find(b=>b.textContent==='场景包').click());
  const inlineGroup='.project-assignment-inline [data-preset-id="' + legacyPreset.id + '"]';
  const preToggle=await invoke('get_sync_data');
  await dom(s=>document.querySelector(s+' input').click(),inlineGroup);
  await wait(()=>document.querySelector('.project-assignment-inline .assign-list')?.getAttribute('aria-busy')==='false','内嵌场景包保存未完成');
  sync=await invoke('get_sync_data');
  assert(sync.config.projects[0].agents.find(a=>a.agent_id==='claude').enabled_skills.includes('05-文档知识库/data-analysis'));
  assert.deepEqual(sync.config.agent_configs,preToggle.config.agent_configs);
  assert.deepEqual(sync.config.projects[0].agents.find(a=>a.agent_id==='codex'),preToggle.config.projects[0].agents.find(a=>a.agent_id==='codex'));
  await dom(s=>document.querySelector(s+' input').click(),inlineGroup);
  await wait(()=>document.querySelector('.project-assignment-inline .assign-list')?.getAttribute('aria-busy')==='false','内嵌场景包取消未完成');

  // 项目 Agent 面板的 MCP 页签只做说明与跳转，不提供项目级 MCP。
  await dom(()=>[...document.querySelectorAll('.resource-tabs button')].find(b=>b.textContent==='MCP').click());
  assert(await dom(()=>!!document.querySelector('.agent-side-panel[aria-label="项目 Agent 的 MCP 服务"]')&&!document.querySelector('.project-assignment-inline')),'MCP 页签应替换资源面板并说明全局范围');
  await dom(()=>[...document.querySelectorAll('.resource-tabs button')].find(b=>b.textContent==='部署设置').click());
  assert(await dom(()=>!!document.querySelector('select[aria-label="部署方式"]')&&!!document.querySelector('.setting-path')),'部署设置页签应提供部署方式与目标目录');
  await dom(()=>[...document.querySelectorAll('.resource-tabs button')].find(b=>b.textContent==='场景包').click());
  const workspaceGeometry=[];
  for(const [width,height] of [[1080,720],[1320,840],[1920,1080],[2560,1440]]){
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await dom(()=>document.querySelector('.main').scrollTo({top:0}));
    const g=await dom(()=>{const r=document.querySelector('.project-assignment-inline').getBoundingClientRect(),m=document.querySelector('.main');return {width:innerWidth,height:innerHeight,top:r.top,left:r.left,right:r.right,usable:innerHeight-r.top,overflow:m.scrollWidth>m.clientWidth+2};});
    assert(!g.overflow && g.top<height*.55 && g.usable>height*.4,'分配区应占据主要可用高度 '+JSON.stringify(g));
    workspaceGeometry.push(g);
  }
  await cdp('Emulation.setDeviceMetricsOverride',{width:1320,height:840,deviceScaleFactor:1,mobile:false});
  await shot('v144-workspaces');
  await writeFile('_tmp/v144-workspace-layouts.json',JSON.stringify(workspaceGeometry,null,2));

  // 未选 Agent 时展示项目概况，而不是空白区域。
  await dom(()=>document.querySelector('.project-item')?.click());
  await wait(()=>!!document.querySelector('.project-overview')&&!document.querySelector('.project-assignment-inline'),'点击项目行应回到项目概况');
  assert(await dom(()=>document.querySelectorAll('.overview-agent').length>0&&!!document.querySelector('.overview-head .btn.primary')),'项目概况应列出 Agent 并提供添加入口');
  await dom(()=>document.querySelector('.overview-agent .btn').click());
  await wait(()=>!!document.querySelector('.project-assignment-inline .project-assignment-drawer'),'概况中的管理入口应打开 Agent 资源面板');
  checks.push('项目工作区：Agent 资源面板按页签切换技能/场景包/MCP/部署设置，未选 Agent 时展示项目概况');

  // 恢复夹具原有分配，保证后续回归基于原状态。
  for (const agent of before.agents) {
    const original=before.config.agent_configs[agent.agent.id]?.enabled_skills || [];
    const current=(await invoke('get_sync_data')).config.agent_configs[agent.agent.id]?.enabled_skills || [];
    const changes=[...new Set([...original,...current])].filter(key=>original.includes(key)!==current.includes(key)).map(skill_key=>({agent_id:agent.agent.id,skill_key,enabled:original.includes(key)}));
    if(changes.length) await invoke('apply_skill_assignments',{changes,dryRun:false});
  }
  for(const agent of project.agents){
    const current=(await invoke('get_sync_data')).config.projects.find(p=>p.id===project.id).agents.find(a=>a.agent_id===agent.agent_id).enabled_skills;
    const changes=[...new Set([...current,...agent.enabled_skills])].filter(key=>current.includes(key)!==agent.enabled_skills.includes(key)).map(skill_key=>({agent_id:agent.agent_id,skill_key,enabled:agent.enabled_skills.includes(skill_key)}));
    if(changes.length) await invoke('apply_project_assignments',{projectId:project.id,agentId:agent.agent_id,changes,dryRun:false});
  }
  await cdp('Page.reload');
  await wait(()=>!!document.querySelector('.workspaces'),'恢复测试配置的项目工作区未重载');
  await invoke('delete_preset',{id:preset.id}); await invoke('delete_preset',{id:legacyPreset.id});
  // 57项真实技能跨页夹具：二级目录选择涵盖隐藏页，一级目录反选保留范围边界。
  const selectionDir=path.join(before.config.skills_root,'99-批量回归');
  assert(before.config.skills_root.includes('agentskillhub-skills-'),'批量回归只能写隔离技能库');
  await mkdir(selectionDir);
  try {
    for(let i=0;i<57;i++) {
      const folder=path.join(selectionDir,i<55?'01-一组':'02-二组','selection-'+i);
      await mkdir(folder,{recursive:true});
      await writeFile(path.join(folder,'SKILL.md'),'---\nname: selection-'+i+'\ndescription: 批量选择跨页回归\n---\n# test\n');
    }
    await navigation('技能库'); await cdp('Page.reload');
    await wait(()=>document.querySelectorAll('.category-chips button').length>0,'技能库重载失败');
    await setField('input[aria-label="搜索技能"]','');
    await dom(()=>[...document.querySelectorAll('.category-chips button')].find(b=>b.textContent.startsWith('批量回归')).click());
    await click('批量选择');
    await click('全选目录 批量回归 / 一组');
    assert((await dom(()=>document.querySelector('.selection-count').textContent)).includes('55 / 57'),'二级目录全选应包含分页外成员');
    await click('存为场景包');
    await setField('.preset-modal input.input','跨页选择包'); await click('保存场景包');
    await wait(()=>!document.querySelector('.preset-modal'),'跨页保存失败');
    const selectedPreset=(await invoke('get_sync_data')).config.presets.find(p=>p.name==='跨页选择包');
    assert.equal(selectedPreset.skills.length,55);
    assert(selectedPreset.skills.every(key=>key.startsWith('99-批量回归/01-一组/')));
    await click('反选一级目录 批量回归');
    assert((await dom(()=>document.querySelector('.selection-count').textContent)).includes('2 / 57'),'一级目录反选应覆盖全部57项');
    await click('全选一级目录 批量回归');
    assert((await dom(()=>document.querySelector('.selection-count').textContent)).includes('57 / 57'));
    await click('反选目录 批量回归 / 一组');
    assert((await dom(()=>document.querySelector('.selection-count').textContent)).includes('2 / 57'),'二级反选不得改动同一级下其他目录');
    await shot('v144-library-selection');
    await dom(()=>[...document.querySelectorAll('.selected-actions button')].find(b=>b.textContent.startsWith('批量分配')).click());
    assert((await dom(()=>document.querySelector('.assign-dialog').textContent)).includes('本次选中的 2 个技能'),'批量分配仅含已勾选技能');
    await click('取消');
    await click('完成选择');
    assert(!await dom(()=>!!document.querySelector('.selected-actions')));
    await invoke('delete_preset',{id:selectedPreset.id});
    checks.push('57项跨页批量选择：二级目录全选/反选与一级目录全选/反选覆盖分页外成员；保存与分配仅包含勾选技能');
  } finally { await rm(selectionDir,{recursive:true}); }
  await navigation('技能库'); await cdp('Page.reload');
  await wait(()=>!!document.querySelector('.skills-page'),'清理后重载失败');
  await navigation('项目工作区');
  checks.push('分类仅筛选与全选反选、旧分类包转明确成员、三点编辑删除菜单、场景包页纯模板管理、整包勾选取消与范围隔离、紧凑工作区四种窗口高度');
}
