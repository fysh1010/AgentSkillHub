# 项目工作区 + 场景包：4 项体验修复方案

## Context（为什么做）

用户在实际使用中反馈了 4 个具体问题（附截图）：

1. 场景包「已经引用过」没有任何标记 —— 用户看不出某个包是否已经被某些 Agent 用过，容易重复分配或漏分配。
2. 项目工作区整页字号/控件太小（大量 9px~10.5px），阅读吃力。
3. 「添加 Agent」表单被放在右侧主区域最顶部，用户根本注意不到。
4. 项目目录里可能已经存在 Agent 目录（例如用过 Zcode / Claude 一次，留下 `.zcode` / `.claude`，但没有技能），当前完全不识别，用户必须手工回忆并添加。

本轮**只做这 4 项修复**，不做产品结构收敛（工作台/资源中心/部署管理四入口、场景包改纯模板、统一分配入口、重做三栏工作区）——那部分等本轮确认后单独规划，避免两套改动互相冲突。

已确认的取舍（用户选择）：
- 放大范围 = 整个项目工作区页面（左侧树 + 表单/弹窗 + 当前 Agent 设置 + 内嵌技能/场景包面板）。
- 已引用标记位置 = 场景包页卡片 + 应用场景包弹窗（下拉 + 目标 Agent 列表）。
- 添加 Agent = 改为弹窗；自动识别 = 提示 + 一键添加（**不自动写配置**）。

---

## 现状关键事实（已核实）

- `src/utils/presets.ts`：`presetSkills(preset, skills)` 展开成员；`presetCoverage(keys, assigned)` → `{ count, total, full, partial }`。
- `src/views/Presets.vue`：L30-46 `targetScope` / `targetAgents`（**只覆盖当前 scope**）；L48-60 `rows` 为每个包算 `targets[].coverage`；L170-179 卡片 `assigned-row`（Agent 图标 complete/partial/empty + "X/Y 个目标已分配"）。
- `src/components/PresetApplyDialog.vue`：`agents`（L26-29）、`rows`（L31-38，已跳过已分配/外部同名）、L106 场景包 `<select>`、L109-110 `.target-agents` 勾选网格。
- `src/components/PresetGroups.vue`：已有「完整分配/部分分配/未分配 · count/total」，字号 9~11px；**同时**被 `AgentConfig.vue`（非内嵌）和 `ProjectSkillDrawer.vue`（内嵌）使用。
- `src/views/Workspaces.vue`：L114-156 项目 Agent 逻辑（`available` 基于 `store.agents`、`showAgentForm`、`requestAddAgent`、`addAgent`）；L234-253 顶部内联 `agent-form`；L262-278 已有「添加项目」弹窗结构可复用；L190-200 `checkDirectory()`。
- `src/components/ProjectSkillDrawer.vue` L194-216：`.embedded ...` 一批 9~11px 覆盖。
- `src-tauri/src/commands/projects.rs`：`default_project_subdir(agent_id)`（L20-35）、`safe_subdir`（L38-62）、`resolve_project_dir`（L70-96，拒绝中间目录链接）、`save_project_agent`（L437-472，要求 agent 在 `cfg.agents` 中，**不创建目录**）；测试用 `crate::commands::test_scratch`。
- `src-tauri/src/lib.rs` L94-198：`invoke_handler` 注册表。
- `deploy::is_junction(path)`（deploy.rs L154）可复用判断链接。

### 必须兼容的既有验证脚本（不要打破）

- `scripts/verify-skills.mjs`：
  - `click('为项目 X 添加 Agent')` → 树行 ＋ 按钮的 `aria-label` 必须保持。
  - `setField('select[aria-label="选择 Agent"]', ...)` → 弹窗内 select 的 `aria-label` 必须保持「选择 Agent」。
  - `click("添加 Agent")` → **精确文本匹配** `button/summary` 的 `textContent.trim()`；因此页面上除弹窗提交按钮外，不能出现文本恰为「添加 Agent」的可见按钮（空态按钮请写成「＋ 添加 Agent」）。
  - `.project-assignment-inline` 只能有 1 个；`.project-directory-error` 行为不变。
- `scripts/verify-presets.mjs` L53：断言 `cardHeight < 250`、`columns >= 4`、hero 高度 < 100 → **卡片上不能新增一行**（把「已引用」徽标放进标题行）。
  - 弹窗 `.target-agents input[aria-label="应用到 X"]`、`input:checked` 计数语义不能变。

---

## Step 1　共享「引用」计算（`src/utils/presets.ts` + `scripts/test-presets.mjs`）

在 `src/utils/presets.ts` 追加两个**纯函数**（不 import store，保持可被 `scripts/test-presets.mjs` 直接加载）：

```ts
export interface PresetUsageTarget {
  id: string; agentId: string; name: string; context: string; projectId: string; skills: string[];
}
export function presetUsageTargets(agents: AgentStatus[], config: AppConfig | null): PresetUsageTarget[]
export function presetUsage(keys: string[], targets: PresetUsageTarget[]): {
  targets: (PresetUsageTarget & { coverage: ReturnType<typeof presetCoverage> })[];
  referenced: ...; // coverage.count > 0
}
```

要点：
- 先放全局（`agents[].agent.id` / `assigned_skills`，`context: '全局'`，`projectId: ''`），再遍历 `config.projects[].agents[]`（`enabled_skills`，`context: 项目名`，`projectId`）；`id` 用 `global:<agentId>` / `<projectId>:<agentId>` 保证唯一。
- 项目 Agent 显示名取 `config.agents` 中的 `name`，缺失回退 `agent_id`。
- 不使用 `store` 的 `isAssigned`（索引），统一基于传入数组，便于测试。
- `scripts/test-presets.mjs` 追加断言：跨全局 + 多项目去重、部分引用计数、0 成员包不产生 `full`。

## Step 2　场景包「已引用」标记

**`src/views/Presets.vue`**
- 新增 `allTargets = computed(() => presetUsageTargets(store.agents, store.config))`（只算一次）；`rows` 里加 `usage: presetUsage(skills, allTargets.value)`。
- 卡片标题行（`.card-title`）内追加徽标，**不新增行**（守住 `cardHeight < 250`）：
  `{{ members.length }} 个有效技能` 之后加 `<b class="usage-badge" :class="{ none: !row.usage.referenced.length }" :title="引用明细">已引用 N</b>`；`N=0` 时显示「未被引用」并用 `--faint`。
  徽标样式复用 `.card-tags span` 胶囊（padding 1px 6px、font 9px），full 用 `--green`、partial 用 `--amber`。
- `assigned-row` / `toggleTarget` / `targetScope` **保持不动**（当前 scope 的快捷开关行为不能回归）。

**`src/components/PresetApplyDialog.vue`**
- 新增 `usageById = computed(() => new Map(presets.map(p => [p.id, presetUsage(memberKeys(p), targets)])))`；`<option>` 文案改为 `{{ item.name }}` +（已引用时）` · 已引用 N`（option 只能纯文本）。
- 目标 Agent 每个 `label` 内追加 `<small class="cov">`：按**当前 scope** 显示 `已完整应用 / 部分应用 x/y / 未应用`（全局走 `isAssigned`，项目走 `project.agents[].enabled_skills`，复用 `presetCoverage`）；`title` 提示「其他范围已引用 N」。
- **不改** `rows` / `changes` / `signature` / `selected` 逻辑，`aria-label="应用到 X"` 保持不变。
- `.target-agents` 的 `minmax(175px, 1fr)` → `minmax(210px, 1fr)`，避免状态文字换行。

## Step 3　后端：识别项目内已存在的 Agent 目录

**`src-tauri/src/commands/projects.rs`**

新增（结构体放本文件，`Serialize` only，字段 snake_case）：

```rust
#[derive(Debug, Clone, Serialize)]
pub struct ProjectAgentCandidate {
    pub agent_id: String,
    pub agent_name: String,
    pub dir_name: String,      // ".zcode"
    pub skills_subdir: String, // ".zcode/skills"
    pub has_skills_dir: bool,
    pub skill_count: usize,
}
const GENERIC_DIRS: &[&str] = &[".git", ".github", ".agents", ".config", ".vscode", ".idea", ".husky", ".devcontainer"];
fn scan_project_agent_dirs(root: &Path, agents: &[AgentDef], existing: &[ProjectAgent]) -> Vec<ProjectAgentCandidate>
```

扫描规则（纯函数，测试直接调用）：
1. 候选来源 = `agents`（`cfg.agents`）各自的 `default_project_subdir(id)` **首段**，复用现有映射，不新建表；多个 Agent 共用目录（`.qwen` / `.trae` / `.qoder`）时优先取 id 与目录名（去点）相同者，否则取注册顺序第一个 → **每个目录只产出一个候选**。
2. 只 `read_dir(root)` 顶层；用 `deploy::is_junction` + `symlink_metadata` 判定，必须是真实目录（不跟随链接，策略与 `resolve_project_dir` 一致）。
3. 通用目录（`GENERIC_DIRS`）必须存在 `<dir>/skills` 才算证据 → `.github` / `.agents` 不误报；专用目录（`.claude` / `.codex` / `.zcode` / `.workbuddy` 等）目录本身即证据（覆盖「用过一次但没技能」）。
4. 排除：已在 `existing` 中的 `agent_id`，或已有项目 Agent 的 `skills_subdir` 首段等于该目录（避免两个 Agent 写同一目录）。
5. `has_skills_dir` = `<dir>/skills` 是真实目录；`skill_count` = 其下子目录数（skills 是链接时不跟随，计 0）。
6. 结果按 `dir_name` 排序，保证稳定。

命令：

```rust
#[tauri::command]
pub async fn detect_project_agents(state: State<'_, AppState>, project_id: String)
    -> Result<Vec<ProjectAgentCandidate>, String>
```

实现：短临界区 `state.config.lock().clone()` 取 `project`（不存在 → `Err("项目不存在")`），释放锁后再 `spawn_blocking`：先 `validate_project_path(&cfg, &project.path)?`（目录不可用直接报错，**绝不创建**），再 `scan_project_agent_dirs`。全程**只读**：不加 `SKILL_IO`、不写配置、不建目录、不依赖 `state.inventory`。

**注册与前端封装**
- `src-tauri/src/lib.rs`：在 `commands::projects::project_assignments,` 之后加 `commands::projects::detect_project_agents,`。
- `src/types.ts`：新增同名 `interface ProjectAgentCandidate`（snake_case 字段）。
- `src/api/tauri.ts`：`export function detectProjectAgents(projectId: string): Promise<ProjectAgentCandidate[]> { return invoke("detect_project_agents", { projectId }); }`

**Rust 单元测试**（`projects.rs` 末尾 `mod tests`，全部用 `scratch()`）：
- `zcode_dir_without_skills_is_detected`：只有 `.zcode`（无 skills）→ 命中且 `has_skills_dir == false`。
- `existing_skills_dir_reports_count`：`.claude/skills/a`、`.claude/skills/b` → `skill_count == 2`。
- `generic_dirs_need_skills_subdir`：仅 `.github` → 空；补 `.github/skills`（注册 copilot）→ 命中。
- `already_added_agents_are_not_returned`：`existing` 含 `claude`（或 `skills_subdir = ".claude/x"`）→ 不返回。
- `scan_never_creates_directories`：空根目录扫描后根下无新增条目，`!root.join(".claude").exists()`。

## Step 4　Workspaces.vue：弹窗化 + 检测提示

**添加 Agent 弹窗**
- 删除顶部内联 `agent-form` 区块、`showAgentForm` / `agentAddOpen` 及 `.add-agent-row` 顶部样式。
- 新增 `agentModalOpen`、`agentModalProjectId`；`requestAddAgent(id)` = `selectProject(id)` + 记录 `agentModalProjectId` + 重置 `newAgentId/newSubdir/newMode` + 打开弹窗（不再需要 `nextTick`）。
- `available` 改为基于 `projects.find(p => p.id === agentModalProjectId)`（与 `store.agents` 取差集）。
- 弹窗复用 `.modal-mask` / `.modal` / `.modal-head` / `.modal-body` / `.modal-foot`，class `agent-form-modal`（`width: min(520px, calc(100vw - 32px))`）；内容 = Agent select（`aria-label="选择 Agent"`）、项目内目录 input、部署方式 select、Gemini 系提示 note；foot = 取消 / 提交（文本保持 `添加 Agent` / `添加中…`）。
- 触发点：树行 ＋（`aria-label` 不变）、树内空态「＋ 添加 Agent」、右侧「此项目还没有 Agent」空态按钮（文案写成「＋ 添加 Agent」，避免与弹窗提交按钮精确文本冲突）。
- `useEsc` 中把 `agentAddOpen` 换成 `agentModalOpen`；`watch(() => ui.projectId)` 只重置字段。

**检测提示**
- 状态 `candidates = ref<ProjectAgentCandidate[]>([])`、`detecting`、请求计数器（复用 `directoryRequest` 模式）；在 `checkDirectory()` **成功**后调用 `detectProjectAgents(project.id)`；`directoryError` 非空或命令抛错 → `candidates = []`（不弹 toast）。
- 前端再过滤一次：只保留出现在 `store.agents` 里的 `agent_id`（与手动可添加列表一致，避免「一键添加」被拒）。
- 提示条位置：`project-head` / `project-directory-error` 之后、`selected-agent-settings` 之前：
  `检测到 N 个项目内已存在的 Agent 目录` + 目录明细（`dir_name`，有技能时附 `（N 项）`）+ 每个候选的「添加」按钮 + 「全部添加」+ 「忽略」。`role="status"`，按钮受 `agentSaving || store.assigning` 保护。
- `addDetected(candidate)`：置 `store.assigning = true` → `saveProjectAgent(project.id, { agent_id, skills_subdir: candidate.skills_subdir, deploy_mode: "", enabled_skills: [] })` → `loadAll(true)` → 重新 detect（服务端已排除已加入项，天然去重）；失败 toast 并保留剩余候选。
- 树内不加额外标记（控制改动范围）。

## Step 5　项目工作区整体放大

字号映射（旧 → 新）：`9 → 11`、`9.5 → 11.5`、`10 → 12`、`10.5 → 12.5`、`11 → 13`；15/16/19px 标题不动。

**`src/views/Workspaces.vue`（scoped）**
- 字号：`.project-list-heading` 11→13、`.pj-name` 10.5→12.5、`.pj-meta` 9→11、`.pa-name` 10→12、`.pa-copy small` 9→11、`.project-search` 10.5→12.5、`.tree-empty-add` 10→12、`.project-identity>span` 9→11、`.project-path` 9→11、`.project-path-actions` 10→12（含其 `.btn`）、`.selected-agent-settings` 10→12、`.current-agent b` 11→13 / `small` 9→11、`.pa-mode` 10→12、`.agent-not-selected` 10→12、`.note` 9.5→11.5、`.project-directory-error` 11→12.5、弹窗内控件 10→12。
- 尺寸同步：左列 `minmax(190px,220px)` → `minmax(230px,270px)`（`≤1180px` 断点 190→230）；`.project-tree-row` 栅格 `18px 1fr 22px 18px` → `20px 1fr 24px 20px`；`.project-item` 高 30→34；`.project-expand` 18×24→20×26；`.pj-remove` 宽 18→20；`.project-agent-select` 高 28→32；`.tree-add-project/.project-add-agent` 22→24；`.pa-mode` 宽 112→132、min-height 27→31；`.selected-agent-settings` min-height 30→34。
- 保留 `.pj-name` / `.project-path` 的 ellipsis、`.pa-copy small` 的 `flex-shrink: 0`；新增提示条后 `.project-main>:deep(.project-assignment-inline)` 的 `clamp(440px, calc(100vh - 185px), 1300px)` 视情况把 185 调到 ~215。

**`src/components/ProjectSkillDrawer.vue`（仅 `.embedded` 作用域）**
- `.embedded .resource-tabs button` 10→12；`.embedded .assign-heading b` 11→13；`.embedded .assign-heading>span / .selection-bar / .assigned-filter` 9→11；`.embedded .assign-tools .input` 10→12、min-height 29→33；`.embedded .assign-tools select` 宽 155→180；`.embedded .selection-actions .btn` 9→11、padding 2px 6px→3px 8px；`.embedded .assign-row` min-height 58→66；`.embedded .skill-name` 11→13；`.embedded .skill-description` 10→12、line-height 1.45→1.55；`.embedded .drawer-footer>span` 9→11；`.embedded .drawer-footer .btn` 10→12。

**embedded 下的 PresetGroups（不改 `PresetGroups.vue`，避免影响 `AgentConfig.vue`）**
在 `ProjectSkillDrawer.vue` 用父级 `:deep` 覆盖：

```css
.embedded :deep(.preset-groups h3) { font-size: 13px; }
.embedded :deep(.preset-groups h3 small) { font-size: 11px; }
.embedded :deep(.preset-groups summary) { font-size: 12px; padding: 9px 10px; }
.embedded :deep(.preset-groups summary small) { font-size: 11px; }
.embedded :deep(.preset-groups .group-body) { font-size: 11.5px; }
```

易溢出点需实测：`.pj-name` 截断、`.pa-copy` 计数、embedded `select` 宽度、`.selection-bar` 与三个批量按钮同行、`≤760px` 单列树内两列网格、`≤560px` 弹窗单列（body 可滚动）。

---

## 验证

1. `npm run check`（`vue-tsc --noEmit` + `scripts/check-repository.mjs` + 8 个 `scripts/test-*.mjs`，含新增 presets 断言）。
2. `cargo test --manifest-path src-tauri/Cargo.toml --lib --locked`（重点 `projects::tests`，含新增检测测试）。
3. `npm run tauri -- dev` 手工验证：
   - 场景包卡片标题行显示「已引用 N / 未被引用」（跨全局 + 所有项目），卡片高度不新增行；
   - 应用弹窗下拉标注已引用、目标 Agent 显示「已完整应用 / 部分应用 x/y / 未应用」；切换范围后勾选清空行为不变；
   - 项目工作区三处入口都能打开「添加 Agent」弹窗，顶部内联表单消失；无 Agent 项目右侧有空态按钮；
   - 构造只含 `.zcode`（无 skills）的项目 → 出现检测提示条；「添加」后配置新增、提示条消失；目录失效时不显示提示条；
   - 放大后无换行错乱；Agents 页（非内嵌）PresetGroups 字号不变。
4. 回归（可用 `scripts/verify-skills.mjs` / `scripts/verify-presets.mjs` 跑既有断言）：项目单项/批量分配、场景包一键分配与取消、抽屉「场景包」页签勾选、移除项目 Agent 清理链接、`check_project_directory` 失效路径、`.project-assignment-inline` 唯一。

## 风险与约束

- 检测误报：靠「只用已注册 Agent 的默认目录首段 + 通用目录必须带 skills + 拒绝链接 + 已占用排除」四重收敛；宁可漏报（用户仍可手动添加），不误报。
- 检测命令只读：不加 `SKILL_IO`、不写配置、不建目录；重 IO 放 `spawn_blocking`；配置锁只做快照克隆（遵守 AGENTS.md）。
- 前端只对 `store.agents` 内的 Agent 提供「一键添加」，与手动添加列表保持一致。
- 并发：`addDetected` 与 `addAgent` 共用 `agentSaving` + `store.assigning` 双闸，避免与抽屉分配并发写配置。
- 字号放大后需实测 `≤1180px / ≤760px / ≤560px` 三个断点。
- 不创建分支、不提交、不推送；不动外部技能目录与系统配置。

## 不在本轮范围

产品结构收敛（工作台 / 资源中心 / 部署管理 / 设置四入口、场景包改纯组合模板、统一技能分配入口、项目工作区三栏重做、Store 按领域拆分）——待本轮确认后单独规划。
