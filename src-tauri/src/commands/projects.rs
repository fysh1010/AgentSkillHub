//! 项目级技能配置：把中央仓库中的技能链接 / 复制到某个项目文件夹下的 Agent 目录。
//!
//! 只写入 `<项目>/<相对子目录>`，相对路径必须留在项目内；拒绝穿过后台链接、
//! 拒绝修改项目中的其他文件。项目本身不扫描、不改写技能源。

use super::{assignments, deploy, save_config, scan, AppState, SKILL_IO};
use crate::models::*;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::State;

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// 常见 Agent 在项目内的默认技能目录；未知工具统一使用 `.agents/skills`。
pub fn default_project_subdir(agent_id: &str) -> &'static str {
    match agent_id {
        "claude" => ".claude/skills",
        "codex" => ".codex/skills",
        "cursor" => ".cursor/skills",
        "qwen" | "qwenworkcn" => ".qwen/skills",
        "gemini" => ".gemini/skills",
        "workbuddy" => ".workbuddy/skills",
        "doubao" => ".doubao/skills",
        "trae-cn" | "trae" => ".trae/skills",
        "qoder-cn" | "qoderCN" | "qoder-cli" => ".qoder/skills",
        "zcode" => ".zcode/skills",
        "copilot" => ".github/skills",
        _ => ".agents/skills",
    }
}

/// 相对项目根目录的安全路径：不允许绝对路径、盘符、`..` 或空段。
fn safe_subdir(raw: &str) -> Result<PathBuf, String> {
    let text = raw.trim().replace('\\', "/");
    let text = text.trim_end_matches('/');
    if text.is_empty() {
        return Err("项目技能目录不能为空".into());
    }
    if text.starts_with('/') || text.contains(':') {
        return Err("项目技能目录必须是相对路径".into());
    }
    let mut out = PathBuf::new();
    for part in text.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return Err("项目技能目录不能包含 . 或 ..".into());
        }
        if part.starts_with('.') && part != ".claude" && part != ".codex" && part != ".cursor"
            && part != ".qwen" && part != ".gemini" && part != ".workbuddy" && part != ".doubao"
            && part != ".trae" && part != ".qoder" && part != ".zcode" && part != ".github"
            && part != ".agents"
        {
            return Err("项目技能目录包含不支持的隐藏目录".into());
        }
        out.push(part);
    }
    Ok(out)
}

/// 把项目内的相对技能目录解析成真实路径：逐段拒绝链接 / Junction，
/// 并确认解析后的真实路径仍在项目根目录内。
///
/// 只比较路径字符串无法识别中间目录是链接：项目里的 `.claude` 被重定向到项目外时，
/// `.claude/skills` 字符串仍以项目路径开头，后续写入却会落到项目外。
/// 分配与清理都必须走这里，保证两侧使用同一套边界判断。
fn resolve_project_dir(root: &Path, subdir: &Path) -> Result<PathBuf, String> {
    let root_real = std::fs::canonicalize(root).map_err(|e| format!("项目目录不可用：{e}"))?;
    let mut current = root_real.clone();
    for part in subdir.components() {
        current.push(part);
        match std::fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(format!(
                        "项目技能目录的上级 {} 是链接，写入会落到项目外，已拒绝",
                        current.display()
                    ));
                }
                if !meta.is_dir() {
                    return Err(format!("项目技能目录中的 {} 不是文件夹", current.display()));
                }
            }
            // 该层及以下尚未创建，创建时不会经过链接。
            Err(_) => break,
        }
    }
    let dir = root_real.join(subdir);
    if !dir.starts_with(&root_real) {
        return Err("项目技能目录越界".into());
    }
    Ok(dir)
}

pub(crate) fn project_agent_dir(project: &Project, agent: &ProjectAgent) -> Result<PathBuf, String> {
    let root = Path::new(&project.path);
    if !root.is_absolute() {
        return Err("项目路径必须是绝对路径".into());
    }
    let subdir = if agent.skills_subdir.trim().is_empty() {
        PathBuf::from(default_project_subdir(&agent.agent_id))
    } else {
        safe_subdir(&agent.skills_subdir)?
    };
    resolve_project_dir(root, &subdir)
}

/// 构造只包含该项目 Agent 的临时配置，复用现有分配 / 部署引擎。
fn project_cfg(cfg: &AppConfig, agent: &AgentDef, pa: &ProjectAgent) -> AppConfig {
    let mut temp = cfg.clone();
    temp.agents = vec![agent.clone()];
    temp.agent_configs = HashMap::from([(
        agent.id.clone(),
        AgentConfig {
            enabled_skills: pa.enabled_skills.clone(),
        },
    )]);
    let mode = if pa.deploy_mode == "junction" || pa.deploy_mode == "copy" {
        pa.deploy_mode.clone()
    } else {
        cfg.default_deploy_mode.clone()
    };
    temp.agent_preferences = HashMap::from([(
        agent.id.clone(),
        AgentPreference {
            enabled: true,
            executable_path: String::new(),
            manual_confirmed: true,
            deploy_mode: mode,
        },
    )]);
    temp
}

fn pseudo_agent(project: &Project, pa: &ProjectAgent, display: &AgentDef) -> Result<AgentDef, String> {
    let dir = project_agent_dir(project, pa)?;
    Ok(AgentDef {
        id: format!("project:{}:{}", project.id, pa.agent_id),
        name: display.name.clone(),
        skills_dir: dir.to_string_lossy().to_string(),
        builtin: false,
    })
}

fn validate_project_path(cfg: &AppConfig, path: &str) -> Result<String, String> {
    let text = path.trim();
    if text.is_empty() {
        return Err("项目路径不能为空".into());
    }
    let p = Path::new(text);
    if !p.is_absolute() {
        return Err("项目路径必须是绝对路径".into());
    }
    let canonical = std::fs::canonicalize(p).map_err(|_| format!("项目目录不存在：{text}"))?;
    if !canonical.is_dir() {
        return Err("项目路径必须是文件夹".into());
    }
    if !cfg.skills_root.trim().is_empty() {
        if let Ok(root) = std::fs::canonicalize(&cfg.skills_root) {
            if canonical == root || canonical.starts_with(&root) {
                return Err("项目目录不能是中央仓库本身或其子目录".into());
            }
        }
    }
    Ok(canonical.to_string_lossy().to_string())
}

/// 仅检查项目根目录，既不创建目录也不修改分配；用于在用户操作前提供重新定位入口。
#[tauri::command]
pub async fn check_project_directory(state: State<'_, AppState>, project_id: String) -> Result<(), String> {
    let cfg = state.config.lock().unwrap().clone();
    let project = find_project(&cfg, &project_id).cloned().ok_or("项目不存在")?;
    tauri::async_runtime::spawn_blocking(move || validate_project_path(&cfg, &project.path).map(|_| ()))
        .await.map_err(|e| e.to_string())?
}

fn cleanup_managed_links(cfg: &AppConfig, dir: &Path, enabled: &[String]) {
    for key in enabled {
        let Some(target) = scan::resolve_skill_target(&cfg.skills_root, key) else { continue };
        let name = key.rsplit('/').next().unwrap_or(key);
        let path = dir.join(name);
        if deploy::is_junction(&path) {
            if deploy::junction_target(&path)
                .map(|t| deploy::within_root(&cfg.skills_root, &t))
                .unwrap_or(false)
            {
                let _ = deploy::remove_junction(&path);
            }
        } else if deploy::is_managed_copy_of(&path, &target) {
            let _ = deploy::remove_managed_copy(&path, Some(&target), Some(&cfg.skills_root));
        }
    }
}

fn find_project<'a>(cfg: &'a AppConfig, id: &str) -> Option<&'a Project> {
    cfg.projects.iter().find(|p| p.id == id)
}

/// 技能是否属于该项目分配（key 精确匹配，或旧 key 解析到同一真实目录）。
pub(crate) fn project_references_target(
    cfg: &AppConfig,
    pa: &ProjectAgent,
    key: &str,
    target: &Path,
) -> bool {
    pa.enabled_skills.iter().any(|k| {
        k == key
            || scan::resolve_skill_target(&cfg.skills_root, k)
                .is_some_and(|p| deploy::same_target(&p, target))
    })
}

/// 改写所有项目级分配里的旧 key（重命名 / 移动技能后同步），返回更新的项目数。
pub(crate) fn rewrite_project_references(
    cfg: &mut AppConfig,
    old_keys: &std::collections::HashSet<String>,
    new_key: &str,
) -> usize {
    let mut updated = 0usize;
    for project in cfg.projects.iter_mut() {
        let mut changed = false;
        for pa in project.agents.iter_mut() {
            let mut seen = std::collections::HashSet::new();
            for k in pa.enabled_skills.iter_mut() {
                if old_keys.contains(k) {
                    *k = new_key.to_string();
                    changed = true;
                }
            }
            pa.enabled_skills.retain(|k| seen.insert(k.clone()));
        }
        if changed {
            updated += 1;
        }
    }
    updated
}

/// 收集项目分配里指向该技能的所有等价旧 key（供重命名时同步）。
pub(crate) fn project_reference_keys(
    cfg: &AppConfig,
    key: &str,
    target: &Path,
) -> Vec<String> {
    let mut out = Vec::new();
    for project in &cfg.projects {
        for pa in &project.agents {
            if !project_references_target(cfg, pa, key, target) {
                continue;
            }
            for k in &pa.enabled_skills {
                if k != key && !out.contains(k) {
                    out.push(k.clone());
                }
            }
        }
    }
    out
}

/// 清理项目级分配在 `<项目>/<子目录>` 下创建的链接 / 托管副本。
/// 只删除确实指向 `target` 的链接或本工具托管的副本，项目内其他内容不动。
pub(crate) fn cleanup_project_links(
    cfg: &AppConfig,
    key: &str,
    target: &Path,
) -> (Vec<DeployAction>, Vec<String>) {
    let mut removed: Vec<DeployAction> = Vec::new();
    let mut warnings = Vec::new();
    for project in &cfg.projects {
        for pa in &project.agents {
            if !project_references_target(cfg, pa, key, target) {
                continue;
            }
            let Ok(dir) = project_agent_dir(project, pa) else { continue };
            let name = target.file_name().map(|n| n.to_string_lossy().to_string());
            let mut candidates: Vec<PathBuf> = Vec::new();
            if let Some(name) = name {
                candidates.push(dir.join(name));
            }
            if let Ok(entries) = std::fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if deploy::is_junction(&path)
                        && deploy::junction_target(&path)
                            .is_some_and(|t| deploy::same_target(&t, target))
                    {
                        candidates.push(path);
                    } else if deploy::is_managed_copy_of(&path, target) {
                        candidates.push(path);
                    }
                }
            }
            candidates.sort();
            candidates.dedup();
            for path in candidates {
                let is_link = deploy::is_junction(&path);
                if is_link {
                    if !deploy::junction_target(&path)
                        .is_some_and(|t| deploy::same_target(&t, target))
                    {
                        continue;
                    }
                } else if !deploy::is_managed_copy_of(&path, target) {
                    continue;
                }
                let result = if is_link {
                    deploy::remove_junction(&path)
                } else {
                    deploy::remove_managed_copy(&path, Some(target), Some(&cfg.skills_root))
                };
                match result {
                    Ok(()) => removed.push(DeployAction {
                        kind: if is_link { "remove_link".into() } else { "remove_copy".into() },
                        skill_key: key.to_string(),
                        link_path: path.to_string_lossy().to_string(),
                        target: target.to_string_lossy().to_string(),
                        ok: true,
                        message: format!(
                            "项目「{}」· {} 的{}已移除",
                            project.name,
                            pa.agent_id,
                            if is_link { "链接" } else { "副本" }
                        ),
                    }),
                    Err(err) => warnings.push(format!("项目「{}」清理失败：{err}", project.name)),
                }
            }
        }
    }
    (removed, warnings)
}

/// 从项目分配中摘除该技能（技能源已删除或移动时同步配置）。
pub(crate) fn unassign_project_skill(
    cfg: &mut AppConfig,
    key: &str,
    target: &Path,
) -> Vec<String> {
    let mut unassigned = Vec::new();
    let skills_root = cfg.skills_root.clone();
    for project in cfg.projects.iter_mut() {
        for pa in project.agents.iter_mut() {
            let before = pa.enabled_skills.len();
            pa.enabled_skills.retain(|k| {
                if k == key {
                    return false;
                }
                // 解析不到路径的技能按 key 比较，避免旧 key 残留。
                match scan::resolve_skill_target(&skills_root, k) {
                    Some(p) => !deploy::same_target(&p, target),
                    None => true,
                }
            });
            if pa.enabled_skills.len() != before {
                unassigned.push(format!("{} · {}", project.name, pa.agent_id));
            }
        }
    }
    unassigned
}

/// 新增或更新项目（id 为空时生成；保留已有 Agent 配置）。
#[tauri::command]
pub fn save_project(state: State<'_, AppState>, mut project: Project) -> Result<AppConfig, String> {
    {
        let mut cfg = state.config.lock().unwrap();
        project.name = project.name.trim().to_string();
        if project.name.is_empty() {
            project.name = Path::new(project.path.trim())
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "项目".into());
        }
        project.path = validate_project_path(&cfg, &project.path)?;
        if project.id.trim().is_empty() {
            let mut id = format!("project-{}", now_ms());
            while cfg.projects.iter().any(|p| p.id == id) {
                id.push('x');
            }
            project.id = id;
        }
        if let Some(index) = cfg.projects.iter().position(|p| p.id == project.id) {
            // 已存在的 Agent 配置以磁盘配置为准，避免前端只改名称时丢掉分配。
            let agents = if project.agents.is_empty() {
                cfg.projects[index].agents.clone()
            } else {
                project.agents.clone()
            };
            project.agents = agents;
            cfg.projects[index] = project.clone();
        } else {
            cfg.projects.push(project.clone());
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 项目清理的统一加锁入口：先拿 I/O 锁，再做文件系统清理，最后才短暂持有配置锁。
///
/// 全仓库涉及 `SKILL_IO` 与配置锁的命令都必须按「I/O → 配置」的顺序加锁；
/// 反方向（先配置锁再等 I/O 锁）会与 `apply_skill_assignments` 形成环等待而死锁。
fn remove_project_locked(
    io: &std::sync::Mutex<()>,
    config: &std::sync::Mutex<AppConfig>,
    id: &str,
    cleanup: impl Fn(&AppConfig, &Project),
) -> Result<(), String> {
    let _guard = io.lock().unwrap();
    let snapshot = config.lock().unwrap().clone();
    let project = find_project(&snapshot, id).cloned().ok_or("项目不存在")?;
    cleanup(&snapshot, &project);
    config.lock().unwrap().projects.retain(|p| p.id != id);
    Ok(())
}

/// 删除项目配置，并尽力清理本工具创建的项目级链接 / 托管副本。
#[tauri::command]
pub fn remove_project(state: State<'_, AppState>, id: String) -> Result<AppConfig, String> {
    remove_project_locked(&SKILL_IO, &state.config, &id, |cfg, project| {
        for pa in &project.agents {
            if let Ok(dir) = project_agent_dir(project, pa) {
                cleanup_managed_links(cfg, &dir, &pa.enabled_skills);
            }
        }
    })?;
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 为项目添加 / 更新一个 Agent 配置（目录默认按 Agent 约定推导）。
#[tauri::command]
pub fn save_project_agent(
    state: State<'_, AppState>,
    project_id: String,
    agent: ProjectAgent,
) -> Result<AppConfig, String> {
    {
        let mut cfg = state.config.lock().unwrap();
        let agent_def = cfg
            .agents
            .iter()
            .find(|a| a.id == agent.agent_id)
            .ok_or("Agent 不存在，请先在设置 → Agents 中开启配置")?
            .clone();
        let index = cfg
            .projects
            .iter()
            .position(|p| p.id == project_id)
            .ok_or("项目不存在")?;
        let mut next = agent;
        if next.skills_subdir.trim().is_empty() {
            next.skills_subdir = default_project_subdir(&agent_def.id).to_string();
        }
        let dir = project_agent_dir(&cfg.projects[index], &next)?;
        if deploy::is_junction(&dir) {
            return Err("项目技能目录本身是链接，拒绝写入".into());
        }
        let project = &mut cfg.projects[index];
        if let Some(existing) = project.agents.iter_mut().find(|a| a.agent_id == next.agent_id) {
            *existing = next;
        } else {
            project.agents.push(next);
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 从项目中移除一个 Agent，并清理其托管链接（锁顺序同 `remove_project`：先 I/O 后配置）。
#[tauri::command]
pub fn remove_project_agent(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let snapshot = state.config.lock().unwrap().clone();
    let project = find_project(&snapshot, &project_id).cloned().ok_or("项目不存在")?;
    if let Some(pa) = project.agents.iter().find(|a| a.agent_id == agent_id) {
        if let Ok(dir) = project_agent_dir(&project, pa) {
            cleanup_managed_links(&snapshot, &dir, &pa.enabled_skills);
        }
    }
    {
        let mut cfg = state.config.lock().unwrap();
        if let Some(p) = cfg.projects.iter_mut().find(|p| p.id == project_id) {
            p.agents.retain(|a| a.agent_id != agent_id);
        }
    }
    drop(_io);
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 项目内某个 Agent 的实时状态（启用数、链接数、漂移）。
#[tauri::command]
pub fn project_agent_status(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
) -> Result<AgentStatus, String> {
    let cfg = state.config.lock().unwrap().clone();
    let project = find_project(&cfg, &project_id).ok_or("项目不存在")?;
    let pa = project
        .agents
        .iter()
        .find(|a| a.agent_id == agent_id)
        .ok_or("项目 Agent 不存在")?;
    let display = cfg.agents.iter().find(|a| a.id == agent_id).ok_or("Agent 不存在")?;
    let agent = pseudo_agent(project, pa, display)?;
    let temp = project_cfg(&cfg, &agent, pa);
    Ok(deploy::agent_status(&agent, &temp))
}

/// 项目内即时分配：只改动 `<项目>/<子目录>` 下的托管链接，支持干跑。
#[tauri::command]
pub fn apply_project_assignments(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
    changes: Vec<SkillAssignment>,
    dry_run: bool,
) -> Result<DeployResult, String> {
    let before = state.config.lock().unwrap().clone();
    let project = find_project(&before, &project_id)
        .ok_or("项目不存在")?
        .clone();
    let pa = project
        .agents
        .iter()
        .find(|a| a.agent_id == agent_id)
        .ok_or("项目 Agent 不存在")?
        .clone();
    let display = before
        .agents
        .iter()
        .find(|a| a.id == agent_id)
        .ok_or("Agent 不存在")?;
    let agent = pseudo_agent(&project, &pa, display)?;
    let temp = project_cfg(&before, &agent, &pa);
    let mapped: Vec<SkillAssignment> = changes
        .into_iter()
        .map(|mut change| {
            change.agent_id = agent.id.clone();
            change
        })
        .collect();
    let _guard = SKILL_IO.lock().unwrap();
    let actions = if dry_run {
        assignments::preview(&temp, &mapped)?
    } else {
        let actions = assignments::apply(&temp, &mapped)?;
        let mut next = temp.clone();
        assignments::update_config(&mut next, &mapped);
        let enabled = next
            .agent_configs
            .get(&agent.id)
            .map(|c| c.enabled_skills.clone())
            .unwrap_or_default();
        {
            let mut cfg = state.config.lock().unwrap();
            let project = cfg
                .projects
                .iter_mut()
                .find(|p| p.id == project_id)
                .ok_or("项目不存在")?;
            let pa = project
                .agents
                .iter_mut()
                .find(|a| a.agent_id == agent_id)
                .ok_or("项目 Agent 不存在")?;
            pa.enabled_skills = enabled;
        }
        drop(_guard);
        save_config(&state)?;
        actions
    };
    Ok(DeployResult {
        ok: true,
        summary: format!(
            "{}「{}」项目 · {}：{} 项技能链接",
            if dry_run { "预览" } else { "已应用" },
            project.name,
            display.name,
            actions.len()
        ),
        actions,
    })
}

/// 把分配结果显示为技能 key 列表（供前端刷新项目状态）。
#[tauri::command]
pub fn project_assignments(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
) -> Result<Vec<String>, String> {
    let cfg = state.config.lock().unwrap();
    let project = find_project(&cfg, &project_id).ok_or("项目不存在")?;
    Ok(project
        .agents
        .iter()
        .find(|a| a.agent_id == agent_id)
        .map(|a| a.enabled_skills.clone())
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(tag: &str) -> PathBuf {
        crate::commands::test_scratch(tag)
    }

    #[test]
    fn project_subdir_stays_inside_and_rejects_escape() {
        assert!(safe_subdir(".claude/skills").is_ok());
        assert!(safe_subdir("../outside").is_err());
        assert!(safe_subdir("C:/outside").is_err());
        assert!(safe_subdir("/abs").is_err());
        assert!(safe_subdir(".claude/../skills").is_err());
        assert!(safe_subdir(".claude/skills/").is_ok());
    }

    #[test]
    fn project_dir_uses_agent_defaults_and_custom_subdir() {
        let root = scratch("project-subdir");
        std::fs::create_dir_all(&root).unwrap();
        let project = Project {
            id: "p".into(),
            name: "P".into(),
            path: root.to_string_lossy().to_string(),
            agents: vec![],
        };
        let pa = ProjectAgent {
            agent_id: "claude".into(),
            skills_subdir: String::new(),
            ..ProjectAgent::default()
        };
        let dir = project_agent_dir(&project, &pa).unwrap();
        assert!(dir.ends_with(Path::new(".claude/skills")));
        let custom = ProjectAgent {
            agent_id: "claude".into(),
            skills_subdir: "custom/skills".into(),
            ..ProjectAgent::default()
        };
        assert!(project_agent_dir(&project, &custom).unwrap().ends_with(Path::new("custom/skills")));
        let escape = ProjectAgent {
            agent_id: "claude".into(),
            skills_subdir: "../x".into(),
            ..ProjectAgent::default()
        };
        assert!(project_agent_dir(&project, &escape).is_err());
    }

    #[test]
    fn project_directory_check_reports_missing_root_without_creating_it() {
        let root = scratch("project-missing-root");
        std::fs::create_dir_all(&root).unwrap();
        let missing = root.join("moved-project");
        let cfg = AppConfig::default();
        let err = validate_project_path(&cfg, &missing.to_string_lossy()).unwrap_err();
        assert!(err.contains("不存在"));
        assert!(!missing.exists(), "检查路径不得创建项目目录");
    }

    #[test]
    fn project_dir_rejects_linked_ancestor_outside_project() {
        let root = scratch("project-link-ancestor");
        let project_dir = root.join("project");
        let outside = root.join("outside");
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::create_dir_all(outside.join("skills")).unwrap();
        // 项目里的 .claude 是指向项目外的目录链接：字符串前缀校验会放行，真实写入在项目外。
        crate::commands::deploy::create_junction(&project_dir.join(".claude"), &outside).unwrap();
        let project = Project {
            id: "p".into(),
            name: "P".into(),
            path: project_dir.to_string_lossy().to_string(),
            agents: vec![],
        };
        let pa = ProjectAgent {
            agent_id: "claude".into(),
            skills_subdir: ".claude/skills".into(),
            ..ProjectAgent::default()
        };
        let err = project_agent_dir(&project, &pa).unwrap_err();
        assert!(err.contains("链接"), "应拒绝穿过中间目录链接，实际错误：{err}");

        // 普通目录仍正常解析，且真实路径落在项目内。
        std::fs::create_dir_all(project_dir.join("plain/skills")).unwrap();
        let ok = ProjectAgent {
            agent_id: "claude".into(),
            skills_subdir: "plain/skills".into(),
            ..ProjectAgent::default()
        };
        let dir = project_agent_dir(&project, &ok).unwrap();
        assert!(dir.ends_with(Path::new("plain/skills")));
    }

    #[test]
    fn project_cleanup_and_assignment_locks_do_not_deadlock() {
        use std::sync::{mpsc, Arc, Mutex};
        use std::time::Duration;

        let root = scratch("project-lock-order");
        std::fs::create_dir_all(&root).unwrap();
        let project = Project {
            id: "p".into(),
            name: "P".into(),
            path: root.to_string_lossy().to_string(),
            agents: vec![],
        };
        let io = Arc::new(Mutex::new(()));
        let config = Arc::new(Mutex::new(AppConfig { projects: vec![project], ..AppConfig::default() }));

        // 另一个命令模拟 `apply_skill_assignments` 的加锁顺序：先 I/O 锁，再短暂拿配置锁。
        let worker = {
            let (io, config) = (io.clone(), config.clone());
            std::thread::spawn(move || {
                let _io = io.lock().unwrap();
                std::thread::sleep(Duration::from_millis(50));
                let _cfg = config.lock().unwrap();
            })
        };
        // 旧实现先拿配置锁再等 I/O 锁，这里会与 worker 互相等待而死锁。
        let (tx, rx) = mpsc::channel();
        {
            let (io, config) = (io.clone(), config.clone());
            std::thread::spawn(move || {
                let result = remove_project_locked(&io, &config, "p", |_, _| {
                    std::thread::sleep(Duration::from_millis(10));
                });
                let _ = tx.send(result.is_ok());
            });
        }
        let done = rx.recv_timeout(Duration::from_secs(5)).expect("项目清理与并发分配发生死锁");
        assert!(done);
        worker.join().unwrap();
        assert!(config.lock().unwrap().projects.is_empty(), "项目配置应被移除");
    }

    #[test]
    fn project_assignments_create_and_remove_managed_links() {
        let root = scratch("project-assign");
        let repo = root.join("repo");
        let project_dir = root.join("project");
        let skill = repo.join("01-分类/demo");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(
            skill.join("SKILL.md"),
            "---\nname: demo\ndescription: 项目测试\n---\n\n# demo\n",
        )
        .unwrap();
        std::fs::create_dir_all(&project_dir).unwrap();
        let mut cfg = AppConfig {
            skills_root: repo.to_string_lossy().to_string(),
            ..AppConfig::default()
        };
        cfg.agents.push(AgentDef {
            id: "claude".into(),
            name: "Claude".into(),
            skills_dir: root.join("home/.claude/skills").to_string_lossy().to_string(),
            builtin: false,
        });
        let project = Project {
            id: "p".into(),
            name: "P".into(),
            path: project_dir.to_string_lossy().to_string(),
            agents: vec![ProjectAgent {
                agent_id: "claude".into(),
                skills_subdir: ".claude/skills".into(),
                deploy_mode: "junction".into(),
                enabled_skills: vec![],
            }],
        };
        let pa = project.agents[0].clone();
        let agent = pseudo_agent(&project, &pa, &cfg.agents[0]).unwrap();
        let temp = project_cfg(&cfg, &agent, &pa);
        let change = SkillAssignment {
            agent_id: agent.id.clone(),
            skill_key: "01-分类/demo".into(),
            enabled: true,
            deploy_mode: String::new(),
        };
        let actions = assignments::apply(&temp, &[change]).unwrap();
        assert!(!actions.is_empty());
        let link = project_dir.join(".claude/skills/demo");
        assert!(link.exists());
        cleanup_managed_links(&cfg, &project_dir.join(".claude/skills"), &["01-分类/demo".into()]);
        assert!(!link.exists());
    }
}
