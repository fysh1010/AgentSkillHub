mod commands;
mod models;

#[cfg(all(not(debug_assertions), not(feature = "custom-protocol")))]
compile_error!("Release 构建必须启用 custom-protocol，否则窗口会连接开发服务器");

#[cfg(test)]
#[test]
fn default_build_uses_embedded_ui() {
    assert!(!tauri::is_dev());
}

use commands::AppState;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::Manager;

const TRAY_ID: &str = "main-tray";

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// 创建系统托盘；已存在时直接返回。托盘只提供显示主窗口与退出。
fn ensure_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 AgentSkillHub", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("AgentSkillHub")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// 用户可在设置中关闭托盘；即时生效并持久化。
#[tauri::command]
fn set_tray_enabled(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    enabled: bool,
) -> Result<models::AppConfig, String> {
    if enabled {
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            tray.set_visible(true).map_err(|e| e.to_string())?;
        } else {
            ensure_tray(&app).map_err(|e| e.to_string())?;
        }
    } else if let Some(tray) = app.tray_by_id(TRAY_ID) {
        tray.set_visible(false).map_err(|e| e.to_string())?;
    }
    {
        state.config.lock().unwrap().tray_enabled = enabled;
    }
    commands::save_config(&state)?;
    Ok(state.config.lock().unwrap().clone())
}

#[tauri::command]
fn open_project_home() -> Result<(), String> {
    commands::native::open_url("https://github.com/fysh1010/AgentSkillHub#readme")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let cfg = commands::load_config(app.handle());
            let tray_enabled = cfg.tray_enabled;
            let handle = app.handle().clone();
            app.manage(AppState {
                config: Mutex::new(cfg),
                handle,
                inventory: Mutex::new(None),
            });
            if tray_enabled {
                // 托盘创建失败不应阻止应用启动；设置页仍可重新开启。
                let _ = ensure_tray(app.handle());
            }
            // 窗口默认隐藏，由前端首屏就绪后显示；前端异常时兜底显示，避免应用“看不见”。
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if let Some(window) = handle.get_webview_window("main") {
                    if !window.is_visible().unwrap_or(true) {
                        let _ = window.show();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::skill_sync::skill_sync_settings,
            commands::skill_sync::save_skill_sync_settings,
            commands::skill_sync::skill_sync_run,
            commands::skill_sync::detect_skill_git,
            commands::skill_backup::skill_backup_target,
            commands::skill_backup::pick_backup_folder,
            commands::folder_picker::pick_folder,
            commands::skill_backup::skill_backup_list,
            commands::skill_backup::skill_backup_create,
            commands::skill_backup::skill_backup_restore,
            commands::updates::update_settings,
            commands::updates::save_update_settings,
            commands::updates::check_app_update,
            commands::updates::open_update_link,
            commands::get_sync_data,
            commands::get_startup_sync_data,
            commands::workspace_stamp,
            commands::apply_skill_assignments,
            commands::adopt_agent_skill,
            commands::preview_skill_link,
            commands::convert_skill_link,
            commands::restore_skill_link,
            commands::default_skills_root,
            commands::set_skills_root,
            set_tray_enabled,
            commands::toggle_skill,
            commands::compute_diff_cmd,
            commands::deploy_cmd,
            commands::delete_skill,
            commands::edit::create_skill,
            commands::edit::create_skill_category,
            commands::edit::read_skill_content,
            commands::edit::write_skill_content,
            commands::edit::relocate_skill,
            commands::edit::search_skill_content,
            commands::skill_icons,
            commands::refresh_status,
            commands::import_existing_links,
            commands::refresh_discovery,
            commands::set_agent_management,
            commands::set_agent_deploy_mode,
            commands::set_default_deploy_mode,
            commands::reset_agent_deploy_modes,
            commands::projects::save_project,
            commands::projects::check_project_directory,
            commands::projects::remove_project,
    commands::projects::prune_project_missing_skills,
            commands::projects::save_project_agent,
            commands::projects::remove_project_agent,
            commands::projects::project_agent_status,
            commands::projects::apply_project_assignments,
            commands::projects::set_project_skill_paused,
            commands::projects::set_project_agent_paused,
            commands::projects::remove_project_skill,
            commands::projects::project_assignments,
            commands::projects::compute_project_diff,
            commands::projects::deploy_project,
            commands::projects::detect_project_agents,
            commands::projects::project_agent_dirs,
            commands::convert_agent_deploy_mode,
            commands::save_custom_agent,
            commands::market_sources,
            commands::market_save_source,
            commands::market::open_market_link,
            commands::market_add_source,
            commands::market_remove_source,
            commands::market_list_ex,
            commands::market_browse_page,
            commands::market_modelscope_detail,
            commands::market_skill_detail,
            commands::market::market_github_detail,
            commands::market::skillsmp::market_skillsmp_search,
            commands::market::skillsmp::market_skillsmp_access,
            commands::market::skillsmp::market_set_skillsmp_key,
            commands::market_install,
            commands::market::git_repo_preview,
            commands::market::git_install_skills,
            commands::builtin_source_skills,
            commands::adopt_builtin_skill,
            commands::save_builtin_source,
            commands::remove_builtin_source,
            commands::translate_text,
            commands::ensure_skill_icon,
            commands::read_skill_detail,
            commands::list_trash,
            commands::restore_trash,
            commands::purge_trash,
            commands::set_skill_meta,
            commands::git_backup,
            commands::scan_skill_security,
            commands::scan_security_summary,
            commands::token_stats,
            commands::set_token_budget,
            commands::export_manifest,
            commands::import_manifest,
            commands::latest_manifest,
            commands::reveal_path,
            open_project_home,
            commands::mcp::mcp_inventory,
            commands::mcp::mcp_market_search,
            commands::mcp::mcp_market_sources,
            commands::mcp::mcp_market_detail,
            commands::mcp::mcp_save_market_sources,
            commands::mcp::mcp_save_server,
            commands::mcp::mcp_remove_server,
            commands::mcp::mcp_save_binding,
            commands::mcp::mcp_adopt_source,
            commands::mcp::mcp_preview,
            commands::mcp::mcp_preview_change,
            commands::mcp_probe::mcp_probe_check,
            commands::mcp_probe::mcp_probe_cancel,
            commands::mcp::mcp_apply,
            commands::mcp::mcp_restore
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
