import assert from 'node:assert/strict';
import {renderMarkdown} from '../src/utils/markdown.ts';

/** 渲染必须在有限时间内返回；死循环会直接触发这里的超时。 */
function render(source) {
  const started = Date.now();
  const html = renderMarkdown(source);
  assert.ok(Date.now() - started < 2000, `渲染超时（疑似死循环）：${JSON.stringify(source)}`);
  return html;
}

// 回归：空标题 / 只有井号的标题曾让段落分支不消费行，界面被死循环卡死
for (const source of ['# ', '  # ', '###', '####   ', 'text\n# \nmore', '  # 缩进的空标题\n正文']) {
  render(source);
}
assert.equal(render('# 标题'), '<h1>标题</h1>');
assert.equal(render('  ## 缩进标题'), '<h2>缩进标题</h2>');
assert.equal(render('####### 七个井号'), '<p>####### 七个井号</p>', '超过六级不算标题');

// 原有结构不能被破坏
assert.match(render('# 标题\n\n正文段落'), /<h1>标题<\/h1>[\s\S]*<p>正文段落<\/p>/);
assert.match(render('```\n# 不是标题\n```'), /<pre><code># 不是标题<\/code><\/pre>/);
assert.match(render('- a\n- b'), /<ul><li>a<\/li><li>b<\/li><\/ul>/);
assert.match(render('> 引用'), /<blockquote>引用<\/blockquote>/);
assert.match(render('---'), /<hr \/>/);
assert.match(render('| a | b |\n| --- | --- |\n| 1 | 2 |'), /<table>/);
assert.match(render('**粗体** 与 `代码`'), /<strong>粗体<\/strong>[\s\S]*<code>代码<\/code>/);
assert.equal(render(''), '');

console.log('Markdown: 空/缩进标题不再死循环，标题、代码块、列表、表格渲染正常');
