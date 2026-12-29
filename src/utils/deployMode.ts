/** 技能部署方式：全局默认与按 Agent 覆盖的统一解析，供设置页、分配预览与列表提示共用。 */
export type DeployMode = "junction" | "copy";
export type DeployModePreference = "" | DeployMode;

export interface DeployModeAgentLike {
  id: string;
  name?: string;
}

export interface DeployModeConfigLike {
  default_deploy_mode?: string;
  agents?: DeployModeAgentLike[];
  agent_preferences?: Record<string, { deploy_mode?: string } | undefined>;
}

export interface DeployModeOverride {
  id: string;
  name: string;
  mode: DeployMode;
}

/** 全局默认部署方式；缺失或未知值按软连接处理。 */
export function globalDeployMode(config: DeployModeConfigLike | null | undefined): DeployMode {
  return config?.default_deploy_mode === "copy" ? "copy" : "junction";
}

/** 某 Agent 的单独覆盖；未设置或无效时返回空字符串（跟随全局默认）。 */
export function agentDeployOverride(
  config: DeployModeConfigLike | null | undefined,
  agentId: string
): DeployModePreference {
  const mode = config?.agent_preferences?.[agentId]?.deploy_mode;
  return mode === "copy" || mode === "junction" ? mode : "";
}

/** 某 Agent 实际生效的部署方式：单独覆盖优先，否则跟随全局默认。 */
export function effectiveAgentDeployMode(
  config: DeployModeConfigLike | null | undefined,
  agentId: string
): DeployMode {
  return agentDeployOverride(config, agentId) || globalDeployMode(config);
}

export function deployModeLabel(mode: DeployMode): string {
  return mode === "copy" ? "直接复制" : "软连接";
}

export function deployModePreferenceLabel(
  preference: DeployModePreference,
  fallback: DeployMode = "junction"
): string {
  return preference ? deployModeLabel(preference) : `跟随全局默认（${deployModeLabel(fallback)}）`;
}

/** 列出所有单独覆盖全局默认的 Agent（按配置中的 Agent 顺序，未登记的偏好排在后面）。 */
export function deployModeOverrides(
  config: DeployModeConfigLike | null | undefined
): DeployModeOverride[] {
  const preferences = config?.agent_preferences || {};
  const seen = new Set<string>();
  const result: DeployModeOverride[] = [];
  for (const agent of config?.agents || []) {
    seen.add(agent.id);
    const mode = agentDeployOverride(config, agent.id);
    if (mode) result.push({ id: agent.id, name: agent.name || agent.id, mode });
  }
  for (const id of Object.keys(preferences).sort()) {
    if (seen.has(id)) continue;
    const mode = agentDeployOverride(config, id);
    if (mode) result.push({ id, name: id, mode });
  }
  return result;
}

/** 把覆盖列表汇总成一行文案，例如“Codex（直接复制）、Claude Code（软连接）”。 */
export function describeDeployModeOverrides(overrides: DeployModeOverride[]): string {
  return overrides.map(item => `${item.name}（${deployModeLabel(item.mode)}）`).join("、");
}
