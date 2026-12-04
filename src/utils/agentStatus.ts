import type { AgentStatus } from "../types";

type StatusInput = Pick<AgentStatus, "dir_ok" | "enabled_count" | "drift">;

export interface AgentDisplayStatus {
  kind: "waiting" | "missing" | "drift" | "synced";
  tone: "gray" | "red" | "amber" | "green";
  label: string;
  needsAttention: boolean;
}

/** 各页面使用同一份磁盘/配置语义，未首次部署不属于异常。 */
export function agentDisplayStatus(agent: StatusInput): AgentDisplayStatus {
  if (!agent.dir_ok) {
    return agent.enabled_count > 0
      ? { kind: "missing", tone: "red", label: "目录不可用", needsAttention: true }
      : { kind: "waiting", tone: "gray", label: "等待首次部署", needsAttention: false };
  }
  return agent.drift
    ? { kind: "drift", tone: "amber", label: "待同步", needsAttention: true }
    : { kind: "synced", tone: "green", label: "已同步", needsAttention: false };
}
