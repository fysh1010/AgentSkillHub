//! 安装证据、配置开关及所有 Agent 写入入口共用的权限判断。
use crate::models::*;
use std::path::Path;

/// 只有用户明确开启过「允许配置」的 Agent 才参与部署同步；登记/扫描不会默认开启。
pub fn enabled(cfg: &AppConfig, id: &str) -> bool {
    cfg.agent_preferences
        .get(id)
        .map(|p| p.enabled)
        .unwrap_or(false)
}

/// 把历史配置中的别名 Agent（如 deepseek → deepseek-harness）合并到当前内置 ID，
/// 保留用户已确认的路径、部署方式和显式开关状态。
pub fn canonicalize_config(cfg: &mut AppConfig) {
    use std::collections::HashMap;
    let mut remap: HashMap<String, String> = HashMap::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut agents: Vec<AgentDef> = Vec::with_capacity(cfg.agents.len());
    for mut agent in cfg.agents.drain(..) {
        let old_id = agent.id.clone();
        let canonical = crate::commands::known_agents::canonical_agent_id(&old_id);
        if let Some(id) = canonical {
            agent.id = id.into();
            agent.name = crate::commands::known_agents::name_for(id)
                .unwrap_or(&agent.name)
                .into();
            agent.builtin = true;
        }
        let key = agent.id.to_ascii_lowercase();
        if let Some(&idx) = seen.get(&key) {
            if canonical.is_some() && agents[idx].id != agent.id {
                agents[idx].id = agent.id.clone();
                agents[idx].name = agent.name.clone();
                agents[idx].builtin = true;
                if agents[idx].skills_dir.is_empty() {
                    agents[idx].skills_dir = agent.skills_dir.clone();
                }
            }
            remap.insert(old_id, agents[idx].id.clone());
            continue;
        }
        seen.insert(key, agents.len());
        remap.insert(old_id.clone(), agent.id.clone());
        agents.push(agent);
    }
    cfg.agents = agents;

    let old_prefs = std::mem::take(&mut cfg.agent_preferences);
    let mut prefs: HashMap<String, AgentPreference> = HashMap::new();
    let mut legacy_prefs: Vec<(String, AgentPreference)> = Vec::new();
    for (old_id, pref) in old_prefs {
        let target = remap
            .get(&old_id)
            .cloned()
            .or_else(|| {
                crate::commands::known_agents::canonical_agent_id(&old_id).map(str::to_string)
            })
            .unwrap_or_else(|| old_id.clone());
        if target == old_id {
            prefs.insert(old_id, pref);
        } else {
            legacy_prefs.push((target, pref));
        }
    }
    for (target, pref) in legacy_prefs {
        match prefs.get_mut(&target) {
            Some(existing) => {
                existing.manual_confirmed |= pref.manual_confirmed;
                if existing.executable_path.is_empty() {
                    existing.executable_path = pref.executable_path;
                }
                if existing.deploy_mode.is_empty() {
                    existing.deploy_mode = pref.deploy_mode;
                }
            }
            None => {
                prefs.insert(target, pref);
            }
        }
    }
    cfg.agent_preferences = prefs;

    let old_configs = std::mem::take(&mut cfg.agent_configs);
    for (old_id, ac) in old_configs {
        let target = remap
            .get(&old_id)
            .cloned()
            .or_else(|| {
                crate::commands::known_agents::canonical_agent_id(&old_id).map(str::to_string)
            })
            .unwrap_or(old_id);
        let entry = cfg.agent_configs.entry(target).or_default();
        for key in ac.enabled_skills {
            if !entry.enabled_skills.contains(&key) {
                entry.enabled_skills.push(key);
            }
        }
    }
    for agent in &cfg.agents {
        cfg.agent_configs.entry(agent.id.clone()).or_default();
    }
}

/// 清除所有 Agent 的单独部署方式覆盖，使其重新跟随全局默认；返回被清除的数量。
pub fn clear_deploy_mode_overrides(cfg: &mut AppConfig) -> usize {
    let mut cleared = 0;
    for pref in cfg.agent_preferences.values_mut() {
        if !pref.deploy_mode.is_empty() {
            pref.deploy_mode.clear();
            cleared += 1;
        }
    }
    cleared
}

pub fn annotate(cfg: &AppConfig, inventory: &mut MachineInventory) {
    for agent in &mut inventory.agents {
        agent.registered = cfg.agents.iter().any(|a| a.id == agent.id);
        if let Some(preference) = cfg.agent_preferences.get(&agent.id) {
            agent.custom = preference.manual_confirmed;
            if preference.manual_confirmed {
                agent.executable_path = preference.executable_path.clone();
                let program_exists = !preference.executable_path.is_empty()
                    && Path::new(&preference.executable_path).is_file();
                let directory_confirmed = preference.executable_path.is_empty() && agent.dir_exists;
                if program_exists || directory_confirmed {
                    agent.installed = true;
                    agent.confidence = "confirmed".into();
                    agent.evidence.retain(|e| e.kind != "手动确认");
                    agent.evidence.push(DetectionEvidence {
                        kind: "手动确认".into(),
                        path: if program_exists {
                            preference.executable_path.clone()
                        } else {
                            agent.skills_dir.clone()
                        },
                    });
                }
            }
        }
        agent.management_enabled =
            agent.installed && !agent.shared && agent.registered && enabled(cfg, &agent.id);
        agent.deploy_mode = super::deploy::effective_deploy_mode(cfg, &agent.id).to_string();
    }
}

fn installation_exists(agent: &MachineAgent) -> bool {
    (!agent.executable_path.is_empty() && Path::new(&agent.executable_path).is_file())
        || agent.evidence.iter().any(|e| {
            matches!(
                e.kind.as_str(),
                "IDE 扩展" | "安装登记" | "运行进程" | "PATH 命令" | "开始菜单" | "常见安装位置"
            ) && Path::new(&e.path).is_file()
        })
        // 独立的产品配置目录或显式环境变量目录，是 CLI/IDE 已在该账户落地的证据。
        || (!agent.shared
            && !matches!(agent.id.as_str(), "cline" | "warp" | "freebuff" | "amp" | "replit")
            && agent.evidence.iter().any(|e| {
                matches!(e.kind.as_str(), "配置目录" | "环境变量")
                    && Path::new(&e.path).is_dir()
            }))
        || (agent.custom
            && agent.executable_path.is_empty()
            && Path::new(&agent.skills_dir).is_dir())
}

pub fn require_agent<'a>(
    cfg: &'a AppConfig,
    inventory: Option<&MachineInventory>,
    id: &str,
) -> Result<&'a AgentDef, String> {
    if !enabled(cfg, id) {
        return Err("该 Agent 已关闭配置，请在设置中开启「允许配置」".into());
    }
    let agent = cfg
        .agents
        .iter()
        .find(|a| a.id == id)
        .ok_or("Agent 尚未加入管理，请先在设置中开启配置")?;
    let detected = inventory
        .ok_or("本机扫描尚未完成，请在设置中重新扫描")?
        .agents
        .iter()
        .find(|a| a.id == id)
        .ok_or("本机未检测到该 Agent")?;
    if !detected.installed || detected.shared || !installation_exists(detected) {
        return Err("该工具尚未确认安装，不能通过本软件配置".into());
    }
    Ok(agent)
}

pub fn active_config(cfg: &AppConfig, inventory: Option<&MachineInventory>) -> AppConfig {
    let mut active = cfg.clone();
    active
        .agents
        .retain(|a| require_agent(cfg, inventory, &a.id).is_ok());
    active
}

pub fn set_enabled(
    cfg: &mut AppConfig,
    inventory: &mut MachineInventory,
    id: &str,
    value: bool,
) -> Result<(), String> {
    let detected = inventory
        .agents
        .iter()
        .find(|a| a.id == id)
        .ok_or("未找到该工具，请重新扫描")?;
    if value && (!detected.installed || detected.shared || !installation_exists(detected)) {
        return Err("仅允许为已安装的 Agent 开启配置；未知工具请先自定义确认路径".into());
    }
    if value && !cfg.agents.iter().any(|a| a.id == id) {
        cfg.agents.push(AgentDef {
            id: detected.id.clone(),
            name: detected.name.clone(),
            skills_dir: detected.skills_dir.clone(),
            builtin: detected.known,
        });
    }
    cfg.agent_preferences.entry(id.into()).or_default().enabled = value;
    cfg.agent_configs.entry(id.into()).or_default();
    annotate(cfg, inventory);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (AppConfig, MachineInventory) {
        static SEQUENCE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let installation = super::super::test_scratch(&format!(
            "policy_program_{}",
            SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&installation).unwrap();
        let executable = installation.join("codex.exe");
        std::fs::write(&executable, b"fixture").unwrap();
        let mut cfg = AppConfig::default();
        cfg.agents.push(AgentDef {
            id: "codex".into(),
            name: "Codex".into(),
            skills_dir: "C:/test/skills".into(),
            builtin: true,
        });
        cfg.agent_preferences.insert(
            "codex".into(),
            AgentPreference {
                enabled: true,
                ..Default::default()
            },
        );
        cfg.agent_configs.insert(
            "codex".into(),
            AgentConfig {
                enabled_skills: vec!["preserved".into()],
            },
        );
        let inventory = MachineInventory {
            home_dir: String::new(),
            sources: vec![],
            warnings: vec![],
            scanned_at: 0,
            catalog_count: 1,
            agents: vec![MachineAgent {
                id: "codex".into(),
                name: "Codex".into(),
                skills_dir: "C:/test/skills".into(),
                resolved_dir: String::new(),
                path_links: vec![],
                dir_exists: false,
                registered: true,
                known: true,
                shared: false,
                confidence: "confirmed".into(),
                install_dir: String::new(),
                evidence: vec![],
                installed: true,
                management_enabled: false,
                executable_path: executable.to_string_lossy().into_owned(),
                custom: false,
                deploy_mode: String::new(),
            }],
        };
        (cfg, inventory)
    }
    #[test]
    fn switch_off_blocks_every_write_guard_and_keeps_assignments() {
        let (mut cfg, mut inventory) = fixture();
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_ok());
        set_enabled(&mut cfg, &mut inventory, "codex", false).unwrap();
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_err());
        assert!(active_config(&cfg, Some(&inventory)).agents.is_empty());
        assert_eq!(cfg.agent_configs["codex"].enabled_skills, ["preserved"]);
        annotate(&cfg, &mut inventory);
        assert!(
            !inventory.agents[0].management_enabled,
            "重新扫描不能覆盖关闭状态"
        );
        set_enabled(&mut cfg, &mut inventory, "codex", true).unwrap();
        assert!(inventory.agents[0].management_enabled);
    }
    #[test]
    fn uninstall_after_scan_revokes_write_access() {
        let (cfg, mut inventory) = fixture();
        let program = std::path::PathBuf::from(&inventory.agents[0].executable_path);
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_ok());
        std::fs::remove_file(program).unwrap();
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_err());
        let mut cfg = cfg;
        assert!(set_enabled(&mut cfg, &mut inventory, "codex", true).is_err());
    }

    #[test]
    fn directory_residue_and_unfinished_scan_cannot_be_configured() {
        let (mut cfg, mut inventory) = fixture();
        inventory.agents[0].installed = false;
        inventory.agents[0].dir_exists = true;
        assert!(set_enabled(&mut cfg, &mut inventory, "codex", true).is_err());
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_err());
        assert!(require_agent(&cfg, None, "codex").is_err());
    }
    #[test]
    fn fresh_install_waits_for_user_enable_and_can_be_enabled_once() {
        let (mut cfg, mut inventory) = fixture();
        cfg.agents.clear();
        cfg.agent_preferences.clear();
        annotate(&cfg, &mut inventory);
        assert!(!inventory.agents[0].management_enabled);
        set_enabled(&mut cfg, &mut inventory, "codex", true).unwrap();
        set_enabled(&mut cfg, &mut inventory, "codex", true).unwrap();
        assert_eq!(cfg.agents.len(), 1);
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_ok());
    }
    #[test]
    fn shared_directory_is_never_an_installed_agent() {
        let (mut cfg, mut inventory) = fixture();
        inventory.agents[0].shared = true;
        assert!(set_enabled(&mut cfg, &mut inventory, "codex", true).is_err());
        assert!(require_agent(&cfg, Some(&inventory), "codex").is_err());
    }
    #[test]
    fn switch_serialization_and_legacy_defaults_are_compatible() {
        let (mut cfg, mut inventory) = fixture();
        assert!(enabled(&cfg, "codex"));
        set_enabled(&mut cfg, &mut inventory, "codex", false).unwrap();
        let restored: AppConfig =
            serde_json::from_str(&serde_json::to_string(&cfg).unwrap()).unwrap();
        assert!(!enabled(&restored, "codex"));

        // 旧配置只有登记、没有显式开关时，默认不得自动开启部署同步。
        let mut legacy = AppConfig::default();
        legacy.agents.push(AgentDef {
            id: "claude".into(),
            name: "Claude Code".into(),
            skills_dir: "C:/test/claude".into(),
            builtin: true,
        });
        assert!(!enabled(&legacy, "claude"));
    }

    #[test]
    fn legacy_aliases_merge_into_one_agent_and_keep_explicit_choices() {
        let mut cfg = AppConfig::default();
        for (id, name) in [("deepseek", "DeepSeek"), ("deepseek-harness", "DeepSeek Harness")] {
            cfg.agents.push(AgentDef {
                id: id.into(),
                name: name.into(),
                skills_dir: "C:/Users/test/.dsh/skills".into(),
                builtin: false,
            });
        }
        cfg.agent_preferences.insert(
            "deepseek".into(),
            AgentPreference {
                enabled: false,
                executable_path: "C:/DSH/DeepSeek Harness.exe".into(),
                manual_confirmed: true,
                deploy_mode: "copy".into(),
            },
        );
        cfg.agent_preferences.insert(
            "deepseek-harness".into(),
            AgentPreference {
                enabled: true,
                ..Default::default()
            },
        );
        cfg.agent_configs.insert(
            "deepseek".into(),
            AgentConfig {
                enabled_skills: vec!["a".into()],
            },
        );
        cfg.agent_configs.insert(
            "deepseek-harness".into(),
            AgentConfig {
                enabled_skills: vec!["b".into()],
            },
        );

        canonicalize_config(&mut cfg);

        assert_eq!(cfg.agents.len(), 1);
        assert_eq!(cfg.agents[0].id, "deepseek-harness");
        assert!(cfg.agents[0].builtin);
        let pref = &cfg.agent_preferences["deepseek-harness"];
        assert!(pref.enabled, "保留当前内置 ID 的显式开关");
        assert_eq!(pref.executable_path, "C:/DSH/DeepSeek Harness.exe");
        assert_eq!(pref.deploy_mode, "copy");
        assert!(pref.manual_confirmed);
        assert!(!cfg.agent_preferences.contains_key("deepseek"));
        assert!(!cfg.agent_configs.contains_key("deepseek"));
        let skills = &cfg.agent_configs["deepseek-harness"].enabled_skills;
        assert!(skills.contains(&"a".to_string()) && skills.contains(&"b".to_string()));
    }

    #[test]
    fn clearing_deploy_mode_overrides_keeps_other_preferences() {
        let mut cfg = AppConfig::default();
        cfg.agent_preferences.insert(
            "claude".into(),
            AgentPreference { enabled: true, executable_path: "C:/claude.exe".into(), manual_confirmed: true, deploy_mode: "copy".into() },
        );
        cfg.agent_preferences.insert(
            "codex".into(),
            AgentPreference { enabled: true, executable_path: "C:/codex.exe".into(), manual_confirmed: true, deploy_mode: String::new() },
        );
        cfg.agent_preferences.insert(
            "gemini".into(),
            AgentPreference { enabled: false, executable_path: String::new(), manual_confirmed: false, deploy_mode: "junction".into() },
        );
        assert_eq!(clear_deploy_mode_overrides(&mut cfg), 2);
        for pref in cfg.agent_preferences.values() {
            assert!(pref.deploy_mode.is_empty());
        }
        assert!(cfg.agent_preferences["claude"].enabled);
        assert_eq!(cfg.agent_preferences["claude"].executable_path, "C:/claude.exe");
        assert!(cfg.agent_preferences["claude"].manual_confirmed);
        assert_eq!(clear_deploy_mode_overrides(&mut cfg), 0);
    }
}
