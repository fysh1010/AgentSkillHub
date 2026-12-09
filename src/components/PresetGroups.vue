<script setup lang="ts">
import { computed } from 'vue';
import { store, isAssigned, hasExternalSkill, navigate, ui } from '../store';
import { presetSkills, presetCoverage } from '../utils/presets';
import type { SkillInfo, SkillAssignment } from '../types';
const props = defineProps<{ agentId: string; projectId?: string; keyword?: string; busy?: boolean }>();
const emit = defineEmits<{ detail: [skill: SkillInfo]; assign: [changes: SkillAssignment[]] }>();
const groups = computed(() => {
 const assigned = props.projectId ? store.config?.projects?.find(p => p.id === props.projectId)?.agents.find(a => a.agent_id === props.agentId)?.enabled_skills || [] : store.skills.filter(s => isAssigned(props.agentId, s.key)).map(s => s.key);
 return (store.config?.presets || []).map(preset => {
  const members = presetSkills(preset, store.skills);
  return { preset, members, coverage: presetCoverage(members.map(s => s.key), assigned), assigned: new Set(assigned) };
 }).filter(g => !props.keyword || `${g.preset.name} ${g.members.map(s => s.name + ' ' + s.key).join(' ')}`.toLowerCase().includes(props.keyword.trim().toLowerCase()));
});
function toggle(id: string, event: Event) {
 const group = groups.value.find(g => g.preset.id === id);
 if (!group || props.busy || store.assigning) return;
 (event.target as HTMLInputElement).checked = group.coverage.full;
 const enabled = !group.coverage.full;
 emit('assign', group.members.flatMap(skill => {
  if (!props.projectId && hasExternalSkill(props.agentId, skill.key)) return [];
  return group.assigned.has(skill.key) === enabled ? [] : [{ agent_id: props.agentId, skill_key: skill.key, enabled }];
 }));
}
function edit(id: string) { ui.presetId = id; navigate('presets'); }
</script>
<template>
 <section class="preset-groups" aria-label="选择场景包">
  <h3>场景包 <small>勾选分配整包；取消将移除包内技能，重叠组合状态同步更新</small></h3>
  <details v-for="g in groups" :key="g.preset.id" class="preset-group" :data-preset-id="g.preset.id">
   <summary><input type="checkbox" :checked="g.coverage.full" :indeterminate="g.coverage.partial" :disabled="busy || store.assigning || !g.members.length" :aria-label="`分配场景包 ${g.preset.name}`" @click.stop @change="toggle(g.preset.id, $event)" /><span class="package-symbol">▣</span><b>{{ g.preset.name }}</b><small :class="{ partial: !g.coverage.full }">{{ g.coverage.full ? '完整分配' : g.coverage.partial ? '部分分配' : '未分配' }} · {{ g.coverage.count }} / {{ g.coverage.total }}</small></summary>
   <div class="group-body"><div v-for="skill in g.members" :key="skill.key"><button @click="$emit('detail', skill)">{{ skill.name }}</button><span>{{ g.assigned.has(skill.key) ? '已分配' : '待补齐' }}</span></div><button class="edit-package" @click="edit(g.preset.id)">查看 / 编辑场景包 →</button></div>
  </details>
  <p v-if="!groups.length" class="empty-packages">{{ keyword ? '没有匹配的场景包' : '还没有场景包，可先到场景包页面创建。' }}</p>
 </section>
</template>
<style scoped>
.empty-packages { padding: 20px 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
summary input { width: 15px; height: 15px; flex-shrink: 0; accent-color: var(--accent); }
.preset-groups{padding:8px 0;margin-bottom:8px;border-bottom:1px solid var(--border)}h3{display:flex;gap:9px;align-items:baseline;font-size:11px;margin:0 0 7px}h3 small{font-size:9px;color:var(--faint);font-weight:400}.preset-group{border:1px solid var(--border-soft);border-radius:7px;margin:4px 0;background:var(--panel)}summary{display:flex;align-items:center;gap:7px;cursor:pointer;padding:7px 8px;font-size:10px;list-style:none}summary::before{content:'▸';color:var(--muted)}details[open]>summary::before{content:'▾'}.package-symbol{color:var(--accent)}summary b{flex:1;overflow-wrap:anywhere}summary small{color:var(--green);font-size:9px}summary small.partial{color:var(--amber)}.group-body{padding:0 10px 8px;font-size:9.5px}.group-body>div{display:flex;justify-content:space-between;gap:8px;padding:4px 0}.group-body span{color:var(--muted)}button{border:0;background:none;color:var(--accent);font:inherit;cursor:pointer;text-align:left}.edit-package{margin-top:6px}
</style>
