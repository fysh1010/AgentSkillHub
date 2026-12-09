import assert from 'node:assert/strict';
import {presetSkills,presetCoverage,presetUsageTargets,presetUsage} from '../src/utils/presets.ts';
const skills = [{key:'dev/code',category:'dev/tools'}, {key:'devops/build',category:'devops'}, {key:'doc/pdf',category:'doc'}, {key:'root',category:'(根)'}];
const preset = {id:'p',name:'project',skills:['doc/pdf','dev/code','missing'],categories:['dev'],updated_ts:0};
assert.deepEqual(presetSkills(preset,skills).map(s=>s.key),['dev/code','doc/pdf']);
assert.deepEqual(presetCoverage(['dev/code','doc/pdf'],['dev/code','unrelated']),{count:1,total:2,full:false,partial:true});
assert.deepEqual(presetCoverage(['dev/code','doc/pdf'],['dev/code','doc/pdf']),{count:2,total:2,full:true,partial:false});
assert.deepEqual(presetCoverage([],['dev/code']),{count:0,total:0,full:false,partial:false});
assert(!presetCoverage(['dev/code'],['doc/pdf']).full);
assert.deepEqual(presetSkills({...preset,skills:[],categories:['(根)']},skills).map(s=>s.key),['root']);

// 跨全局 + 所有项目的引用统计
const agents=[{agent:{id:'claude',name:'Claude Code'},assigned_skills:['dev/code','doc/pdf']},{agent:{id:'codex',name:'OpenAI Codex'},assigned_skills:[]}];
const config={agents:[{id:'claude',name:'Claude Code'},{id:'zcode',name:'Zcode'}],projects:[{id:'p1',name:'项目一',path:'D:/p1',agents:[{agent_id:'claude',enabled_skills:['dev/code']},{agent_id:'zcode',enabled_skills:['dev/code','doc/pdf']}]}]};
const targets=presetUsageTargets(agents,config);
assert.deepEqual(targets.map(t=>t.id),['global:claude','global:codex','p1:claude','p1:zcode']);
assert.equal(new Set(targets.map(t=>t.id)).size,targets.length,'跨范围目标 id 必须唯一');
assert.equal(targets[3].name,'Zcode','项目 Agent 名称取注册表');
const usage=presetUsage(['dev/code','doc/pdf'],targets);
assert.deepEqual(usage.referenced.map(t=>t.id),['global:claude','p1:claude','p1:zcode']);
assert.equal(usage.targets[0].coverage.full,true);
assert.deepEqual(usage.targets[2].coverage,{count:1,total:2,full:false,partial:true});
assert.deepEqual(usage.targets[1].coverage,{count:0,total:2,full:false,partial:false});
assert.equal(presetUsage([],targets).referenced.length,0,'空包不产生引用');
assert.equal(presetUsage(['dev/code'],targets).targets[0].coverage.full,true);
assert.equal(presetUsageTargets([],null).length,0,'无配置时只有传入的全局 Agent');
console.log('场景包：成员并集去重、分类边界、缺失技能忽略、完整/部分/空包分配、跨范围引用统计通过');
