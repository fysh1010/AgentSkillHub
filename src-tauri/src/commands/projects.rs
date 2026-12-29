//! 项目级技能配置：把中央仓库中的技能链接 / 复制到某个项目文件夹下的 Agent 目录。
//!
//! 只写入 `<项目>/<相对子目录>`，相对路径必须留在项目内；拒绝穿过后台链接、
//! 拒绝修改项目中的其他文件。项目本身不扫描、不改写技能源。

use super::{assignments, deploy, save_config, scan, AppState, SKILL_IO};
use crate::models::*;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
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
        "codebuddy" => ".codebuddy/skills",
        "kimi-code" | "kimi" => ".kimi-code/skills",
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
            && part != ".codebuddy" && part != ".kimi-code"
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
    // 暂停中的技能 / 已关掉的 Agent 不计入期望状态：差异 / 部署会视其为待移除，不会重新部署回 Agent 目录。
    let paused: HashSet<&str> = pa.disabled_skills.iter().map(String::as_str).collect();
    let enabled_skills = if pa.paused {
        Vec::new()
    } else {
        pa.enabled_skills
            .iter()
            .filter(|key| !paused.contains(key.as_str()))
            .cloned()
            .collect()
    };
    temp.agent_configs = HashMap::from([(
        agent.id.clone(),
        AgentConfig { enabled_skills },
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

/// 从技能目录向上清理空文件夹（例如 `.claude/skills` 与 `.claude`），
/// 遇到非空目录或项目根目录立即停止，绝不动项目里的其他文件。
fn prune_empty_dirs(mut dir: &Path, project_root: &Path) {
    loop {
        if dir == project_root || !dir.starts_with(project_root) {
            break;
        }
        let empty = std::fs::read_dir(dir)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false);
        if !empty || std::fs::remove_dir(dir).is_err() {
            break;
        }
        match dir.parent() {
            Some(parent) => dir = parent,
            None => break,
        }
    }
}

fn project_root_real(project: &Project) -> PathBuf {
    let root = Path::new(&project.path);
    std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf())
}

/// 早期没有专属项目目录、回落到通用 `.agents/skills` 的已知 Agent；现在各自有官方项目目录。
fn migrated_dedicated_subdir(agent_id: &str) -> Option<&'static str> {
    let raw = agent_id.trim();
    match crate::commands::known_agents::canonical_agent_id(raw).unwrap_or(raw) {
        "codebuddy" => Some(".codebuddy/skills"),
        "kimi-code" => Some(".kimi-code/skills"),
        _ => None,
    }
}

/// 旧版本把 CodeBuddy / Kimi Code 都回落到 `.agents/skills` 共用，导致 UI 只出现一个 `.agents`
/// 目录、两个 Agent 互相看到对方的技能。加载配置时把仍是旧默认的项目条目迁到各自官方目录，
/// 复用部署引擎把已分配的技能落到新目录，并清理旧目录中不再被其它项目 Agent 使用的受管链接；
/// 外部内容保持不动。返回配置是否有变更。
pub(crate) fn migrate_legacy_project_agent_dirs(cfg: &mut AppConfig) -> bool {
    const LEGACY: &str = ".agents/skills";
    let mut changed = false;
    let mut jobs: Vec<(usize, usize)> = Vec::new();
    for (pi, project) in cfg.projects.iter_mut().enumerate() {
        for (ai, pa) in project.agents.iter_mut().enumerate() {
            let Some(dedicated) = migrated_dedicated_subdir(&pa.agent_id) else { continue };
            let stored = pa.skills_subdir.trim().replace('\\', "/");
            // 仅迁移旧默认（留空或显式保存的通用目录）；用户自定义目录不动。
            if !stored.is_empty() && stored != LEGACY { continue; }
            if stored != dedicated {
                pa.skills_subdir = dedicated.to_string();
                changed = true;
            }
            jobs.push((pi, ai));
        }
    }
    if jobs.is_empty() {
        return changed;
    }

    for (pi, ai) in jobs {
        let Some(project) = cfg.projects.get(pi).cloned() else { continue };
        let Some(pa) = project.agents.get(ai).cloned() else { continue };
        // 其它项目 Agent 仍在使用 `.agents/skills` 时，它们启用的技能不能从旧目录删除。
        let mut keep: std::collections::HashSet<String> = std::collections::HashSet::new();
        for (oi, other) in project.agents.iter().enumerate() {
            if oi == ai {
                continue;
            }
            let stored = other.skills_subdir.trim().replace('\\', "/");
            let effective = if stored.is_empty() {
                default_project_subdir(
                    crate::commands::known_agents::canonical_agent_id(&other.agent_id)
                        .unwrap_or(other.agent_id.as_str()),
                )
                .to_string()
            } else {
                stored
            };
            if effective == LEGACY {
                keep.extend(other.enabled_skills.iter().cloned());
            }
        }
        // 新目录按项目部署规则补齐；外部同名内容会被部署引擎保护，不强制覆盖。
        if let Some(display) = cfg.agents.iter().find(|a| a.id == pa.agent_id).cloned() {
            if !pa.enabled_skills.is_empty() {
                if let Ok(agent) = pseudo_agent(&project, &pa, &display) {
                    let temp = project_cfg(cfg, &agent, &pa);
                    let _ = deploy::deploy(&agent, &temp, false);
                }
            }
        }
        let old_dir = Path::new(&project.path).join(LEGACY);
        if old_dir.is_dir() {
            let removable: Vec<String> = pa
                .enabled_skills
                .iter()
                .filter(|key| !keep.contains(*key))
                .cloned()
                .collect();
            cleanup_managed_links(cfg, &old_dir, &removable);
        }
    }

    // 迁走后若旧目录已空且没有任何项目 Agent 再使用它，顺手移除空目录；有外部内容时保持原样。
    for project in &cfg.projects {
        let legacy_used = project.agents.iter().any(|pa| {
            let stored = pa.skills_subdir.trim().replace('\\', "/");
            let effective = if stored.is_empty() {
                default_project_subdir(
                    crate::commands::known_agents::canonical_agent_id(&pa.agent_id)
                        .unwrap_or(pa.agent_id.as_str()),
                )
                .to_string()
            } else {
                stored
            };
            effective == LEGACY
        });
        if legacy_used {
            continue;
        }
        let old_dir = Path::new(&project.path).join(LEGACY);
        let empty = std::fs::read_dir(&old_dir)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false);
        if empty && std::fs::remove_dir(&old_dir).is_ok() {
            if let Some(parent) = old_dir.parent() {
                let _ = std::fs::remove_dir(parent);
            }
        }
    }
    changed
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
        let root = project_root_real(project);
        for pa in &project.agents {
            if let Ok(dir) = project_agent_dir(project, pa) {
                cleanup_managed_links(cfg, &dir, &pa.enabled_skills);
                prune_empty_dirs(&dir, &root);
            }
        }
    })?;
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

fn prune_missing_project_skills(cfg: &mut AppConfig, project_id: &str) -> Result<usize, String> {
    let project = find_project(cfg, project_id).cloned().ok_or("项目不存在")?;
    let skills_root = cfg.skills_root.clone();
    let mut removed_keys = 0usize;
    for pa in &project.agents {
        let missing: Vec<String> = pa
            .enabled_skills
            .iter()
            .filter(|key| scan::resolve_skill_target(&skills_root, key).is_none())
            .cloned()
            .collect();
        if missing.is_empty() {
            continue;
        }
        removed_keys += missing.len();
        let Ok(dir) = project_agent_dir(&project, pa) else { continue };
        for key in &missing {
            let name = key.rsplit('/').next().unwrap_or(key);
            let path = dir.join(name);
            let target = PathBuf::from(&skills_root).join(key);
            if deploy::is_junction(&path) {
                if deploy::junction_target(&path)
                    .map(|t| deploy::within_root(&skills_root, &t))
                    .unwrap_or(false)
                {
                    let _ = deploy::remove_junction(&path);
                }
            } else if deploy::is_managed_copy_of(&path, &target) {
                let _ = deploy::remove_managed_copy(&path, Some(&target), Some(&skills_root));
            }
        }
    }
    if removed_keys == 0 {
        return Ok(0);
    }
    let project = cfg
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("项目不存在")?;
    for pa in project.agents.iter_mut() {
        pa.enabled_skills
            .retain(|key| scan::resolve_skill_target(&skills_root, key).is_some());
        let enabled = pa.enabled_skills.clone();
        pa.disabled_skills.retain(|key| enabled.contains(key));
    }
    Ok(removed_keys)
}

/// 识别并清理项目里指向不存在技能库条目的分配（技能在文件夹中被外部删除后调用）。
#[tauri::command]
pub fn prune_project_missing_skills(state: State<'_, AppState>, project_id: String) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mut cfg = state.config.lock().unwrap().clone();
    let removed = prune_missing_project_skills(&mut cfg, &project_id)?;
    if removed == 0 {
        return Ok(state.config.lock().unwrap().clone());
    }
    *state.config.lock().unwrap() = cfg;
    drop(_io);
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
            // 清理受管链接 / 副本后，若 `.claude` 等目录已空则一并移除；外部文件会保留。
            prune_empty_dirs(&dir, &project_root_real(&project));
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

/// 项目内某个 Agent 的上下文：项目、分配、显示名、伪 Agent 与只含该 Agent 的临时配置。
fn project_agent_context(
    cfg: &AppConfig,
    project_id: &str,
    agent_id: &str,
) -> Result<(Project, ProjectAgent, AgentDef, AgentDef, AppConfig), String> {
    let project = find_project(cfg, project_id).ok_or("项目不存在")?.clone();
    let pa = project
        .agents
        .iter()
        .find(|a| a.agent_id == agent_id)
        .ok_or("项目 Agent 不存在")?
        .clone();
    let display = cfg
        .agents
        .iter()
        .find(|a| a.id == agent_id)
        .ok_or("Agent 不存在")?
        .clone();
    let agent = pseudo_agent(&project, &pa, &display)?;
    let temp = project_cfg(cfg, &agent, &pa);
    Ok((project, pa, display, agent, temp))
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
    let (project, pa, display, agent, temp) = project_agent_context(&before, &project_id, &agent_id)?;
    let mapped: Vec<SkillAssignment> = changes
        .into_iter()
        .map(|mut change| {
            change.agent_id = agent.id.clone();
            change
        })
        .collect();
    let _guard = SKILL_IO.lock().unwrap();
    let actions = if dry_run {
        if pa.paused {
            // 已停用的 Agent 仍校验技能是否有效，但不会立即落盘；启用 Agent 时统一部署。
            assignments::preview(&temp, &mapped)?;
            Vec::new()
        } else {
            assignments::preview(&temp, &mapped)?
        }
    } else {
        let actions = if pa.paused {
            assignments::preview(&temp, &mapped)?;
            Vec::new()
        } else {
            assignments::apply(&temp, &mapped)?
        };
        let mut next = temp.clone();
        assignments::update_config(&mut next, &mapped);
        let enabled = next
            .agent_configs
            .get(&agent.id)
            .map(|c| c.enabled_skills.clone())
            .unwrap_or_default();
        {
            let mut cfg = state.config.lock().unwrap();
            let target_project = cfg
                .projects
                .iter_mut()
                .find(|p| p.id == project_id)
                .ok_or("项目不存在")?;
            let target_agent = target_project
                .agents
                .iter_mut()
                .find(|a| a.agent_id == agent_id)
                .ok_or("项目 Agent 不存在")?;
            target_agent.enabled_skills = enabled.clone();
            // 只恢复本次明确启用的技能；其它已启用但暂停中的技能保持停用状态，
            // 已经取消分配的技能不再残留停用标记。
            let resumed: Vec<&str> = mapped
                .iter()
                .filter(|change| change.enabled)
                .map(|change| change.skill_key.as_str())
                .collect();
            target_agent
                .disabled_skills
                .retain(|key| enabled.contains(key) && !resumed.contains(&key.as_str()));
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

/// 暂停 / 恢复项目内已安装技能：对已分配该技能的所有项目 Agent 移除 / 恢复磁盘上的受管链接与副本，
/// 再同步 `disabled_skills` 停用标记。任一步失败都会撤销已改动的磁盘条目，配置保持不变。
fn set_project_skill_paused_locked(
    cfg: &mut AppConfig,
    project_id: &str,
    skill_key: &str,
    paused: bool,
) -> Result<(), String> {
    let project = find_project(cfg, project_id).cloned().ok_or("项目不存在")?;
    let assigned: Vec<String> = project
        .agents
        .iter()
        .filter(|agent| agent.enabled_skills.iter().any(|key| key == skill_key))
        .map(|agent| agent.agent_id.clone())
        .collect();
    if assigned.is_empty() {
        return Err("该技能尚未分配到本项目".into());
    }
    // 先干跑全部目标 Agent 校验冲突，再逐个落地；中途失败按逆序撤销已执行的磁盘动作。
    // 已关掉的 Agent 不落盘：只更新停用标记，等重新启用 Agent 时按最新标记部署。
    let mut planned = Vec::new();
    for agent_id in &assigned {
        let (_, agent_pa, _, agent, temp) = project_agent_context(cfg, project_id, agent_id)?;
        if agent_pa.paused {
            continue;
        }
        let change = SkillAssignment {
            agent_id: agent.id.clone(),
            skill_key: skill_key.to_string(),
            enabled: !paused,
            deploy_mode: String::new(),
        };
        assignments::preview(&temp, std::slice::from_ref(&change))?;
        planned.push((temp, change));
    }
    let mut applied: Vec<Vec<DeployAction>> = Vec::new();
    for (temp, change) in planned {
        match assignments::apply(&temp, &[change]) {
            Ok(actions) => applied.push(actions),
            Err(error) => {
                for done in applied.iter().rev() {
                    let _ = assignments::undo(done);
                }
                return Err(error);
            }
        }
    }
    let project = cfg
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("项目不存在")?;
    for agent in project
        .agents
        .iter_mut()
        .filter(|agent| agent.enabled_skills.iter().any(|key| key == skill_key))
    {
        if paused {
            if !agent.disabled_skills.iter().any(|key| key == skill_key) {
                agent.disabled_skills.push(skill_key.to_string());
            }
        } else {
            agent.disabled_skills.retain(|key| key != skill_key);
        }
    }
    Ok(())
}

/// 暂停或恢复项目内已安装技能：对所有已分配的 Agent 同步移除 / 恢复受管链接与副本，并写入停用标记。
#[tauri::command]
pub fn set_project_skill_paused(
    state: State<'_, AppState>,
    project_id: String,
    skill_key: String,
    paused: bool,
) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mut cfg = state.config.lock().unwrap().clone();
    set_project_skill_paused_locked(&mut cfg, &project_id, &skill_key, paused)?;
    *state.config.lock().unwrap() = cfg;
    drop(_io);
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 关掉 / 启用项目 Agent（调用方持有 SKILL_IO）：保留技能清单，关掉时移除项目目录里的
/// 受管链接与副本并清理空目录，启用时按现有分配重新部署；失败时不改配置。
fn set_project_agent_paused_locked(
    cfg: &mut AppConfig,
    project_id: &str,
    agent_id: &str,
    paused: bool,
) -> Result<bool, String> {
    let (project, pa, _display, agent, temp) =
        project_agent_context(cfg, project_id, agent_id)?;
    if pa.paused == paused {
        return Ok(false);
    }
    let changes: Vec<SkillAssignment> = pa
        .enabled_skills
        .iter()
        .map(|key| SkillAssignment {
            agent_id: agent.id.clone(),
            skill_key: key.clone(),
            enabled: !paused && !pa.disabled_skills.iter().any(|k| k == key),
            deploy_mode: String::new(),
        })
        .collect();
    if !changes.is_empty() {
        assignments::apply(&temp, &changes)?;
    }
    if paused {
        if let Ok(dir) = project_agent_dir(&project, &pa) {
            prune_empty_dirs(&dir, &project_root_real(&project));
        }
    }
    let target_project = cfg
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("项目不存在")?;
    let target_agent = target_project
        .agents
        .iter_mut()
        .find(|a| a.agent_id == agent_id)
        .ok_or("项目 Agent 不存在")?;
    target_agent.paused = paused;
    Ok(true)
}

/// 关掉 / 启用项目 Agent：保留技能清单，关掉时移除项目目录里的受管链接与副本并清理空目录，
/// 启用时按现有分配重新部署。
#[tauri::command]
pub fn set_project_agent_paused(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
    paused: bool,
) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mut cfg = state.config.lock().unwrap().clone();
    if set_project_agent_paused_locked(&mut cfg, &project_id, &agent_id, paused)? {
        *state.config.lock().unwrap() = cfg;
        drop(_io);
        save_config(&state)?;
    }
    Ok(state.config.lock().unwrap().clone())
}

/// 从项目中移除技能（调用方持有 SKILL_IO）：清理各项目 Agent 目录中的受管链接 / 副本与空目录，
/// 并从项目配置中删除分配；不删除中央仓库里的技能。
fn remove_project_skill_locked(
    cfg: &mut AppConfig,
    project_id: &str,
    skill_key: &str,
) -> Result<(), String> {
    let project = find_project(cfg, project_id).cloned().ok_or("项目不存在")?;
    let assigned = project
        .agents
        .iter()
        .any(|pa| pa.enabled_skills.iter().any(|k| k == skill_key));
    if !assigned {
        return Err("该技能尚未分配到本项目".into());
    }
    let skills_root = cfg.skills_root.clone();
    let root = project_root_real(&project);
    let name = skill_key.rsplit('/').next().unwrap_or(skill_key).to_string();
    let target = scan::resolve_skill_target(&skills_root, skill_key);
    for pa in project
        .agents
        .iter()
        .filter(|pa| pa.enabled_skills.iter().any(|k| k == skill_key))
    {
        let Ok(dir) = project_agent_dir(&project, pa) else { continue };
        let expected = target
            .clone()
            .unwrap_or_else(|| PathBuf::from(&skills_root).join(skill_key));
        let path = dir.join(&name);
        let is_our_link = deploy::is_junction(&path)
            && deploy::junction_target(&path).is_some_and(|t| {
                deploy::same_target(&t, &expected)
                    || (target.is_none() && deploy::within_root(&skills_root, &t))
            });
        if is_our_link {
            let _ = deploy::remove_junction(&path);
        } else if deploy::is_managed_copy_of(&path, &expected) {
            let _ = deploy::remove_managed_copy(&path, Some(&expected), Some(&skills_root));
        }
        prune_empty_dirs(&dir, &root);
    }
    let target_project = cfg
        .projects
        .iter_mut()
        .find(|p| p.id == project_id)
        .ok_or("项目不存在")?;
    for pa in target_project.agents.iter_mut() {
        pa.enabled_skills.retain(|k| k != skill_key);
        pa.disabled_skills.retain(|k| k != skill_key);
    }
    Ok(())
}

/// 从项目中移除技能：清理各项目 Agent 目录中的受管链接 / 副本与空目录，
/// 并从项目配置中删除分配；不删除中央仓库里的技能。
#[tauri::command]
pub fn remove_project_skill(
    state: State<'_, AppState>,
    project_id: String,
    skill_key: String,
) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mut cfg = state.config.lock().unwrap().clone();
    remove_project_skill_locked(&mut cfg, &project_id, &skill_key)?;
    *state.config.lock().unwrap() = cfg;
    drop(_io);
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 项目内某个 Agent 的部署差异（配置 vs 实际链接），用于预览与修复外部改动。
#[tauri::command]
pub fn compute_project_diff(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
) -> Result<Vec<DiffItem>, String> {
    let cfg = state.config.lock().unwrap().clone();
    let (_, _, _, agent, temp) = project_agent_context(&cfg, &project_id, &agent_id)?;
    Ok(deploy::compute_diff(&agent, &temp))
}

/// 按项目分配清单同步项目内 Agent 目录（dry_run 仅预览）。
#[tauri::command]
pub fn deploy_project(
    state: State<'_, AppState>,
    project_id: String,
    agent_id: String,
    dry_run: bool,
) -> Result<DeployResult, String> {
    let cfg = state.config.lock().unwrap().clone();
    let (_, _, _display, agent, temp) = project_agent_context(&cfg, &project_id, &agent_id)?;
    let _io = SKILL_IO.lock().unwrap();
    Ok(deploy::deploy(&agent, &temp, dry_run))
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

/// 项目根目录下已存在、但尚未登记到该项目的 Agent 目录候选。
#[derive(Debug, Clone, Serialize)]
pub struct ProjectAgentCandidate {
    pub agent_id: String,
    pub agent_name: String,
    /// 项目根目录下的 Agent 目录名，如 `.zcode`
    pub dir_name: String,
    /// 建议的项目内技能目录，如 `.zcode/skills`
    pub skills_subdir: String,
    pub has_skills_dir: bool,
    pub skill_count: usize,
}

/// 这些目录在任何仓库里都可能出现，只有存在 `skills` 子目录才算 Agent 证据。
const GENERIC_DIRS: &[&str] = &[
    ".git",
    ".github",
    ".agents",
    ".config",
    ".vscode",
    ".idea",
    ".husky",
    ".devcontainer",
];

/// 真实目录（不跟随链接 / Junction），与 `resolve_project_dir` 的边界策略一致。
fn is_real_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path)
        .map(|meta| meta.is_dir())
        .unwrap_or(false)
        && !deploy::is_junction(path)
}

/// 项目内已登记 Agent 的技能目录路径，供工作区指纹监测手动删除 / 重建。
/// 只监视技能目录本身，不监视整个项目或 Agent 根目录（避免会话数据等无关写入造成频繁刷新）。
pub(crate) fn project_agent_watch_paths(cfg: &AppConfig) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for project in &cfg.projects {
        let root = Path::new(project.path.trim());
        if !root.is_absolute() {
            continue;
        }
        for pa in &project.agents {
            let subdir = if pa.skills_subdir.trim().is_empty() {
                PathBuf::from(default_project_subdir(&pa.agent_id))
            } else {
                match safe_subdir(&pa.skills_subdir) {
                    Ok(path) => path,
                    Err(_) => continue,
                }
            };
            out.push(root.join(subdir));
        }
    }
    out
}

/// 已登记项目 Agent 的技能目录存在性（只读）：用于发现用户在系统里手动删除了 Agent 目录。
#[derive(Debug, Clone, Serialize)]
pub struct ProjectAgentDirState {
    pub agent_id: String,
    /// 项目内 Agent 顶层目录名，如 `.kimi-code`
    pub dir_name: String,
    /// 相对项目根目录的技能目录，如 `.kimi-code/skills`
    pub skills_subdir: String,
    /// 顶层 Agent 目录是否存在（真实目录，不是链接）
    pub dir_exists: bool,
    /// 技能目录是否存在（真实目录）
    pub skills_dir_exists: bool,
    /// 技能目录下的条目数
    pub skill_count: usize,
}

/// 纯只读扫描：逐个核对已登记 Agent 的项目内目录是否仍存在，不创建、不修改、不清理配置。
pub(crate) fn scan_registered_project_agent_dirs(
    root: &Path,
    existing: &[ProjectAgent],
) -> Vec<ProjectAgentDirState> {
    existing
        .iter()
        .map(|pa| {
            let configured = if pa.skills_subdir.trim().is_empty() {
                Ok(PathBuf::from(default_project_subdir(&pa.agent_id)))
            } else {
                safe_subdir(&pa.skills_subdir)
            };
            match configured {
                Ok(subdir) => {
                    let mut rel = subdir.to_string_lossy().replace('\\', "/");
                    let dir_name = rel.split('/').next().unwrap_or("").to_string();
                    if dir_name.is_empty() {
                        rel = default_project_subdir(&pa.agent_id).to_string();
                    }
                    let dir_path = root.join(&dir_name);
                    let skills_path = root.join(&subdir);
                    let skills_dir_exists = is_real_dir(&skills_path);
                    let skill_count = if skills_dir_exists {
                        std::fs::read_dir(&skills_path)
                            .map(|entries| entries.flatten().filter(|entry| entry.path().is_dir()).count())
                            .unwrap_or(0)
                    } else {
                        0
                    };
                    ProjectAgentDirState {
                        agent_id: pa.agent_id.clone(),
                        dir_name,
                        skills_subdir: rel,
                        dir_exists: is_real_dir(&dir_path),
                        skills_dir_exists,
                        skill_count,
                    }
                }
                Err(_) => ProjectAgentDirState {
                    agent_id: pa.agent_id.clone(),
                    dir_name: String::new(),
                    skills_subdir: pa.skills_subdir.clone(),
                    dir_exists: false,
                    skills_dir_exists: false,
                    skill_count: 0,
                },
            }
        })
        .collect()
}

/// 核对已登记项目 Agent 的目录是否仍存在；只读，不写配置、不创建目录。
#[tauri::command]
pub async fn project_agent_dirs(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ProjectAgentDirState>, String> {
    let cfg = state.config.lock().unwrap().clone();
    let project = find_project(&cfg, &project_id).cloned().ok_or("项目不存在")?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_project_path(&cfg, &project.path)?;
        Ok(scan_registered_project_agent_dirs(Path::new(&root), &project.agents))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 扫描项目根目录，识别已存在但未登记的 Agent 目录；纯只读，不创建、不修改任何内容。
pub(crate) fn scan_project_agent_dirs(
    root: &Path,
    agents: &[AgentDef],
    existing: &[ProjectAgent],
) -> Vec<ProjectAgentCandidate> {
    // 目录名 → 候选 Agent：多个 Agent 共用目录时优先 id 与目录名一致的，否则取注册顺序第一个。
    let mut by_dir: Vec<(String, &AgentDef)> = Vec::new();
    for agent in agents {
        let subdir = default_project_subdir(&agent.id);
        let Some(dir) = subdir.split('/').next() else { continue };
        let index = by_dir.iter().position(|(name, _)| name.as_str() == dir);
        match index {
            Some(slot) => {
                if agent.id == dir.trim_start_matches('.') {
                    by_dir[slot].1 = agent;
                }
            }
            None => by_dir.push((dir.to_string(), agent)),
        }
    }
    // 已被现有项目 Agent 占用的目录不再提示，避免两个 Agent 写同一目录。
    let taken: Vec<String> = existing
        .iter()
        .map(|pa| {
            let raw = pa.skills_subdir.trim();
            let subdir = if raw.is_empty() {
                default_project_subdir(&pa.agent_id)
            } else {
                raw
            };
            subdir
                .replace('\\', "/")
                .split('/')
                .next()
                .unwrap_or("")
                .to_string()
        })
        .collect();
    let mut out = Vec::new();
    for (dir, agent) in by_dir {
        if existing.iter().any(|pa| pa.agent_id == agent.id) {
            continue;
        }
        if taken.iter().any(|name| name.eq_ignore_ascii_case(&dir)) {
            continue;
        }
        let dir_path = root.join(&dir);
        if !is_real_dir(&dir_path) {
            continue;
        }
        let skills_path = dir_path.join("skills");
        let has_skills_dir = is_real_dir(&skills_path);
        if GENERIC_DIRS.contains(&dir.as_str()) && !has_skills_dir {
            continue;
        }
        let skill_count = if has_skills_dir {
            std::fs::read_dir(&skills_path)
                .map(|entries| entries.flatten().filter(|entry| entry.path().is_dir()).count())
                .unwrap_or(0)
        } else {
            0
        };
        out.push(ProjectAgentCandidate {
            agent_id: agent.id.clone(),
            agent_name: agent.name.clone(),
            dir_name: dir.clone(),
            skills_subdir: default_project_subdir(&agent.id).to_string(),
            has_skills_dir,
            skill_count,
        });
    }
    out.sort_by(|a, b| a.dir_name.cmp(&b.dir_name));
    out
}

/// 识别项目内已存在的 Agent 目录（含用过但没有技能的情况）；只读，不写配置、不创建目录。
#[tauri::command]
pub async fn detect_project_agents(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<ProjectAgentCandidate>, String> {
    let cfg = state.config.lock().unwrap().clone();
    let project = find_project(&cfg, &project_id).cloned().ok_or("项目不存在")?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = validate_project_path(&cfg, &project.path)?;
        Ok(scan_project_agent_dirs(
            Path::new(&root),
            &cfg.agents,
            &project.agents,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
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
        assert!(safe_subdir(".codebuddy/skills").is_ok());
        assert!(safe_subdir(".kimi-code/skills").is_ok());
        assert!(safe_subdir("../outside").is_err());
        assert!(safe_subdir("C:/outside").is_err());
        assert!(safe_subdir("/abs").is_err());
        assert!(safe_subdir(".claude/../skills").is_err());
        assert!(safe_subdir(".claude/skills/").is_ok());
    }

    #[test]
    fn legacy_shared_project_dirs_migrate_to_codebuddy_and_kimi() {
        let root = scratch("project-migrate-shared");
        let repo = root.join("repo");
        let project_dir = root.join("project");
        for (key, name) in [("01-分类/demo-a", "demo-a"), ("01-分类/demo-b", "demo-b")] {
            let dir = repo.join(key);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(
                dir.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: 迁移测试\n---\n\n# {name}\n"),
            )
            .unwrap();
        }
        std::fs::create_dir_all(&project_dir).unwrap();
        // 模拟旧版本：两个 Agent 都落到 `.agents/skills` 共用并各自建立了受管副本。
        let old_dir = project_dir.join(".agents/skills");
        std::fs::create_dir_all(&old_dir).unwrap();
        crate::commands::deploy::copy_skill_dir(
            &old_dir.join("demo-a"),
            &repo.join("01-分类/demo-a"),
            "01-分类/demo-a",
        )
        .unwrap();
        crate::commands::deploy::copy_skill_dir(
            &old_dir.join("demo-b"),
            &repo.join("01-分类/demo-b"),
            "01-分类/demo-b",
        )
        .unwrap();
        std::fs::write(old_dir.join("keep-me.txt"), "external").unwrap();

        let mut cfg = AppConfig {
            skills_root: repo.to_string_lossy().to_string(),
            ..AppConfig::default()
        };
        cfg.agents.push(AgentDef {
            id: "codebuddy".into(),
            name: "CodeBuddy".into(),
            skills_dir: root.join("home/.codebuddy/skills").to_string_lossy().to_string(),
            builtin: true,
        });
        cfg.agents.push(AgentDef {
            id: "kimi-code".into(),
            name: "Kimi Code CLI".into(),
            skills_dir: root.join("home/.kimi-code/skills").to_string_lossy().to_string(),
            builtin: true,
        });
        cfg.projects.push(Project {
            id: "p".into(),
            name: "P".into(),
            path: project_dir.to_string_lossy().to_string(),
            agents: vec![
                ProjectAgent {
                    agent_id: "codebuddy".into(),
                    skills_subdir: ".agents/skills".into(),
                    deploy_mode: "copy".into(),
                    enabled_skills: vec!["01-分类/demo-a".into(), "01-分类/demo-b".into()],
                    disabled_skills: vec![],
                    paused: false,
                },
                ProjectAgent {
                    agent_id: "kimi-code".into(),
                    skills_subdir: ".agents/skills".into(),
                    deploy_mode: "copy".into(),
                    enabled_skills: vec!["01-分类/demo-a".into()],
                    disabled_skills: vec![],
                    paused: false,
                },
            ],
        });

        assert!(migrate_legacy_project_agent_dirs(&mut cfg), "首次加载应改写旧配置");
        assert_eq!(cfg.projects[0].agents[0].skills_subdir, ".codebuddy/skills");
        assert_eq!(cfg.projects[0].agents[1].skills_subdir, ".kimi-code/skills");
        assert!(project_dir.join(".codebuddy/skills/demo-a").exists());
        assert!(project_dir.join(".codebuddy/skills/demo-b").exists());
        assert!(project_dir.join(".kimi-code/skills/demo-a").exists());
        assert!(!old_dir.join("demo-a").exists(), "旧共用目录的受管链接应清理");
        assert!(!old_dir.join("demo-b").exists(), "旧共用目录的受管链接应清理");
        assert!(old_dir.join("keep-me.txt").is_file(), "旧目录中的外部内容不得删除");

        assert!(!migrate_legacy_project_agent_dirs(&mut cfg), "重复加载不应再次改写或移动");
        assert!(project_dir.join(".codebuddy/skills/demo-a").exists());
        assert!(project_dir.join(".kimi-code/skills/demo-a").exists());
    }

    #[test]
    fn prune_missing_project_skills_removes_stale_assignments_and_links() {
        let root = scratch("project-prune-missing");
        let skills_root = root.join("library");
        let project_dir = root.join("project");
        std::fs::create_dir_all(skills_root.join("keep")).unwrap();
        std::fs::create_dir_all(skills_root.join("gone")).unwrap();
        std::fs::create_dir_all(project_dir.join(".claude/skills")).unwrap();
        crate::commands::deploy::create_junction(
            &project_dir.join(".claude/skills/gone"),
            &skills_root.join("gone"),
        )
        .unwrap();
        let mut cfg = AppConfig {
            skills_root: skills_root.to_string_lossy().to_string(),
            projects: vec![Project {
                id: "p".into(),
                name: "P".into(),
                path: project_dir.to_string_lossy().to_string(),
                agents: vec![ProjectAgent {
                    agent_id: "claude".into(),
                    skills_subdir: ".claude/skills".into(),
                    enabled_skills: vec!["keep".into(), "gone".into()],
                    disabled_skills: vec!["gone".into()],
                    ..ProjectAgent::default()
                }],
            }],
            ..AppConfig::default()
        };
        std::fs::remove_dir_all(skills_root.join("gone")).unwrap();

        let removed = prune_missing_project_skills(&mut cfg, "p").unwrap();
        assert_eq!(removed, 1);
        assert_eq!(cfg.projects[0].agents[0].enabled_skills, ["keep"]);
        assert!(cfg.projects[0].agents[0].disabled_skills.is_empty());
        assert!(
            !crate::commands::deploy::is_junction(&project_dir.join(".claude/skills/gone")),
            "失效技能的项目链接应一起清理"
        );
        assert!(skills_root.join("keep").is_dir());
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
        let codebuddy = ProjectAgent {
            agent_id: "codebuddy".into(),
            ..ProjectAgent::default()
        };
        assert!(
            project_agent_dir(&project, &codebuddy).unwrap().ends_with(Path::new(".codebuddy/skills")),
            "CodeBuddy 应使用专属项目目录，而不是通用 .agents/skills"
        );
        for id in ["kimi-code", "kimi"] {
            let kimi = ProjectAgent {
                agent_id: id.into(),
                ..ProjectAgent::default()
            };
            assert!(
                project_agent_dir(&project, &kimi).unwrap().ends_with(Path::new(".kimi-code/skills")),
                "Kimi Code 应使用专属项目目录"
            );
        }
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

    fn agent_def(id: &str) -> AgentDef {
        AgentDef {
            id: id.into(),
            name: format!("{id} 显示名"),
            skills_dir: String::new(),
            builtin: true,
        }
    }

    #[test]
    fn zcode_dir_without_skills_is_detected() {
        let root = scratch("project-detect-zcode");
        std::fs::create_dir_all(root.join(".zcode")).unwrap();
        let found = scan_project_agent_dirs(&root, &[agent_def("zcode")], &[]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].agent_id, "zcode");
        assert_eq!(found[0].dir_name, ".zcode");
        assert_eq!(found[0].skills_subdir, ".zcode/skills");
        assert!(!found[0].has_skills_dir, "没有 skills 子目录也要识别");
        assert_eq!(found[0].skill_count, 0);
    }

    #[test]
    fn existing_skills_dir_reports_count() {
        let root = scratch("project-detect-count");
        std::fs::create_dir_all(root.join(".claude/skills/a")).unwrap();
        std::fs::create_dir_all(root.join(".claude/skills/b")).unwrap();
        std::fs::write(root.join(".claude/skills/readme.md"), "x").unwrap();
        let found = scan_project_agent_dirs(&root, &[agent_def("claude")], &[]);
        assert_eq!(found.len(), 1);
        assert!(found[0].has_skills_dir);
        assert_eq!(found[0].skill_count, 2, "只统计技能子目录");
    }

    #[test]
    fn generic_dirs_need_skills_subdir() {
        let root = scratch("project-detect-generic");
        std::fs::create_dir_all(root.join(".github")).unwrap();
        assert!(
            scan_project_agent_dirs(&root, &[agent_def("copilot")], &[]).is_empty(),
            "通用目录不应误报"
        );
        std::fs::create_dir_all(root.join(".github/skills")).unwrap();
        let found = scan_project_agent_dirs(&root, &[agent_def("copilot")], &[]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].dir_name, ".github");
    }

    #[test]
    fn already_added_agents_are_not_returned() {
        let root = scratch("project-detect-existing");
        std::fs::create_dir_all(root.join(".claude/skills")).unwrap();
        std::fs::create_dir_all(root.join(".codex")).unwrap();
        let by_id = scan_project_agent_dirs(
            &root,
            &[agent_def("claude"), agent_def("codex")],
            &[ProjectAgent {
                agent_id: "claude".into(),
                ..ProjectAgent::default()
            }],
        );
        assert_eq!(
            by_id.iter().map(|c| c.agent_id.as_str()).collect::<Vec<_>>(),
            ["codex"]
        );
        let by_dir = scan_project_agent_dirs(
            &root,
            &[agent_def("claude"), agent_def("codex")],
            &[ProjectAgent {
                agent_id: "other".into(),
                skills_subdir: ".claude/custom".into(),
                ..ProjectAgent::default()
            }],
        );
        assert!(
            by_dir.iter().all(|c| c.dir_name != ".claude"),
            "目录已被其他项目 Agent 占用时不应再提示"
        );
    }

    #[test]
    fn registered_project_agent_dirs_report_manual_deletion() {
        let root = scratch("project-registered-dirs");
        let project = root.join("project");
        std::fs::create_dir_all(project.join(".kimi-code/skills/demo")).unwrap();
        std::fs::create_dir_all(project.join(".codebuddy")).unwrap();
        let agents = vec![
            ProjectAgent {
                agent_id: "kimi-code".into(),
                skills_subdir: ".kimi-code/skills".into(),
                enabled_skills: vec!["demo".into()],
                ..ProjectAgent::default()
            },
            ProjectAgent {
                agent_id: "codebuddy".into(),
                skills_subdir: String::new(),
                ..ProjectAgent::default()
            },
        ];
        let states = scan_registered_project_agent_dirs(&project, &agents);
        assert_eq!(states.len(), 2);
        let kimi = states.iter().find(|s| s.agent_id == "kimi-code").unwrap();
        assert_eq!(kimi.dir_name, ".kimi-code");
        assert!(kimi.dir_exists && kimi.skills_dir_exists);
        assert_eq!(kimi.skill_count, 1);
        let codebuddy = states.iter().find(|s| s.agent_id == "codebuddy").unwrap();
        assert_eq!(codebuddy.skills_subdir, ".codebuddy/skills", "空配置应使用 Agent 默认目录");
        assert!(codebuddy.dir_exists && !codebuddy.skills_dir_exists);
        assert_eq!(codebuddy.skill_count, 0);

        // 手动删除 Agent 目录后必须如实报告缺失，且不重建目录。
        std::fs::remove_dir_all(project.join(".kimi-code")).unwrap();
        let after = scan_registered_project_agent_dirs(&project, &agents);
        let kimi = after.iter().find(|s| s.agent_id == "kimi-code").unwrap();
        assert!(!kimi.dir_exists && !kimi.skills_dir_exists && kimi.skill_count == 0);
        assert!(!project.join(".kimi-code").exists(), "只读检测不得重建被删除的目录");

        // 工作区指纹需要包含已登记 Agent 的技能目录，才能自动感知手动删除。
        let cfg = AppConfig {
            projects: vec![Project {
                id: "p".into(),
                name: "P".into(),
                path: project.to_string_lossy().to_string(),
                agents,
            }],
            ..AppConfig::default()
        };
        let watch = project_agent_watch_paths(&cfg);
        assert!(watch.contains(&project.join(".kimi-code/skills")));
        assert!(watch.contains(&project.join(".codebuddy/skills")));
        assert!(!watch.contains(&project), "不应监视整个项目根目录");
    }

    #[test]
    fn shared_project_dir_reports_single_candidate() {
        let root = scratch("project-detect-shared");
        std::fs::create_dir_all(root.join(".trae")).unwrap();
        let found = scan_project_agent_dirs(&root, &[agent_def("trae-cn"), agent_def("trae")], &[]);
        assert_eq!(found.len(), 1, "共用目录只产出一个候选");
        assert_eq!(found[0].agent_id, "trae");
    }

    #[test]
    fn scan_never_creates_directories() {
        let root = scratch("project-detect-readonly");
        std::fs::create_dir_all(&root).unwrap();
        let found = scan_project_agent_dirs(&root, &[agent_def("claude"), agent_def("zcode")], &[]);
        assert!(found.is_empty());
        assert!(!root.join(".claude").exists());
        assert!(!root.join(".zcode").exists());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0, "扫描不得创建任何目录");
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
                disabled_skills: Vec::new(),
                paused: false,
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

    /// 项目分配夹具：技能库 + 项目 + 一个项目 Agent。
    fn project_fixture(tag: &str) -> (PathBuf, PathBuf, AppConfig) {
        let root = scratch(tag);
        let repo = root.join("repo");
        let project_dir = root.join("project");
        let skill = repo.join("01-分类/demo");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(
            skill.join("SKILL.md"),
            "---\nname: demo\ndescription: 项目部署\n---\n\n# demo\n",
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
        cfg.projects.push(Project {
            id: "p".into(),
            name: "P".into(),
            path: project_dir.to_string_lossy().to_string(),
            agents: vec![ProjectAgent {
                agent_id: "claude".into(),
                skills_subdir: ".claude/skills".into(),
                deploy_mode: "junction".into(),
                enabled_skills: vec![],
                disabled_skills: Vec::new(),
                paused: false,
            }],
        });
        (root, project_dir, cfg)
    }

    #[test]
    fn project_deploy_repairs_link_removed_outside() {
        let (_root, project_dir, cfg) = project_fixture("project-deploy-repair");
        let (_, _, _, agent, temp) = project_agent_context(&cfg, "p", "claude").unwrap();
        let change = SkillAssignment {
            agent_id: agent.id.clone(),
            skill_key: "01-分类/demo".into(),
            enabled: true,
            deploy_mode: String::new(),
        };
        assignments::apply(&temp, &[change]).unwrap();
        let link = project_dir.join(".claude/skills/demo");
        assert!(link.exists());
        // 模拟外部删除链接：按平台删除链接本身（Windows junction / Unix 符号链接）。
        deploy::remove_junction(&link).unwrap();

        // 配置仍启用该技能，差异应报告待创建；部署后恢复链接。
        let mut next = cfg.clone();
        next.projects[0].agents[0].enabled_skills = vec!["01-分类/demo".into()];
        let (_, _, _, agent, temp) = project_agent_context(&next, "p", "claude").unwrap();
        let diff = deploy::compute_diff(&agent, &temp);
        assert!(
            diff.iter().any(|item| item.kind == "to_create" && item.skill_key == "01-分类/demo"),
            "外部删除链接后应出现待创建差异：{diff:?}"
        );
        let result = deploy::deploy(&agent, &temp, false);
        assert!(result.ok, "部署应成功：{}", result.summary);
        assert!(link.exists(), "部署应恢复被外部删除的链接");
    }

    #[test]
    fn pause_project_skill_removes_managed_copies_and_resume_restores_them() {
        let (_root, project_dir, mut cfg) = project_fixture("project-pause");
        let key = "01-分类/demo";
        cfg.projects[0].agents[0].deploy_mode = "copy".into();
        cfg.projects[0].agents[0].enabled_skills = vec![key.into()];
        {
            let (_, _, _, agent, temp) = project_agent_context(&cfg, "p", "claude").unwrap();
            assignments::apply(
                &temp,
                &[SkillAssignment {
                    agent_id: agent.id.clone(),
                    skill_key: key.into(),
                    enabled: true,
                    deploy_mode: "copy".into(),
                }],
            )
            .unwrap();
        }
        let copy = project_dir.join(".claude/skills/demo");
        assert!(copy.join("SKILL.md").is_file(), "初始部署应存在受管副本");

        set_project_skill_paused_locked(&mut cfg, "p", key, true).unwrap();
        assert_eq!(cfg.projects[0].agents[0].disabled_skills, [key]);
        assert!(!copy.exists(), "暂停后应移除 Agent 目录里的受管副本");
        let (_, _, _, agent, temp) = project_agent_context(&cfg, "p", "claude").unwrap();
        let diff = deploy::compute_diff(&agent, &temp);
        assert!(
            !diff.iter().any(|item| item.skill_key == key),
            "暂停的技能不应出现在部署差异中：{diff:?}"
        );

        set_project_skill_paused_locked(&mut cfg, "p", key, false).unwrap();
        assert!(cfg.projects[0].agents[0].disabled_skills.is_empty());
        assert!(copy.join("SKILL.md").is_file(), "恢复后应重新部署受管副本");
    }

    #[test]
    fn pause_project_agent_removes_links_prunes_empty_dirs_and_resume_restores() {
        let (_root, project_dir, mut cfg) = project_fixture("project-agent-pause");
        let key = "01-分类/demo";
        cfg.projects[0].agents[0].enabled_skills = vec![key.into()];
        {
            let (_, _, _, agent, temp) = project_agent_context(&cfg, "p", "claude").unwrap();
            assignments::apply(
                &temp,
                &[SkillAssignment {
                    agent_id: agent.id.clone(),
                    skill_key: key.into(),
                    enabled: true,
                    deploy_mode: String::new(),
                }],
            )
            .unwrap();
        }
        let agent_dir = project_dir.join(".claude");
        assert!(deploy::is_junction(&agent_dir.join("skills/demo")));

        assert!(set_project_agent_paused_locked(&mut cfg, "p", "claude", true).unwrap());
        assert!(cfg.projects[0].agents[0].paused);
        assert_eq!(cfg.projects[0].agents[0].enabled_skills, [key], "停用 Agent 不应丢失技能清单");
        assert!(!agent_dir.exists(), "停用后空的 .claude 项目目录应一并清理");
        let (_, _, _, agent, temp) = project_agent_context(&cfg, "p", "claude").unwrap();
        assert!(
            deploy::compute_diff(&agent, &temp).is_empty(),
            "已停用的 Agent 不应再有待部署技能"
        );
        assert!(!set_project_agent_paused_locked(&mut cfg, "p", "claude", true).unwrap(), "重复停用应幂等");

        assert!(set_project_agent_paused_locked(&mut cfg, "p", "claude", false).unwrap());
        assert!(!cfg.projects[0].agents[0].paused);
        assert!(
            deploy::is_junction(&agent_dir.join("skills/demo")),
            "重新启用后应恢复部署项目技能"
        );
    }

    #[test]
    fn remove_project_skill_cleans_managed_links_config_and_keeps_external_files() {
        let (_root, project_dir, mut cfg) = project_fixture("project-remove-skill");
        let key = "01-分类/demo";
        cfg.projects[0].agents[0].enabled_skills = vec![key.into()];
        cfg.projects[0].agents[0].disabled_skills = vec![key.into()];
        {
            let (_, _, _, agent, temp) = project_agent_context(&cfg, "p", "claude").unwrap();
            assignments::apply(
                &temp,
                &[SkillAssignment {
                    agent_id: agent.id.clone(),
                    skill_key: key.into(),
                    enabled: true,
                    deploy_mode: String::new(),
                }],
            )
            .unwrap();
        }
        let link = project_dir.join(".claude/skills/demo");
        assert!(deploy::is_junction(&link));
        let note = project_dir.join(".claude/keep.txt");
        std::fs::write(&note, "keep").unwrap();

        remove_project_skill_locked(&mut cfg, "p", key).unwrap();
        assert!(std::fs::symlink_metadata(&link).is_err(), "移除技能应清理项目目录里的受管链接 / 副本");
        assert!(cfg.projects[0].agents[0].enabled_skills.is_empty());
        assert!(cfg.projects[0].agents[0].disabled_skills.is_empty());
        assert!(!project_dir.join(".claude/skills").exists(), "空技能目录应清理");
        assert!(note.is_file(), "项目里其它外部文件必须保留");
        assert!(remove_project_skill_locked(&mut cfg, "p", key).is_err(), "重复移除应返回错误");
    }

    #[test]
    fn project_agent_empty_mode_follows_global_default_both_ways() {
        let mut cfg = AppConfig::default();
        let agent = AgentDef {
            id: "codex".into(),
            name: "Codex".into(),
            skills_dir: "C:/tmp/codex".into(),
            builtin: true,
        };
        let mut pa = ProjectAgent {
            agent_id: "codex".into(),
            skills_subdir: ".codex/skills".into(),
            deploy_mode: String::new(),
            ..Default::default()
        };
        cfg.default_deploy_mode = "junction".into();
        assert_eq!(project_cfg(&cfg, &agent, &pa).agent_preferences["codex"].deploy_mode, "junction");
        cfg.default_deploy_mode = "copy".into();
        assert_eq!(project_cfg(&cfg, &agent, &pa).agent_preferences["codex"].deploy_mode, "copy", "项目 Agent 留空时跟随全局默认复制");
        pa.deploy_mode = "junction".into();
        assert_eq!(project_cfg(&cfg, &agent, &pa).agent_preferences["codex"].deploy_mode, "junction", "项目 Agent 单独设置优先于全局默认");
        cfg.default_deploy_mode = "junction".into();
        pa.deploy_mode = "copy".into();
        assert_eq!(project_cfg(&cfg, &agent, &pa).agent_preferences["codex"].deploy_mode, "copy", "项目 Agent 单独复制不受全局软连接影响");
    }

}
