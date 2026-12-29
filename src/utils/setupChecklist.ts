/**
 * 首次使用引导清单：由当前快照派生，不新增 IPC。
 * 必做步骤全部完成后引导自动消失；项目工作区是可选步骤，不影响完成判定。
 */
export interface SetupChecklistInput {
  /** 已完成过本机工具发现（存在扫描结果）。 */
  discovered: boolean;
  /** 已开启管理的 Agent 数。 */
  agents: number;
  /** 中央技能库技能数。 */
  skills: number;
  /** 已部署到 Agent 的技能数。 */
  deployed: number;
  /** 已登记的项目数。 */
  projects: number;
}

export type SetupStepId = "discover" | "agents" | "skills" | "deployed" | "projects";

export interface SetupStep {
  id: SetupStepId;
  label: string;
  hint: string;
  done: boolean;
  optional?: boolean;
}

export interface SetupChecklist {
  steps: SetupStep[];
  /** 必做步骤完成数。 */
  done: number;
  /** 必做步骤总数。 */
  total: number;
  /** 必做步骤是否全部完成。 */
  complete: boolean;
  /** 下一个待完成的必做步骤（全部完成时为 null）。 */
  nextStep: SetupStep | null;
}

export function setupChecklist(input: SetupChecklistInput): SetupChecklist {
  const steps: SetupStep[] = [
    { id: "discover", label: "发现本机 Agent 工具", hint: "扫描已安装的 AI Agent 与技能目录", done: input.discovered || input.agents > 0 },
    { id: "agents", label: "开启 Agent 管理", hint: "在「本机工具」中允许本工具管理配置", done: input.agents > 0 },
    { id: "skills", label: "准备技能库", hint: "从技能市场安装，或在技能库中新建技能", done: input.skills > 0 },
    { id: "deployed", label: "把技能部署到 Agent", hint: "在技能库或 Agent 分配页启用技能并应用", done: input.deployed > 0 },
    { id: "projects", label: "添加项目工作区（可选）", hint: "为某个项目文件夹单独配置技能", done: input.projects > 0, optional: true },
  ];
  const required = steps.filter(step => !step.optional);
  const done = required.filter(step => step.done).length;
  return {
    steps,
    done,
    total: required.length,
    complete: done === required.length,
    nextStep: required.find(step => !step.done) ?? null,
  };
}
