import { reactive } from 'vue';
import { mcpSaveServer, type McpServer, type McpSource } from '../api/mcp';
import { useMcpChecks } from './useMcpChecks';
import { store, toast, ui, navigate } from '../store';

export interface McpInstallDraft {
  servers: McpServer[];
  agents: string[];
  existing: boolean;
  previous: (McpServer | null)[];
  direct?: { source: McpSource; server: McpServer };
}
export interface McpInstallation {
  id: string;
  draft: McpInstallDraft;
  state: 'checking' | 'saving' | 'completed' | 'ready' | 'failed' | 'cancelled';
  started: number;
  current: number;
  error: string;
  acknowledged: boolean;
}

export const mcpInstallations = reactive<McpInstallation[]>([]);
const { check, cancel } = useMcpChecks();
let sequence = 0;
export const installationWorking = (task: McpInstallation) => ['checking', 'saving'].includes(task.state);
export function openInstallation(task: McpInstallation) {
  ui.mcpInstallationId = task.id;
  navigate('mcp');
}
export function startMcpInstallation(draft: McpInstallDraft): McpInstallation {
  const duplicate = mcpInstallations.find(t => installationWorking(t) && t.draft.servers.some(s => draft.servers.some(next => next.name === s.name)));
  if (duplicate) throw new Error('此服务已有后台安装任务，请查看安装进度');
  if (mcpInstallations.length >= 32) throw new Error('请先关闭已完成的安装任务，再添加新任务');
  const task = reactive<McpInstallation>({id: 'mcp-install-' + (++sequence), draft: JSON.parse(JSON.stringify(draft)), state: 'checking', started: Date.now(), current: 0, error: '', acknowledged: false});
  mcpInstallations.push(task);
  void run(task);
  return task;
}
async function run(task: McpInstallation) {
  let saved = 0;
  try {
    for (const [index, server] of task.draft.servers.entries()) {
      task.current = index;
      if (server.config.disabled === true || server.config.enabled === false || server.config._hub_hosted) continue;
      const result = await check(server, true, true);
      if (task.state === 'cancelled') return;
      if (!['ok', 'connected'].includes(result.state)) throw new Error(server.name + '：安装/连接验证失败，尚未保存或分配。' + result.message + (result.details && result.details !== result.message ? '\n' + result.details : ''));
    }
    if (task.state === 'cancelled') return;
    if (task.draft.direct) task.state = 'ready';
    else {
      task.state = 'saving';
      for (const [index, server] of task.draft.servers.entries()) {
        await mcpSaveServer(server, {server: task.draft.previous[index] || null});
        saved++;
      }
      task.state = 'completed';
    }
    toast(task.draft.direct ? 'MCP 验证通过，可预览修改' : 'MCP 安装完成，已保存到服务库', 'success');
  } catch (error) {
    if (task.state === 'cancelled') return;
    task.state = 'failed'; task.error = String(error instanceof Error ? error.message : error);
    if (saved) task.error += '\n已有 ' + saved + ' 个服务保存成功，其余未保存。';
    toast('MCP 安装失败，可从后台任务继续编辑', 'info');
  } finally {
    if (saved) store.revision++;
  }
}
export function cancelMcpInstallation(task: McpInstallation) {
  if (task.state !== 'checking') return;
  task.state = 'cancelled';
  cancel(task.draft.servers[task.current]);
}
export function dismissMcpInstallation(task: McpInstallation) {
  const index = mcpInstallations.indexOf(task);
  if (index >= 0 && !installationWorking(task)) mcpInstallations.splice(index, 1);
}
