import type { McpMarketOrigin, McpMarketSource, McpServer } from '../api/mcp';

export interface InstallableListing {
  name: string;
  detail_slug?: string;
  config?: Record<string, unknown>;
  configurations?: McpServer[];
  remotes?: { type: string; url: string }[];
  packages?: { registryType: string; identifier: string }[];
}

export const marketServerName = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 150);
const sourceUrl = (url: string) => url.replace(/\/+$/, '');
export const marketOrigin = (source: McpMarketSource, listing: InstallableListing): McpMarketOrigin => ({
  source_id: source.id, source_url: source.url, listing_id: listing.detail_slug || listing.name,
});

function normalized(config: Record<string, unknown>): Record<string, unknown> {
  const out = { ...config };
  if (out.command && (!out.type || ['stdio', 'local'].includes(String(out.type))) || out.url && (!out.type || ['http', 'streamable-http'].includes(String(out.type)))) delete out.type;
  delete out.enabled; delete out.disabled;
  for (const key of ['env', 'headers']) if (out[key] && !Object.keys(out[key] as object).length) delete out[key];
  if (Array.isArray(out.args) && !out.args.length) delete out.args;
  return out;
}

function matches(template: unknown, actual: unknown): boolean {
  if (typeof template === 'string' && typeof actual === 'string') {
    const parts = template.split(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g);
    return new RegExp('^' + parts.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$', 's').test(actual);
  }
  if (Array.isArray(template)) return Array.isArray(actual) && template.length === actual.length && template.every((v, i) => matches(v, actual[i]));
  if (template && typeof template === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
    const expected = template as Record<string, unknown>, value = actual as Record<string, unknown>;
    return Object.keys(expected).length === Object.keys(value).length && Object.entries(expected).every(([key, v]) => Object.prototype.hasOwnProperty.call(value, key) && matches(v, value[key]));
  }
  return template === actual;
}

export function matchesMarketConfig(template: Record<string, unknown>, actual: Record<string, unknown>): boolean {
  // 通用解释器名称或全占位地址不足以证明是同一个服务。
  const identifiable = typeof template.url === 'string' && /^https?:\/\/[^/${}]+/.test(template.url)
    || typeof template.command === 'string' && Array.isArray(template.args) && template.args.some(a => typeof a === 'string' && a !== '-y' && a !== '--yes' && /[a-zA-Z0-9]/.test(a.replace(/\$\{[^}]+\}/g, '')));
  return !!identifiable && matches(normalized(template), normalized(actual));
}

export function installedMarketServer(listing: InstallableListing, source: McpMarketSource, servers: McpServer[], details: McpServer[] = []): McpServer | undefined {
  const origin = marketOrigin(source, listing);
  const linked = servers.find(s => s.market_origin?.source_id === origin.source_id && sourceUrl(s.market_origin.source_url) === sourceUrl(origin.source_url) && s.market_origin.listing_id === origin.listing_id);
  if (linked) return linked;
  const configs = [...(listing.config ? [listing.config] : []), ...(listing.configurations || details).map(s => s.config)];
  return servers.find(s => {
    if (s.market_origin) return false;
    if (configs.some(c => matchesMarketConfig(c, s.config))) return true;
    if (listing.remotes?.some(r => ['sse', 'streamable-http'].includes(r.type) && matchesMarketConfig({ type: r.type === 'sse' ? 'sse' : 'http', url: r.url }, { type: s.config.type, url: s.config.url }))) return true;
    // Registry 的固定包版本会更新；旧定义仍可按完整包名和原条目名称识别。
    if (s.name !== marketServerName(listing.name) || !/(^|[/\\])npx(?:\.cmd|\.exe)?$/i.test(String(s.config.command || ''))) return false;
    const args = Array.isArray(s.config.args) ? s.config.args.filter(a => a !== '-y' && a !== '--yes') : [];
    return listing.packages?.some(p => p.registryType === 'npm' && typeof args[0] === 'string' && (args[0] === p.identifier || args[0].startsWith(p.identifier + '@'))) || false;
  });
}

export function needsLegacyMarketDetail(listing: InstallableListing, servers: McpServer[]): boolean {
  if (!listing.detail_slug || listing.config || listing.configurations) return false;
  const leaf = marketServerName(listing.name.split('/').pop() || '').toLowerCase();
  if (leaf.length < 3) return false;
  return servers.some(s => !s.market_origin && (s.name.toLowerCase() === marketServerName(listing.name).toLowerCase() || s.name.toLowerCase() === leaf || s.name.toLowerCase().startsWith(leaf + '-')));
}
