// 与 Rust 后端 models.rs 对齐的类型定义

export interface SkillInfo {
  name: string;
  category: string;
  key: string;
  path: string;
  description: string;
  has_scripts: boolean;
  size_bytes: number;
  modified_ts: number;
  healthy: boolean;
  /** 技能自带图标（data URL），为空时自动生成彩色分类图标 */
  icon_b64: string;
  /** 版本号（frontmatter version / metadata.version），空表示未知 */
  version: string;
}

/** 用户对某个技能的个性化标注（收藏 / 标签） */
export interface SkillUserMeta {
  starred: boolean;
  tags: string[];
}

/** 技能目录里的一个文件条目 */
export interface FileEntry {
  name: string;
  size_bytes: number;
  is_dir: boolean;
  risky: boolean;
}

/** 技能详情（SKILL.md 全文 + 文件清单） */
export interface SkillDetail {
  key: string;
  content: string;
  files: FileEntry[];
  risks: string[];
}

/** 应用内回收站里的一条记录 */
export interface TrashItem {
  name: string;
  key: string;
  size_bytes: number;
  deleted_ts: number;
  path: string;
}

export interface AgentDef {
  id: string;
  name: string;
  skills_dir: string;
  builtin: boolean;
}

export interface MachineAgent {
  id: string;
  name: string;
  skills_dir: string;
  resolved_dir: string;
  path_links: { path: string; target: string; scope: "directory" | "skill" }[];
  dir_exists: boolean;
  registered: boolean;
  known: boolean;
  shared: boolean;
  confidence: "confirmed" | "configured" | "possible" | "missing";
  install_dir: string;
  evidence: { kind: string; path: string }[];
  installed: boolean;
  management_enabled: boolean;
  executable_path: string;
  custom: boolean;
  deploy_mode?: string;
}

export interface CustomBuiltinSource {
  id: string;
  tool_name: string;
  name: string;
  skills_dir: string;
}

export interface BuiltinSource {
  id: string;
  name: string;
  group: string;
  skills_dir: string;
  resolved_dir: string;
  skill_count: number;
  skill_dirs: string[];
  cache_only: boolean;
  custom?: boolean;
}

export interface MachineInventory {
  home_dir: string;
  agents: MachineAgent[];
  sources: BuiltinSource[];
  warnings: string[];
  scanned_at: number;
  catalog_count: number;
}

export interface AgentPreference {
  enabled: boolean;
  executable_path: string;
  manual_confirmed: boolean;
  deploy_mode?: "" | "junction" | "copy";
}

export interface MarketSource {
  id: string;
  /** skillhub / modelscope / clawhub / skills-sh / skillsmp / github / directory */
  kind: string;
  name: string;
  /** GitHub owner/repo，或网站目录 URL。 */
  repo: string;
  subpath: string;
}

export interface MarketSkill {
  name: string;
  display_name: string;
  description: string;
  downloads: number;
  updated_ts: number;
  installed: boolean;
  reference: string;
  owner: string;
  icon: string;
  version: string;
  topics: string[];
  featured: boolean;
  owner_image: string;
  source_kind: string;
  security: string;
  icon_url: string;
  category: string;
  stars: number;
}

export interface MarketSkillDetail {
  description: string;
  version: string;
  changelog: string;
  owner_name: string;
  publisher_source: string;
  category: string;
  downloads: number;
  stars: number;
  installs: number;
  versions: number;
  created_ts: number;
  updated_ts: number;
  requires_api_key: boolean | null;
  pricing_type: string;
  files: { path: string; size_bytes: number }[];
  skill_md: string;
  preview_error: string;
}

export interface ExternalSkill {
  dir_name: string;
  name: string;
  description: string;
  size_bytes: number;
  healthy: boolean;
  path: string;
  /** 点开头目录（.system 等）——工具自带系统技能 */
  system: boolean;
}

export interface AgentStatus {
  assigned_skills: string[];
  assigned_modes?: Record<string, "junction" | "copy">;
  agent: AgentDef;
  dir_ok: boolean;
  is_parent_link: boolean;
  enabled_count: number;
  linked_count: number;
  parent_visible: number;
  external_count: number;
  drift: boolean;
  message: string;
  deploy_mode?: "junction" | "copy";
  link_count?: number;
  copy_count?: number;
}

export interface DiffItem {
  kind: string;
  skill_key: string;
  link_path: string;
  current_target: string | null;
  expected_target: string | null;
}

export interface DeployAction {
  kind: string;
  skill_key: string;
  link_path: string;
  target: string;
  ok: boolean;
  message: string;
}

export interface AgentConfig {
  enabled_skills: string[];
}

export interface SkillLinkBackup { id: string; agent_id: string; skill_key: string; original_path: string; link_path: string; backup_path: string; target: string; fingerprint: string }
export interface SkillLinkPreview { agent_id: string; skill_key: string; source_key: string; original_path: string; link_path: string; target: string; fingerprint: string }
export interface ProjectAgent {
  agent_id: string;
  /** 相对项目根目录的技能目录，如 .claude/skills */
  skills_subdir: string;
  /** "" 跟随全局默认 | junction | copy */
  deploy_mode: "" | "junction" | "copy";
  enabled_skills: string[];
  /** 已安装但暂停的技能；保留所属 Agent，重新启用时恢复。 */
  disabled_skills: string[];
  /** 关掉整个项目 Agent：保留分配清单，不再部署到项目目录，重新启用时恢复。 */
  paused?: boolean;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  agents: ProjectAgent[];
}

/** 项目根目录下已存在、但尚未登记到该项目的 Agent 目录候选 */
export interface ProjectAgentCandidate {
  agent_id: string;
  agent_name: string;
  /** 项目根目录下的 Agent 目录名，如 .zcode */
  dir_name: string;
  /** 建议的项目内技能目录，如 .zcode/skills */
  skills_subdir: string;
  has_skills_dir: boolean;
  skill_count: number;
}

/** 已登记项目 Agent 的目录存在性（只读检测）：用于识别被手动删除的 Agent 目录 */
export interface ProjectAgentDirState {
  agent_id: string;
  /** 项目内 Agent 顶层目录名，如 .kimi-code */
  dir_name: string;
  /** 相对项目根目录的技能目录，如 .kimi-code/skills */
  skills_subdir: string;
  /** 顶层 Agent 目录是否存在（真实目录，不是链接） */
  dir_exists: boolean;
  /** 技能目录是否存在（真实目录） */
  skills_dir_exists: boolean;
  /** 技能目录下的条目数 */
  skill_count: number;
}

/** 技能库多级文件夹的渲染节点 */
export interface FolderNode {
  id: string;
  name: string;
  count: number;
  skills: SkillInfo[];
  children: FolderNode[];
}

export interface AppConfig {
  skill_link_backups?: SkillLinkBackup[];
  builtin_sources?: CustomBuiltinSource[];
  skills_root: string;
  agents: AgentDef[];
  agent_preferences: Record<string, AgentPreference>;
  agent_configs: Record<string, AgentConfig>;
  market_sources?: MarketSource[];
  /** 用户对技能的个性化标注（收藏 / 标签），key 为技能 key */
  skill_meta?: Record<string, SkillUserMeta>;
  /** 每个 Agent 启用技能的常驻上下文预算（token 数） */
  token_budget?: number;
  /** 全局默认技能部署方式：junction（软连接）或 copy（直接复制） */
  default_deploy_mode?: "junction" | "copy";
  /** 项目级技能配置 */
  projects?: Project[];
  /** 是否启用系统托盘图标 */
  tray_enabled?: boolean;
}

export interface SyncResult {
  skills: SkillInfo[];
  agents: AgentStatus[];
  config: AppConfig;
  owned_skills: AgentOwnedSkill[];
}

export interface SkillAssignment {
  agent_id: string;
  skill_key: string;
  enabled: boolean;
  deploy_mode?: "" | "junction" | "copy";
}

export interface AgentOwnedSkill {
  agent_id: string;
  agent_name: string;
  skill: SkillInfo;
  linked: boolean;
  library_key: string | null;
  /** 与技能库同名条目的 SKILL.md 内容是否一致 */
  same_content: boolean;
}

export interface DeployResult {
  ok: boolean;
  actions: DeployAction[];
  summary: string;
}

export interface DeleteResult {
  skill_key: string;
  path: string;
  recycled: boolean;
  removed_links: DeployAction[];
  unassigned_agents: string[];
  warnings: string[];
  message: string;
  /** 应用内回收站条目名；可据此撤销删除 */
  trash_name: string;
}

/** 重命名 / 移动技能后的结果 */
export interface RelocateResult {
  key: string;
  updated_agents: number;
  /** 同步更新的项目级分配数量 */
  updated_projects: number;
  removed_links: number;
  /** 无法安全清理的项目链接等告警 */
  warnings: string[];
}

/** 技能正文搜索命中 */
export interface SkillSearchHit {
  skill_key: string;
  name: string;
  file: string;
  line: number;
  snippet: string;
}

// ================= 安全扫描 =================

/** 一条内容级安全命中 */
export interface SecurityFinding {
  file: string;
  /** 行号；文件级命中为 0 */
  line: number;
  category: string;
  level: string;
  pattern: string;
  snippet: string;
}

/** 单技能安全扫描报告 */
export interface SecurityReport {
  skill_key: string;
  level: string;
  findings: SecurityFinding[];
  scanned_files: number;
}

/** 技能列表 badge 用的轻量汇总 */
export interface SecuritySummaryItem {
  skill_key: string;
  level: string;
  high: number;
  medium: number;
  low: number;
}

// ================= Token 上下文预算 =================

/** 单个技能的 token 估算 */
export interface SkillTokens {
  skill_key: string;
  name: string;
  resident_tokens: number;
  body_tokens: number;
}

/** 单个 Agent 的 token 统计 */
export interface AgentTokenStats {
  agent_id: string;
  agent_name: string;
  enabled_count: number;
  resident_tokens: number;
  body_tokens: number;
  budget: number;
  over_budget: boolean;
  skills: SkillTokens[];
}

// ================= 环境清单导出/导入 =================

/** 清单导入结果 */
export interface ManifestImportResult {
  ok: boolean;
  message: string;
  missing_skills: number;
  /** 因项目路径在本机不存在而被跳过的项目数量 */
  skipped_projects?: number;
}
