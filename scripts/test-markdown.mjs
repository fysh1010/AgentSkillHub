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

// 标准 Markdown（GFM）补充：frontmatter 不进入正文
assert.equal(render('---\nname: demo\ndescription: fixture\n---\n\n# 正文'), '<h1>正文</h1>');
assert.match(render('---\n不是元数据\n---'), /<hr \/>/, '非键值对 frontmatter 不应被吞掉');

// 表格：列对齐、转义竖线与行内代码
const tableHtml = render('| 名称 | 说明 | 数量 |\n| :--- | :---: | ---: |\n| `a\\|b` | **粗体** | 12 |');
assert.match(tableHtml, /<div class="md-table-wrap"><table>/);
assert.match(tableHtml, /<th style="text-align:left">名称<\/th><th style="text-align:center">说明<\/th><th style="text-align:right">数量<\/th>/);
assert.match(tableHtml, /<td style="text-align:left"><code>a\|b<\/code><\/td><td style="text-align:center"><strong>粗体<\/strong><\/td><td style="text-align:right">12<\/td>/);

// 嵌套列表、任务列表与有序起始序号
const listHtml = render('- 父项\n  - 子项\n    - 孙项\n- [x] 已完成\n- [ ] 未完成');
assert.match(listHtml, /<ul><li>父项<ul><li>子项<ul><li>孙项<\/li><\/ul><\/li><\/ul><\/li><li><label class="md-task"><input type="checkbox" disabled checked \/><span>已完成<\/span><\/label><\/li><li><label class="md-task"><input type="checkbox" disabled \/><span>未完成<\/span><\/label><\/li><\/ul>/);
assert.equal(render('3. 第三\n4. 第四'), '<ol start="3"><li>第三</li><li>第四</li></ol>');

// 代码块语言类、自动链接、图片与强调
assert.equal(render('```ts\nconst a = 1 < 2;\n```'), '<pre><code class="language-ts">const a = 1 &lt; 2;</code></pre>');
assert.match(render('<https://example.com/a?b=1&c=2>'), /<a href="https:\/\/example\.com\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">/);
assert.match(render('![图](https://example.com/a.png)'), /<img src="https:\/\/example\.com\/a\.png" alt="图" loading="lazy" referrerpolicy="no-referrer" \/>/);
assert.doesNotMatch(render('![图](javascript:alert(1))'), /<img/, '不安全图片地址不应渲染为标签');
assert.doesNotMatch(render('[x](javascript:alert(1))'), /<a /, '不安全链接不应渲染为链接');
assert.match(render('***粗斜体*** 与 _斜体_'), /<strong><em>粗斜体<\/em><\/strong>[\s\S]*<em>斜体<\/em>/);

console.log('Markdown: 空/缩进标题不再死循环，标准 GFM（标题、frontmatter、表格对齐、嵌套列表、代码块、链接图片）渲染正常');
