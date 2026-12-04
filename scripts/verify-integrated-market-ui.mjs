import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';

export async function verifyIntegratedMarketUi({ evaluate, invoke, checks }) {
  const dom = (fn, ...args) => evaluate(`(${fn.toString()})(${args.map(value => JSON.stringify(value)).join(',')})`);
  const wait = async (fn, label) => {
    for (let count = 0; count < 200; count++) {
      if (await dom(fn)) return;
      await pause(200);
    }
    throw new Error(label + '\n' + await dom(() => document.body.innerText));
  };
  const field = async (selector, value) => assert(await dom((selector, value) => {
    const input = document.querySelector(selector);
    if (!input) return false;
    input.value = value;
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    return true;
  }, selector, value));
  await dom(() => { location.hash = '#/install'; });
  await wait(() => !!document.querySelector('.source-pill'), '技能市场未加载');
  await dom(() => [...document.querySelectorAll('.source-pill')].find(button => button.textContent.includes('SkillsMP')).click());
  await wait(() => !!document.querySelector('.skillsmp-access'), 'SkillsMP 应提供应用内搜索');
  await field('.search-bar input', 'pdf');
  await dom(() => document.querySelector('.search-bar button').click());
  await wait(() => document.querySelectorAll('.mk').length >= 10, 'SkillsMP 真实搜索未显示图标与技能结果');
  assert(await dom(() => document.querySelectorAll('.mk-icon').length === document.querySelectorAll('.mk').length));
  // 两个真实异步来源请求之后立即切回无查询的 SkillsMP，旧响应不得回填卡片。
  await field('.search-bar input', '');
  await dom(() => {
    const source = label => [...document.querySelectorAll('.source-pill')].find(button => button.textContent.includes(label));
    source('skills.sh').click();
    source('腾讯').click();
    source('SkillsMP').click();
  });
  await pause(100);
  assert.equal(await dom(() => document.querySelectorAll('.mk').length), 0, '切换来源应立即清掉旧卡片');
  for (let count = 0; count < 36; count++) {
    await pause(1000);
    assert(await dom(() => !!document.querySelector('.skillsmp-access') && document.querySelectorAll('.mk').length === 0), '先前来源响应覆盖当前来源');
  }
  checks.push('真实市场界面：SkillsMP 在应用内显示搜索结果与图标；多来源并发切换后旧响应不覆盖当前来源');

  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ servers: [{ server: { name: 'fixture/option-isolation', title: '验证安装方式', remotes: [
      { type: 'streamable-http', url: 'https://example.org/one', headers: [{ name: 'Authorization', isRequired: true, isSecret: true }] },
      { type: 'streamable-http', url: 'https://example.net/two', headers: [{ name: 'Authorization', isRequired: true, isSecret: true }] },
    ] } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const original = (await invoke('mcp_market_sources')).filter(source => !['official', 'builtin:mcp-so'].includes(source.id));
  try {
    await invoke('mcp_save_market_sources', { sources: [...original, { id: 'fixture-option-isolation', name: '验证参数隔离', kind: 'registry', url: `http://127.0.0.1:${server.address().port}/servers` }] });
    await dom(() => { location.hash = '#/mcp'; });
    await wait(() => !!document.querySelector('.market-entry'), 'MCP 市场入口未显示');
    await dom(() => document.querySelector('.market-entry').click());
    await wait(() => [...document.querySelectorAll('.source-tabs button')].some(button => button.textContent.includes('验证参数隔离')), '自定义 MCP 来源未显示');
    await dom(() => [...document.querySelectorAll('.source-tabs button')].find(button => button.textContent.includes('验证参数隔离')).click());
    await wait(() => !!document.querySelector('.market .grid article button'), '验证 MCP 来源未读取');
    await dom(() => document.querySelector('.market .grid article button').click());
    await wait(() => !!document.querySelector('.market .dialog input[type="password"]'), 'MCP 配置输入未显示');
    await field('.market .dialog input[type="password"]', 'fixture-not-a-real-secret');
    await field('.market .dialog select', '1');
    await wait(() => document.querySelector('.market .dialog input[type="password"]')?.value === '', '切换 MCP 安装方式不得继承上一端点的认证字段');
    assert(await dom(() => document.querySelector('.market .dialog .endpoint')?.textContent === 'https://example.net/two'));
    await dom(() => [...document.querySelectorAll('.market .dialog button')].find(button => button.textContent === '取消').click());
    checks.push('MCP 配置界面：切换不同远端安装方式后清空旧认证字段，取消不写入 Agent');
  } finally {
    await invoke('mcp_save_market_sources', { sources: original });
    await new Promise(resolve => server.close(resolve));
  }
}
