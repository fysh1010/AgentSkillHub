// 优先保留来源的功能分类；无分类时根据名称、标签及说明补充。
const labels: Record<string, string> = {
  'ai-agent': 'AI 与 Agent', 'dev-programming': '开发编程', development: '开发编程',
  'office-efficiency': '办公协作', productivity: '办公协作', 'business-ops': '商业运营',
  education: '教育学习', professional: '专业服务', 'content-creation': '内容创作',
  'knowledge-management': '搜索与知识', knowledge: '搜索与知识', 'life-service': '生活服务',
  'data-analysis': '数据分析', 'design-media': '设计与媒体', creative: '设计与媒体',
  aiml: 'AI 与 Agent', analyticscomputing: '数据分析', database: '数据库',
  storage: '云服务与运维', security: '安全', network: '云服务与运维',
  'browser-automation': '浏览器与自动化', 'calendar-management': '办公协作',
  communication: '办公协作', 'developer-tools': '开发编程', 'entertainment-and-media': '设计与媒体',
  finance: '金融财务', AIGC: '内容创作', Search: '搜索与知识', search: '搜索与知识',
  'knowledge-and-memory': '搜索与知识', 'location-services': '地图与位置',
  'travel-and-transportation': '出行服务', other: '其他功能',
  位置服务: '地图与位置', 内容生成: '内容创作', 协作沟通: '办公协作', 大数据: '数据分析',
  开发者工具: '开发编程', 搜索工具: '搜索与知识', 数据查询: '数据分析', 文件管理: '文件管理',
  浏览器自动化: '浏览器与自动化', 源码管理: '开发编程', 火山引擎云原生: '云服务与运维',
};
const rules: [string, RegExp][] = [
  ['地图与位置', /地图|导航|地理|\b(map|maps|location|geocod)\b/i],
  ['安全', /安全|合规|审计|security|compliance|cloud-trail/i],
  ['数据库', /数据库|\b(sql|mysql|postgres|redis|mongo|database|supabase)\b/i],
  ['设计与媒体', /图表|可视化|图片|视频|音频|设计|chart|visualiz|infographic|image|video|music|podcast|design|gpt-vis|antv-/i],
  ['办公协作', /飞书|办公|文档解析|会议|lark|feishu|office|document-parser|docmind|\bppt\b|\bpdf\b/i],
  ['搜索与知识', /搜索|检索|知识|研究|search|knowledge|research|literature|paper-review|\brag\b/i],
  ['数据分析', /数据分析|实验|data-analysis|analytics|experiment|famou/i],
  ['云服务与运维', /云|运维|部署|cloud|volcengine|alibabacloud|billing|deploy|devops|storage|compute|container|network|monitor/i],
  ['开发编程', /编程|代码|测试|开发|code|program|frontend|browser|test|git|debug|api|development/i],
  ['AI 与 Agent', /模型|智能体|agent|model|skill|\bai\b/i],
];
export function marketCategory(category = '', topics: string[] = [], text = ''): string {
  if (labels[category]) return labels[category];
  if (category && !['github', '本周趋势', '精选服务', 'tools', 'core', 'specialized', 'public'].includes(category)) {
    const match = rules.find(([, pattern]) => pattern.test(category));
    if (match) return match[0];
    // 来源明确给出的分类不丢弃。
    return category;
  }
  return rules.find(([, pattern]) => pattern.test(topics.join(' ') + ' ' + text))?.[0] || '其他功能';
}
