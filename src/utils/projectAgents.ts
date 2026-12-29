import type { Project, ProjectAgent } from "../types";

/** 与 projects::default_project_subdir 对齐；兼容早期配置中留空的项目目录。 */
const DEFAULT_DIRECTORIES: Record<string, string> = {
  claude: ".claude/skills", codex: ".codex/skills", cursor: ".cursor/skills",
  qwen: ".qwen/skills", qwenworkcn: ".qwen/skills", gemini: ".gemini/skills",
  workbuddy: ".workbuddy/skills", doubao: ".doubao/skills", "trae-cn": ".trae/skills", trae: ".trae/skills",
  "qoder-cn": ".qoder/skills", qoderCN: ".qoder/skills", "qoder-cli": ".qoder/skills",
  zcode: ".zcode/skills", copilot: ".github/skills",
  codebuddy: ".codebuddy/skills", "kimi-code": ".kimi-code/skills", kimi: ".kimi-code/skills",
};

/** 项目 Agent 的技能目录（相对项目根目录）。 */
export function projectAgentSubdir(agentId: string, skillsSubdir: string): string {
  return skillsSubdir.trim() || DEFAULT_DIRECTORIES[agentId] || ".agents/skills";
}

/** 项目 Agent 的技能目录绝对路径，用于展示、复制与打开。 */
export function projectAgentTargetPath(project: Project, agent: ProjectAgent): string {
  const root = project.path.replace(/[\\/]+$/, "");
  const subdir = projectAgentSubdir(agent.agent_id, agent.skills_subdir).replace(/\//g, "\\");
  return `${root}\\${subdir}`.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
}

/** 项目 Agent 部署方式的可读说明。 */
export function projectAgentModeLabel(mode: ProjectAgent["deploy_mode"]): string {
  return mode === "copy" ? "直接复制" : mode === "junction" ? "软连接" : "跟随全局默认";
}
