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
  const target = async name => { assert(await dom(name => { const input=document.querySelector('input[aria-label="应用到 '+name+'"]'); if(!input || input.disabled) return false; input.click(); return true; },name)); };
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
  const iconAgent=before.agents.find(agent=>!preset.skills.some(key=>(before.config.agent_configs[agent.agent.id]?.enabled_skills||[]).includes(key)));
  assert(iconAgent,'隔离夹具需要一个空闲的全局 Agent');
  const iconName=iconAgent.agent.name;
  const iconSelector=card+' .assigned-agent[aria-label="'+iconName+'"]';
  await dom(s=>document.querySelector(s).click(),iconSelector);
  await wait(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true','点击 Agent 图标应直接分配完整场景包',iconSelector);
  let iconState=(await invoke('get_sync_data')).config.agent_configs[iconAgent.agent.id]?.enabled_skills||[];
  assert(preset.skills.every(key=>iconState.includes(key)),'Agent 图标应分配场景包全部技能');
  await dom(s=>document.querySelector(s).click(),iconSelector);
  await wait(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='false','再次点击图标应取消完整场景包',iconSelector);
  iconState=(await invoke('get_sync_data')).config.agent_configs[iconAgent.agent.id]?.enabled_skills||[];
  assert.deepEqual(iconState,before.config.agent_configs[iconAgent.agent.id]?.enabled_skills||[],'分配再取消应恢复原有技能');
  checks.push('场景包卡片 Agent 图标可直接分配和取消全局场景包');


  // 三点菜单真实展开，编辑保留原ID；删除取消不写入。
  assert(!await dom(s=>[...document.querySelectorAll(s+' .card-actions button')].some(b=>b.textContent==='查看 / 编辑'),card));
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

  // 同一应用窗口支持全局/项目；切换范围清理旧目标，预览取消不落盘。
  await dom(s=>document.querySelector(s+' .card-actions button').click(),card);
  await wait(()=>!!document.querySelector('.preset-apply-dialog'),'应用窗口未打开');
  await click('项目');
  await setField('select[aria-label="场景包目标项目"]',project.id);
  await target('Claude Code'); await click('预览变更');
  await wait(()=>!!document.querySelector('.preset-preview'),'项目预览未完成');
  assert.deepEqual((await invoke('get_sync_data')).config.projects,before.config.projects,'预览不得写项目');
  await click('全局');
  assert.equal(await dom(()=>document.querySelectorAll('.target-agents input:checked').length),0,'范围切换不得继承目标');
  await target('Codex'); await click('预览变更');
  await wait(()=>!!document.querySelector('.preset-preview'),'全局预览未完成');
  await shot('v144-apply-scope');
  assert.deepEqual((await invoke('get_sync_data')).config.agent_configs,before.config.agent_configs);
  await click('取消'); await wait(()=>!document.querySelector('.preset-apply-dialog'),'取消未关闭');

  await dom(s=>document.querySelector(s+' .card-actions button').click(),card);
  await click('项目'); await target('Claude Code'); await click('预览变更');
  await wait(()=>!!document.querySelector('.preset-preview'),'项目预览未完成'); await click('确认应用');
  await wait(()=>!document.querySelector('.preset-apply-dialog'),'项目应用未关闭');
  sync=await invoke('get_sync_data');
  assert(sync.config.projects[0].agents.find(a=>a.agent_id==='claude').enabled_skills.includes('包一层/再包一层/01-开发工程/web-design'));
  assert.deepEqual(sync.config.agent_configs,before.config.agent_configs);
  assert.deepEqual(sync.config.projects[0].agents.find(a=>a.agent_id==='codex'),before.config.projects[0].agents.find(a=>a.agent_id==='codex'));

  const projectsBeforeGlobalApply=(await invoke('get_sync_data')).config.projects;
  await dom(s=>document.querySelector(s+' .card-actions button').click(),card);
  await target('Codex'); await click('预览变更'); await wait(()=>!!document.querySelector('.preset-preview'),'全局预览未完成'); await click('确认应用');
  await wait(()=>!document.querySelector('.preset-apply-dialog'),'全局应用未关闭');
  sync=await invoke('get_sync_data');
  assert(sync.config.presets.find(p=>p.id===preset.id).skills.every(key=>sync.config.agent_configs.codex.enabled_skills.includes(key)));
  assert.deepEqual(sync.config.projects,projectsBeforeGlobalApply);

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

  // 恢复夹具原有分配，保证后续回归基于原状态。
  for (const agent of before.agents) {
    const original=before.config.agent_configs[agent.agent.id]?.enabled_skills || [];
    const current=(await invoke('get_sync_data')).config.agent_configs[agent.agent.id]?.enabled_skills || [];
    const changes=[...new Set([...original,...current])].filter(key=>original.includes(key)!==current.includes(key)).map(skill_key=>({agent_id:agent.agent.id,skill_key,enabled:original.includes(skill_key)}));
    if(changes.length) await invoke('apply_skill_assignments',{changes,dryRun:false});
  }
  for(const agent of project.agents){
    const current=(await invoke('get_sync_data')).config.projects.find(p=>p.id===project.id).agents.find(a=>a.agent_id===agent.agent_id).enabled_skills;
    const changes=[...new Set([...current,...agent.enabled_skills])].filter(key=>current.includes(key)!==agent.enabled_skills.includes(key)).map(skill_key=>({agent_id:agent.agent_id,skill_key,enabled:agent.enabled_skills.includes(skill_key)}));
    if(changes.length) await invoke('apply_project_assignments',{projectId:project.id,agentId:agent.agent_id,changes,dryRun:false});
  }
  await cdp('Page.reload');
  await wait(()=>!!document.querySelector('.workspaces'),'恢复测试配置的项目工作区未重载');
  const projectIconAgent=project.agents.find(agent=>!agent.enabled_skills.includes('05-文档知识库/data-analysis'));
  assert(projectIconAgent,'隔离项目需要一个未分配文档技能的 Agent');
  const projectIconName=before.config.agents.find(agent=>agent.id===projectIconAgent.agent_id)?.name||projectIconAgent.agent_id;
  await navigation('场景包');
  const projectCard='.preset-card[data-preset-id="'+legacyPreset.id+'"]';
  const projectIcon=projectCard+' .assigned-agent[aria-label="'+projectIconName+'"]';
  const projectBeforeIcon=(await invoke('get_sync_data')).config.projects.find(item=>item.id===project.id).agents.find(agent=>agent.agent_id===projectIconAgent.agent_id).enabled_skills;
  const globalBeforeIcon=(await invoke('get_sync_data')).config.agent_configs;
  await dom(s=>document.querySelector(s).click(),projectIcon);
  await wait(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='true','项目范围 Agent 图标应直接分配场景包',projectIcon);
  assert((await invoke('get_sync_data')).config.projects.find(item=>item.id===project.id).agents.find(agent=>agent.agent_id===projectIconAgent.agent_id).enabled_skills.includes('05-文档知识库/data-analysis'));
  assert.deepEqual((await invoke('get_sync_data')).config.agent_configs,globalBeforeIcon,'项目范围图标不得更改全局分配');
  await dom(s=>document.querySelector(s).click(),projectIcon);
  await wait(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='false','再次点击项目 Agent 图标应取消场景包',projectIcon);
  assert.deepEqual((await invoke('get_sync_data')).config.projects.find(item=>item.id===project.id).agents.find(agent=>agent.agent_id===projectIconAgent.agent_id).enabled_skills,projectBeforeIcon);
  await navigation('技能库');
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
    assert(!await dom(()=>document.querySelector('.selected-actions')));
    await invoke('delete_preset',{id:selectedPreset.id});
    checks.push('57项跨页批量选择：二级目录全选/反选与一级目录全选/反选覆盖分页外成员；保存与分配仅包含勾选技能');
  } finally { await rm(selectionDir,{recursive:true}); }
  await navigation('技能库'); await cdp('Page.reload');
  await wait(()=>!!document.querySelector('.skills-page'),'清理后重载失败');
  await navigation('项目工作区');
  checks.push('分类仅筛选与全选反选、旧分类包转明确成员、三点编辑删除菜单、全局/项目预览取消零写入、整包勾选取消与范围隔离、紧凑工作区四种窗口高度');
}
