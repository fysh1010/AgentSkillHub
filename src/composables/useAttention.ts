import { computed } from "vue";
import { discovery, openAgentSettings, openSkillAllocation, navigate, store } from "../store";
import { agentDisplayStatus } from "../utils/agentStatus";

export interface AttentionItem {
  id: string;
  kind: "unassigned" | "drift" | "dir-missing" | "external" | "discovery";
  tone: "amber" | "red" | "blue";
  title: string;
  detail: string;
  actionLabel: string;
  agentId?: string;
}

/**
 * 把散落在总览、设置、分配视图里的异常收口成一份“需要处理”清单。
 * 全部由前端现有快照派生，不新增 IPC。
 */
export function useAttention() {
  // 库存未分配是正常状态，单独提供入口，不占用异常计数。
  const unassigned = computed(() => {
    const assignedKeys = new Set<string>();
    for (const cfg of Object.values(store.config?.agent_configs || {})) {
      for (const key of cfg.enabled_skills) assignedKeys.add(key);
    }
    for (const project of store.config?.projects || []) {
      for (const agent of project.agents) {
        for (const key of agent.enabled_skills) assignedKeys.add(key);
      }
    }
    return store.skills.filter((skill) => !assignedKeys.has(skill.key));
  });

  const items = computed<AttentionItem[]>(() => {
    const result: AttentionItem[] = [];
    if (discovery.error) {
      result.push({
        id: "discovery",
        kind: "discovery",
        tone: "red",
        title: "本机工具发现失败",
        detail: discovery.error,
        actionLabel: "检查 Agent 工具",
      });
    }

    for (const agent of store.agents) {
      const status = agentDisplayStatus(agent);
      if (status.kind === "missing") {
        result.push({
          id: `dir-${agent.agent.id}`,
          kind: "dir-missing",
          tone: "red",
          title: `${agent.agent.name} 的技能目录不可用`,
          detail: agent.agent.skills_dir,
          actionLabel: "设置路径",
          agentId: agent.agent.id,
        });
      } else if (status.kind === "drift") {
        result.push({
          id: `drift-${agent.agent.id}`,
          kind: "drift",
          tone: "amber",
          title: `${agent.agent.name} 有未部署的变更`,
          detail: agent.message || "配置与磁盘实际链接不一致",
          actionLabel: "去部署",
          agentId: agent.agent.id,
        });
      }
    }

    const external = store.ownedSkills.filter((s) => s.library_key);
    if (external.length) {
      const names = [...new Set(external.map((s) => s.agent_name))].slice(0, 3).join("、");
      result.push({
        id: "external",
        kind: "external",
        tone: "amber",
        title: `${external.length} 个外部技能与技能库同名`,
        detail: `来自 ${names}${new Set(external.map((s) => s.agent_name)).size > 3 ? " 等" : ""}，分配时会被保留并跳过`,
        actionLabel: "查看自有技能",
      });
    }

    return result;
  });

  const count = computed(() => items.value.length);
  const errorCount = computed(() => items.value.filter((item) => item.tone === "red").length);
  return { items, count, errorCount, unassigned };
}

/** 统一处理“需要处理”条目的跳转，避免每个页面各写一套。 */
export function resolveAttention(item: AttentionItem) {
  switch (item.kind) {
    case "unassigned":
      navigate("skills", { resource: "library", skillsUnassigned: true });
      break;
    case "drift":
      openSkillAllocation(item.agentId, "settings");
      break;
    case "dir-missing":
      openAgentSettings(item.agentId);
      break;
    case "external":
      navigate("agents", { agentTab: "owned" });
      break;
    case "discovery":
      openAgentSettings();
      break;
  }
}
