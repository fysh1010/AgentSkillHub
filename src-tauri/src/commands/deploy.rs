use crate::models::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// 直接复制模式下的托管标记文件：用于与用户自有外部技能严格区分，并记录源文件指纹以检测更新。
pub const COPY_MARKER_FILE: &str = ".agentskillhub-managed.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CopyMarker {
    pub version: u32,
    pub mode: String,
    pub skill_key: String,
    pub target: String,
    #[serde(default)]
    pub source_fingerprint: u64,
}

/// 解析某 Agent 当前实际生效的部署方式："junction"（软连接）或 "copy"（直接复制）
pub fn effective_deploy_mode(cfg: &AppConfig, agent_id: &str) -> &'static str {
    match cfg
        .agent_preferences
        .get(agent_id)
        .map(|p| p.deploy_mode.as_str())
    {
        Some("copy") => "copy",
        Some("junction") => "junction",
        _ => {
            if cfg.default_deploy_mode == "copy" {
                "copy"
            } else {
                "junction"
            }
        }
    }
}

/// 读取托管副本标记；若目录为链接或无有效标记，返回 None（视为外部目录，绝不覆盖/删除）。
pub fn read_copy_marker(dir: &Path) -> Option<CopyMarker> {
    if is_junction(dir) || !dir.is_dir() {
        return None;
    }
    let bytes = fs::read(dir.join(COPY_MARKER_FILE)).ok()?;
    let marker: CopyMarker = serde_json::from_slice(&bytes).ok()?;
    if marker.version == 1 && marker.mode == "copy" && !marker.target.is_empty() {
        Some(marker)
    } else {
        None
    }
}

/// 判断路径是否为指定技能源的托管副本
pub fn is_managed_copy_of(dir: &Path, expected_target: &Path) -> bool {
    read_copy_marker(dir).is_some_and(|m| same_target(Path::new(&m.target), expected_target))
}

fn copy_dir_recursive(src: &Path, dst: &Path, depth: u32) -> Result<(), String> {
    if depth > 32 {
        return Err("目录层级过深，中止复制".into());
    }
    fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 {}: {e}", dst.display()))?;
    let entries = fs::read_dir(src).map_err(|e| format!("读取源目录失败 {}: {e}", src.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("遍历目录项失败: {e}"))?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == ".git" || name_str == COPY_MARKER_FILE {
            continue;
        }
        let from = entry.path();
        let md = fs::symlink_metadata(&from).map_err(|e| format!("读取元数据失败: {e}"))?;
        // 跳过源目录内的符号链接/联接，防止循环引用或逃逸出技能目录
        if md.file_type().is_symlink() {
            continue;
        }
        let to = dst.join(&name);
        if md.is_dir() {
            copy_dir_recursive(&from, &to, depth + 1)?;
        } else if md.is_file() {
            fs::copy(&from, &to)
                .map_err(|e| format!("复制文件失败 {} -> {}: {e}", from.display(), to.display()))?;
        }
    }
    Ok(())
}

/// 以暂存目录原子重命名方式复制技能到 Agent 目录，并写入托管标记。
pub fn copy_skill_dir(dest: &Path, target: &Path, skill_key: &str) -> Result<(), String> {
    if !target.is_dir() {
        return Err(format!("源技能目录不存在: {}", target.display()));
    }
    let parent = dest
        .parent()
        .ok_or_else(|| format!("目标路径无父目录: {}", dest.display()))?;
    if !parent.is_dir() {
        fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
    }
    if fs::symlink_metadata(dest).is_ok() {
        return Err(format!("目标路径已存在: {}", dest.display()));
    }

    static SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let staging = parent.join(format!(".ash-copy-{}-{seq}", std::process::id()));
    let copy_result = (|| -> Result<(), String> {
        copy_dir_recursive(target, &staging, 0)?;
        let marker = CopyMarker {
            version: 1,
            mode: "copy".into(),
            skill_key: skill_key.to_string(),
            target: target.to_string_lossy().into_owned(),
            source_fingerprint: super::scan::copy_fingerprint(target),
        };
        let json = serde_json::to_vec_pretty(&marker).map_err(|e| e.to_string())?;
        fs::write(staging.join(COPY_MARKER_FILE), json)
            .map_err(|e| format!("写入托管标记失败: {e}"))?;
        fs::rename(&staging, dest)
            .map_err(|e| format!("落盘技能副本失败 {}: {e}", dest.display()))?;
        Ok(())
    })();
    if copy_result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    copy_result
}

/// 仅删除经 `.agentskillhub-managed.json` 校验通过的托管副本，绝不碰用户自有实体目录。
pub fn remove_managed_copy(
    path: &Path,
    expected_target: Option<&Path>,
    skills_root: Option<&str>,
) -> Result<(), String> {
    if is_junction(path) {
        return Err(format!("目标是链接而非复制副本，拒绝删除: {}", path.display()));
    }
    let marker = read_copy_marker(path)
        .ok_or_else(|| format!("不是本工具管理的技能副本，拒绝删除: {}", path.display()))?;
    let recorded = Path::new(&marker.target);
    if let Some(expected) = expected_target {
        if !same_target(recorded, expected) {
            return Err(format!("副本来源不匹配，拒绝删除: {}", path.display()));
        }
    }
    if let Some(root) = skills_root {
        if !within_root(root, recorded) {
            return Err(format!("副本来源不在当前技能库内，拒绝删除: {}", path.display()));
        }
    }
    fs::remove_dir_all(path).map_err(|e| format!("删除技能副本失败 {}: {e}", path.display()))
}

/// 判断路径是否为 junction / 符号链接
pub fn is_junction(path: &Path) -> bool {
    match fs::symlink_metadata(path) {
        Ok(md) => md.file_type().is_symlink(),
        Err(_) => false,
    }
}

/// 解析 junction 目标
pub fn junction_target(path: &Path) -> Option<PathBuf> {
    fs::read_link(path).ok()
}

/// Windows 使用 junction，macOS / Linux 使用目录符号链接。
pub fn create_junction(link: &Path, target: &Path) -> Result<(), String> {
    if let Some(parent) = link.parent() {
        if !parent.is_dir() {
            fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
        }
    }
    if link.exists() || is_junction(link) {
        return Err(format!("目标路径已存在: {}", link.display()));
    }
    #[cfg(unix)]
    return std::os::unix::fs::symlink(target, link)
        .map_err(|e| format!("创建目录符号链接失败: {e}"));
    #[cfg(windows)]
    return create_junction_win(link, target);
}

#[cfg(windows)]
fn create_junction_win(link: &Path, target: &Path) -> Result<(), String> {
    use windows_sys::Win32::Foundation::{CloseHandle, GENERIC_WRITE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, OPEN_EXISTING,
    };
    use windows_sys::Win32::System::Ioctl::FSCTL_SET_REPARSE_POINT;
    use windows_sys::Win32::System::IO::DeviceIoControl;

    const FILE_SHARE_READ_WRITE: u32 = 0x1 | 0x2;
    const IO_REPARSE_TAG_MOUNT_POINT: u32 = 0xA0000003;

    // 直接用 IOCTL 写挂载点重解析数据，避免每个链接起一次 cmd/mklink 子进程。
    fn plain_path(path: &Path) -> String {
        let text = path.to_string_lossy().replace('/', "\\");
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else {
            text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
        }
    }

    let absolute_link = fs::canonicalize(link.parent().unwrap_or(link))
        .map(|p| p.join(link.file_name().unwrap_or_default()))
        .map_err(|e| format!("解析链接路径失败: {e}"))?;
    let absolute_target = fs::canonicalize(target)
        .map_err(|e| format!("解析链接目标失败 {}: {e}", target.display()))?;
    if fs::symlink_metadata(&absolute_link).is_ok() {
        return Err(format!("目标路径已存在: {}", link.display()));
    }
    fs::create_dir(&absolute_link).map_err(|e| format!("创建链接目录失败: {e}"))?;

    let result = (|| -> Result<(), String> {
        let target_str = plain_path(&absolute_target);
        let substitute: Vec<u16> = format!(r"\??\{target_str}").encode_utf16().collect();
        let print: Vec<u16> = target_str.encode_utf16().collect();
        let mut path_buffer: Vec<u16> = Vec::with_capacity(substitute.len() + print.len() + 2);
        path_buffer.extend_from_slice(&substitute);
        path_buffer.push(0);
        path_buffer.extend_from_slice(&print);
        path_buffer.push(0);

        let substitute_bytes = substitute.len() * 2;
        let print_bytes = print.len() * 2;
        let print_offset = substitute_bytes + 2;
        // REPARSE_DATA_BUFFER：8 字节头 + 4 个 u16 字段 + UTF-16 路径缓冲（含两个 NUL）。
        let data_len = 8 + path_buffer.len() * 2;
        let total = 8 + data_len;
        let mut buffer: Vec<u8> = vec![0u8; total];
        buffer[0..4].copy_from_slice(&IO_REPARSE_TAG_MOUNT_POINT.to_le_bytes());
        buffer[4..6].copy_from_slice(&(data_len as u16).to_le_bytes());
        buffer[8..10].copy_from_slice(&0u16.to_le_bytes());
        buffer[10..12].copy_from_slice(&(substitute_bytes as u16).to_le_bytes());
        buffer[12..14].copy_from_slice(&(print_offset as u16).to_le_bytes());
        buffer[14..16].copy_from_slice(&(print_bytes as u16).to_le_bytes());
        for (i, unit) in path_buffer.iter().enumerate() {
            buffer[16 + i * 2..16 + i * 2 + 2].copy_from_slice(&unit.to_le_bytes());
        }

        let mut wide_link: Vec<u16> = format!(r"\\?\{}", plain_path(&absolute_link)).encode_utf16().collect();
        wide_link.push(0);
        unsafe {
            let handle = CreateFileW(
                wide_link.as_ptr(),
                GENERIC_WRITE,
                FILE_SHARE_READ_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                std::ptr::null_mut(),
            );
            if handle == INVALID_HANDLE_VALUE {
                return Err(format!("打开链接目录失败: {}", std::io::Error::last_os_error()));
            }
            let mut returned = 0u32;
            let ok = DeviceIoControl(
                handle,
                FSCTL_SET_REPARSE_POINT,
                buffer.as_ptr() as *const _,
                buffer.len() as u32,
                std::ptr::null_mut(),
                0,
                &mut returned,
                std::ptr::null_mut(),
            );
            let err = std::io::Error::last_os_error();
            CloseHandle(handle);
            if ok == 0 {
                return Err(format!("设置目录联接失败: {err}"));
            }
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir(&absolute_link);
    }
    result
}

/// 删除 junction（只删链接本身，不碰目标）
pub fn remove_junction(link: &Path) -> Result<(), String> {
    if is_junction(link) {
        #[cfg(windows)]
        let result = fs::remove_dir(link);
        #[cfg(unix)]
        let result = fs::remove_file(link);
        result.map_err(|e| format!("删除链接失败 {}: {e}", link.display()))?;
        Ok(())
    } else {
        Err(format!("不是链接，拒绝删除: {}", link.display()))
    }
}

/// Agent skills 目录的实际扫描结果
pub(crate) struct AgentLinks {
    /// skills_dir 本身是否是整目录 junction（旧模式）
    pub(crate) parent_link: Option<PathBuf>,
    /// 第一层子目录列表：(名字, 类型 link/copy/external, 目标)
    pub(crate) entries: Vec<(String, String, Option<PathBuf>)>,
}

/// 扫描 agent skills 目录的实际状态
pub(crate) fn scan_agent_links(skills_dir: &Path) -> AgentLinks {
    let mut parent_link = None;
    if is_junction(skills_dir) {
        parent_link = junction_target(skills_dir);
    }
    let mut entries = Vec::new();
    if let Ok(rd) = fs::read_dir(skills_dir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            // 点开头的条目（.system 等）由各 Agent 工具自行管理，本工具一律不感知
            if name.starts_with('.') {
                continue;
            }
            let p = e.path();
            if is_junction(&p) {
                entries.push((name, "link".into(), junction_target(&p)));
            } else if let Some(marker) = read_copy_marker(&p) {
                entries.push((name, "copy".into(), Some(PathBuf::from(marker.target))));
            } else if p.is_dir() {
                entries.push((name, "external".into(), None));
            }
        }
    }
    AgentLinks { parent_link, entries }
}

/// 判断路径是否位于技能库根内
pub(crate) fn within_root(root: &str, p: &Path) -> bool {
    let root_p = Path::new(root);
    // 只展开路径中的短名与祖先目录，不跟随最后一个组件，保持库内链接的“库外语义”留给调用者判定。
    let shallow = match p.file_name() {
        Some(name) => {
            let mut base = p.parent().map(canonical_best).unwrap_or_default();
            base.push(name);
            base
        }
        None => canonical_best(p),
    };
    normalize(&shallow).starts_with(&normalize(&canonical_best(root_p)))
}

/// 尽量把路径展开为规范长路径；目标已删除时展开仍存在的祖先目录，避免
/// Windows 8.3 短路径（如 RUNNER~1）与 junction 记录的长路径比较失败。
fn canonical_best(path: &Path) -> PathBuf {
    if let Ok(found) = fs::canonicalize(path) {
        return found;
    }
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    let mut cur = path.to_path_buf();
    while let Some(name) = cur.file_name().map(|n| n.to_os_string()) {
        tail.push(name);
        let Some(parent) = cur.parent() else { break; };
        if parent.as_os_str().is_empty() { break; }
        cur = parent.to_path_buf();
        if let Ok(mut base) = fs::canonicalize(&cur) {
            for part in tail.iter().rev() {
                base.push(part);
            }
            return base;
        }
    }
    path.to_path_buf()
}

pub(crate) fn normalize(p: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy().replace('/', "\\");
        let s = s.trim_start_matches(r"\\?\").trim_end_matches('\\');
        PathBuf::from(s.to_lowercase())
    }
    #[cfg(not(windows))]
    p.to_path_buf()
}

pub(crate) fn same_target(a: &Path, b: &Path) -> bool {
    normalize(&canonical_best(a)) == normalize(&canonical_best(b))
}

pub(crate) fn assigned_skills_with_modes(
    agent: &AgentDef,
    root: &str,
) -> (Vec<String>, std::collections::HashMap<String, String>) {
    let dir = Path::new(&agent.skills_dir);
    let mut assigned = Vec::new();
    let mut modes = std::collections::HashMap::new();
    // 整目录链接（旧 _common 模式）对每个技能都成立，只判断一次。
    let whole_root = is_junction(dir) || same_target(dir, Path::new(root));
    super::scan::visit_skills(root, |target, name, _, key| {
        let link = dir.join(name);
        if !link.join("SKILL.md").is_file() {
            return;
        }
        let linked = (is_junction(&link) || whole_root) && same_target(&link, &target);
        if linked {
            modes.insert(key.clone(), "junction".into());
            assigned.push(key);
        } else if is_managed_copy_of(&link, &target) {
            modes.insert(key.clone(), "copy".into());
            assigned.push(key);
        }
    });
    assigned.sort();
    (assigned, modes)
}

#[cfg(test)]
pub(crate) fn assigned_skills(agent: &AgentDef, root: &str) -> Vec<String> {
    assigned_skills_with_modes(agent, root).0
}

/// 计算期望状态 vs 实际状态的差异
pub fn compute_diff(agent: &AgentDef, cfg: &AppConfig) -> Vec<DiffItem> {
    let links = scan_agent_links(Path::new(&agent.skills_dir));
    compute_diff_with_links(agent, cfg, &links)
}

fn compute_diff_with_links(agent: &AgentDef, cfg: &AppConfig, links: &AgentLinks) -> Vec<DiffItem> {
    let mut diff = Vec::new();
    let skills_dir = Path::new(&agent.skills_dir);
    let skills_root = &cfg.skills_root;
    let enabled: Vec<String> = cfg
        .agent_configs
        .get(&agent.id)
        .map(|c| c.enabled_skills.clone())
        .unwrap_or_default();
    // 1. 整目录链接（旧 _common 模式）处理
    if let Some(parent_t) = &links.parent_link {
        if within_root(skills_root, parent_t) {
            diff.push(DiffItem {
                kind: "expand_parent_link".into(),
                skill_key: "_parent".into(),
                link_path: agent.skills_dir.clone(),
                current_target: Some(parent_t.to_string_lossy().to_string()),
                expected_target: None,
            });
        } else {
            diff.push(DiffItem {
                kind: "skip".into(),
                skill_key: "_parent".into(),
                link_path: agent.skills_dir.clone(),
                current_target: Some(parent_t.to_string_lossy().to_string()),
                expected_target: None,
            });
        }
    }

    // 期望 key -> 目标路径
    let mut expected: Vec<(String, PathBuf)> = Vec::new();
    let mut name_taken: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for key in &enabled {
        if let Some(t) = crate::commands::scan::resolve_skill_target(skills_root, key) {
            let name = key.rsplit('/').next().unwrap_or(key).to_string();
            if let Some(prev) = name_taken.insert(name.clone(), key.clone()) {
                diff.push(DiffItem {
                    kind: "conflict".into(),
                    skill_key: key.clone(),
                    link_path: format!("{}\\{}", agent.skills_dir, name),
                    current_target: Some(format!("同名冲突: {} 与 {}", prev, key)),
                    expected_target: None,
                });
                continue;
            }
            expected.push((key.clone(), t));
        }
    }

    // 2. 期望要创建/保留/更新的：软连接与直接复制任一方式成功落地且指向一致即视为已同步（keep），
    //    切换默认部署方式不会将已就绪技能误报为漂移异常；仅目标路径变更或复制源内容变化时提示更新。
    for (key, target) in &expected {
        let name = key.rsplit('/').next().unwrap_or(key).to_string();
        let link_path = skills_dir.join(&name);
        match links.entries.iter().find(|(n, _, _)| n == &name) {
            Some((_, k, Some(cur))) if k == "link" => {
                if same_target(cur, target) {
                    diff.push(DiffItem {
                        kind: "keep".into(),
                        skill_key: key.clone(),
                        link_path: link_path.to_string_lossy().to_string(),
                        current_target: Some(cur.to_string_lossy().to_string()),
                        expected_target: Some(target.to_string_lossy().to_string()),
                    });
                } else if within_root(skills_root, cur) {
                    diff.push(DiffItem {
                        kind: "to_replace".into(),
                        skill_key: key.clone(),
                        link_path: link_path.to_string_lossy().to_string(),
                        current_target: Some(cur.to_string_lossy().to_string()),
                        expected_target: Some(target.to_string_lossy().to_string()),
                    });
                } else {
                    diff.push(DiffItem {
                        kind: "external".into(),
                        skill_key: key.clone(),
                        link_path: link_path.to_string_lossy().to_string(),
                        current_target: Some("指向技能库外的外部链接，保留".into()),
                        expected_target: Some(target.to_string_lossy().to_string()),
                    });
                }
            }
            Some((_, k, Some(cur))) if k == "copy" => {
                let same = same_target(cur, target);
                let synced = same
                    && read_copy_marker(&link_path).is_some_and(|m| {
                        m.source_fingerprint == super::scan::copy_fingerprint(target)
                    });
                if synced {
                    diff.push(DiffItem {
                        kind: "keep".into(),
                        skill_key: key.clone(),
                        link_path: link_path.to_string_lossy().to_string(),
                        current_target: Some(cur.to_string_lossy().to_string()),
                        expected_target: Some(target.to_string_lossy().to_string()),
                    });
                } else if within_root(skills_root, cur) {
                    diff.push(DiffItem {
                        kind: "to_replace".into(),
                        skill_key: key.clone(),
                        link_path: link_path.to_string_lossy().to_string(),
                        current_target: Some(if same {
                            format!("源文件已变更，将更新副本（{}）", cur.display())
                        } else {
                            cur.to_string_lossy().to_string()
                        }),
                        expected_target: Some(target.to_string_lossy().to_string()),
                    });
                } else {
                    diff.push(DiffItem {
                        kind: "external".into(),
                        skill_key: key.clone(),
                        link_path: link_path.to_string_lossy().to_string(),
                        current_target: Some("来源不在当前技能库，保留".into()),
                        expected_target: Some(target.to_string_lossy().to_string()),
                    });
                }
            }
            Some((_, k, None)) if k == "link" => {
                diff.push(DiffItem {
                    kind: "to_create".into(),
                    skill_key: key.clone(),
                    link_path: link_path.to_string_lossy().to_string(),
                    current_target: None,
                    expected_target: Some(target.to_string_lossy().to_string()),
                });
            }
            Some((_, k, _)) if k == "external" => {
                diff.push(DiffItem {
                    kind: "external".into(),
                    skill_key: key.clone(),
                    link_path: link_path.to_string_lossy().to_string(),
                    current_target: Some("外部目录，占用同名".into()),
                    expected_target: Some(target.to_string_lossy().to_string()),
                });
            }
            _ => {
                diff.push(DiffItem {
                    kind: "to_create".into(),
                    skill_key: key.clone(),
                    link_path: link_path.to_string_lossy().to_string(),
                    current_target: None,
                    expected_target: Some(target.to_string_lossy().to_string()),
                });
            }
        }
    }

    // 3. 实际存在但不在期望中的（本工具管理的链接/副本 → 移除；外部目录 → 跳过）
    for (name, kind, tgt) in &links.entries {
        if expected.iter().any(|(k, _)| k.rsplit('/').next().unwrap_or(k) == name) {
            continue;
        }
        if kind == "link" || kind == "copy" {
            if let Some(t) = tgt {
                if within_root(skills_root, t) {
                    diff.push(DiffItem {
                        kind: "to_remove".into(),
                        skill_key: name.clone(),
                        link_path: skills_dir.join(name).to_string_lossy().to_string(),
                        current_target: Some(t.to_string_lossy().to_string()),
                        expected_target: None,
                    });
                } else {
                    diff.push(DiffItem {
                        kind: "external".into(),
                        skill_key: name.clone(),
                        link_path: skills_dir.join(name).to_string_lossy().to_string(),
                        current_target: Some("指向技能库外，保留".into()),
                        expected_target: None,
                    });
                }
            } else {
                diff.push(DiffItem {
                    kind: "external".into(),
                    skill_key: name.clone(),
                    link_path: skills_dir.join(name).to_string_lossy().to_string(),
                    current_target: Some("无法解析目标，保留".into()),
                    expected_target: None,
                });
            }
        } else {
            diff.push(DiffItem {
                kind: "external".into(),
                skill_key: name.clone(),
                link_path: skills_dir.join(name).to_string_lossy().to_string(),
                current_target: Some("外部目录，不动".into()),
                expected_target: None,
            });
        }
    }

    diff
}

/// 执行部署（dry_run 时只计算并标记，不实际改动）
pub fn deploy(agent: &AgentDef, cfg: &AppConfig, dry_run: bool) -> DeployResult {
    let diff = compute_diff(agent, cfg);
    let mode = effective_deploy_mode(cfg, &agent.id);
    let mut actions = Vec::new();
    let mut errs = 0usize;

    for item in &diff {
        match item.kind.as_str() {
            "expand_parent_link" => {
                let link = Path::new(&item.link_path);
                let target = item.current_target.clone().unwrap_or_default();
                if dry_run {
                    actions.push(DeployAction {
                        kind: "remove_parent_link".into(),
                        skill_key: "_parent".into(),
                        link_path: item.link_path.clone(),
                        target: target.clone(),
                        ok: true,
                        message: "将整目录链接迁移为逐技能部署（干跑）".into(),
                    });
                } else {
                    match remove_junction(link) {
                        Ok(()) => {
                            let _ = fs::create_dir_all(link);
                            actions.push(DeployAction {
                                kind: "remove_parent_link".into(),
                                skill_key: "_parent".into(),
                                link_path: item.link_path.clone(),
                                target: target.clone(),
                                ok: true,
                                message: "整目录链接已迁移为真实目录".into(),
                            });
                        }
                        Err(e) => {
                            errs += 1;
                            actions.push(DeployAction {
                                kind: "remove_parent_link".into(),
                                skill_key: "_parent".into(),
                                link_path: item.link_path.clone(),
                                target,
                                ok: false,
                                message: e,
                            });
                        }
                    }
                }
            }
            "to_create" | "to_replace" => {
                let link = Path::new(&item.link_path);
                let target = item.expected_target.clone().unwrap_or_default();
                let action_kind = if mode == "copy" { "copy_skill" } else { "create_link" };
                if item.kind == "to_replace" && !dry_run {
                    let cleanup = if is_junction(link) {
                        remove_junction(link)
                    } else if read_copy_marker(link).is_some() {
                        remove_managed_copy(link, None, Some(&cfg.skills_root))
                    } else {
                        Ok(())
                    };
                    if let Err(e) = cleanup {
                        errs += 1;
                        actions.push(DeployAction {
                            kind: action_kind.into(),
                            skill_key: item.skill_key.clone(),
                            link_path: item.link_path.clone(),
                            target,
                            ok: false,
                            message: e,
                        });
                        continue;
                    }
                }
                if dry_run {
                    actions.push(DeployAction {
                        kind: action_kind.into(),
                        skill_key: item.skill_key.clone(),
                        link_path: item.link_path.clone(),
                        target,
                        ok: true,
                        message: if mode == "copy" {
                            "将直接复制技能目录（干跑）".into()
                        } else {
                            "将创建链接（干跑）".into()
                        },
                    });
                } else {
                    let op = if mode == "copy" {
                        copy_skill_dir(link, Path::new(&target), &item.skill_key)
                    } else {
                        create_junction(link, Path::new(&target))
                    };
                    match op {
                        Ok(()) => actions.push(DeployAction {
                            kind: action_kind.into(),
                            skill_key: item.skill_key.clone(),
                            link_path: item.link_path.clone(),
                            target,
                            ok: true,
                            message: if mode == "copy" {
                                "技能已复制".into()
                            } else {
                                "链接已创建".into()
                            },
                        }),
                        Err(e) => {
                            errs += 1;
                            actions.push(DeployAction {
                                kind: action_kind.into(),
                                skill_key: item.skill_key.clone(),
                                link_path: item.link_path.clone(),
                                target,
                                ok: false,
                                message: e,
                            });
                        }
                    }
                }
            }
            "to_remove" => {
                let link = Path::new(&item.link_path);
                let is_copy = !is_junction(link) && read_copy_marker(link).is_some();
                let action_kind = if is_copy { "remove_copy" } else { "remove_link" };
                if dry_run {
                    actions.push(DeployAction {
                        kind: action_kind.into(),
                        skill_key: item.skill_key.clone(),
                        link_path: item.link_path.clone(),
                        target: item.current_target.clone().unwrap_or_default(),
                        ok: true,
                        message: if is_copy {
                            "将移除复制副本（干跑）".into()
                        } else {
                            "将移除链接（干跑）".into()
                        },
                    });
                } else {
                    let op = if is_copy {
                        remove_managed_copy(link, None, Some(&cfg.skills_root))
                    } else {
                        remove_junction(link)
                    };
                    match op {
                        Ok(()) => actions.push(DeployAction {
                            kind: action_kind.into(),
                            skill_key: item.skill_key.clone(),
                            link_path: item.link_path.clone(),
                            target: item.current_target.clone().unwrap_or_default(),
                            ok: true,
                            message: if is_copy {
                                "复制副本已移除".into()
                            } else {
                                "链接已移除".into()
                            },
                        }),
                        Err(e) => {
                            errs += 1;
                            actions.push(DeployAction {
                                kind: action_kind.into(),
                                skill_key: item.skill_key.clone(),
                                link_path: item.link_path.clone(),
                                target: item.current_target.clone().unwrap_or_default(),
                                ok: false,
                                message: e,
                            });
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let created = actions
        .iter()
        .filter(|a| matches!(a.kind.as_str(), "create_link" | "copy_skill") && a.ok)
        .count();
    let removed = actions
        .iter()
        .filter(|a| matches!(a.kind.as_str(), "remove_link" | "remove_copy") && a.ok)
        .count();
    let noun = if mode == "copy" { "副本" } else { "链接" };
    let summary = if dry_run {
        format!("干跑完成：将部署 {} 个{}，移除 {} 项", created, noun, removed)
    } else if errs == 0 {
        format!("部署完成：已部署 {} 个{}，移除 {} 项", created, noun, removed)
    } else {
        format!("部署完成（{errs} 个失败）：已部署 {created} 个，移除 {removed} 项")
    };

    DeployResult { ok: errs == 0, actions, summary }
}

/// 将 Agent 目录下属于当前技能库且形态与 `target_mode` 不同的受管技能转换（软连接 ↔ 直接复制）。
/// `only_skill_key` 为 `Some` 时仅转换该指定技能；为 `None` 时转换全部不同形态的受管技能。
/// 每个技能先移除旧形态再落盘新形态，失败时自动恢复原形态。
pub fn convert_deploy_mode(
    agent: &AgentDef,
    cfg: &AppConfig,
    target_mode: &str,
    only_skill_key: Option<&str>,
) -> DeployResult {
    let skills_dir = Path::new(&agent.skills_dir);
    let links = scan_agent_links(skills_dir);
    let skills = crate::commands::scan::scan_skills(&cfg.skills_root);
    let mut actions = Vec::new();
    let mut converted = 0usize;
    let mut errs = 0usize;

    for (name, kind, tgt) in &links.entries {
        let Some(target) = tgt.as_ref() else { continue };
        if !within_root(&cfg.skills_root, target) {
            continue;
        }
        let link = skills_dir.join(name);
        let link_str = link.to_string_lossy().into_owned();
        let target_str = target.to_string_lossy().into_owned();
        let skill_key = find_key_by_path(&skills, target).unwrap_or_else(|| name.clone());
        if let Some(only) = only_skill_key {
            if skill_key != only && name != only {
                continue;
            }
        }

        if target_mode == "copy" && kind == "link" {
            if !target.is_dir() {
                errs += 1;
                actions.push(DeployAction {
                    kind: "copy_skill".into(),
                    skill_key,
                    link_path: link_str,
                    target: target_str,
                    ok: false,
                    message: "源技能目录不存在，无法转为直接复制".into(),
                });
                continue;
            }
            if let Err(e) = remove_junction(&link) {
                errs += 1;
                actions.push(DeployAction {
                    kind: "remove_link".into(),
                    skill_key,
                    link_path: link_str,
                    target: target_str,
                    ok: false,
                    message: e,
                });
                continue;
            }
            match copy_skill_dir(&link, target, &skill_key) {
                Ok(()) => {
                    converted += 1;
                    actions.push(DeployAction {
                        kind: "remove_link".into(),
                        skill_key: skill_key.clone(),
                        link_path: link_str.clone(),
                        target: target_str.clone(),
                        ok: true,
                        message: "转换：已移除原软连接".into(),
                    });
                    actions.push(DeployAction {
                        kind: "copy_skill".into(),
                        skill_key,
                        link_path: link_str,
                        target: target_str,
                        ok: true,
                        message: "转换：已转为直接复制副本".into(),
                    });
                }
                Err(e) => {
                    // 复制失败立即恢复原软连接，保证技能不丢失
                    let _ = create_junction(&link, target);
                    errs += 1;
                    actions.push(DeployAction {
                        kind: "copy_skill".into(),
                        skill_key,
                        link_path: link_str,
                        target: target_str,
                        ok: false,
                        message: format!("转为直接复制失败（已恢复原软连接）：{e}"),
                    });
                }
            }
        } else if target_mode == "junction" && kind == "copy" {
            if !target.is_dir() {
                errs += 1;
                actions.push(DeployAction {
                    kind: "create_link".into(),
                    skill_key,
                    link_path: link_str,
                    target: target_str,
                    ok: false,
                    message: "源技能目录不存在，无法转为软连接".into(),
                });
                continue;
            }
            if let Err(e) = remove_managed_copy(&link, Some(target), Some(&cfg.skills_root)) {
                errs += 1;
                actions.push(DeployAction {
                    kind: "remove_copy".into(),
                    skill_key,
                    link_path: link_str,
                    target: target_str,
                    ok: false,
                    message: e,
                });
                continue;
            }
            match create_junction(&link, target) {
                Ok(()) => {
                    converted += 1;
                    actions.push(DeployAction {
                        kind: "remove_copy".into(),
                        skill_key: skill_key.clone(),
                        link_path: link_str.clone(),
                        target: target_str.clone(),
                        ok: true,
                        message: "转换：已移除原复制副本".into(),
                    });
                    actions.push(DeployAction {
                        kind: "create_link".into(),
                        skill_key,
                        link_path: link_str,
                        target: target_str,
                        ok: true,
                        message: "转换：已转为软连接".into(),
                    });
                }
                Err(e) => {
                    let _ = copy_skill_dir(&link, target, &skill_key);
                    errs += 1;
                    actions.push(DeployAction {
                        kind: "create_link".into(),
                        skill_key,
                        link_path: link_str,
                        target: target_str,
                        ok: false,
                        message: format!("转为软连接失败（已恢复原副本）：{e}"),
                    });
                }
            }
        }
    }

    let label = if target_mode == "copy" { "直接复制" } else { "软连接" };
    let summary = if converted == 0 && errs == 0 {
        format!("当前已全部为{label}，无需转换")
    } else if errs == 0 {
        format!("转换完成：已将 {converted} 个技能转为{label}")
    } else {
        format!("转换完成（{errs} 个失败）：已转换 {converted} 个技能为{label}")
    };
    DeployResult {
        ok: errs == 0,
        actions,
        summary,
    }
}

/// 计算 Agent 状态（总览用）
pub fn agent_status(agent: &AgentDef, cfg: &AppConfig) -> AgentStatus {
    let skills_dir = Path::new(&agent.skills_dir);
    let dir_ok = skills_dir.is_dir();
    let mode = effective_deploy_mode(cfg, &agent.id);
    let enabled_count = cfg
        .agent_configs
        .get(&agent.id)
        .map(|c| c.enabled_skills.len())
        .unwrap_or(0);
    let links = scan_agent_links(skills_dir);
    let link_count = links
        .entries
        .iter()
        .filter(|(_, k, t)| {
            k == "link"
                && t.as_ref()
                    .map(|tt| within_root(&cfg.skills_root, tt))
                    .unwrap_or(false)
        })
        .count();
    let copy_count = links
        .entries
        .iter()
        .filter(|(_, k, t)| {
            k == "copy"
                && t.as_ref()
                    .map(|tt| within_root(&cfg.skills_root, tt))
                    .unwrap_or(false)
        })
        .count();
    let linked_count = link_count + copy_count;
    let external_count = links
        .entries
        .iter()
        .filter(|(_, k, _)| k == "external")
        .count();
    // skills 本身是整目录链接时：
    // - 指向技能库内 → 旧 _common 模式，待迁移
    // - 指向技能库外（用户自行把目录重定向到其他盘）→ 本工具不触碰，也不算漂移
    let parent_internal = links
        .parent_link
        .as_ref()
        .map(|pt| within_root(&cfg.skills_root, pt))
        .unwrap_or(false);
    // 整目录链接下可见的技能子目录数
    let parent_visible = match &links.parent_link {
        Some(pt) if parent_internal => {
            if let Ok(rd) = fs::read_dir(pt) {
                rd.flatten()
                    .filter(|e| e.path().join("SKILL.md").is_file())
                    .count()
            } else {
                0
            }
        }
        _ => 0,
    };
    let diff = compute_diff_with_links(agent, cfg, &links);
    let has_action = diff.iter().any(|d| matches!(d.kind.as_str(), "to_create" | "to_remove" | "to_replace" | "expand_parent_link"));
    let drift = has_action || parent_internal;
    let message = if !dir_ok {
        "目录不存在".into()
    } else if parent_internal {
        if parent_visible > 0 {
            format!("整目录链接模式（{} 个技能经父链接可见，待迁移）", parent_visible)
        } else {
            "整目录链接模式（待迁移）".into()
        }
    } else if let Some(pt) = &links.parent_link {
        format!("目录已重定向（skills → {}），本工具不触碰", pt.display())
    } else if drift {
        "与配置不一致，待部署".into()
    } else if link_count > 0 && copy_count > 0 {
        format!("已就绪（{} 链接 · {} 复制）", link_count, copy_count)
    } else if copy_count > 0 {
        format!("已就绪（{} 个复制技能）", copy_count)
    } else {
        format!("已就绪（{} 个技能链接）", link_count)
    };
    let (assigned_skills, assigned_modes) = assigned_skills_with_modes(agent, &cfg.skills_root);
    AgentStatus {
        agent: agent.clone(),
        dir_ok,
        is_parent_link: parent_internal,
        enabled_count,
        linked_count,
        parent_visible,
        external_count,
        drift,
        message,
        assigned_skills,
        assigned_modes,
        deploy_mode: mode.into(),
        link_count,
        copy_count,
    }
}

/// 把 Agent 当前实际可见的技能（整目录链接内 + 独立链接/托管副本，指向技能库内的）
/// 解析为技能 key 列表，用于"导入现有链接为配置"
pub fn import_existing(agent: &AgentDef, cfg: &AppConfig) -> Vec<String> {
    let skills = crate::commands::scan::scan_skills(&cfg.skills_root);
    let mut keys: Vec<String> = Vec::new();
    let links = scan_agent_links(Path::new(&agent.skills_dir));

    // 1. 整目录链接（父链接）下可见的技能子目录
    if let Some(pt) = &links.parent_link {
        if within_root(&cfg.skills_root, pt) {
            if let Ok(rd) = fs::read_dir(pt) {
                for e in rd.flatten() {
                    let p = e.path();
                    if p.join("SKILL.md").is_file() {
                        if let Some(k) = find_key_by_path(&skills, &p) {
                            keys.push(k);
                        }
                    }
                }
            }
        }
    }
    // 2. 独立链接 / 托管副本
    for (_, kind, tgt) in &links.entries {
        if kind == "link" || kind == "copy" {
            if let Some(t) = tgt {
                if within_root(&cfg.skills_root, t) {
                    if let Some(k) = find_key_by_path(&skills, t) {
                        keys.push(k);
                    }
                }
            }
        }
    }
    keys.sort();
    keys.dedup();
    keys
}

/// 在技能库扫描结果中按路径精确匹配技能 key
pub(crate) fn find_key_by_path(skills: &[SkillInfo], p: &Path) -> Option<String> {
    skills
        .iter()
        .find(|s| same_target(Path::new(&s.path), p))
        .map(|s| s.key.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_boundary_uses_native_path_components() {
        let root = std::env::temp_dir().join("ash-boundary");
        assert!(within_root(&root.to_string_lossy(), &root.join("category/skill")));
        assert!(!within_root(&root.to_string_lossy(), &root.with_file_name("ash-boundary-other").join("skill")));
        #[cfg(unix)]
        {
            assert_ne!(normalize(&root.join("Skill")), normalize(&root.join("skill")));
            assert_ne!(normalize(&root.join("category\\skill")), normalize(&root.join("category/skill")));
        }
    }

    #[cfg(unix)]
    #[test]
    fn unix_symlink_roundtrip_preserves_target_and_case() {
        let root = crate::commands::test_scratch("unix_link");
        let target = root.join("Source");
        let link = root.join("agent/skill");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("SKILL.md"), "name: fixture").unwrap();
        create_junction(&link, &target).unwrap();
        assert!(is_junction(&link));
        assert!(same_target(&link, &target));
        assert!(!same_target(&root.join("Source"), &root.join("source")) || cfg!(target_os = "macos"));
        remove_junction(&link).unwrap();
        assert!(fs::symlink_metadata(&link).is_err());
        assert!(target.join("SKILL.md").is_file());
        fs::remove_dir_all(root).unwrap();
    }
    use crate::models::{AgentDef, AppConfig};
    use std::collections::HashMap;

    fn write_skill(root: &std::path::Path, cat: &str, name: &str) {
        let p = root.join(cat).join(name);
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(
            p.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: 测试\n---\n正文"),
        )
        .unwrap();
    }

    #[test]
    fn junction_create_and_remove() {
        let tmp = crate::commands::test_scratch("test_junction");
        std::fs::create_dir_all(tmp.join("target")).unwrap();
        let link = tmp.join("link");
        create_junction(&link, &tmp.join("target")).unwrap();
        assert!(is_junction(&link), "应为 junction");
        assert!(same_target(&junction_target(&link).unwrap(), &tmp.join("target")));
        remove_junction(&link).unwrap();
        assert!(!link.exists(), "链接应已删除");
        assert!(tmp.join("target").is_dir(), "目标目录应保留");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn diff_parent_link_expansion() {
        let tmp = crate::commands::test_scratch("test_diff");
        let root = tmp.join("lib");
        std::fs::create_dir_all(&root).unwrap();
        write_skill(&root, "common", "alpha");
        write_skill(&root, "common", "beta");
        write_skill(&root, "开发", "code");

        let agent_dir = tmp.join("agent_skills");
        create_junction(&agent_dir, &root.join("common")).unwrap();

        let cfg = AppConfig {
            skill_link_backups: Vec::new(),
            skills_root: root.to_string_lossy().to_string(),
            agents: Vec::new(),
            agent_configs: HashMap::from([(
                "test".into(),
                crate::models::AgentConfig {
                    enabled_skills: vec!["开发/code".into()],
                },
            )]),
            market_sources: Vec::new(),
            skill_meta: std::collections::HashMap::new(),
            token_budget: 8000,
            agent_preferences: HashMap::new(),
            builtin_sources: Vec::new(),
            default_deploy_mode: "junction".into(),
            projects: Vec::new(),
            tray_enabled: true,
        };
        let agent = AgentDef {
            id: "test".into(),
            name: "Test".into(),
            skills_dir: agent_dir.to_string_lossy().to_string(),
            builtin: true,
        };

        let diff = compute_diff(&agent, &cfg);
        assert!(
            diff.iter().any(|d| d.kind == "expand_parent_link"),
            "应识别整目录链接迁移"
        );
        assert!(
            diff.iter().any(|d| d.kind == "to_create" && d.skill_key == "开发/code"),
            "应创建 开发/code 链接"
        );
        // 整目录链接模式下 _common 子技能经父链接暴露，展开父链接后随之消失，无需逐个移除

        // 执行部署并验证
        let result = deploy(&agent, &cfg, false);
        assert!(result.ok, "部署应成功: {}", result.summary);
        assert!(is_junction(&agent_dir.join("code")), "code 链接应已创建");
        assert!(!is_junction(&agent_dir), "整目录链接应已移除");
        assert!(agent_dir.is_dir(), "skills 目录应为真实目录");
        assert!(!agent_dir.join("alpha").exists(), "父链接移除后 alpha 不再可见");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn import_existing_from_parent_link() {
        let tmp = crate::commands::test_scratch("test_import");
        let root = tmp.join("lib");
        std::fs::create_dir_all(&root).unwrap();
        write_skill(&root, "common", "alpha");
        write_skill(&root, "common", "beta");
        write_skill(&root, "开发", "code");

        let agent_dir = tmp.join("agent_skills");
        create_junction(&agent_dir, &root.join("common")).unwrap();

        let cfg = AppConfig {
            skill_link_backups: Vec::new(),
            skills_root: root.to_string_lossy().to_string(),
            agents: Vec::new(),
            agent_configs: HashMap::new(),
            market_sources: Vec::new(),
            skill_meta: std::collections::HashMap::new(),
            token_budget: 8000,
            agent_preferences: HashMap::new(),
            builtin_sources: Vec::new(),
            default_deploy_mode: "junction".into(),
            projects: Vec::new(),
            tray_enabled: true,
        };
        let agent = AgentDef {
            id: "test".into(),
            name: "Test".into(),
            skills_dir: agent_dir.to_string_lossy().to_string(),
            builtin: true,
        };
        let keys = import_existing(&agent, &cfg);
        assert!(keys.contains(&"common/alpha".to_string()), "应导入 common/alpha: {keys:?}");
        assert!(keys.contains(&"common/beta".to_string()), "应导入 common/beta: {keys:?}");
        assert!(!keys.contains(&"开发/code".to_string()), "独立链接未部署时不应导入 开发/code: {keys:?}");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn import_existing_from_individual_links() {
        let tmp = crate::commands::test_scratch("test_import2");
        let root = tmp.join("lib");
        std::fs::create_dir_all(&root).unwrap();
        write_skill(&root, "开发", "code");

        let agent_dir = tmp.join("agent_skills");
        std::fs::create_dir_all(&agent_dir).unwrap();
        create_junction(&agent_dir.join("code"), &root.join("开发").join("code")).unwrap();

        let cfg = AppConfig {
            skill_link_backups: Vec::new(),
            skills_root: root.to_string_lossy().to_string(),
            agents: Vec::new(),
            agent_configs: HashMap::new(),
            market_sources: Vec::new(),
            skill_meta: std::collections::HashMap::new(),
            token_budget: 8000,
            agent_preferences: HashMap::new(),
            builtin_sources: Vec::new(),
            default_deploy_mode: "junction".into(),
            projects: Vec::new(),
            tray_enabled: true,
        };
        let agent = AgentDef {
            id: "test".into(),
            name: "Test".into(),
            skills_dir: agent_dir.to_string_lossy().to_string(),
            builtin: true,
        };
        let keys = import_existing(&agent, &cfg);
        assert_eq!(keys, vec!["开发/code".to_string()], "应导入独立链接对应的技能 key");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn copy_mode_deploy_sync_switch_and_convert() {
        let tmp = crate::commands::test_scratch("test_copy_mode");
        let root = tmp.join("lib");
        std::fs::create_dir_all(&root).unwrap();
        write_skill(&root, "开发", "code");
        let agent_dir = tmp.join("agent_skills");
        std::fs::create_dir_all(&agent_dir).unwrap();
        let agent = AgentDef {
            id: "antigravity".into(),
            name: "Google Antigravity".into(),
            skills_dir: agent_dir.to_string_lossy().to_string(),
            builtin: true,
        };
        let mut cfg = AppConfig {
            skills_root: root.to_string_lossy().to_string(),
            agents: vec![agent.clone()],
            agent_configs: HashMap::from([(
                "antigravity".into(),
                crate::models::AgentConfig {
                    enabled_skills: vec!["开发/code".into()],
                },
            )]),
            agent_preferences: HashMap::from([(
                "antigravity".into(),
                AgentPreference {
                    enabled: true,
                    executable_path: String::new(),
                    manual_confirmed: false,
                    deploy_mode: "copy".into(),
                },
            )]),
            ..AppConfig::default()
        };

        // 1) 直接复制部署
        let result = deploy(&agent, &cfg, false);
        assert!(result.ok, "复制部署应成功: {}", result.summary);
        let deployed = agent_dir.join("code");
        assert!(deployed.is_dir() && !is_junction(&deployed), "应为实体复制目录而非 junction");
        assert!(deployed.join("SKILL.md").is_file());
        assert!(read_copy_marker(&deployed).is_some(), "应写入托管标记");
        assert_eq!(assigned_skills(&agent, &cfg.skills_root), vec!["开发/code"]);
        assert!(!agent_status(&agent, &cfg).drift, "刚部署完不应漂移");

        // 2) 源文件修改后应检测漂移并重新复制同步
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(root.join("开发/code/SKILL.md"), "---\nname: code\ndescription: v2\n---\n新版").unwrap();
        let diff = compute_diff(&agent, &cfg);
        assert!(diff.iter().any(|d| d.kind == "to_replace" && d.skill_key == "开发/code"), "源文件变更后应触发更新副本");
        assert!(deploy(&agent, &cfg, false).ok);
        assert!(std::fs::read_to_string(deployed.join("SKILL.md")).unwrap().contains("新版"));

        // 2b) 深层文件（scripts/package/internal/run.py）就地修改也必须触发重新复制；
        //     旧的浅指纹只看两层，会漏掉这类改动。
        std::thread::sleep(std::time::Duration::from_millis(20));
        let deep = root.join("开发/code/scripts/package/internal");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("run.py"), "print('v1')\n").unwrap();
        assert!(deploy(&agent, &cfg, false).ok);
        assert!(deployed.join("scripts/package/internal/run.py").is_file(), "深层文件应被复制");
        assert!(!agent_status(&agent, &cfg).drift, "刚同步完不应漂移");
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(deep.join("run.py"), "print('v2 deep change')\n").unwrap();
        let deep_diff = compute_diff(&agent, &cfg);
        assert!(
            deep_diff.iter().any(|d| d.kind == "to_replace" && d.skill_key == "开发/code"),
            "深层文件变更应触发更新副本: {deep_diff:?}"
        );
        assert!(deploy(&agent, &cfg, false).ok);
        assert!(std::fs::read_to_string(deployed.join("scripts/package/internal/run.py"))
            .unwrap()
            .contains("v2 deep change"));

        // 3) 切换回软连接模式：已复制好的技能仍视为已同步（不报漂移异常），
        //    且新增技能按软连接落地，与已有复制技能共存就绪。
        write_skill(&root, "开发", "alpha");
        cfg.agent_preferences.get_mut("antigravity").unwrap().deploy_mode = "junction".into();
        let switch_diff = compute_diff(&agent, &cfg);
        assert!(switch_diff.iter().all(|d| d.kind == "keep"), "切换部署方式不应把已部署技能判为漂移: {switch_diff:?}");
        let st_after_switch = agent_status(&agent, &cfg);
        assert!(!st_after_switch.drift, "切换部署方式后整体应保持已就绪");
        assert_eq!(st_after_switch.copy_count, 1);
        assert_eq!(st_after_switch.link_count, 0);

        cfg.agent_configs.get_mut("antigravity").unwrap().enabled_skills.push("开发/alpha".into());
        assert!(deploy(&agent, &cfg, false).ok);
        let alpha_path = agent_dir.join("alpha");
        assert!(is_junction(&alpha_path), "新启用技能应按当前软连接模式部署");
        assert!(!is_junction(&deployed) && read_copy_marker(&deployed).is_some(), "已有复制副本保持不动");
        let mixed_st = agent_status(&agent, &cfg);
        assert!(!mixed_st.drift, "链接与复制混用时整体仍应已就绪");
        assert_eq!(mixed_st.link_count, 1);
        assert_eq!(mixed_st.copy_count, 1);
        assert_eq!(mixed_st.assigned_modes.get("开发/code").map(String::as_str), Some("copy"));
        assert_eq!(mixed_st.assigned_modes.get("开发/alpha").map(String::as_str), Some("junction"));

        // 4) 显式按需转换为直接复制（单技能指定），只动目标技能，源文件保持完整
        let conv = convert_deploy_mode(&agent, &cfg, "copy", Some("开发/alpha"));
        assert!(conv.ok, "显式转换为直接复制应成功: {}", conv.summary);
        assert!(!is_junction(&alpha_path) && read_copy_marker(&alpha_path).is_some(), "alpha 应已转为复制副本");
        assert!(!is_junction(&deployed) && read_copy_marker(&deployed).is_some(), "未指定的 code 应保持复制副本");
        assert!(root.join("开发/code/SKILL.md").is_file(), "技能库源文件不受影响");

        // 5) 未带标记的外部实体目录拒绝删除
        let ext = agent_dir.join("external_demo");
        std::fs::create_dir_all(&ext).unwrap();
        std::fs::write(ext.join("custom.txt"), "keep").unwrap();
        assert!(remove_managed_copy(&ext, None, Some(&cfg.skills_root)).is_err());
        assert!(ext.join("custom.txt").is_file());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn effective_mode_follows_global_default_then_agent_override() {
        let mut cfg = AppConfig::default();
        for id in ["claude", "codex", "gemini"] {
            cfg.agents.push(AgentDef {
                id: id.into(),
                name: id.into(),
                skills_dir: format!("C:/tmp/{id}"),
                builtin: true,
            });
        }
        assert_eq!(effective_deploy_mode(&cfg, "claude"), "junction", "未设置时跟随全局软连接");
        cfg.default_deploy_mode = "copy".into();
        assert_eq!(effective_deploy_mode(&cfg, "claude"), "copy", "切换全局默认后立即生效");
        cfg.agent_preferences.entry("codex".into()).or_default().deploy_mode = "junction".into();
        assert_eq!(effective_deploy_mode(&cfg, "codex"), "junction", "Agent 单独设置优先于全局默认");
        cfg.default_deploy_mode = "junction".into();
        cfg.agent_preferences.entry("gemini".into()).or_default().deploy_mode = "copy".into();
        assert_eq!(effective_deploy_mode(&cfg, "gemini"), "copy", "单独复制不受全局软连接影响");
        assert_eq!(effective_deploy_mode(&cfg, "claude"), "junction");
        assert_eq!(crate::commands::agent_policy::clear_deploy_mode_overrides(&mut cfg), 2);
        assert_eq!(effective_deploy_mode(&cfg, "gemini"), "junction", "清除覆盖后重新跟随全局默认");
        assert_eq!(crate::commands::agent_policy::clear_deploy_mode_overrides(&mut cfg), 0);
    }
}
