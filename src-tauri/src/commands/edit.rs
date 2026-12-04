//! 技能的创建、正文编辑、重命名 / 移动与正文搜索。
//!
//! 原则：
//! 1. 所有写操作只允许落在技能库根目录内，拒绝路径穿越与链接目录；
//! 2. 覆盖正文先写备份到 `_archive/skill-edits`，原文件可回滚；
//! 3. 重命名 / 移动会先清理本工具管理的旧链接，并同步配置与技能包里的 key，
//!    未开启配置的 Agent 若仍在使用该技能则拒绝操作。

use crate::commands::deploy::{
    is_junction, is_managed_copy_of, junction_target, remove_junction, remove_managed_copy,
    within_root,
};
use crate::commands::scan::{
    resolve_skill_target, validate_category, validate_category_path, visit_skills,
};
use crate::models::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;

use super::{now_ts, save_config, push_audit, AppState, SKILL_IO};

fn same_path(a: &Path, b: &Path) -> bool {
    crate::commands::deploy::normalize(a).to_string_lossy().to_lowercase()
        == crate::commands::deploy::normalize(b).to_string_lossy().to_lowercase()
}

fn clean_category(category: &str) -> String {
    category
        .trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string()
}

fn clean_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    validate_category(name).map_err(|e| format!("技能名称无效：{e}"))?;
    if name.is_empty() {
        return Err("技能名称不能为空".into());
    }
    Ok(name.to_string())
}

/// 逐段校验分类路径，拒绝链接目录和“技能内部建分类”，最后按需创建。
fn prepare_category_dirs(root: &str, category: &str) -> Result<(), String> {
    validate_category_path(category)?;
    if category.is_empty() {
        return Ok(());
    }
    let root_path = Path::new(root);
    let mut current = root_path.to_path_buf();
    for part in category.split('/') {
        current.push(part);
        if is_junction(&current) {
            return Err(format!("分类目录是链接，拒绝写入：{}", current.display()));
        }
        if current.join("SKILL.md").is_file() {
            return Err(format!(
                "分类路径位于已有技能内部：{}。请换一个分类",
                current.display()
            ));
        }
    }
    fs::create_dir_all(&current).map_err(|e| format!("创建分类目录失败：{e}"))?;
    Ok(())
}

fn skill_template(name: &str, description: &str, content: Option<&str>) -> String {
    let description = description.trim();
    let body = if description.is_empty() { name } else { description };
    let mut frontmatter = String::new();
    for line in body.lines().take(20) {
        frontmatter.push_str("  ");
        frontmatter.push_str(line.trim_end());
        frontmatter.push('\n');
    }
    let name_yaml = serde_json::to_string(name).unwrap();
    let markdown = content.map(str::to_owned).unwrap_or_else(|| format!("# {name}\n\n{body}\n"));
    format!("---\nname: {name_yaml}\ndescription: >-\n{frontmatter}---\n\n{markdown}")
}

fn create_skill_at(root: &str, name: &str, category: &str, description: &str, content: Option<&str>) -> Result<String, String> {
    let name = clean_name(name)?;
    if content.is_some_and(|body| body.trim().is_empty()) {
        return Err("请填写技能正文".into());
    }
    let markdown = skill_template(&name, description, content);
    if markdown.len() > 4 * 1024 * 1024 {
        return Err("SKILL.md 超过 4 MB，无法在应用内编辑".into());
    }
    let category = clean_category(category);
    let key = if category.is_empty() {
        name.clone()
    } else {
        format!("{category}/{name}")
    };
    let target = Path::new(root).join(&key);
    if !within_root(root, &target) {
        return Err("拒绝创建：路径不在技能库内".into());
    }
    if fs::symlink_metadata(&target).is_ok() {
        return Err(format!("目标位置已存在：{key}"));
    }
    prepare_category_dirs(root, &category)?;
    fs::create_dir_all(&target).map_err(|e| format!("创建技能目录失败：{e}"))?;
    fs::write(target.join("SKILL.md"), markdown)
        .map_err(|e| format!("写入 SKILL.md 失败：{e}"))?;
    Ok(key)
}

/// 新建技能目录与初始 SKILL.md，返回新技能 key。
#[tauri::command]
pub fn create_skill(
    state: State<AppState>,
    name: String,
    category: String,
    description: String,
    content: Option<String>,
) -> Result<String, String> {
    let _io = SKILL_IO.lock().unwrap();
    let root = state.config.lock().unwrap().skills_root.clone();
    if root.trim().is_empty() {
        return Err("技能库路径未设置".into());
    }
    create_skill_at(&root, &name, &category, &description, content.as_deref())
}

/// 新建（多层）分类目录。
#[tauri::command]
pub fn create_skill_category(state: State<AppState>, category: String) -> Result<String, String> {
    let _io = SKILL_IO.lock().unwrap();
    let root = state.config.lock().unwrap().skills_root.clone();
    if root.trim().is_empty() {
        return Err("技能库路径未设置".into());
    }
    let category = clean_category(&category);
    if category.is_empty() {
        return Err("分类名称不能为空".into());
    }
    prepare_category_dirs(&root, &category)?;
    Ok(category)
}

/// 解析技能目录的真实路径，并确认它确实落在技能库内部。
/// 仅比较路径字符串无法识别 Junction：库内一个指向库外的链接技能会通过前缀校验，
/// 随后的写入就会覆盖库外的原文件。因此写操作一律以 canonicalize 后的真实路径为准；
/// 解析结果在库外的技能按「只读」处理，明确拒绝写入。
fn canonical_inside_library(root: &str, target: &Path) -> Result<PathBuf, String> {
    let root_real = fs::canonicalize(root).map_err(|e| format!("技能库路径不可用：{e}"))?;
    let real = fs::canonicalize(target)
        .map_err(|e| format!("无法解析真实路径 {}：{e}", target.display()))?;
    if real == root_real || !real.starts_with(&root_real) {
        return Err(format!(
            "拒绝写入：{} 的真实位置在技能库外（可能是目录链接），该技能只读",
            target.display()
        ));
    }
    Ok(real)
}

fn write_content_at(root: &str, key: &str, content: &str) -> Result<String, String> {
    if key.contains("..") || key.contains(':') || key.starts_with(['\\', '/']) {
        return Err(format!("非法的技能标识：{key}"));
    }
    if content.len() > 4 * 1024 * 1024 {
        return Err("正文超过 4 MB，拒绝写入".into());
    }
    let target = resolve_skill_target(root, key)
        .ok_or_else(|| format!("技能不存在：{key}"))?;
    if !within_root(root, &target) {
        return Err("拒绝写入：路径不在技能库内".into());
    }
    // 链接技能必须解析到库内，否则视为只读（外部原文件不受影响）。
    let real_target = canonical_inside_library(root, &target)?;
    let md = real_target.join("SKILL.md");
    if !md.is_file() {
        return Err(format!("技能缺少 SKILL.md：{key}"));
    }
    let root_real = fs::canonicalize(root).map_err(|e| format!("技能库路径不可用：{e}"))?;
    let archive = Path::new(root).join("_archive");
    if is_junction(&archive) {
        return Err("拒绝写入：_archive 是目录链接，备份会落到技能库外".into());
    }
    let backup_dir = archive.join("skill-edits");
    fs::create_dir_all(&backup_dir).map_err(|e| format!("创建备份目录失败：{e}"))?;
    let backup_real = fs::canonicalize(&backup_dir)
        .map_err(|e| format!("无法解析备份目录：{e}"))?;
    if !backup_real.starts_with(&root_real) {
        return Err("拒绝写入：备份目录的真实位置在技能库外".into());
    }
    let backup = backup_real.join(format!(
        "{}-{}.md",
        key.replace('/', "__").replace(':', "_"),
        now_ts()
    ));
    fs::copy(&md, &backup).map_err(|e| format!("备份 SKILL.md 失败：{e}"))?;
    fs::write(&md, content).map_err(|e| format!("写入 SKILL.md 失败：{e}"))?;
    Ok(backup.to_string_lossy().to_string())
}

/// 读取 SKILL.md 原文（供编辑器使用，不做 200KB 预览截断）。
#[tauri::command]
pub fn read_skill_content(state: State<AppState>, key: String) -> Result<String, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    let target = resolve_skill_target(&root, &key)
        .ok_or_else(|| format!("技能不存在：{key}"))?;
    if !within_root(&root, &target) {
        return Err("拒绝读取：路径不在技能库内".into());
    }
    let md = target.join("SKILL.md");
    let meta = fs::metadata(&md).map_err(|e| format!("读取 SKILL.md 失败：{e}"))?;
    if meta.len() > 4 * 1024 * 1024 {
        return Err("SKILL.md 超过 4 MB，无法在应用内编辑".into());
    }
    fs::read_to_string(&md).map_err(|e| format!("读取 SKILL.md 失败：{e}"))
}

/// 覆盖技能的 SKILL.md；写入前备份旧正文，返回备份文件路径。
#[tauri::command]
pub fn write_skill_content(
    state: State<AppState>,
    key: String,
    content: String,
) -> Result<String, String> {
    let _io = SKILL_IO.lock().unwrap();
    let root = state.config.lock().unwrap().skills_root.clone();
    write_content_at(&root, &key, &content)
}

/// 清理指定 Agent 目录里指向旧技能目录的链接 / 托管副本。
fn remove_managed_links(root: &str, cfg: &AppConfig, allowed: &HashSet<String>, target: &Path) -> usize {
    let mut removed = 0;
    for agent in cfg.agents.iter().filter(|a| allowed.contains(&a.id)) {
        let dir = Path::new(&agent.skills_dir);
        if !dir.is_dir() || is_junction(dir) {
            continue;
        }
        let Ok(entries) = fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if is_junction(&path) {
                if junction_target(&path).is_some_and(|t| same_path(&t, target))
                    && remove_junction(&path).is_ok()
                {
                    removed += 1;
                }
            } else if is_managed_copy_of(&path, target)
                && remove_managed_copy(&path, Some(target), Some(root)).is_ok()
            {
                removed += 1;
            }
        }
    }
    removed
}

/// 把 Agent 配置与技能包中的旧 key 改写为新 key，返回更新数量。
fn rewrite_references(
    cfg: &mut AppConfig,
    old_keys: &HashSet<String>,
    new_key: &str,
) -> (usize, usize) {
    let mut updated_agents = 0usize;
    let mut updated_presets = 0usize;
    for ac in cfg.agent_configs.values_mut() {
        let mut changed = false;
        for k in ac.enabled_skills.iter_mut() {
            if old_keys.contains(k) {
                *k = new_key.to_string();
                changed = true;
            }
        }
        if changed {
            updated_agents += 1;
        }
    }
    for preset in cfg.presets.iter_mut() {
        let mut changed = false;
        for k in preset.skills.iter_mut() {
            if old_keys.contains(k) {
                *k = new_key.to_string();
                changed = true;
            }
        }
        if changed {
            preset.updated_ts = now_ts();
            updated_presets += 1;
        }
    }
    (updated_agents, updated_presets)
}

/// 重命名 / 移动技能（可只改名称或只改分类），并同步所有引用。
#[tauri::command]
pub fn relocate_skill(
    state: State<AppState>,
    key: String,
    new_name: Option<String>,
    category: Option<String>,
) -> Result<RelocateResult, String> {
    let _io = SKILL_IO.lock().unwrap();
    let (root, cfg_snapshot, allowed) = {
        let cfg = state.config.lock().unwrap();
        let allowed = crate::commands::agent_policy::active_config(
            &cfg,
            state.inventory.lock().unwrap().as_ref(),
        )
        .agents
        .into_iter()
        .map(|a| a.id)
        .collect::<HashSet<_>>();
        (cfg.skills_root.clone(), cfg.clone(), allowed)
    };
    if root.trim().is_empty() {
        return Err("技能库路径未设置".into());
    }
    if key.contains("..") || key.contains(':') || key.starts_with(['\\', '/']) {
        return Err(format!("非法的技能标识：{key}"));
    }
    let target = resolve_skill_target(&root, &key)
        .ok_or_else(|| format!("技能不存在：{key}"))?;
    if !within_root(&root, &target) {
        return Err("拒绝操作：路径不在技能库内".into());
    }
    if !target.join("SKILL.md").is_file() {
        return Err(format!("{key} 不是技能目录（缺少 SKILL.md）"));
    }

    let old_name = key.rsplit('/').next().unwrap_or(&key).to_string();
    let old_category = key.rsplit_once('/').map(|(c, _)| c.to_string()).unwrap_or_default();
    let name = match new_name {
        Some(value) if !value.trim().is_empty() => clean_name(&value)?,
        _ => old_name,
    };
    let category = match category {
        Some(value) => clean_category(&value),
        None => old_category.clone(),
    };
    let new_key = if category.is_empty() { name.clone() } else { format!("{category}/{name}") };
    if new_key == key {
        return Ok(RelocateResult {
            key: new_key,
            updated_agents: 0,
            updated_presets: 0,
            updated_projects: 0,
            removed_links: 0,
            warnings: Vec::new(),
        });
    }
    let new_target = Path::new(&root).join(&new_key);
    if fs::symlink_metadata(&new_target).is_ok() {
        return Err(format!("目标位置已存在：{new_key}"));
    }

    // 未开启配置的 Agent 若仍在使用该技能，拒绝操作（与删除的安全边界一致）。
    for agent in cfg_snapshot.agents.iter().filter(|a| !allowed.contains(&a.id)) {
        let assigned = cfg_snapshot
            .agent_configs
            .get(&agent.id)
            .is_some_and(|ac| ac.enabled_skills.iter().any(|k| {
                k == &key || resolve_skill_target(&root, k).is_some_and(|p| same_path(&p, &target))
            }));
        let dir = Path::new(&agent.skills_dir);
        let parent_uses_root = is_junction(dir)
            && junction_target(dir)
                .is_some_and(|p| within_root(&p.to_string_lossy(), &target) || same_path(&p, &target));
        let linked = fs::read_dir(dir).into_iter().flatten().flatten().any(|e| {
            let p = e.path();
            (is_junction(&p) && junction_target(&p).is_some_and(|t| same_path(&t, &target)))
                || is_managed_copy_of(&p, &target)
        });
        if assigned || parent_uses_root || linked {
            return Err(format!(
                "{} 尚未允许配置且仍在使用此技能，请先在「工具与路径」开启后再移动",
                agent.name
            ));
        }
    }

    // 收集所有等价旧 key（含别名变体），用于同步配置与技能包。
    let mut old_keys: HashSet<String> = HashSet::new();
    old_keys.insert(key.clone());
    for ac in cfg_snapshot.agent_configs.values() {
        for k in &ac.enabled_skills {
            if resolve_skill_target(&root, k).is_some_and(|p| same_path(&p, &target)) {
                old_keys.insert(k.clone());
            }
        }
    }
    for preset in &cfg_snapshot.presets {
        for k in &preset.skills {
            if old_keys.contains(k) || resolve_skill_target(&root, k).is_some_and(|p| same_path(&p, &target)) {
                old_keys.insert(k.clone());
            }
        }
    }
    // 项目级分配（projects[].agents[].enabled_skills）同样属于引用，必须一起改写。
    for k in crate::commands::projects::project_reference_keys(&cfg_snapshot, &key, &target) {
        old_keys.insert(k);
    }

    // 先校验并准备好目标分类，避免清理链接后才发现路径非法。
    prepare_category_dirs(&root, &category)?;
    let mut removed_links = remove_managed_links(&root, &cfg_snapshot, &allowed, &target);
    // 项目目录里的旧链接 / 托管副本：移动后其目标失效，一并清理，避免项目里留下坏链接。
    let (project_links, project_warnings) =
        crate::commands::projects::cleanup_project_links(&cfg_snapshot, &key, &target);
    removed_links += project_links.len();
    fs::rename(&target, &new_target).map_err(|e| {
        format!("移动失败（目录可能被占用）：{e}。原目录未改动：{}", target.display())
    })?;

    let (updated_agents, updated_presets, updated_projects);
    {
        let mut cfg = state.config.lock().unwrap();
        let (agents, presets) = rewrite_references(&mut cfg, &old_keys, &new_key);
        updated_agents = agents;
        updated_presets = presets;
        updated_projects = crate::commands::projects::rewrite_project_references(&mut cfg, &old_keys, &new_key);
        if let Some(meta) = cfg.skill_meta.remove(&key) {
            cfg.skill_meta.entry(new_key.clone()).or_insert(meta);
        }
        for backup in cfg.skill_link_backups.iter_mut() {
            if old_keys.contains(&backup.skill_key) {
                backup.skill_key = new_key.clone();
            }
        }
        push_audit(
            &mut cfg,
            AuditEntry {
                id: format!("{}-move-{}", now_ts(), new_key),
                ts: now_ts(),
                action: "relocate_skill".into(),
                agent_id: "-".into(),
                detail: format!("{key} → {new_key}"),
                actions: Vec::new(),
            },
        );
    }
    save_config(&state)?;
    Ok(RelocateResult {
        key: new_key,
        updated_agents,
        updated_presets,
        updated_projects,
        removed_links,
        warnings: project_warnings,
    })
}

/// 正文搜索的候选文件：常见文本格式、限深限量、不跟随链接。
fn collect_text_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 4 || out.len() > 400 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else { continue };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if meta.is_dir() {
            if name.starts_with(['.', '_']) || name == "node_modules" || name == "target" {
                continue;
            }
            collect_text_files(&path, depth + 1, out);
            continue;
        }
        if meta.len() > 512 * 1024 {
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if matches!(ext.as_str(), "md" | "mdx" | "txt" | "yaml" | "yml" | "json" | "toml") {
            out.push(path);
        }
    }
}

fn snippet_for(line: &str, query: &str) -> String {
    let line = line.trim();
    let lower = line.to_ascii_lowercase();
    let Some(pos) = lower.find(query) else { return line.chars().take(160).collect() };
    let chars: Vec<char> = line.chars().collect();
    let char_pos = line[..pos].chars().count();
    let start = char_pos.saturating_sub(50);
    let mut text: String = chars[start..].iter().collect();
    text = text.chars().take(170).collect();
    if start > 0 {
        text = format!("…{text}");
    }
    text
}

fn search_at(root: &str, query: &str) -> Vec<SkillSearchHit> {
    let needle = query.trim().to_ascii_lowercase();
    if needle.chars().count() < 2 {
        return Vec::new();
    }
    let mut hits: Vec<SkillSearchHit> = Vec::new();
    visit_skills(root, |path, name, _, key| {
        if hits.len() >= 200 {
            return;
        }
        let mut files = Vec::new();
        collect_text_files(&path, 0, &mut files);
        let mut per_skill = 0;
        for file in files {
            if per_skill >= 6 || hits.len() >= 200 {
                break;
            }
            let Ok(content) = fs::read_to_string(&file) else { continue };
            let lower = content.to_ascii_lowercase();
            if !lower.contains(&needle) {
                continue;
            }
            let rel = file
                .strip_prefix(&path)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| file.to_string_lossy().to_string());
            for (idx, line) in content.lines().enumerate() {
                if per_skill >= 6 || hits.len() >= 200 {
                    break;
                }
                if line.to_ascii_lowercase().contains(&needle) {
                    hits.push(SkillSearchHit {
                        skill_key: key.clone(),
                        name: name.clone(),
                        file: rel.clone(),
                        line: idx + 1,
                        snippet: snippet_for(line, &needle),
                    });
                    per_skill += 1;
                }
            }
        }
    });
    hits
}

/// 在技能库内搜索 SKILL.md 等文本内容，返回命中行片段。
#[tauri::command]
pub fn search_skill_content(
    state: State<AppState>,
    query: String,
) -> Result<Vec<SkillSearchHit>, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    Ok(search_at(&root, &query))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AgentConfig, SkillPreset};

    fn fixture(tag: &str) -> std::path::PathBuf {
        let root = crate::commands::test_scratch(tag);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn create_skill_writes_template_and_rejects_duplicates() {
        let root = fixture("edit-create");
        let root_s = root.to_string_lossy().to_string();
        let key = create_skill_at(&root_s, "demo", "01-开发/02-前端", "A demo skill", None).unwrap();
        assert_eq!(key, "01-开发/02-前端/demo");
        let md = std::fs::read_to_string(root.join(&key).join("SKILL.md")).unwrap();
        assert!(md.contains("name: \"demo\""));
        assert!(md.contains("description: >-"));
        assert!(md.contains("A demo skill"));
        assert!(create_skill_at(&root_s, "demo", "01-开发/02-前端", "", None).is_err());
        assert!(create_skill_at(&root_s, "../evil", "", "", None).is_err());
    }

    #[test]
    fn create_skill_preserves_markdown_body_and_rejects_empty_or_oversize_content() {
        let root = fixture("edit-create-body");
        let root_s = root.to_string_lossy();
        let body = "# 中文技能\n\n## 步骤\n\n1. 保留 **Markdown**。\n\n```ts\nconst text = '正文';\n```\n";
        let key = create_skill_at(&root_s, "中文技能", "软件开发/工程流程", "执行中文流程", Some(body)).unwrap();
        let original = fs::read(root.join(&key).join("SKILL.md")).unwrap();
        let md = String::from_utf8(original.clone()).unwrap();
        assert!(md.ends_with(body));
        assert!(md.contains("name: \"中文技能\""));
        assert!(create_skill_at(&root_s, "中文技能", "软件开发/工程流程", "overwrite", Some("changed")).is_err());
        assert_eq!(fs::read(root.join(key).join("SKILL.md")).unwrap(), original);
        assert!(create_skill_at(&root_s, "empty", "", "", Some(" \n ")).is_err());
        assert!(!root.join("empty").exists());
        assert!(create_skill_at(&root_s, "oversize", "", "", Some(&"x".repeat(4 * 1024 * 1024))).is_err());
        assert!(!root.join("oversize").exists());
    }

    #[test]
    fn category_cannot_be_created_inside_a_skill() {
        let root = fixture("edit-category");
        let root_s = root.to_string_lossy().to_string();
        create_skill_at(&root_s, "alpha", "", "", None).unwrap();
        assert!(prepare_category_dirs(&root_s, "alpha/sub").is_err());
        assert!(prepare_category_dirs(&root_s, "_archive").is_err());
        prepare_category_dirs(&root_s, "valid/child").unwrap();
        assert!(root.join("valid/child").is_dir());
    }

    #[test]
    fn writing_content_backs_up_the_previous_version() {
        let root = fixture("edit-write");
        let root_s = root.to_string_lossy().to_string();
        let key = create_skill_at(&root_s, "demo", "", "old description", None).unwrap();
        let backup = write_content_at(&root_s, &key, "---\nname: demo\ndescription: new\n---\n").unwrap();
        let md = std::fs::read_to_string(root.join(&key).join("SKILL.md")).unwrap();
        assert!(md.contains("description: new"));
        let backup_path = Path::new(&backup);
        assert!(backup_path.is_file());
        let old = std::fs::read_to_string(backup_path).unwrap();
        assert!(old.contains("old description"));
        assert!(write_content_at(&root_s, "missing", "x").is_err());
    }

    #[test]
    fn linked_skill_outside_library_is_read_only() {
        let root = fixture("edit-outside-link");
        let outside = fixture("edit-outside-target");
        let skill_dir = outside.join("linked-skill");
        std::fs::create_dir_all(&skill_dir).unwrap();
        std::fs::write(skill_dir.join("SKILL.md"), "---\nname: linked\n---\nexternal original\n").unwrap();
        // 库内放一个指向库外的目录链接：路径字符串在库内，真实文件在库外。
        crate::commands::deploy::create_junction(&root.join("linked"), &skill_dir).unwrap();

        let root_s = root.to_string_lossy().to_string();
        let err = write_content_at(&root_s, "linked", "---\nname: linked\n---\nhacked\n").unwrap_err();
        assert!(err.contains("只读"), "应拒绝写入库外链接技能，实际错误：{err}");
        let original = std::fs::read_to_string(skill_dir.join("SKILL.md")).unwrap();
        assert!(original.contains("external original"), "库外原文件不得被改写：{original}");
        assert!(!original.contains("hacked"));
    }

    #[test]
    fn relocate_rewrites_project_references_and_cleans_their_links() {
        let root = fixture("edit-relocate-project");
        let project_dir = fixture("edit-relocate-project-dir");
        std::fs::create_dir_all(&project_dir.join(".claude/skills")).unwrap();
        let root_s = root.to_string_lossy().to_string();
        let key = create_skill_at(&root_s, "demo", "01-开发", "demo", None).unwrap();
        let target = root.join(&key);
        crate::commands::deploy::create_junction(
            &project_dir.join(".claude/skills/demo"),
            &target,
        )
        .unwrap();

        let mut cfg = AppConfig {
            skills_root: root_s.clone(),
            ..AppConfig::default()
        };
        cfg.projects.push(Project {
            id: "p".into(),
            name: "P".into(),
            path: project_dir.to_string_lossy().to_string(),
            agents: vec![ProjectAgent {
                agent_id: "claude".into(),
                skills_subdir: ".claude/skills".into(),
                deploy_mode: "junction".into(),
                enabled_skills: vec![key.clone()],
            }],
        });

        let old_keys = HashSet::from([key.clone()]);
        let updated = crate::commands::projects::rewrite_project_references(&mut cfg, &old_keys, "02-工具/demo");
        assert_eq!(updated, 1);
        assert_eq!(cfg.projects[0].agents[0].enabled_skills, vec!["02-工具/demo".to_string()]);

        let (removed, warnings) =
            crate::commands::projects::cleanup_project_links(&cfg, "02-工具/demo", &target);
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(removed.len(), 1, "项目里的旧链接应被清理");
        assert!(!project_dir.join(".claude/skills/demo").exists());
        assert!(target.join("SKILL.md").is_file(), "技能源不受影响");
    }

    #[test]
    fn rewrite_references_updates_agents_and_presets() {
        let mut cfg = AppConfig::default();
        cfg.agent_configs.insert(
            "a".into(),
            AgentConfig { enabled_skills: vec!["old/demo".into(), "keep".into()] },
        );
        cfg.agent_configs.insert(
            "b".into(),
            AgentConfig { enabled_skills: vec!["keep".into()] },
        );
        cfg.presets.push(SkillPreset {
            id: "p1".into(),
            name: "pack".into(),
            skills: vec!["old/demo".into()],
            categories: vec![],
            updated_ts: 0,
        });
        let old = HashSet::from(["old/demo".to_string()]);
        let (agents, presets) = rewrite_references(&mut cfg, &old, "new/demo");
        assert_eq!((agents, presets), (1, 1));
        assert_eq!(cfg.agent_configs["a"].enabled_skills, vec!["new/demo", "keep"]);
        assert_eq!(cfg.agent_configs["b"].enabled_skills, vec!["keep"]);
        assert_eq!(cfg.presets[0].skills, vec!["new/demo"]);
    }

    #[test]
    fn search_finds_body_text_with_line_and_snippet() {
        let root = fixture("edit-search");
        let root_s = root.to_string_lossy().to_string();
        let key = create_skill_at(&root_s, "demo", "", "demo", None).unwrap();
        std::fs::write(
            root.join(&key).join("NOTES.md"),
            "first line\nUse Playwright for browser tests\nlast\n",
        )
        .unwrap();
        let hits = search_at(&root_s, "playwright");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].skill_key, key);
        assert_eq!(hits[0].file, "NOTES.md");
        assert_eq!(hits[0].line, 2);
        assert!(hits[0].snippet.contains("Playwright"));
        assert!(search_at(&root_s, "p").is_empty(), "单字符不搜索");
        assert!(search_at(&root_s, "not-present").is_empty());
    }
}
