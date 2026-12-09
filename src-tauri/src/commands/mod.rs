pub mod cache;
pub mod assignments;
pub mod skill_links;
pub mod agent_policy;
pub mod delete;
pub mod deploy;
pub mod edit;
pub mod projects;
pub mod folder_picker;
pub(crate) mod native;
pub mod discovery;
pub mod known_agents;
pub mod manifest;
pub mod market;
pub mod market_http;
pub mod catalog;
pub mod modelscope;
pub mod volcengine_market;
pub mod mcpso;
pub mod scan;
pub mod security;
pub mod tokens;
pub mod mcp;
pub mod mcp_catalog;
pub mod mcp_probe;
pub mod skill_sync;
pub mod skill_backup;
pub mod updates;

use crate::models::*;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

pub struct AppState {
    pub config: Mutex<AppConfig>,
    pub handle: AppHandle,
    pub inventory: Mutex<Option<MachineInventory>>,
}

// 分配/部署共用锁；不把配置锁持有到文件系统操作期间。
pub(crate) static SKILL_IO: Mutex<()> = Mutex::new(());

/// 用户主目录（Windows 下 %USERPROFILE%，其他平台回退 $HOME）
fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute())
}

fn user_home() -> Option<PathBuf> {
    env_dir("USERPROFILE").or_else(|| env_dir("HOME"))
}

/// 已知清单的解析锚点
fn agent_bases() -> Option<known_agents::Bases> {
    Some(known_agents::Bases {
        home: user_home()?,
        local_appdata: env_dir("LOCALAPPDATA"),
        appdata: env_dir("APPDATA"),
    })
}

/// 内置 Agent 默认注册表（路径可在设置中修改）
/// 取 known_agents 已知清单里的常用产品，按当前用户目录推导；
/// 首次启动返回空表，已安装工具由 refresh_discovery 只读发现。
fn default_agents() -> Vec<AgentDef> {
    // 首次启动不虚构已安装工具；扫描只读，登记由用户开启配置时完成。
    Vec::new()
}

/// 老版本内置路径迁移到当前用户；有效路径和用户自定义路径原样保留。
fn migrate_legacy_agent_paths(agents: &mut [AgentDef]) {
    let Some(bases) = agent_bases() else { return };
    for a in agents {
        if let Some(path) = discovery::portable_agent_path(a, &bases) { a.skills_dir = path; }
    }
}

fn now_ts() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Windows 上 GUI 进程启动控制台子进程时，系统会为它分配一个新的控制台窗口，
/// 表现为「弹黑框」。这里统一用 CREATE_NO_WINDOW 抑制。
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 构造一个静默子进程（不弹控制台窗口）。
/// 所有 curl / tar / python / cmd 调用都应经由此函数创建。
pub fn hidden_command(program: &str) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// 从磁盘加载配置（首次自动初始化默认值）
pub fn load_config(app: &AppHandle) -> AppConfig {
    let mut cfg = AppConfig::default();
    if let Ok(dir) = app.path().app_config_dir() {
        let file = dir.join("config.json");
        if let Ok(content) = std::fs::read_to_string(&file) {
            if let Ok(parsed) = serde_json::from_str::<AppConfig>(&content) {
                cfg = parsed;
            }
        }
    }
    if cfg.skills_root.is_empty() {
        cfg.skills_root = user_home().map(|p| p.join(".agents/skills").to_string_lossy().to_string())
            .unwrap_or_default();
    }
    if cfg.agents.is_empty() {
        cfg.agents = default_agents();
    } else {
        migrate_legacy_agent_paths(&mut cfg.agents);
    }
    if cfg.market_sources.is_empty() {
        cfg.market_sources = market::default_market_sources();
    } else {
        // 老配置自动补上腾讯 SkillHub 源
        if !cfg.market_sources.iter().any(|s| s.kind == "skillhub") {
            cfg.market_sources.push(MarketSource {
                id: "tencent-skillhub".into(),
                kind: "skillhub".into(),
                name: "腾讯 SkillHub".into(),
                repo: String::new(),
                subpath: String::new(),
            });
        }
        // 移除已下线的内置源（Anthropic 官方技能，用户反馈无用）
        cfg.market_sources.retain(|s| s.id != "github:anthropics/skills");
    }
    // 只撤回上一版的小型内置技能集，保留用户源和所有已安装技能。
    cfg.market_sources.retain(|s| !["builtin:aliyun","builtin:deerflow","builtin:volcengine","builtin:baidu","builtin:antv","builtin:cloudbase"].contains(&s.id.as_str()));
    for source in market::default_market_sources().into_iter().filter(|s| s.id.starts_with("builtin:") || ["skills-sh", "skillsmp"].contains(&s.id.as_str())) {
        if !cfg.market_sources.iter().any(|s| s.id == source.id) { cfg.market_sources.push(source); }
    }
    for source in &mut cfg.market_sources {
        if source.id == "skillsmp" && source.kind == "directory" && source.repo == "https://skillsmp.com/zh/categories/tools?domain=tools" {
            source.kind = "skillsmp".into(); source.name = "SkillsMP".into();
        }
    }
    // 腾讯源固定排最前（用户偏好：打开市场默认先看腾讯精选）
    cfg.market_sources
        .sort_by_key(|s| if s.kind == "skillhub" { 0 } else { 1 });
    // 补齐每个 agent 的配置项
    for a in &cfg.agents {
        cfg.agent_configs.entry(a.id.clone()).or_default();
    }
    scan::normalize_skill_references(&cfg.skills_root, &mut cfg.agent_configs, &mut cfg.skill_meta);
    cfg
}

pub(crate) fn save_config(state: &AppState) -> Result<(), String> {
    let dir = state
        .handle
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let cfg = state.config.lock().unwrap();
    let json = serde_json::to_string_pretty(&*cfg).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("config.json"), json).map_err(|e| e.to_string())?;
    Ok(())
}

fn find_agent<'a>(cfg: &'a AppConfig, id: &str) -> Option<&'a AgentDef> {
    cfg.agents.iter().find(|a| a.id == id)
}

fn configurable_agent<'a>(cfg: &'a AppConfig, state: &AppState, id: &str) -> Result<&'a AgentDef, String> {
    agent_policy::require_agent(cfg, state.inventory.lock().unwrap().as_ref(), id)
}

/// 追加一条审计记录（200 条封顶）
fn push_audit(cfg: &mut AppConfig, entry: AuditEntry) {
    cfg.audit.push(entry);
    let overflow = cfg.audit.len().saturating_sub(200);
    if overflow > 0 {
        cfg.audit.drain(0..overflow);
    }
}

/// Agent 目录名的友好显示名：优先查内置已知清单，其余首字母大写兜底
fn pretty_agent_name(id: &str) -> String {
    if let Some(n) = known_agents::name_for(id) {
        return n.to_string();
    }
    let aliases = [
        ("qwenworkcn", "Qwen Work"),
        ("kilocode", "Kilo Code"),
        ("roo-code", "Roo Code"),
        ("droid", "Factory Droid"),
    ];
    for (k, v) in aliases {
        if k == id {
            return v.to_string();
        }
    }
    let mut c = id.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => id.to_string(),
    }
}

// ================= 命令 =================

/// 全量同步数据（技能 + Agent 状态 + 配置）。
/// async：扫描要遍历整个技能库（重 I/O），放线程池执行，避免卡住窗口主线程。
#[tauri::command]
pub async fn get_sync_data(state: State<'_, AppState>) -> Result<SyncResult, String> {
    let cfg = state.config.lock().unwrap().clone();
    let (active, readable) = {
        let inv_guard = state.inventory.lock().unwrap();
        let active = agent_policy::active_config(&cfg, inv_guard.as_ref());
        // owned_skills 仅读取 skills_root 与 agents，无需深拷贝 audit / skill_meta 等字段
        let mut readable = AppConfig {
            skills_root: cfg.skills_root.clone(),
            agents: cfg.agents.clone(),
            ..AppConfig::default()
        };
        if let Some(inventory) = inv_guard.as_ref() {
            for agent in inventory.agents.iter().filter(|a| !a.shared && a.dir_exists) {
                if !readable.agents.iter().any(|a| a.id == agent.id) {
                    readable.agents.push(AgentDef {
                        id: agent.id.clone(),
                        name: agent.name.clone(),
                        skills_dir: agent.skills_dir.clone(),
                        builtin: agent.known,
                    });
                }
            }
        }
        (active, readable)
    };
    tauri::async_runtime::spawn_blocking(move || {
        // 同步负载不带图标与审计明细：两者都由前端按需拉取，避免每次操作后重传数 MB 的 base64。
        let skills = scan::scan_skills_light(&cfg.skills_root);
        let owned_skills = assignments::owned_skills_with(&readable, &skills, false);
        let agents = active
            .agents
            .iter()
            .map(|a| deploy::agent_status(a, &cfg))
            .collect();
        let mut config = cfg;
        config.audit = Vec::new();
        SyncResult {
            skills,
            agents,
            config,
            owned_skills,
        }
    })
    .await
    .map_err(|e| format!("扫描任务异常: {e}"))
}

/// 仅读取明确的工作目录与 MCP 配置的元数据；前端据此合并外部变更，不自动部署。
#[tauri::command]
pub async fn workspace_stamp(state: State<'_, AppState>) -> Result<String, String> {
    // 仅在短临界区内提取待监测路径，避免每次轮询整份克隆 AppConfig（含 200 条审计记录）
    let mut paths = {
        let cfg = state.config.lock().unwrap();
        let mut paths = Vec::with_capacity(cfg.agents.len() + cfg.builtin_sources.len() + 8);
        paths.push(PathBuf::from(&cfg.skills_root));
        paths.extend(cfg.agents.iter().map(|a| PathBuf::from(&a.skills_dir)));
        paths.extend(cfg.builtin_sources.iter().map(|s| PathBuf::from(&s.skills_dir)));
        paths
    };
    if let Ok(dir) = state.handle.path().app_config_dir() {
        paths.push(dir.join("config.json"));
    }
    if let Some(inventory) = state.inventory.lock().unwrap().as_ref() {
        paths.extend(inventory.agents.iter().map(|a| PathBuf::from(&a.skills_dir)));
        paths.extend(inventory.sources.iter().map(|s| PathBuf::from(&s.skills_dir)));
    }
    if let Some(bases) = agent_bases() {
        paths.extend(known_agents::KNOWN_AGENTS.iter().filter_map(|a| discovery::skill_path(&bases, a.id)));
    }
    paths.extend(mcp::watch_paths(&state)?);
    tauri::async_runtime::spawn_blocking(move || {
        use std::hash::{Hash, Hasher};
        paths.sort(); paths.dedup();
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        for path in paths {
            path.hash(&mut hash);
            scan::dir_fingerprint(&path).hash(&mut hash);
            // 技能本身可能是另一个工具创建的链接，观察其内容而非只观察链接元数据。
            if path.is_dir() {
                let mut skills = Vec::new();
                let mut folders = Vec::new();
                scan::visit_skills_with_dirs(&path.to_string_lossy(), |p,_,_,_| skills.push(p), |p| folders.push(p.to_path_buf()));
                folders.sort();
                for folder in folders {
                    folder.hash(&mut hash);
                    std::fs::metadata(&folder).ok().and_then(|m| m.modified().ok()).hash(&mut hash);
                }
                skills.sort();
                for skill in skills { skill.hash(&mut hash); scan::dir_fingerprint(&skill).hash(&mut hash); }
            }
        }
        format!("{:x}", hash.finish())
    }).await.map_err(|e| format!("读取目录变更失败：{e}"))
}

#[tauri::command]
pub async fn apply_skill_assignments(app: AppHandle, changes: Vec<SkillAssignment>, dry_run: bool) -> Result<DeployResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _io = SKILL_IO.lock().unwrap();
        let state = app.state::<AppState>();
        let before = state.config.lock().unwrap().clone();
        for change in &changes { configurable_agent(&before, &state, &change.agent_id)?; }
        let actions = if dry_run { assignments::preview(&before, &changes)? } else { assignments::apply(&before, &changes)? };
        if !dry_run {
            {
                let mut cfg = state.config.lock().unwrap();
                assignments::update_config(&mut cfg, &changes);
                let ids: std::collections::HashSet<_> = changes.iter().map(|c| &c.agent_id).collect();
                for id in ids {
                    let agent = before.agents.iter().find(|a| &a.id == id).unwrap();
                    let agent_actions: Vec<_> = actions.iter().filter(|a| std::path::Path::new(&a.link_path).parent() == Some(std::path::Path::new(&agent.skills_dir))).cloned().collect();
                    if !agent_actions.is_empty() {
                        push_audit(&mut cfg, AuditEntry { id:format!("{}-assign-{id}", now_ts()), ts:now_ts(), action:"deploy".into(), agent_id:id.clone(), detail:format!("即时技能分配：{} 项", agent_actions.len()), actions:agent_actions });
                    }
                }
            }
            if let Err(error) = save_config(&state) {
                let rollback = assignments::undo(&actions);
                let mut cfg = state.config.lock().unwrap();
                let restore: Vec<_> = changes.iter().map(|c| SkillAssignment { enabled:before.agent_configs.get(&c.agent_id).is_some_and(|a| a.enabled_skills.contains(&c.skill_key)), ..c.clone() }).collect();
                assignments::update_config(&mut cfg, &restore);
                cfg.audit = before.audit;
                return Err(format!("保存配置失败：{error}；{}", rollback.err().unwrap_or_else(|| "已撤销链接变更".into())));
            }
        }
        Ok(DeployResult { ok:true, summary:format!("{} {} 项技能链接变更", if dry_run { "预览：" } else { "已应用" }, actions.len()), actions })
    }).await.map_err(|e| format!("技能分配任务异常：{e}"))?
}

/// 从明确的 Agent 用户目录导入副本，不移动来源、不改变原 Agent 的安装方式。
#[tauri::command]
pub async fn preview_skill_link(app: AppHandle, agent_id: String, skill_key: String, source_key: Option<String>) -> Result<skill_links::Preview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _io = SKILL_IO.lock().unwrap();
        let state = app.state::<AppState>();
        let cfg = state.config.lock().unwrap().clone();
        configurable_agent(&cfg, &state, &agent_id)?;
        skill_links::preview_source(&cfg, &agent_id, &skill_key, source_key.as_deref())
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn convert_skill_link(app: AppHandle, agent_id: String, skill_key: String, fingerprint: String, source_key: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _io = SKILL_IO.lock().unwrap();
        let state = app.state::<AppState>();
        let before = state.config.lock().unwrap().clone();
        configurable_agent(&before, &state, &agent_id)?;
        let receipt = skill_links::apply_source(&before, &agent_id, &skill_key, &fingerprint, source_key.as_deref())?;
        {
            let mut cfg = state.config.lock().unwrap();
            cfg.skill_link_backups.push(receipt.clone());
            assignments::update_config(&mut cfg, &[SkillAssignment {agent_id:agent_id.clone(),skill_key:skill_key.clone(),enabled:true,deploy_mode:String::new()}]);
            push_audit(&mut cfg, AuditEntry {id:receipt.id.clone(),ts:now_ts(),action:"skill_link".into(),agent_id:agent_id.clone(),detail:format!("{skill_key}：原目录保留在 {}，已改为库链接",receipt.backup_path),actions:vec![]});
        }
        if let Err(error) = save_config(&state) {
            let restore = skill_links::restore(&before, &receipt);
            let mut cfg = state.config.lock().unwrap();
            cfg.skill_link_backups = before.skill_link_backups;
            cfg.agent_configs = before.agent_configs;
            cfg.audit = before.audit;
            return Err(format!("保存配置失败：{error}；{}",restore.err().unwrap_or_else(||"已恢复原目录".into())));
        }
        Ok(format!("已启用技能库链接，原目录备份：{}",receipt.backup_path))
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn restore_skill_link(app: AppHandle, backup_id: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _io = SKILL_IO.lock().unwrap();
        let state = app.state::<AppState>();
        let before = state.config.lock().unwrap().clone();
        let receipt = before.skill_link_backups.iter().find(|b|b.id == backup_id).ok_or("备份记录不存在")?;
        configurable_agent(&before, &state, &receipt.agent_id)?;
        let had_link = std::fs::symlink_metadata(if receipt.link_path.is_empty() {&receipt.original_path} else {&receipt.link_path}).is_ok();
        skill_links::restore(&before, receipt)?;
        {
            let mut cfg = state.config.lock().unwrap();
            cfg.skill_link_backups.retain(|b|b.id != backup_id);
            assignments::update_config(&mut cfg, &[SkillAssignment {agent_id:receipt.agent_id.clone(),skill_key:receipt.skill_key.clone(),enabled:false,deploy_mode:String::new()}]);
            push_audit(&mut cfg, AuditEntry {id:format!("{}-restore",now_ts()),ts:now_ts(),action:"skill_link".into(),agent_id:receipt.agent_id.clone(),detail:format!("{}：已恢复原实体目录",receipt.skill_key),actions:vec![]});
        }
        if let Err(error) = save_config(&state) {
            let undo = skill_links::undo_restore(receipt, had_link);
            let mut cfg = state.config.lock().unwrap();
            cfg.skill_link_backups = before.skill_link_backups;
            cfg.agent_configs = before.agent_configs;
            cfg.audit = before.audit;
            return Err(format!("保存配置失败：{error}；{}",undo.err().unwrap_or_else(||"已撤销恢复".into())));
        }
        Ok("已恢复原实体技能目录".into())
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn adopt_agent_skill(state: State<'_, AppState>, agent_id: String, skill_key: String) -> Result<String, String> {
    let mut cfg = state.config.lock().unwrap().clone();
    if !cfg.agents.iter().any(|a| a.id == agent_id) {
        let inv = state.inventory.lock().unwrap();
        let a = inv.as_ref().and_then(|i| i.agents.iter().find(|a| a.id == agent_id && !a.shared)).ok_or("未找到 Agent 用户目录")?;
        cfg.agents.push(AgentDef { id:a.id.clone(), name:a.name.clone(), skills_dir:a.skills_dir.clone(), builtin:a.known });
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _io = SKILL_IO.lock().unwrap();
        let a = cfg.agents.iter().find(|a| a.id == agent_id).ok_or("Agent 不存在")?;
        let skill = scan::scan_skills(&a.skills_dir).into_iter().find(|s| s.key == skill_key).ok_or("技能已被外部移除，请刷新")?;
        let src = std::path::Path::new(&skill.path);
        market::adopt(&src.parent().ok_or("技能来源无父目录")?.to_string_lossy(), &src.file_name().ok_or("技能名为空")?.to_string_lossy(), &cfg.skills_root)
    }).await.map_err(|e| format!("导入技能失败：{e}"))?
}

/// 默认中央仓库位置：当前用户目录下的 `.agents/skills`。
#[tauri::command]
pub fn default_skills_root() -> String {
    user_home()
        .map(|p| p.join(".agents/skills").to_string_lossy().to_string())
        .unwrap_or_default()
}

/// 修改技能库根目录（可配置）
#[tauri::command]
pub fn set_skills_root(state: State<AppState>, root: String) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.skills_root = root;
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 修改已允许配置的 Agent 的技能分配
#[tauri::command]
pub fn toggle_skill(
    state: State<AppState>,
    agent_id: String,
    skill_key: String,
    enabled: bool,
) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    {
        let mut cfg = state.config.lock().unwrap();
        configurable_agent(&cfg, &state, &agent_id)?;
        let ac = cfg.agent_configs.entry(agent_id).or_default();
        if enabled {
            if !ac.enabled_skills.contains(&skill_key) {
                ac.enabled_skills.push(skill_key);
            }
        } else {
            ac.enabled_skills.retain(|k| k != &skill_key);
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 计算某 Agent 的部署差异
#[tauri::command]
pub fn compute_diff_cmd(state: State<AppState>, agent_id: String) -> Result<Vec<DiffItem>, String> {
    let cfg = state.config.lock().unwrap();
    let agent = configurable_agent(&cfg, &state, &agent_id)?;
    Ok(deploy::compute_diff(agent, &cfg))
}

/// 执行部署（dry_run=true 仅预览）
#[tauri::command]
pub fn deploy_cmd(
    state: State<AppState>,
    agent_id: String,
    dry_run: bool,
) -> Result<DeployResult, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mut result = {
        let cfg = state.config.lock().unwrap();
        let agent = configurable_agent(&cfg, &state, &agent_id)?;
        deploy::deploy(agent, &cfg, dry_run)
    };
    if !dry_run && !result.actions.is_empty() {
        let entry = AuditEntry {
            id: format!("{}-{}", now_ts(), agent_id),
            ts: now_ts(),
            action: "deploy".into(),
            agent_id: agent_id.clone(),
            detail: result.summary.clone(),
            actions: result.actions.clone(),
        };
        {
            let mut cfg = state.config.lock().unwrap();
            cfg.audit.push(entry);
            let overflow = cfg.audit.len().saturating_sub(200);
            if overflow > 0 {
                cfg.audit.drain(0..overflow);
            }
        }
        save_config(&state)?;
    }
    if !dry_run {
        // 刷新状态
        let cfg = state.config.lock().unwrap();
        if let Some(agent) = find_agent(&cfg, &agent_id) {
            let st = deploy::agent_status(agent, &cfg);
            result.summary = format!("{}｜{}", result.summary, st.message);
        }
    }
    Ok(result)
}

/// 回滚某 Agent 最近一次部署
#[tauri::command]
pub fn rollback_cmd(state: State<AppState>, agent_id: String) -> Result<DeployResult, String> {
    let _io = SKILL_IO.lock().unwrap();
    let result = {
        let cfg = state.config.lock().unwrap();
        configurable_agent(&cfg, &state, &agent_id)?;
        deploy::rollback_last(&cfg, &agent_id)
    };
    if !result.actions.is_empty() && result.actions.iter().any(|a| a.ok) {
        let entry = AuditEntry {
            id: format!("{}-{}", now_ts(), agent_id),
            ts: now_ts(),
            action: "rollback".into(),
            agent_id: agent_id.clone(),
            detail: result.summary.clone(),
            actions: result.actions.clone(),
        };
        {
            let mut cfg = state.config.lock().unwrap();
            cfg.audit.push(entry);
            let overflow = cfg.audit.len().saturating_sub(200);
            if overflow > 0 {
                cfg.audit.drain(0..overflow);
            }
        }
        save_config(&state)?;
    }
    Ok(result)
}

/// 删除包含目录移动与托管副本清理，在线程池执行以保持窗口响应。
#[tauri::command]
pub async fn delete_skill(app: AppHandle, key: String) -> Result<DeleteResult, String> {
    tauri::async_runtime::spawn_blocking(move || delete_skill_sync(app.state::<AppState>(), key))
        .await
        .map_err(|e| format!("删除任务异常: {e}"))?
}

fn delete_skill_sync(state: State<AppState>, key: String) -> Result<DeleteResult, String> {
    let _io = SKILL_IO.lock().unwrap();
    let result = {
        let mut cfg = state.config.lock().unwrap();
        let allowed = agent_policy::active_config(&cfg,state.inventory.lock().unwrap().as_ref()).agents.into_iter().map(|a| a.id).collect();
        delete::delete_skill_with_access(&mut cfg, &key, &allowed)?
    };
    // 破坏性操作留痕
    {
        let mut actions = result.removed_links.clone();
        actions.push(DeployAction {
            kind: "recycle_dir".into(),
            skill_key: result.skill_key.clone(),
            link_path: result.path.clone(),
            target: if result.recycled {
                "应用内回收站".into()
            } else {
                String::new()
            },
            ok: true,
            message: result.message.clone(),
        });
        let mut cfg = state.config.lock().unwrap();
        cfg.audit.push(AuditEntry {
            id: format!("{}-del-{}", now_ts(), result.skill_key),
            ts: now_ts(),
            action: "delete_skill".into(),
            agent_id: "-".into(),
            detail: result.message.clone(),
            actions,
        });
        let overflow = cfg.audit.len().saturating_sub(200);
        if overflow > 0 {
            cfg.audit.drain(0..overflow);
        }
    }
    save_config(&state)?;
    Ok(result)
}

/// 清空审计日志
#[tauri::command]
pub fn clear_audit(state: State<AppState>) -> Result<(), String> {
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.audit.clear();
    }
    save_config(&state)
}

/// 审计明细（最近 200 条）。同步负载不再携带审计，由「部署记录」页按需读取。
#[tauri::command]
pub fn audit_entries(state: State<AppState>) -> Result<Vec<AuditEntry>, String> {
    Ok(state.config.lock().unwrap().audit.clone())
}

/// 按需读取技能图标（data URL）。`ids` 可以是技能库 key 或技能目录绝对路径。
#[tauri::command]
pub async fn skill_icons(state: State<'_, AppState>, ids: Vec<String>) -> Result<std::collections::HashMap<String, String>, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = std::collections::HashMap::new();
        for id in ids {
            let dir = if std::path::Path::new(&id).is_absolute() {
                PathBuf::from(&id)
            } else {
                PathBuf::from(&root).join(&id)
            };
            if !dir.is_dir() {
                continue;
            }
            let icon = scan::icon_b64_for(&dir);
            if !icon.is_empty() {
                out.insert(id, icon);
            }
        }
        out
    })
    .await
    .map_err(|e| format!("读取技能图标失败：{e}"))
}

/// 刷新所有 Agent 状态
#[tauri::command]
pub async fn refresh_status(state: State<'_, AppState>) -> Result<Vec<AgentStatus>, String> {
    let cfg = {
        let full = state.config.lock().unwrap();
        agent_policy::active_config(&full, state.inventory.lock().unwrap().as_ref())
    };
    tauri::async_runtime::spawn_blocking(move || {
        cfg.agents.iter().map(|a| deploy::agent_status(a, &cfg)).collect()
    })
    .await
    .map_err(|e| format!("刷新 Agent 状态失败：{e}"))
}

/// 只读扫描，绝不自动登记或重新开启用户关闭的 Agent。
#[tauri::command]
pub async fn refresh_discovery(state: State<'_, AppState>) -> Result<MachineInventory, String> {
    let bases = agent_bases().ok_or("无法定位当前用户目录")?;
    let cfg = state.config.lock().unwrap().clone();
    let registered = cfg.agents.clone();
    let mut result = tauri::async_runtime::spawn_blocking(move || {
        let mut result = discovery::inventory(&bases, &registered);
        discovery::append_custom_sources(&mut result, &cfg.builtin_sources);
        result
    })
        .await.map_err(|e| format!("本机发现失败：{e}"))?;
    // 扫描期间开关可能被修改，使用提交时的最新配置进行标注。
    let current = state.config.lock().unwrap();
    agent_policy::annotate(&current, &mut result);
    *state.inventory.lock().unwrap() = Some(result.clone());
    Ok(result)
}

#[tauri::command]
pub fn set_agent_management(state: State<AppState>, agent_id: String, enabled: bool) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    {
        let mut cfg = state.config.lock().unwrap();
        let mut inventory = state.inventory.lock().unwrap();
        let inventory = inventory.as_mut().ok_or("请先完成本机扫描")?;
        agent_policy::set_enabled(&mut cfg, inventory, &agent_id, enabled)?;
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 设置单个 Agent 的技能部署方式：""（跟随全局默认）| "junction"（软连接）| "copy"（直接复制）
#[tauri::command]
pub fn set_agent_deploy_mode(state: State<AppState>, agent_id: String, mode: String) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mode = mode.trim().to_string();
    if !matches!(mode.as_str(), "" | "junction" | "copy") {
        return Err("部署方式仅支持 junction（软连接）、copy（直接复制）或跟随默认".into());
    }
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.agent_preferences.entry(agent_id).or_default().deploy_mode = mode;
        if let Some(inventory) = state.inventory.lock().unwrap().as_mut() {
            agent_policy::annotate(&cfg, inventory);
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 设置全局默认技能部署方式："junction"（软连接）| "copy"（直接复制）
#[tauri::command]
pub fn set_default_deploy_mode(state: State<AppState>, mode: String) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mode = mode.trim().to_string();
    if !matches!(mode.as_str(), "junction" | "copy") {
        return Err("默认部署方式仅支持 junction（软连接）或 copy（直接复制）".into());
    }
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.default_deploy_mode = mode;
        if let Some(inventory) = state.inventory.lock().unwrap().as_mut() {
            agent_policy::annotate(&cfg, inventory);
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 保存或更新技能包；id 为空时新建，name 必填。
#[tauri::command]
pub fn save_preset(
    state: State<AppState>,
    id: String,
    name: String,
    skills: Vec<String>,
    categories: Vec<String>,
) -> Result<AppConfig, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("技能包名称不能为空".into());
    }
    let mut skills: Vec<String> = skills
        .into_iter()
        .map(|k| k.trim().trim_matches(['/', '\\']).replace('\\', "/"))
        .filter(|k| !k.is_empty())
        .collect();
    skills.sort();
    skills.dedup();
    let mut categories: Vec<String> = categories
        .into_iter()
        .map(|c| c.trim().trim_matches(['/', '\\']).replace('\\', "/"))
        .filter(|c| !c.is_empty())
        .collect();
    categories.sort();
    categories.dedup();
    {
        let mut cfg = state.config.lock().unwrap();
        if cfg.presets.iter().any(|p| p.name == name && p.id != id) {
            return Err(format!("已有同名技能包「{name}」"));
        }
        let preset = crate::models::SkillPreset {
            id: if id.trim().is_empty() {
                format!("preset-{}-{}", crate::commands::now_ts(), cfg.presets.len())
            } else {
                id.trim().to_string()
            },
            name,
            skills,
            categories,
            updated_ts: crate::commands::now_ts(),
        };
        match cfg.presets.iter_mut().find(|p| p.id == preset.id) {
            Some(existing) => *existing = preset,
            None => cfg.presets.push(preset),
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 删除技能包（只删组合定义，不改动已分配到 Agent 的技能）。
#[tauri::command]
pub fn delete_preset(state: State<AppState>, id: String) -> Result<AppConfig, String> {
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.presets.retain(|p| p.id != id);
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 将指定 Agent 下已有受管技能按需转换为软连接或直接复制（可指定单个 skill_key 或全量转换）
#[tauri::command]
pub fn convert_agent_deploy_mode(
    state: State<AppState>,
    agent_id: String,
    mode: String,
    skill_key: Option<String>,
) -> Result<DeployResult, String> {
    let _io = SKILL_IO.lock().unwrap();
    let mode = mode.trim().to_string();
    if !matches!(mode.as_str(), "junction" | "copy") {
        return Err("目标部署方式仅支持 junction（软连接）或 copy（直接复制）".into());
    }
    let only = skill_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let mut result = {
        let cfg = state.config.lock().unwrap();
        let agent = configurable_agent(&cfg, &state, &agent_id)?;
        deploy::convert_deploy_mode(agent, &cfg, &mode, only)
    };
    if !result.actions.is_empty() {
        let entry = AuditEntry {
            id: format!("{}-convert-{}", now_ts(), agent_id),
            ts: now_ts(),
            action: "deploy".into(),
            agent_id: agent_id.clone(),
            detail: result.summary.clone(),
            actions: result.actions.clone(),
        };
        {
            let mut cfg = state.config.lock().unwrap();
            push_audit(&mut cfg, entry);
        }
        save_config(&state)?;
    }
    {
        let cfg = state.config.lock().unwrap();
        if let Some(agent) = find_agent(&cfg, &agent_id) {
            let st = deploy::agent_status(agent, &cfg);
            result.summary = format!("{}｜{}", result.summary, st.message);
        }
    }
    Ok(result)
}

/// 自定义确认是明确的用户操作；有效程序文件或已存在技能目录至少提供一项。
#[tauri::command]
pub fn save_custom_agent(state: State<AppState>, agent: AgentDef, executable_path: String, enabled: bool) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    if agent.id.is_empty() || !agent.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("ID 只能包含字母、数字、连字符和下划线".into());
    }
    if agent.name.trim().is_empty() || !PathBuf::from(&agent.skills_dir).is_absolute() {
        return Err("请填写名称和绝对技能路径".into());
    }
    if !executable_path.is_empty() {
        if !PathBuf::from(&executable_path).is_absolute() || !PathBuf::from(&executable_path).is_file() {
            return Err("自定义程序路径必须是已存在的文件".into());
        }
    } else if !PathBuf::from(&agent.skills_dir).is_dir()
        && !state.inventory.lock().unwrap().as_ref().is_some_and(|inventory| inventory.agents.iter().any(|a| a.id==agent.id && a.installed && !a.shared)) {
        return Err("技能目录尚未存在，请提供本机已安装的程序文件路径".into());
    }
    {
        let mut cfg = state.config.lock().unwrap();
        let mut agent = agent;
        agent.builtin = known_agents::name_for(&agent.id).is_some();
        let id = agent.id.clone();
        if let Some(existing) = cfg.agents.iter_mut().find(|a| a.id == id) { *existing = agent; }
        else { cfg.agents.push(agent); }
        let deploy_mode = cfg
            .agent_preferences
            .get(&id)
            .map(|p| p.deploy_mode.clone())
            .unwrap_or_default();
        cfg.agent_preferences.insert(
            id.clone(),
            AgentPreference {
                enabled,
                executable_path,
                manual_confirmed: true,
                deploy_mode,
            },
        );
        cfg.agent_configs.entry(id).or_default();
        // 修改路径后使旧扫描失效，后续写入必须等待新扫描，不能沿用旧路径证据。
        *state.inventory.lock().unwrap() = None;
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 把 Agent 当前实际链接（整目录链接内 + 独立链接）导入为启用配置
#[tauri::command]
pub fn import_existing_links(
    state: State<AppState>,
    agent_id: String,
) -> Result<AppConfig, String> {
    let _io = SKILL_IO.lock().unwrap();
    {
        let mut cfg = state.config.lock().unwrap();
        let agent = configurable_agent(&cfg, &state, &agent_id)?;
        let keys = deploy::import_existing(agent, &cfg);
        let ac = cfg.agent_configs.entry(agent_id).or_default();
        for k in keys {
            if !ac.enabled_skills.contains(&k) {
                ac.enabled_skills.push(k);
            }
        }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

// ================= 技能市场 =================

/// 市场源列表
#[tauri::command]
pub fn market_sources(state: State<AppState>) -> Vec<MarketSource> {
    state.config.lock().unwrap().market_sources.clone()
}

/// 新增 GitHub 仓库市场源
#[tauri::command]
pub fn market_add_source(
    state: State<AppState>,
    name: String,
    repo: String,
    subpath: String,
) -> Result<AppConfig, String> {
    let repo = repo.trim().trim_matches('/').to_string();
    if !market::skills_sh::valid_repo(&repo) {
        return Err("仓库格式应为 owner/repo".into());
    }
    scan::validate_category_path(subpath.trim().trim_matches('/'))?;
    update_market_config(&state, |cfg| {
        let id = format!("github:{repo}");
        if cfg.market_sources.iter().any(|s| s.id == id) {
            return Err("该仓库源已存在".into());
        }
        cfg.market_sources.push(MarketSource {
            id,
            kind: "github".into(),
            name: if name.trim().is_empty() { repo.clone() } else { name.trim().to_string() },
            repo,
            subpath: subpath.trim().trim_matches('/').to_string(),
        });
        Ok(())
    })
}

fn persist_market_config(current: &mut AppConfig, next: AppConfig, path: &std::path::Path) -> Result<AppConfig, String> {
    let bytes = serde_json::to_vec_pretty(&next).map_err(|e| e.to_string())?;
    mcp::write_recoverable(path, &bytes)?;
    *current = next;
    Ok(current.clone())
}

fn update_market_config(state: &AppState, update: impl FnOnce(&mut AppConfig) -> Result<(), String>) -> Result<AppConfig, String> {
    let dir = state.handle.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut current = state.config.lock().unwrap();
    let mut next = current.clone();
    update(&mut next)?;
    // 先完成可恢复的配置写入，再发布到内存，避免失败变更被下次保存意外提交。
    persist_market_config(&mut current, next, &dir.join("config.json"))
}

/// 保存 GitHub 技能源或网站目录。内置源不可覆盖；已安装技能不随源设置改变。
#[tauri::command]
pub fn market_save_source(state: State<AppState>, source: MarketSource) -> Result<AppConfig, String> {
    let source = market::validate_source(source)?;
    update_market_config(&state, |cfg| {
        if let Some(existing) = cfg.market_sources.iter_mut().find(|s| s.id == source.id) {
            *existing = source;
        } else {
            if cfg.market_sources.len() >= 30 { return Err("最多保存 30 个技能源".into()); }
            cfg.market_sources.push(source);
        }
        Ok(())
    })
}

/// 删除市场源（内置 clawhub 源不可删）
#[tauri::command]
pub fn market_remove_source(state: State<AppState>, id: String) -> Result<AppConfig, String> {
    update_market_config(&state, |cfg| {
        if id.starts_with("builtin:") || ["clawhub", "tencent-skillhub", "skills-sh", "skillsmp"].contains(&id.as_str()) {
            return Err("内置技能源不可删除".into());
        }
        cfg.market_sources.retain(|s| s.id != id);
        Ok(())
    })
}

/// 浏览市场（带错误信息的版本，供前端提示）。
#[derive(serde::Serialize)]
pub struct MarketPage {
    skills: Vec<MarketSkill>,
    has_more: bool,
    total: Option<u64>,
}

/// 每次只取一页；分页来源直达当前页，避免翻页时重取之前所有页面。
#[tauri::command]
pub async fn market_browse_page(state: State<'_,AppState>,source_id:String,query:String,page:u32)->Result<MarketPage,String>{
    if query.len()>500||page==0||page>100_000{return Err("分页或查询无效".into());}
    let (source,root)={let cfg=state.config.lock().unwrap();(cfg.market_sources.iter().find(|s|s.id==source_id).cloned().ok_or("市场源不存在")?,cfg.skills_root.clone())};
    let key=if source.kind=="skillsmp"{market::skillsmp::access_key(&state)?}else{zeroize::Zeroizing::new(String::new())};
    tauri::async_runtime::spawn_blocking(move||{
        let size=catalog::PAGE_SIZE;
        if source.kind=="modelscope"{
            let (skills,total)=modelscope::skill_page(&modelscope::list("skills",&query,page as usize)?,&root)?;
            return Ok(MarketPage{skills,has_more:(page as usize)*size<(total as usize),total:Some(total)});
        }
        if source.kind=="skillsmp"{let result=market::skillsmp::browse(&query,page,&root,&key)?;return Ok(MarketPage{skills:result.skills,has_more:result.has_more,total:None});}
        let (mut skills,has_more,total)=match source.kind.as_str(){
            "skillhub"=>{let(rows,total)=market::skillhub_page(&query,&root,page)?;(rows,(page as usize)*size<(total as usize),Some(total))},
            "clawhub" if query.is_empty()=>{let(rows,cursor)=market::clawhub_page(&root,page)?;(rows,cursor.is_some(),None)},
            "clawhub"=>{let rows=market::clawhub_search(&query,&root)?;let total=rows.len();let rows=rows.into_iter().skip((page as usize-1)*size).take(size).collect();(rows,page as usize*size<total,None)},
            "github"|"skills-sh"=>{
                let rows=if source.kind=="github"{market::github_list(&source.repo,&source.subpath,&root)?}else{market::skills_sh::browse(&query,&root)?};
                let query=query.trim().to_lowercase();let rows:Vec<_>=rows.into_iter().filter(|s|format!("{} {} {}",s.name,s.reference,s.description).to_lowercase().contains(&query)).collect();
                let total=rows.len();let rows=rows.into_iter().skip((page as usize-1)*size).take(size).collect();(rows,page as usize*size<total,Some(total as u64))
            },
            _=>return Err("此来源是网站目录，请打开来源浏览".into()),
        };
        skills.truncate(size);Ok(MarketPage{skills,has_more,total})
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
pub async fn market_modelscope_detail(path:String)->Result<MarketSkillDetail,String>{
    tauri::async_runtime::spawn_blocking(move||modelscope::skill_detail(&path)).await.map_err(|e|e.to_string())?
}

/// 浏览市场（兼容旧调用）。
///
/// 必须是 async 命令：同步命令跑在主线程上，市场要发多个 HTTP 请求
/// （超时上限 60s），期间整个窗口会被卡死、连加载动画都渲染不出来。
/// 这里只短暂持锁取参数，网络操作丢给 spawn_blocking 的线程池。
#[tauri::command]
pub async fn market_list_ex(
    state: State<'_, AppState>,
    source_id: String,
    query: String,
    page: u32,
) -> Result<Vec<MarketSkill>, String> {
    let skillsmp_key = if source_id == "skillsmp" { market::skillsmp::access_key(&state)? } else { zeroize::Zeroizing::new(String::new()) };
    let task = {
        let cfg = state.config.lock().unwrap();
        let skills_root = cfg.skills_root.clone();
        let Some(src) = cfg.market_sources.iter().find(|s| s.id == source_id) else {
            return Err(format!("市场源不存在: {source_id}"));
        };
        let kind = src.kind.clone();
        let repo = src.repo.clone();
        let subpath = src.subpath.clone();
        move || -> Result<Vec<MarketSkill>, String> {
            match kind.as_str() {
                "clawhub" => {
                    // 空关键词 = 默认推荐（下载量/stars 精选合并，按页懒加载）；
                    // 有关键词才走搜索
                    if query.trim().is_empty() {
                        market::clawhub_browse(&skills_root, page)
                    } else {
                        market::clawhub_search(&query, &skills_root)
                    }
                }
                "skillhub" => market::skillhub_search(&query, &skills_root, page),
                "github" => market::github_list(&repo, &subpath, &skills_root).map(|mut rows| {
                    let query = query.trim().to_lowercase();
                    rows.retain(|s| format!("{} {} {}",s.name,s.reference,s.description).to_lowercase().contains(&query));
                    rows
                }),
                "skills-sh" => market::skills_sh::browse(&query, &skills_root),
                "modelscope" => modelscope::skill_page(&modelscope::list("skills", &query, page.max(1) as usize)?, &skills_root).map(|(rows,_)|rows),
                "skillsmp" => market::skillsmp::browse(&query, page, &skills_root, &skillsmp_key).map(|page|page.skills),
                "directory" => Err("此来源是网站目录，请使用「打开目录」浏览，取得仓库地址后添加 GitHub 源安装".into()),
                _ => Err(format!("未知源类型: {kind}")),
            }
        }
    };
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| format!("市场任务异常: {e}"))?
}

#[tauri::command]
pub async fn market_skill_detail(slug: String, namespace: Option<String>) -> Result<crate::models::MarketSkillDetail, String> {
    tauri::async_runtime::spawn_blocking(move || market::skillhub_detail(&slug, namespace.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// 从市场安装技能到指定分类，更新保留技能原位置。
#[tauri::command]
pub async fn market_install(
    state: State<'_, AppState>,
    source_id: String,
    reference: String,
    owner: String,
    icon_url: String,
    force: bool,
    category: Option<String>,
) -> Result<String, String> {
    let app = state.handle.clone();
    let task = {
        let cfg = state.config.lock().unwrap();
        let skills_root = cfg.skills_root.clone();
        let Some(src) = cfg.market_sources.iter().find(|s| s.id == source_id) else {
            return Err(format!("市场源不存在: {source_id}"));
        };
        let kind = src.kind.clone();
        let repo = src.repo.clone();
        move || -> Result<String, String> {
            let _io = SKILL_IO.lock().unwrap();
            market::install_in_library(&skills_root, &kind, &repo, &reference, &owner, &icon_url, force, category.as_deref().unwrap_or(""), || {
                if app.state::<AppState>().config.lock().unwrap().skills_root != skills_root {
                    return Err("下载期间技能库路径已切换，未写入旧技能库，请刷新后重试".into());
                }
                Ok(())
            })
        }
    };
    let r = tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| format!("安装任务异常: {e}"))?;
    r
}

// ================= 技能详情 / 回收站 / 收藏标签 / Git 备份 =================

/// 读取技能详情（SKILL.md 全文 + 文件清单 + 风险提示）
#[tauri::command]
pub async fn read_skill_detail(
    state: State<'_, AppState>,
    key: String,
) -> Result<SkillDetail, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || scan::read_skill_detail(&root, &key))
        .await
        .map_err(|e| format!("详情任务异常: {e}"))?
}

/// 应用内回收站列表
#[tauri::command]
pub async fn list_trash(state: State<'_, AppState>) -> Result<Vec<TrashItem>, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || Ok(delete::list_trash(&root)))
        .await
        .map_err(|e| format!("回收站任务异常: {e}"))?
}

/// 从应用内回收站还原技能
#[tauri::command]
pub async fn restore_trash(state: State<'_, AppState>, name: String) -> Result<String, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    let r = tauri::async_runtime::spawn_blocking(move || delete::restore_from_trash(&root, &name))
        .await
        .map_err(|e| format!("还原任务异常: {e}"))?;
    if r.is_ok() {
        save_config(&state)?;
    }
    r
}

/// 彻底删除回收站里的技能（移入 Windows 回收站）
#[tauri::command]
pub async fn purge_trash(state: State<'_, AppState>, name: String) -> Result<(), String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || delete::purge_trash(&root, &name))
        .await
        .map_err(|e| format!("清理任务异常: {e}"))?
}

/// 设置技能的用户标注（收藏 / 标签）
#[tauri::command]
pub fn set_skill_meta(
    state: State<AppState>,
    key: String,
    starred: bool,
    tags: Vec<String>,
) -> Result<AppConfig, String> {
    {
        let mut cfg = state.config.lock().unwrap();
        let meta = cfg.skill_meta.entry(key).or_default();
        meta.starred = starred;
        meta.tags = tags.into_iter().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect();
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 技能库 Git 备份：add + commit（无 .git 时自动 init）
#[tauri::command]
pub async fn git_backup(state: State<'_, AppState>, message: String) -> Result<String, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    let msg = if message.trim().is_empty() {
        format!("AgentSkillHub 快照 {}", now_ts())
    } else {
        message.trim().to_string()
    };
    tauri::async_runtime::spawn_blocking(move || git_backup_sync(&root, &msg))
        .await
        .map_err(|e| format!("备份任务异常: {e}"))?
}

fn git_backup_sync(root: &str, message: &str) -> Result<String, String> {
    let run = |args: &[&str]| -> Result<String, String> {
        let out = hidden_command("git")
            .args(args)
            .current_dir(root)
            .output()
            .map_err(|e| format!("调用 git 失败: {e}"))?;
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        if !out.status.success() {
            return Err(text.lines().last().unwrap_or("git 命令失败").to_string());
        }
        Ok(text)
    };
    if !PathBuf::from(root).join(".git").is_dir() {
        run(&["init"])?;
    }
    run(&["add", "-A"])?;
    // 没有变更时 commit 会非零退出，单独识别这种情况
    match run(&["commit", "-m", message]) {
        Ok(t) => Ok(t.lines().next().unwrap_or("已提交").to_string()),
        Err(e) => {
            let status = run(&["status", "--porcelain"]).unwrap_or_default();
            if status.trim().is_empty() {
                Ok("没有变更，无需备份".into())
            } else {
                Err(e)
            }
        }
    }
}

// ================= 翻译 =================

/// 免费翻译接口（MyMemory，无需密钥），用于把英文技能描述翻成中文。
/// 结果按原文缓存到配置目录 translations.json，同一描述只请求一次。
#[tauri::command]
pub async fn translate_text(state: State<'_, AppState>, text: String) -> Result<String, String> {
    // 磁盘缓存先查
    let cache_key = text.trim().to_string();
    if let Some(hit) = translation_cache_get(&state, &cache_key) {
        return Ok(hit);
    }
    let task: Result<String, String> = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let url = format!(
            "https://api.mymemory.translated.net/get?q={}&langpair=en|zh-CN&de=agentskillhub%40applocal.dev",
            crate::commands::market::urlencoding_lite_pub(&text)
        );
        let out = hidden_command("curl")
            .args(["-sL", "--max-time", "20", &url])
            .output()
            .map_err(|e| format!("调用翻译接口失败: {e}"))?;
        let v: serde_json::Value = serde_json::from_slice(&out.stdout)
            .map_err(|e| format!("解析翻译响应失败: {e}"))?;
        translation_from_response(&v)
    })
    .await
    .map_err(|e| format!("翻译任务异常: {e}"))
    .and_then(|inner| inner);
    if let Ok(t) = &task {
        let _ = translation_cache_put(&state, &cache_key, t);
    }
    task
}

// MyMemory 可能把长度限制/额度错误放在 translatedText 中，不能当译文缓存。
fn translation_text_is_valid(text: &str) -> bool {
    let upper = text.trim().to_ascii_uppercase();
    !upper.is_empty()
        && !upper.contains("MYMEMORY")
        && !upper.contains("WARNING")
        && !upper.contains("QUERY LENGTH LIMIT")
        && !upper.contains("YOU USED ALL AVAILABLE FREE TRANSLATIONS")
}

fn translation_from_response(value: &serde_json::Value) -> Result<String, String> {
    let translated = value
        .pointer("/responseData/translatedText")
        .and_then(|text| text.as_str())
        .unwrap_or("");
    let status = value.get("responseStatus").and_then(|status| {
        status.as_u64().or_else(|| status.as_str()?.parse::<u64>().ok())
    });
    if status == Some(200) && translation_text_is_valid(translated) {
        return Ok(translated.to_string());
    }
    let detail = value
        .get("responseDetails")
        .and_then(|detail| detail.as_str())
        .filter(|detail| !detail.trim().is_empty())
        .or_else(|| (!translated.trim().is_empty()).then_some(translated))
        .unwrap_or("响应状态或译文无效");
    Err(format!("翻译服务暂不可用: {detail}"))
}

fn translation_cache_path(state: &State<'_, AppState>) -> Option<std::path::PathBuf> {
    state
        .handle
        .path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("translations.json"))
}

fn translation_cache_get(state: &State<'_, AppState>, key: &str) -> Option<String> {
    let path = translation_cache_path(state)?;
    let content = std::fs::read_to_string(path).ok()?;
    let map: std::collections::HashMap<String, String> = serde_json::from_str(&content).ok()?;
    map.get(key).filter(|text| translation_text_is_valid(text)).cloned()
}

fn translation_cache_put(state: &State<'_, AppState>, key: &str, val: &str) -> Result<(), String> {
    let Some(path) = translation_cache_path(state) else {
        return Err("无法定位配置目录".into());
    };
    let mut map: std::collections::HashMap<String, String> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|c| serde_json::from_str(&c).ok())
        .unwrap_or_default();
    map.insert(key.to_string(), val.to_string());
    let json = serde_json::to_string(&map).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

/// 给已安装技能补官方图标（从市场拿到的 icon_url），落盘为 _icon.*
#[tauri::command]
pub async fn ensure_skill_icon(
    state: State<'_, AppState>,
    slug: String,
    icon_url: String,
) -> Result<String, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || market::ensure_skill_icon(&slug, &icon_url, &root))
        .await
        .map_err(|e| format!("图标任务异常: {e}"))?
}

// ================= 工具内置技能来源（插件缓存 / IDE 内置技能包）=================

/// 这些目录由对应工具自己写入与升级，本工具只读浏览、按需收编副本，绝不往里做链接部署。
/// 只从自动发现结果或用户已保存的来源中解析 ID。
fn builtin_source(source_id: &str, configs: &[CustomBuiltinSource]) -> Result<BuiltinSource, String> {
    if let Some(config) = configs.iter().find(|s| s.id == source_id) {
        return discovery::custom_source(config);
    }
    let bases = agent_bases().ok_or("无法定位用户主目录")?;
    discovery::source_by_id(&bases, source_id)
        .ok_or_else(|| format!("内置技能来源不存在或已被清理: {source_id}"))
}

/// 某来源里的技能清单（只读）
#[tauri::command]
pub async fn builtin_source_skills(state: State<'_, AppState>, source_id: String) -> Result<Vec<ExternalSkill>, String> {
    let configs = state.config.lock().unwrap().builtin_sources.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = builtin_source(&source_id, &configs)?;
        Ok(discovery::selected_source_skills(&source))
    }).await.map_err(|e| format!("读取内置技能失败：{e}"))?
}

/// 收编某来源里的一个技能到技能库（原目录不动）
#[tauri::command]
pub async fn adopt_builtin_skill(
    state: State<'_, AppState>,
    source_id: String,
    dir_name: String,
) -> Result<String, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    let configs = state.config.lock().unwrap().builtin_sources.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = builtin_source(&source_id, &configs)?;
        if !source.skill_dirs.iter().any(|name| name == &dir_name) {
            return Err("来源中不存在该标准技能".into());
        }
        market::adopt(&source.skills_dir, &dir_name, &root)
    }).await.map_err(|e| format!("收编技能失败：{e}"))?
}

// ================= 安全扫描 =================

#[tauri::command]
pub fn save_builtin_source(state: State<AppState>, mut source: CustomBuiltinSource) -> Result<AppConfig, String> {
    source.tool_name = source.tool_name.trim().into();
    source.name = source.name.trim().into();
    source.skills_dir = source.skills_dir.trim().into();
    let checked = discovery::custom_source(&source)?;
    {
        let mut cfg = state.config.lock().unwrap();
        if !source.id.is_empty() && !cfg.builtin_sources.iter().any(|s| s.id == source.id) {
            return Err("来源已被移除，请重新添加".into());
        }
        let target = std::fs::canonicalize(&source.skills_dir).map_err(|e| format!("无法读取来源目录：{e}"))?;
        if cfg.builtin_sources.iter().any(|s| {
            let existing = std::fs::canonicalize(&s.skills_dir).unwrap_or_else(|_| PathBuf::from(&s.skills_dir));
            s.id != source.id && known_agents::eq_path(&existing, &target)
        }) {
            return Err("此技能目录已配置，请编辑已有来源".into());
        }
        source.id = checked.id;
        source.skills_dir = checked.skills_dir;
        if let Some(existing) = cfg.builtin_sources.iter_mut().find(|s| s.id == source.id) { *existing = source; }
        else { cfg.builtin_sources.push(source); }
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 仅移除本应用的来源记录，不删除或修改来源文件。
#[tauri::command]
pub fn remove_builtin_source(state: State<AppState>, id: String) -> Result<AppConfig, String> {
    state.config.lock().unwrap().builtin_sources.retain(|s| s.id != id);
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

/// 单技能内容级安全扫描（async：要读技能目录内多个文本文件）
#[tauri::command]
pub async fn scan_skill_security(
    state: State<'_, AppState>,
    key: String,
) -> Result<SecurityReport, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || Ok(security::scan_skill_security(&root, &key)))
        .await
        .map_err(|e| format!("安全扫描任务异常: {e}"))?
}

/// 全库安全扫描汇总（技能列表 badge 用）
#[tauri::command]
pub async fn scan_security_summary(
    state: State<'_, AppState>,
) -> Result<Vec<SecuritySummaryItem>, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    tauri::async_runtime::spawn_blocking(move || Ok(security::scan_security_summary(&root)))
        .await
        .map_err(|e| format!("安全扫描任务异常: {e}"))?
}

// ================= Token 上下文预算 =================

/// 各 Agent 启用技能的 token 统计（async：要读每个技能的 SKILL.md，带缓存）
#[tauri::command]
pub async fn token_stats(state: State<'_, AppState>) -> Result<Vec<AgentTokenStats>, String> {
    let cfg = {
        let full = state.config.lock().unwrap();
        agent_policy::active_config(&full, state.inventory.lock().unwrap().as_ref())
    };
    tauri::async_runtime::spawn_blocking(move || {
        // 仅当存在失效的旧分类 key 时才扫描全库建立 basename 索引。
        let stale = cfg.agents.iter().any(|agent| {
            cfg.agent_configs
                .get(&agent.id)
                .map(|c| c.enabled_skills.iter().any(|key| {
                    scan::resolve_skill_target(&cfg.skills_root, key).is_none()
                }))
                .unwrap_or(false)
        });
        let index = stale.then(|| tokens::skill_index(&cfg.skills_root));
        Ok(cfg
            .agents
            .iter()
            .map(|a| tokens::agent_token_stats_with_index(a, &cfg, index.as_ref()))
            .collect())
    })
    .await
    .map_err(|e| format!("token 统计任务异常: {e}"))?
}

/// 设置每个 Agent 的常驻上下文预算（token 数）
#[tauri::command]
pub fn set_token_budget(state: State<AppState>, budget: u64) -> Result<AppConfig, String> {
    if budget < 1000 {
        return Err("预算不能低于 1000 tokens".into());
    }
    {
        let mut cfg = state.config.lock().unwrap();
        cfg.token_budget = budget;
    }
    save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

// ================= 环境清单导出/导入 =================

/// 导出环境清单到技能库根目录，返回落盘路径
#[tauri::command]
pub fn export_manifest(state: State<AppState>) -> Result<String, String> {
    let cfg = state.config.lock().unwrap();
    manifest::write_manifest(&cfg, env!("CARGO_PKG_VERSION"))
}

/// 导入环境清单（覆盖分配关系），写入审计日志
#[tauri::command]
pub fn import_manifest(
    state: State<AppState>,
    path: String,
) -> Result<ManifestImportResult, String> {
    let r = {
        let mut cfg = state.config.lock().unwrap();
        let allowed = agent_policy::active_config(&cfg,state.inventory.lock().unwrap().as_ref()).agents.into_iter().map(|a| a.id).collect();
        let r = manifest::import_manifest(&mut cfg, &path, &allowed)?;
        migrate_legacy_agent_paths(&mut cfg.agents);
        push_audit(
            &mut cfg,
            AuditEntry {
                id: format!("{}-manifest", now_ts()),
                ts: now_ts(),
                action: "import_manifest".into(),
                agent_id: "-".into(),
                detail: r.message.clone(),
                actions: Vec::new(),
            },
        );
        r
    };
    save_config(&state)?;
    Ok(r)
}

/// 技能库根目录里最新的清单文件路径
#[tauri::command]
pub fn latest_manifest(state: State<AppState>) -> Option<String> {
    let cfg = state.config.lock().unwrap();
    manifest::latest_manifest_path(&cfg.skills_root)
}

/// 在资源管理器中显示某个文件（通用小命令）
#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.is_absolute() || !target.exists() {
        return Err(format!("路径不存在: {path}"));
    }
    native::reveal(&target)
}

/// 测试专用的干净临时目录：名字带 pid，避免并发/多进程跑测试时互相踩；
/// 返回前已清空同名旧目录（调用方自己 create_dir_all）。
#[cfg(test)]
pub(crate) fn test_scratch(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("ash_{}_{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn market_source_save_failure_keeps_memory_and_existing_file() {
        let dir = test_scratch("market_source_write_failure");
        std::fs::create_dir_all(&dir).unwrap();
        let mut current = AppConfig::default();
        current.skills_root = "unchanged-library".into();
        let mut next = current.clone();
        next.market_sources = market::default_market_sources();
        let blocked = dir.join("not-a-file");
        std::fs::create_dir(&blocked).unwrap();
        assert!(persist_market_config(&mut current, next.clone(), &blocked).is_err());
        assert!(current.market_sources.is_empty());
        assert_eq!(current.skills_root, "unchanged-library");
        assert!(blocked.is_dir());
        let file = dir.join("config.json");
        persist_market_config(&mut current, next, &file).unwrap();
        let saved: AppConfig = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        assert_eq!(saved.market_sources.len(), current.market_sources.len());
        assert_eq!(saved.skills_root, "unchanged-library");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn translation_response_requires_success_status() {
        for status in [serde_json::json!(200), serde_json::json!("200")] {
            assert_eq!(translation_from_response(&serde_json::json!({
                "responseStatus": status,
                "responseData": { "translatedText": "技能描述" }
            })), Ok("技能描述".into()));
        }
        assert!(translation_from_response(&serde_json::json!({
            "responseData": { "translatedText": "没有成功状态" }
        })).is_err());
        assert!(translation_from_response(&serde_json::json!({
            "responseStatus": 200,
            "responseData": { "translatedText": "  " }
        })).is_err());
    }

    #[test]
    fn translation_response_rejects_service_errors_and_keeps_detail() {
        let error = "QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500 CHARS";
        for status in [200, 403] {
            let result = translation_from_response(&serde_json::json!({
                "responseStatus": status,
                "responseData": { "translatedText": error }
            }));
            assert!(result.unwrap_err().contains(error));
        }
        let result = translation_from_response(&serde_json::json!({
            "responseStatus": 429,
            "responseDetails": "Daily quota exhausted",
            "responseData": { "translatedText": "看似有效的文本也不是成功响应" }
        }));
        assert!(result.unwrap_err().contains("Daily quota exhausted"));
    }

    #[test]
    fn translation_cached_text_rejects_previously_cached_errors() {
        for text in ["", "  ", "MYMEMORY WARNING: quota exceeded", "QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500 CHARS", "YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY"] {
            assert!(!translation_text_is_valid(text), "错误文本不能作为缓存命中: {text}");
        }
        assert!(translation_text_is_valid("用于管理 Agent 和技能的界面"));
    }

    #[test]
    fn default_agents_follow_current_user() {
        assert!(default_agents().is_empty(), "首次启动必须按检测结果登记，不能虚构已安装 Agent");
    }

    #[test]
    fn detected_agent_names_come_from_catalog() {
        assert_eq!(pretty_agent_name("trae-cn"), "Trae CN");
        assert_eq!(pretty_agent_name("kilo"), "Kilo Code");
        assert_eq!(pretty_agent_name("kilocode"), "Kilo Code");
        assert_eq!(pretty_agent_name("somefreshtool"), "Somefreshtool");
    }

    #[test]
    fn catalog_detection_on_this_machine_is_stable() {
        let Some(bases) = agent_bases() else { return };
        let once = known_agents::detect_existing(&bases);
        let twice = known_agents::detect_existing(&bases);
        assert_eq!(once.len(), twice.len());
        for h in &once {
            assert!(h.path.is_dir(), "命中目录应存在: {:?}", h.path);
        }
    }

    #[test]
    fn legacy_hardcoded_paths_get_rewritten() {
        let Some(home) = user_home() else { return };
        let home = home.to_string_lossy().to_string();
        let mut agents = vec![
            AgentDef {
                id: "claude".into(),
                name: "Claude Code".into(),
                skills_dir: r"C:\Users\previous-machine-user\.claude\skills".into(),
                builtin: true,
            },
            AgentDef {
                id: "mine".into(),
                name: "自建".into(),
                skills_dir: r"D:\custom\skills".into(),
                builtin: false,
            },
        ];
        migrate_legacy_agent_paths(&mut agents);
        assert_eq!(std::path::Path::new(&agents[0].skills_dir), std::path::Path::new(&home).join(".claude").join("skills"));
        assert_eq!(agents[1].skills_dir, r"D:\custom\skills", "自建 Agent 不应被改动");
    }
}
