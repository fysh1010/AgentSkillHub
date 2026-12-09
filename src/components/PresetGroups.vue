<script setup lang="ts">
import { computed } from 'vue';
import { store, isAssigned, hasExternalSkill, navigate, ui, skillIcon } from '../store';
import { presetSkills, presetCoverage } from '../utils/presets';
import type { SkillInfo, SkillAssignment } from '../types';
import SkillIcon from './SkillIcon.vue';

const props = defineProps<{ agentId: string; projectId?: string; keyword?: string; busy?: boolean }>();
const emit = defineEmits<{ detail: [skill: SkillInfo]; assign: [changes: SkillAssignment[]] }>();

const assignedKeys = computed(() => props.projectId
  ? store.config?.projects?.find(p => p.id === props.projectId)?.agents.find(a => a.agent_id === props.agentId)?.enabled_skills || []
  : store.skills.filter(s => isAssigned(props.agentId, s.key)).map(s => s.key));

const groups = computed(() => {
  const assigned = new Set(assignedKeys.value);
  return (store.config?.presets || []).map(preset => {
    const members = presetSkills(preset, store.skills);
    return { preset, members, coverage: presetCoverage(members.map(s => s.key), assignedKeys.value), assigned };
  }).filter(g => !props.keyword || `${g.preset.name} ${g.members.map(s => s.name + ' ' + s.key).join(' ')}`.toLowerCase().includes(props.keyword.trim().toLowerCase()));
});

/** 外部同名技能（仅全局 Agent）保持保留，不参与勾选。 */
function locked(skillKey: string) {
  return !props.projectId && hasExternalSkill(props.agentId, skillKey);
}

function toggle(id: string, event: Event) {
  const group = groups.value.find(g => g.preset.id === id);
  if (!group || props.busy || store.assigning) return;
  (event.target as HTMLInputElement).checked = group.coverage.full;
  const enabled = !group.coverage.full;
  emit('assign', group.members.flatMap(skill => {
    if (locked(skill.key)) return [];
    return group.assigned.has(skill.key) === enabled ? [] : [{ agent_id: props.agentId, skill_key: skill.key, enabled }];
  }));
}

/** 展开后逐个成员微调：场景包只是模板，成员仍按技能粒度分配。 */
function toggleMember(group: { assigned: Set<string> }, skill: SkillInfo, event: Event) {
  const current = group.assigned.has(skill.key);
  const input = event.target as HTMLInputElement;
  // 保存成功前保持已确认状态，避免留下浏览器原生勾选的假象。
  input.checked = current;
  if (props.busy || store.assigning || locked(skill.key)) return;
  emit('assign', [{ agent_id: props.agentId, skill_key: skill.key, enabled: !current }]);
}

function coverageLabel(coverage: { full: boolean; partial: boolean }) {
  return coverage.full ? '完整分配' : coverage.partial ? '部分分配' : '未分配';
}

function edit(id: string) { ui.presetId = id; navigate('presets'); }
</script>

<template>
 <section class="preset-groups" aria-label="选择场景包">
  <h3>场景包 <small>勾选整包即分配包内全部技能；展开后可逐个成员微调</small></h3>
  <details v-for="g in groups" :key="g.preset.id" class="preset-group" :data-preset-id="g.preset.id">
   <summary>
    <input type="checkbox" :checked="g.coverage.full" :indeterminate="g.coverage.partial" :disabled="busy || store.assigning || !g.members.length" :aria-label="`分配场景包 ${g.preset.name}`" @click.stop @change="toggle(g.preset.id, $event)" />
    <span class="package-symbol">▣</span>
    <b>{{ g.preset.name }}</b>
    <small :class="{ partial: !g.coverage.full }">{{ coverageLabel(g.coverage) }}</small>
    <span class="group-count">{{ g.coverage.count }} / {{ g.coverage.total }}</span>
   </summary>
   <div class="group-body">
    <label v-for="skill in g.members" :key="skill.key" class="member-row" :class="{ assigned: g.assigned.has(skill.key), locked: locked(skill.key) }" :title="locked(skill.key) ? '同名外部技能会保留，请在自有技能中处理' : skill.key">
     <input type="checkbox" :checked="g.assigned.has(skill.key)" :disabled="busy || store.assigning || locked(skill.key)" :aria-label="`${g.assigned.has(skill.key) ? '取消分配' : '分配'} ${skill.name}`" @change="toggleMember(g, skill, $event)" />
     <SkillIcon :name="skill.name" :identity="skill.key" :description="skill.description" :src="skillIcon(skill.path)" />
     <button type="button" class="member-name" @click.prevent="$emit('detail', skill)">{{ skill.name }}</button>
     <span class="member-state">{{ locked(skill.key) ? '外部技能' : g.assigned.has(skill.key) ? '已分配' : '待补齐' }}</span>
    </label>
    <p v-if="!g.members.length" class="member-empty">这个场景包还没有成员技能。</p>
    <button class="edit-package" type="button" @click="edit(g.preset.id)">查看 / 编辑场景包 →</button>
   </div>
  </details>
  <p v-if="!groups.length" class="empty-packages">{{ keyword ? '没有匹配的场景包' : '还没有场景包，可先到场景包页面创建。' }}</p>
 </section>
</template>

<style scoped>
.empty-packages { padding: 20px 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
.preset-groups { padding: 8px 0; margin-bottom: 8px; border-bottom: 1px solid var(--border); }
.preset-groups h3 { display: flex; gap: 9px; align-items: baseline; flex-wrap: wrap; font-size: 13px; margin: 0 0 8px; }
.preset-groups h3 small { font-size: 11px; color: var(--faint); font-weight: 400; }
.preset-group { border: 1px solid var(--border-soft); border-radius: 7px; margin: 6px 0; background: var(--panel); }
summary { display: flex; align-items: center; gap: 8px; cursor: pointer; padding: 9px 10px; font-size: 12px; list-style: none; }
summary::before { content: '▸'; color: var(--muted); }
details[open] > summary::before { content: '▾'; }
summary input { width: 15px; height: 15px; flex-shrink: 0; accent-color: var(--accent); }
.package-symbol { color: var(--accent); }
summary b { flex: 1; min-width: 0; overflow-wrap: anywhere; }
summary small { color: var(--green); font-size: 11px; flex-shrink: 0; }
summary small.partial { color: var(--amber); }
.group-count { color: var(--faint); font-size: 11px; font-variant-numeric: tabular-nums; flex-shrink: 0; }
.group-body { padding: 2px 10px 10px; font-size: 12px; }
.member-row { display: flex; align-items: center; gap: 8px; padding: 5px 4px; border-radius: 6px; cursor: pointer; }
.member-row:hover { background: var(--bg-soft); }
.member-row.locked { cursor: default; }
.member-row input { width: 14px; height: 14px; flex-shrink: 0; accent-color: var(--accent); }
.member-row :deep(.skill-icon) { width: 22px; height: 22px; border-radius: 6px; }
.member-name { flex: 1; min-width: 0; padding: 0; border: 0; background: none; color: var(--text); font: inherit; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
.member-name:hover { color: var(--accent); text-decoration: underline; }
.member-state { color: var(--muted); font-size: 11px; flex-shrink: 0; }
.member-row.assigned .member-state { color: var(--green); }
.member-empty { margin: 6px 0; color: var(--muted); font-size: 11px; }
.edit-package { margin-top: 8px; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 12px; cursor: pointer; }
.edit-package:hover { text-decoration: underline; }
</style>
