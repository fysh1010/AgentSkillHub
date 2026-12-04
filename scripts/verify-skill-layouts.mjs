// 由 verify-skills.mjs --build --layouts-only 调用，共用独立配置、原生 WebView2 与临时技能库。
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile, lstat } from "node:fs/promises";
import path from "node:path";

export async function verifySkillLayouts({ cdp, dom, invoke, wait, navigation, click, setField, library, dirs, projectDir, root, output }) {
  const checks = [];
  const captures = [];
  const capture = async name => {
    const file = path.join(path.dirname(output), `skill-layout-${name}.png`);
    const shot = await cdp("Page.captureScreenshot", { format: "png" });
    await writeFile(file, Buffer.from(shot.data, "base64"));
    captures.push(file);
  };
  assert(await dom(() => document.querySelector('.logo-text span')?.textContent === '技能管理工具'));
  assert(await dom(() => !!document.querySelector('.window-titlebar') && !document.body.textContent.includes('本地 AI 工具管理')));
  await click('最大化');
  await wait(() => !!document.querySelector('button[aria-label="还原窗口"]'), '标题栏最大化未生效或权限缺失');
  await click('还原窗口');
  await wait(() => !!document.querySelector('button[aria-label="最大化"]'), '标题栏还原未生效');
  checks.push('原生标题栏最大化/还原通过；产品文案为技能管理工具');

  const agentIds = Object.keys(dirs);
  const skillAction = (name, selector) => dom((name, selector) => {
    const row = [...document.querySelectorAll('.skill-row')].find(row => row.querySelector('.skill-title')?.textContent === name);
    const button = row?.querySelector(selector);
    if (!button || button.disabled) return false;
    button.click(); return true;
  }, name, selector);
  const waitIdle = () => wait(() => [...document.querySelectorAll('.skill-assignment')].every(row => row.getAttribute('aria-busy') === 'false') && !document.querySelector('[aria-label="技能分配预览"]'), '技能图标操作未完成');
  const assertAssignments = async expected => {
    await waitIdle();
    const config = (await invoke('get_sync_data')).config;
    for (const id of agentIds) {
      assert.equal(!!config.agent_configs[id]?.enabled_skills.includes('dev-assistant'), expected.includes(id), `${id} 技能配置不符`);
      assert.equal(await lstat(path.join(dirs[id], 'dev-assistant')).then(stat => stat.isSymbolicLink(), () => false), expected.includes(id), `${id} 实际链接不符`);
    }
  };
  assert.equal(await dom(() => document.querySelector('.skill-row .allocation-icons')?.children.length), 8, '直接显示8个Agent图标');
  assert(await skillAction('dev-assistant', '[data-agent="claude"]'));
  await wait(() => document.querySelector('.skill-row [data-agent="claude"]')?.getAttribute('aria-pressed') === 'true', '单项图标未启用');
  await assertAssignments(['claude']);
  assert(await skillAction('dev-assistant', '[data-agent="claude"]'));
  await assertAssignments([]);
  const beforeCancelIcons = (await invoke('get_sync_data')).config;
  assert(await skillAction('dev-assistant', '[data-mode="all"]'));
  await wait(() => document.querySelectorAll('[aria-label="技能分配预览"] .preview-row').length === 8, '全选应预览全部8个Agent');
  await click('取消');
  assert.deepEqual((await invoke('get_sync_data')).config, beforeCancelIcons, '取消图标批量分配不得落盘');
  for (const [mode, expected] of [['all', agentIds], ['invert', []]]) {
    assert(await skillAction('dev-assistant', `[data-mode="${mode}"]`));
    await wait(() => !!document.querySelector('[aria-label="技能分配预览"] .preview-row'), '图标批量操作未预览');
    await click('确认应用');
    await assertAssignments(expected);
  }
  assert(await skillAction('dev-assistant', '[data-agent="claude"]'));
  await assertAssignments(['claude']);
  for (const [mode, expected] of [['invert', agentIds.filter(id => id !== 'claude')], ['none', []]]) {
    assert(await skillAction('dev-assistant', `[data-mode="${mode}"]`));
    await wait(() => !!document.querySelector('[aria-label="技能分配预览"] .preview-row'), '混合状态批量操作未预览');
    await click('确认应用');
    await assertAssignments(expected);
  }
  checks.push('常驻8个Agent图标，点击即时创建/移除真实Junction；全选/全不选/混合反选及预览取消通过');

  // 大库：分页必须限制实际 DOM 和翻译触发数量，分类/搜索仍作用于完整目录。
  const names = Array.from({ length: 121 }, (_, i) => `layout-fixture-${String(i).padStart(3, '0')}`);
  for (const name of names) {
    const dir = path.join(library, '布局验证', name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: 用于原生布局与性能验证的临时技能，测试筛选、选择、删除和恢复。\n---\n\n# 完整正文 ${name}\n`);
  }
  await dom(() => { localStorage.setItem('ash.autoTranslate', '0'); });
  await cdp('Page.reload');
  await wait(() => document.querySelector('.result-line')?.textContent.includes('124'), '大技能库未加载');
  await setField('.search-field input', 'layout-fixture');
  await wait(() => document.querySelectorAll('.skill-row').length === 48, '第一页应只挂载48条技能');
  assert(await dom(() => document.querySelector('.result-line')?.textContent.includes('121')));
  const geometry = [];
  for (const width of [1080, 1320, 1920]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const [label, columns] of [['三列布局', 3], ['四列布局', width === 1080 ? 3 : 4], ['列表布局', 1]]) {
      await click(label);
      const evidence = await dom(() => {
        const group = document.querySelector('.skill-group-rows');
        const styles = getComputedStyle(group);
        const main = document.querySelector('.main');
        const cards = [...group.querySelectorAll('.skill-row')].slice(0, 4);
        return { columns: styles.display === 'grid' ? styles.gridTemplateColumns.split(' ').length : 1,
          overflow: main.scrollWidth - main.clientWidth, rows: document.querySelectorAll('.skill-row').length,
          clipped: cards.some(card => card.scrollWidth > card.clientWidth + 1),
          iconRows: new Set([...cards[0].querySelectorAll('.agent-chip')].map(button => Math.round(button.getBoundingClientRect().top))).size,
          heights: cards.map(card => card.getBoundingClientRect().height) };
      });
      assert.equal(evidence.columns, columns, `${width} ${label} ${JSON.stringify(evidence)}`);
      assert(evidence.overflow <= 1 && !evidence.clipped, `${width} ${label} 不应横向溢出 ${JSON.stringify(evidence)}`);
      assert.equal(evidence.rows, 48);
      assert.equal(evidence.iconRows, 1, `${width} ${label} 8个Agent应在同一行显示`);
      const skillName = await dom(() => document.querySelector('.skill-title')?.textContent);
      assert(await skillAction(skillName, '[data-agent="claude"]'));
      await wait(() => document.querySelector('.skill-row [data-agent="claude"]')?.getAttribute('aria-pressed') === 'true', '点击图标后状态未更新');
      const heights = await dom(() => [...document.querySelectorAll('.skill-row')].slice(0, 4).map(card => card.getBoundingClientRect().height));
      assert(heights.every((height, i) => Math.abs(height - evidence.heights[i]) <= 1), '点击图标不得撑高当前卡片及同排卡片');
      assert(await skillAction(skillName, '[data-agent="claude"]'));
      await waitIdle();
      geometry.push({ width, label, ...evidence });
      if (width === 1320) await capture(label);
    }
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1320, height: 900, deviceScaleFactor: 1, mobile: false });
  await click('四列布局');
  await cdp('Page.reload');
  await wait(() => document.querySelector('.skill-groups')?.dataset.layout === 'grid4', '布局偏好重启后应保留');
  await click('下一页');
  await wait(() => document.querySelector('.skill-pagination')?.textContent.includes('49–96'), '第二页范围不正确');
  assert.equal(await dom(() => document.querySelectorAll('.skill-row').length), 48);
  await click('下一页');
  await wait(() => document.querySelectorAll('.skill-row').length === 25, '最后一页应显示剩余25条');
  await setField('.search-field input', 'layout-fixture-120');
  await wait(() => document.querySelectorAll('.skill-row').length === 1, '搜索应包含其他页的技能并重置分页');
  checks.push('121项技能仅挂载48项；分页与布局偏好通过，1080/1320/1920下8个Agent单行显示，点击后整行卡片高度保持');

  await setField('.search-field input', 'layout-fixture');
  await click('批量管理');
  await dom(() => document.querySelector('.select-all input').click());
  assert(await dom(() => document.querySelector('.selection-count')?.textContent.includes('121 / 121')));
  await setField('.search-field input', 'layout-fixture-00');
  assert(await dom(() => document.querySelector('.selection-count')?.textContent.includes('0 / 10')), '筛选改变应清空隐藏选择');
  await dom(() => document.querySelector('.select-all input').click());
  await click('删除所选 10');
  assert.equal(await dom(() => document.querySelectorAll('.delete-targets li').length), 10);
  const beforeCancel = (await invoke('get_sync_data')).config;
  await click('取消');
  assert.deepEqual((await invoke('get_sync_data')).config, beforeCancel);
  assert((await lstat(path.join(library, '布局验证', names[0], 'SKILL.md'))).isFile());
  checks.push('全选覆盖全部筛选结果，筛选变化清空隐藏选择；删除确认列出完整目录，取消不写配置或文件');

  await click('完成选择');
  const deleteKeys = names.slice(0, 3).map(name => `布局验证/${name}`);
  await invoke('apply_skill_assignments', { changes: [{ agent_id: 'claude', skill_key: deleteKeys[0], enabled: true }], dryRun: false });
  const project = await invoke('save_project', { project: { id: '', name: '批量删除验证', path: projectDir, agents: [] } });
  const projectId = project.projects.find(item => item.name === '批量删除验证').id;
  await invoke('save_project_agent', { projectId, agent: { agent_id: 'codex', skills_subdir: '.codex/skills', deploy_mode: 'junction', enabled_skills: [] } });
  await invoke('apply_project_assignments', { projectId, agentId: 'codex', changes: [{ agent_id: 'codex', skill_key: deleteKeys[1], enabled: true }], dryRun: false });
  await cdp('Page.reload');
  await wait(() => document.querySelectorAll('.skill-row').length === 10, '重载应保留筛选');
  await click('批量管理');
  await dom(names => {
    for (const row of document.querySelectorAll('.skill-row')) {
      if (names.includes(row.querySelector('.skill-title')?.textContent)) row.querySelector('.skill-select input').click();
    }
  }, names.slice(0, 3));
  await click('删除所选 3');
  await capture('批量删除确认');
  await click('确认删除');
  await wait(() => !document.querySelector('.delete-skill-modal') && document.querySelectorAll('.skill-row').length === 7, '批量删除未完成');
  const snapshot = await invoke('get_sync_data');
  assert(deleteKeys.every(key => !snapshot.skills.some(skill => skill.key === key)));
  assert(Object.values(snapshot.config.agent_configs).every(config => config.enabled_skills.every(key => !deleteKeys.includes(key))));
  assert(snapshot.config.projects.every(project => project.agents.every(agent => agent.enabled_skills.every(key => !deleteKeys.includes(key)))));
  assert(await lstat(path.join(dirs.claude, names[0])).then(() => false, () => true));
  assert(await lstat(path.join(projectDir, '.codex/skills', names[1])).then(() => false, () => true));
  const trash = await invoke('list_trash');
  assert(deleteKeys.every(key => trash.some(item => item.key === key)));
  await click('还原技能');
  await wait(() => document.querySelectorAll('.skill-row').length === 10, '批量恢复未完成');
  for (const name of names.slice(0, 3)) assert((await readFile(path.join(library, '布局验证', name, 'SKILL.md'), 'utf8')).includes(`完整正文 ${name}`));
  checks.push('真实批量删除清理全局和项目Junction/配置，3项进入应用内回收站；批量还原保留正文');

  // 失败项与成功项分别处理，禁止将部分成功报告为全部成功。
  await invoke('apply_skill_assignments', { changes: [{ agent_id: 'claude', skill_key: deleteKeys[0], enabled: true }], dryRun: false });
  await invoke('set_agent_management', { agentId: 'claude', enabled: false });
  await cdp('Page.reload');
  await wait(() => document.querySelectorAll('.skill-row').length === 10, '失败分支验证未加载');
  await click('批量管理');
  await dom(names => {
    for (const row of document.querySelectorAll('.skill-row')) {
      if (names.includes(row.querySelector('.skill-title')?.textContent)) row.querySelector('.skill-select input').click();
    }
  }, names.slice(0, 2));
  await click('删除所选 2');
  await click('确认删除');
  await wait(() => document.querySelectorAll('.delete-targets li').length === 1 && !!document.querySelector('.delete-failures'), '部分失败应保留失败项目与原因');
  assert((await lstat(path.join(library, '布局验证', names[0], 'SKILL.md'))).isFile());
  assert((await lstat(path.join(dirs.claude, names[0]))).isSymbolicLink());
  assert(await lstat(path.join(library, '布局验证', names[1])).then(() => false, () => true));
  await invoke('set_agent_management', { agentId: 'claude', enabled: true });
  await click('确认删除');
  await wait(() => !document.querySelector('.delete-skill-modal') && document.querySelectorAll('.skill-row').length === 8, '重试应只处理失败项目');
  const remainingTrash = await invoke('list_trash');
  for (const item of remainingTrash) await invoke('restore_trash', { name: item.name });
  checks.push('批量部分失败保留受保护技能源与链接，列出原因；重试只处理失败项');
  await cdp('Page.reload');
  await wait(() => document.querySelectorAll('.skill-row').length === 10, '恢复失败分支夹具后应重新显示全部技能');
  await navigation('仪表盘');
  await capture('仪表盘');
  await navigation('技能库');
  await setField('.search-field input', 'layout-fixture');
  await click('三列布局');
  await capture('技能库');
  await cdp('Performance.enable');
  await cdp('HeapProfiler.collectGarbage');
  const metrics = (await cdp('Performance.getMetrics')).metrics;
  const values = Object.fromEntries(metrics.filter(item => ['JSHeapUsedSize', 'JSHeapTotalSize', 'Nodes', 'Documents'].includes(item.name)).map(item => [item.name, item.value]));
  const report = { ok: true, checks, geometry, metrics: values, captures, fixture: root };
  await writeFile(path.join(path.dirname(output), 'skill-layout-validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
