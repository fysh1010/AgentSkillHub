import assert from 'node:assert/strict';
import {installedMarketServer,marketOrigin,matchesMarketConfig,needsLegacyMarketDetail} from '../src/utils/mcpMarketInstallation.ts';

const source={id:'fixture',url:'https://example.com/catalog',name:'Fixture',kind:'registry'};
const listing={name:'owner/analytics',detail_slug:'owner/analytics'};
const installed={name:'我的分析工具',config:{command:'npx',args:['-y','analytics@1.0.0']},market_origin:marketOrigin(source,listing)};
assert.equal(installedMarketServer(listing,source,[installed]),installed,'改名后仍按来源关联');
assert.equal(installedMarketServer({...listing,title:'新标题'},source,[installed]),installed);
assert.equal(installedMarketServer(listing,{...source,id:'another'},[installed]),undefined,'不同来源不能只按条目同名匹配');
assert.equal(installedMarketServer(listing,{...source,url:'https://other.com/catalog'},[installed]),undefined,'复用自定义源 ID 不沿用旧安装状态');
assert.equal(installedMarketServer(listing,source,[]),undefined,'删除本地定义后清除状态');

const template={command:'npx',args:['-y','analytics@1.0.0','--token','${API_KEY}'],env:{PATH_VALUE:'${PATH_VALUE}'}};
const actual={env:{PATH_VALUE:'D:/work'},args:['-y','analytics@1.0.0','--token','secret'],command:'npx',type:'stdio',disabled:true};
assert(matchesMarketConfig(template,actual),'兼容表单增加的 type、键顺序、禁用开关及填写的占位参数');
assert(!matchesMarketConfig(template,{...actual,args:['-y','other@1.0.0','--token','secret']}));
assert(!matchesMarketConfig({command:'python'},{command:'python'}),'通用解释器不足以识别服务');
assert(!matchesMarketConfig({url:'${URL}'},{url:'https://example.com/mcp'}));
assert(!matchesMarketConfig({url:'https://example.com/mcp'},{url:'https://exampleXcom/mcp'}),'固定值必须转义');
const legacy={name:'以前改过的名字',config:actual};
assert.equal(installedMarketServer({...listing,config:template},source,[legacy]),legacy);
assert.equal(installedMarketServer(listing,source,[legacy],[{name:'upstream-name',config:template}]),legacy,'聚合仓库详情配置匹配旧安装');
assert.equal(installedMarketServer({...listing,config:template},source,[{name:listing.name,config:{command:'other'}}]),undefined,'同名但不同配置不能误报');
assert.equal(installedMarketServer({name:'owner/analytics',packages:[{registryType:'npm',identifier:'@tools/analytics'}]},source,[{name:'owner-analytics',config:{command:'npx',args:['--yes','@tools/analytics@0.9.0']}}])?.name,'owner-analytics');
assert(needsLegacyMarketDetail(listing,[{name:'analytics',config:actual}]));
assert(!needsLegacyMarketDetail(listing,[installed]));
console.log('MCP market installation: origin, renamed entries, source isolation, deletion and legacy config matching passed');
