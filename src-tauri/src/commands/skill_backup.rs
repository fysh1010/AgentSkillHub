//! Encrypted skill snapshots. Storage providers never receive the passphrase.
use super::{hidden_command, scan, skill_sync, AppState};
use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashSet},
    fs::{self, OpenOptions},
    io::{BufReader, BufWriter, Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{Manager, State};
use url::Url;
use zeroize::{Zeroize, Zeroizing};

const MAGIC: &[u8] = b"ASHBACKUP\x01";
const STREAM_MAGIC: &[u8] = b"ASHBACKUP\x02";
const PREFIX: &str = "agentskillhub-";
const EXT: &str = ".ashbackup";
const MAX_FILES: usize = 12_000;
const MAX_SOURCE: usize = 48 * 1024 * 1024;
const MAX_ARCHIVE: usize = 72 * 1024 * 1024;
const MAX_LIST: usize = 2 * 1024 * 1024;
// V2 encrypts bounded chunks rather than retaining JSON/base64 copies of the
// entire library. V1's smaller limits remain pinned for existing snapshots.
const CHUNK_SIZE: usize = 1024 * 1024;
const MAX_STREAM_SOURCE: u64 = 2 * 1024 * 1024 * 1024;
const MAX_STREAM_ARCHIVE: u64 = MAX_STREAM_SOURCE + 16 * 1024 * 1024;

#[derive(Clone, Deserialize, Serialize, Default)]
pub struct Target {
    pub location: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub webdav: bool,
}

#[derive(Deserialize, Serialize)]
struct Entry {
    path: String,
    data: String,
}
impl Drop for Entry {
    fn drop(&mut self) {
        self.data.zeroize();
    }
}

#[derive(Serialize)]
pub struct BackupItem {
    name: String,
    created: u64,
}

#[derive(Serialize)]
pub struct BackupResult {
    name: String,
    path: String,
    files: usize,
}

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| "系统随机数不可用")?;
    Ok(bytes)
}

fn backup_name() -> Result<String, String> {
    let nonce: String = random::<12>()?.iter().map(|b| format!("{b:02x}")).collect();
    Ok(format!("{PREFIX}{}-{nonce}{EXT}", super::now_ts()))
}

fn item(name: &str) -> Option<BackupItem> {
    let (created, nonce) = name
        .strip_prefix(PREFIX)?
        .strip_suffix(EXT)?
        .split_once('-')?;
    if created.len() != 10
        || !created.bytes().all(|b| b.is_ascii_digit())
        || nonce.len() != 24
        || !nonce.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    Some(BackupItem {
        name: name.into(),
        created: created.parse().ok()?,
    })
}

fn cipher(passphrase: &str, salt: &[u8]) -> Result<Aes256Gcm, String> {
    if passphrase.chars().count() < 12 || passphrase.len() > 1024 {
        return Err("备份口令至少需要 12 个字符，最多 1024 字节".into());
    }
    // Both formats pin the KDF settings so snapshots remain readable across upgrades.
    let params = argon2::Params::new(19_456, 2, 1, Some(32)).map_err(|e| e.to_string())?;
    let kdf = argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; 32]);
    kdf.hash_password_into(passphrase.as_bytes(), salt, key.as_mut())
        .map_err(|_| "无法生成备份加密密钥")?;
    Aes256Gcm::new_from_slice(key.as_ref()).map_err(|_| "无法初始化备份加密".into())
}

#[cfg(test)]
fn seal(entries: &[Entry], passphrase: &str) -> Result<Vec<u8>, String> {
    let salt = random::<16>()?;
    let nonce = random::<12>()?;
    let plain = Zeroizing::new(serde_json::to_vec(entries).map_err(|e| e.to_string())?);
    let mut output = MAGIC.to_vec();
    output.extend(salt);
    output.extend(nonce);
    let encrypted = cipher(passphrase, &salt)?
        .encrypt(Nonce::from_slice(&nonce), plain.as_slice())
        .map_err(|_| "备份加密失败")?;
    output.extend(encrypted);
    if output.len() > MAX_ARCHIVE {
        return Err("加密快照超过 72 MiB".into());
    }
    Ok(output)
}

fn unseal(bytes: &[u8], passphrase: &str) -> Result<Vec<Entry>, String> {
    let body = bytes
        .strip_prefix(MAGIC)
        .filter(|data| data.len() >= 44 && bytes.len() <= MAX_ARCHIVE)
        .ok_or("不是有效的 AgentSkillHub 加密快照")?;
    let plain = Zeroizing::new(
        cipher(passphrase, &body[..16])?
            .decrypt(Nonce::from_slice(&body[16..28]), &body[28..])
            .map_err(|_| "口令不正确，或快照已损坏")?,
    );
    serde_json::from_slice(&plain).map_err(|_| "快照内容格式无效".into())
}

fn checked_part(part: &str) -> bool {
    let upper = part
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    !part.is_empty()
        && !part.ends_with([' ', '.'])
        && !skill_sync::blocked_part(part)
        && !part
            .chars()
            .any(|c| c.is_control() || r#"\:<>"/|?*"#.contains(c))
        && !matches!(
            upper.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        && !["COM", "LPT"].iter().any(|p| {
            upper.strip_prefix(p).is_some_and(|n| {
                matches!(
                    n,
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
}

fn validate_entries(entries: &[Entry]) -> Result<(), String> {
    if entries.is_empty() || entries.len() > MAX_FILES {
        return Err("快照文件数量无效".into());
    }
    let mut files = HashSet::new();
    let mut roots = BTreeSet::new();
    for entry in entries {
        if entry.path.len() > 1024
            || !entry.path.split('/').all(checked_part)
            || !files.insert(entry.path.to_lowercase())
        {
            return Err(format!("快照包含无效或重复路径：{}", entry.path));
        }
        if let Some(root) = entry.path.strip_suffix("/SKILL.md") {
            roots.insert(root);
        }
    }
    for entry in entries {
        let mut prefixes = entry.path.match_indices('/').map(|(i, _)| &entry.path[..i]);
        if prefixes
            .clone()
            .any(|prefix| files.contains(&prefix.to_lowercase()))
            || !prefixes.any(|prefix| roots.contains(prefix))
        {
            return Err(format!("文件不在有效技能目录内：{}", entry.path));
        }
    }
    Ok(())
}

fn collect_paths(root: &Path) -> Result<(PathBuf, Vec<String>), String> {
    let root = root
        .canonicalize()
        .map_err(|_| "请先设置有效的技能库目录")?;
    let mut paths = Vec::new();
    let mut result = Ok(());
    // Only enumerate paths here: scan_skills also loads full SKILL.md contents,
    // descriptions and icons, which would defeat the streaming memory bound.
    scan::visit_skills(&root.to_string_lossy(), |path, _, _, key| {
        if result.is_err() || !key.split('/').all(checked_part) { return; }
        result = (|| {
            // Check every wrapper before reading the skill's file contents.
            let mut dir = root.clone();
            for part in Path::new(&key).parent().into_iter().flat_map(|p| p.components())
            {
                dir.push(part);
                if super::deploy::is_junction(&dir)
                    || dir.canonicalize().map_err(|e| e.to_string())? != dir
                {
                    return Err(format!("分类目录是外部链接：{}", dir.display()));
                }
            }
            skill_sync::local_files(&path, &root, &mut paths)
        })();
    });
    result?;
    paths.sort();
    paths.dedup();
    if paths.len() > MAX_FILES {
        return Err("一次最多备份 12000 个文件".into());
    }
    if paths.is_empty() {
        return Err("当前技能库没有可备份的技能文件".into());
    }
    let entries: Vec<_> = paths
        .iter()
        .map(|path| Entry {
            path: path.clone(),
            data: String::new(),
        })
        .collect();
    validate_entries(&entries)?;
    Ok((root, paths))
}

#[cfg(test)]
fn collect(root: &Path) -> Result<Vec<Entry>, String> {
    let (root, paths) = collect_paths(root)?;
    let mut total = 0;
    let mut entries = Vec::new();
    for path in paths {
        let full = root.join(&path);
        if full.canonicalize().map_err(|e| e.to_string())? != full {
            return Err(format!("备份不跟随外部链接：{path}"));
        }
        let remaining = MAX_SOURCE - total;
        let mut content = Zeroizing::new(Vec::new());
        fs::File::open(full)
            .map_err(|e| e.to_string())?
            .take((remaining + 1) as u64)
            .read_to_end(&mut content)
            .map_err(|e| e.to_string())?;
        if content.len() > remaining {
            return Err("技能文件总量超过 48 MiB，未创建快照".into());
        }
        total += content.len();
        entries.push(Entry {
            path,
            data: scan::b64_encode(&content),
        });
    }
    validate_entries(&entries)?;
    Ok(entries)
}

fn stream_nonce(prefix: &[u8; 8], counter: u32) -> [u8; 12] {
    let mut nonce = [0; 12];
    nonce[..8].copy_from_slice(prefix);
    nonce[8..].copy_from_slice(&counter.to_be_bytes());
    nonce
}

// V2 binds frame order to the nonce counter. A mandatory authenticated End
// record and EOF check reject truncation, reordering and appended content.
fn write_record(
    output: &mut impl Write,
    cipher: &Aes256Gcm,
    prefix: &[u8; 8],
    counter: &mut u32,
    plain: &[u8],
) -> Result<(), String> {
    let nonce = stream_nonce(prefix, *counter);
    *counter = counter.checked_add(1).ok_or("快照分块数量过多")?;
    let encrypted = cipher
        .encrypt(Nonce::from_slice(&nonce), plain)
        .map_err(|_| "备份加密失败")?;
    output
        .write_all(&(encrypted.len() as u32).to_le_bytes())
        .and_then(|_| output.write_all(&encrypted))
        .map_err(|e| e.to_string())
}

fn write_snapshot(root: &Path, destination: &Path, passphrase: &str) -> Result<usize, String> {
    let (root, paths) = collect_paths(root)?;
    let salt = random::<16>()?;
    let prefix = random::<8>()?;
    let cipher = cipher(passphrase, &salt)?;
    let mut output = BufWriter::new(
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(destination)
            .map_err(|e| format!("无法写入备份：{e}"))?,
    );
    output
        .write_all(STREAM_MAGIC)
        .and_then(|_| output.write_all(&salt))
        .and_then(|_| output.write_all(&prefix))
        .map_err(|e| e.to_string())?;
    let mut counter = 0;
    let mut total = 0u64;
    let mut chunk = Zeroizing::new(vec![0; CHUNK_SIZE + 1]);
    chunk[0] = 2;
    for path in &paths {
        let full = root.join(path);
        if super::deploy::is_junction(&full)
            || full.canonicalize().map_err(|e| e.to_string())? != full
        {
            return Err(format!("备份不跟随外部链接：{path}"));
        }
        let mut file =
            fs::File::open(&full).map_err(|e| format!("无法读取技能文件 {path}：{e}"))?;
        let size = file.metadata().map_err(|e| e.to_string())?.len();
        total = total
            .checked_add(size)
            .filter(|size| *size <= MAX_STREAM_SOURCE)
            .ok_or("技能文件总量超过 2 GiB，未创建快照")?;
        let mut header = vec![1];
        header.extend((path.len() as u16).to_le_bytes());
        header.extend(path.as_bytes());
        header.extend(size.to_le_bytes());
        write_record(&mut output, &cipher, &prefix, &mut counter, &header)?;
        let mut remaining = size;
        while remaining > 0 {
            let count = remaining.min(CHUNK_SIZE as u64) as usize;
            file.read_exact(&mut chunk[1..count + 1])
                .map_err(|e| format!("备份时技能文件发生变化 {path}：{e}"))?;
            write_record(
                &mut output,
                &cipher,
                &prefix,
                &mut counter,
                &chunk[..count + 1],
            )?;
            remaining -= count as u64;
        }
        let mut extra = [0];
        if file.read(&mut extra).map_err(|e| e.to_string())? != 0 {
            return Err(format!("备份时技能文件发生变化，请重试：{path}"));
        }
    }
    let mut end = vec![3];
    end.extend((paths.len() as u32).to_le_bytes());
    end.extend(total.to_le_bytes());
    write_record(&mut output, &cipher, &prefix, &mut counter, &end)?;
    output.flush().map_err(|e| e.to_string())?;
    output.get_ref().sync_all().map_err(|e| e.to_string())?;
    Ok(paths.len())
}

fn restore_snapshot(
    root: &Path,
    source: &Path,
    passphrase: &str,
) -> Result<(PathBuf, usize), String> {
    if !fs::symlink_metadata(source)
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err("快照不是普通文件".into());
    }
    let mut input = BufReader::new(fs::File::open(source).map_err(|e| e.to_string())?);
    if input.get_ref().metadata().map_err(|e| e.to_string())?.len() > MAX_STREAM_ARCHIVE {
        return Err("快照超过 2 GiB 大小限制".into());
    }
    let mut magic = [0; 10];
    input
        .read_exact(&mut magic)
        .map_err(|_| "不是有效的 AgentSkillHub 加密快照")?;
    if magic == MAGIC {
        let mut bytes = MAGIC.to_vec();
        input
            .take((MAX_ARCHIVE + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        let entries = unseal(&bytes, passphrase)?;
        return Ok((restore(root, &entries)?, entries.len()));
    }
    if magic != STREAM_MAGIC {
        return Err("不是有效的 AgentSkillHub 加密快照".into());
    }
    let mut salt = [0; 16];
    let mut prefix = [0; 8];
    input
        .read_exact(&mut salt)
        .and_then(|_| input.read_exact(&mut prefix))
        .map_err(|_| "快照已截断或损坏")?;
    let cipher = cipher(passphrase, &salt)?;
    if !root.is_absolute() {
        return Err("请先设置技能库绝对路径".into());
    }
    let parent_path = root.parent().ok_or("技能库目录没有父目录")?;
    fs::create_dir_all(parent_path).map_err(|e| format!("无法创建恢复目录：{e}"))?;
    let workspace = scratch(&parent_path.canonicalize().map_err(|e| e.to_string())?)?;
    let content = workspace.0.join("skills");
    fs::create_dir(&content).map_err(|e| e.to_string())?;
    let mut counter = 0u32;
    let mut entries = Vec::new();
    let mut seen = HashSet::new();
    let mut current: Option<fs::File> = None;
    let mut remaining = 0u64;
    let mut total = 0u64;
    loop {
        let mut length = [0; 4];
        input
            .read_exact(&mut length)
            .map_err(|_| "快照已截断或损坏")?;
        let length = u32::from_le_bytes(length) as usize;
        if !(17..=CHUNK_SIZE + 17).contains(&length) {
            return Err("快照分块格式无效".into());
        }
        let mut encrypted = vec![0; length];
        input
            .read_exact(&mut encrypted)
            .map_err(|_| "快照已截断或损坏")?;
        let nonce = stream_nonce(&prefix, counter);
        counter = counter.checked_add(1).ok_or("快照分块数量过多")?;
        let plain = Zeroizing::new(
            cipher
                .decrypt(Nonce::from_slice(&nonce), encrypted.as_slice())
                .map_err(|_| "口令不正确，或快照已损坏")?,
        );
        match plain[0] {
            1 if remaining == 0 && plain.len() >= 11 => {
                drop(current.take());
                let path_len = u16::from_le_bytes([plain[1], plain[2]]) as usize;
                if path_len > 1024 || plain.len() != 11 + path_len {
                    return Err("快照路径格式无效".into());
                }
                let path = std::str::from_utf8(&plain[3..3 + path_len])
                    .map_err(|_| "快照路径不是 UTF-8")?;
                if !path.split('/').all(checked_part)
                    || !seen.insert(path.to_lowercase())
                    || entries.len() >= MAX_FILES
                {
                    return Err("快照包含无效或重复路径".into());
                }
                remaining = u64::from_le_bytes(plain[3 + path_len..].try_into().unwrap());
                total = total
                    .checked_add(remaining)
                    .filter(|size| *size <= MAX_STREAM_SOURCE)
                    .ok_or("快照内容超过 2 GiB")?;
                let file = content.join(path);
                fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
                current = Some(
                    OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(file)
                        .map_err(|e| e.to_string())?,
                );
                entries.push(Entry {
                    path: path.into(),
                    data: String::new(),
                });
            }
            2 if remaining > 0 && plain.len() > 1 && (plain.len() - 1) as u64 <= remaining => {
                current
                    .as_mut()
                    .ok_or("快照分块顺序无效")?
                    .write_all(&plain[1..])
                    .map_err(|e| e.to_string())?;
                remaining -= (plain.len() - 1) as u64;
            }
            3 if remaining == 0 && plain.len() == 13 => {
                let files = u32::from_le_bytes(plain[1..5].try_into().unwrap()) as usize;
                let bytes = u64::from_le_bytes(plain[5..].try_into().unwrap());
                if files != entries.len() || bytes != total {
                    return Err("快照文件数量或大小不一致".into());
                }
                let mut extra = [0];
                if input.read(&mut extra).map_err(|e| e.to_string())? != 0 {
                    return Err("快照包含多余数据".into());
                }
                validate_entries(&entries)?;
                drop(current);
                let name = backup_name()?.replace(EXT, "-restored");
                fs::rename(&content, parent_path.join(&name)).map_err(|e| e.to_string())?;
                return Ok((parent_path.join(name), files));
            }
            _ => return Err("快照分块顺序或内容无效".into()),
        }
    }
}

// Only this application-owned, freshly-created workspace is cleaned up.
struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn scratch(parent: &Path) -> Result<Scratch, String> {
    let dir = parent.join(format!(".{}.partial", backup_name()?));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    Ok(Scratch(dir))
}

fn restore(root: &Path, entries: &[Entry]) -> Result<PathBuf, String> {
    validate_entries(entries)?;
    if !root.is_absolute() {
        return Err("请先设置技能库绝对路径".into());
    }
    let parent_path = root.parent().ok_or("技能库目录没有父目录")?;
    fs::create_dir_all(parent_path).map_err(|e| format!("无法创建技能库的上一级目录：{e}"))?;
    let parent = parent_path
        .canonicalize()
        .map_err(|_| "技能库的上一级目录不存在")?;
    let workspace = scratch(&parent)?;
    let content = workspace.0.join("skills");
    fs::create_dir(&content).map_err(|e| e.to_string())?;
    let mut total = 0;
    for entry in entries {
        let bytes = Zeroizing::new(scan::b64_decode(&entry.data).map_err(|_| "快照文件数据无效")?);
        total += bytes.len();
        if total > MAX_SOURCE {
            return Err("快照内容超过 48 MiB".into());
        }
        let file = content.join(&entry.path);
        fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(file)
            .and_then(|mut f| f.write_all(&bytes))
            .map_err(|e| e.to_string())?;
    }
    let name = backup_name()?.replace(EXT, "-restored");
    let restored = parent.join(&name);
    fs::rename(&content, &restored).map_err(|e| e.to_string())?;
    Ok(parent_path.join(name))
}

fn endpoint(value: &str) -> Result<Url, String> {
    let mut url = Url::parse(value.trim()).map_err(|_| "请输入完整的 WebDAV 文件夹地址")?;
    let secure = url.scheme() == "https"
        || (cfg!(test) && url.scheme() == "http" && url.host_str() == Some("127.0.0.1"));
    if !secure
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("WebDAV 地址必须使用 HTTPS，地址中不要包含账号、密码或查询参数".into());
    }
    if !url.path().ends_with('/') {
        url.path_segments_mut()
            .map_err(|_| "无效的 WebDAV 路径")?
            .push("");
    }
    Ok(url)
}

fn local_dir(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value.trim());
    if !path.is_absolute() || !path.is_dir() {
        return Err("请选择一个已存在的备份文件夹".into());
    }
    path.canonicalize().map_err(|e| e.to_string())
}

fn prepare_local_dir(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value.trim());
    if !path.is_absolute() {
        return Err("请填写备份文件夹的绝对路径，或点击选择文件夹".into());
    }
    fs::create_dir_all(path)
        .map_err(|e| format!("无法创建备份文件夹，请检查路径或写入权限：{e}"))?;
    local_dir(value)
}

// Resolve existing ancestors (including Junctions) before creating a new target.
// Missing components can be appended, while `..` is applied to the resolved path.
fn resolve_planned_directory(path: &Path) -> Result<PathBuf, String> {
    use std::path::Component;
    if !path.is_absolute() { return Err("备份文件夹必须使用绝对路径".into()); }
    let mut resolved = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => { resolved.pop(); }
            Component::Normal(_) => {
                resolved.push(part);
                match fs::symlink_metadata(&resolved) {
                    Ok(_) => {
                        resolved = resolved.canonicalize().map_err(|e| format!("备份目录不可用：{e}"))?;
                        if !resolved.is_dir() { return Err("备份路径经过一个文件，请选择文件夹".into()); }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(format!("无法检查备份目录：{e}")),
                }
            }
            Component::Prefix(_) | Component::RootDir => resolved.push(part),
        }
    }
    Ok(resolved)
}

fn outside_library(root: &Path, directory: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let (root, directory) = (super::deploy::normalize(root), super::deploy::normalize(directory));
    if directory.starts_with(root) {
        return Err("备份文件夹不能是当前技能库或其子目录，请选择技能库之外的位置".into());
    }
    Ok(())
}

fn prepare_backup_dir(root: &Path, value: &str) -> Result<PathBuf, String> {
    let root = root.canonicalize().map_err(|_| "请先设置有效的技能库目录")?;
    let planned = resolve_planned_directory(Path::new(value.trim()))?;
    outside_library(&root, &planned)?;
    let directory = prepare_local_dir(value)?;
    // Recheck the real destination after creation in case an ancestor changed.
    outside_library(&root, &directory)?;
    Ok(directory)
}

fn dav(
    target: &Target,
    password: &str,
    method: &str,
    name: Option<&str>,
    upload: Option<&Path>,
) -> Result<Vec<u8>, String> {
    let workspace = scratch(&std::env::temp_dir())?;
    let response = workspace.0.join("response");
    dav_to_file(target, password, method, name, upload, &response)?;
    if method == "PUT" {
        return Ok(Vec::new());
    }
    fs::read(response).map_err(|e| e.to_string())
}

fn dav_to_file(
    target: &Target,
    password: &str,
    method: &str,
    name: Option<&str>,
    upload: Option<&Path>,
    response: &Path,
) -> Result<(), String> {
    let base = endpoint(&target.location)?;
    let url = if let Some(name) = name {
        base.join(name).map_err(|e| e.to_string())?
    } else {
        base
    };
    if target.username.contains(':') || target.username.len() + password.len() > 8192 {
        return Err("WebDAV 登录信息格式无效".into());
    }
    let auth = Zeroizing::new(if target.username.is_empty() && password.is_empty() {
        String::new()
    } else {
        format!(
            "header = \"Authorization: Basic {}\"\n",
            scan::b64_encode(format!("{}:{password}", target.username).as_bytes())
        )
    });
    let max = if method == "GET" {
        MAX_STREAM_ARCHIVE
    } else {
        MAX_LIST as u64
    };
    let mut command = hidden_command("curl");
    command
        .args([
            "-q",
            "--config",
            "-",
            "--silent",
            "--show-error",
            "--globoff",
            "--connect-timeout",
            "12",
            "--max-time",
            "120",
            "--max-filesize",
            &max.to_string(),
            "--proto",
            if url.scheme() == "https" {
                "=https"
            } else {
                "=http"
            },
            "--request",
            method,
            "--write-out",
            "%{http_code}",
            "--url",
            url.as_str(),
        ])
        .arg("--output")
        .arg(response);
    if method == "PROPFIND" {
        command.args(["--header", "Depth: 1"]);
    }
    if let Some(path) = upload {
        command
            .args([
                "--header",
                "If-None-Match: *",
                "--header",
                "Content-Type: application/octet-stream",
                "--upload-file",
            ])
            .arg(path);
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动系统 curl")?;
    let sent = child.stdin.take().unwrap().write_all(auth.as_bytes());
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    sent.map_err(|_| "WebDAV 请求未能启动")?;
    if !output.status.success() {
        return Err(format!(
            "WebDAV 连接或传输失败（curl {}）",
            output.status.code().unwrap_or(-1)
        ));
    }
    let code = std::str::from_utf8(&output.stdout).unwrap_or("").trim();
    let accepted = match method {
        "PROPFIND" => code == "207",
        "GET" => code == "200",
        "PUT" => matches!(code, "200" | "201" | "204"),
        _ => false,
    };
    if !accepted {
        return Err(match code {
            "401" | "403" => "WebDAV 账号、应用密码或目录权限不正确".into(),
            "404" | "409" => "WebDAV 目录或快照不存在，请确认服务器上的目录已创建".into(),
            "301" | "302" | "307" | "308" => {
                "服务器要求跳转，请填写最终的 WebDAV 文件夹地址".into()
            }
            _ => format!("WebDAV 请求失败（HTTP {code}）"),
        });
    }
    if method == "PUT" {
        return Ok(());
    }
    if fs::metadata(response).map_err(|e| e.to_string())?.len() > max {
        return Err("WebDAV 响应超过大小限制".into());
    }
    Ok(())
}

fn unescape_xml(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 1..];
        let Some(semi) = after.find(';') else {
            out.push('&');
            rest = after;
            continue;
        };
        let entity = &after[..semi];
        match entity {
            "amp" => out.push('&'),
            "lt" => out.push('<'),
            "gt" => out.push('>'),
            "quot" => out.push('"'),
            "apos" => out.push('\''),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                if let Some(ch) = u32::from_str_radix(&entity[2..], 16)
                    .ok()
                    .and_then(char::from_u32)
                {
                    out.push(ch);
                }
            }
            _ if entity.starts_with('#') => {
                if let Some(ch) = entity[1..].parse::<u32>().ok().and_then(char::from_u32) {
                    out.push(ch);
                }
            }
            _ => {
                out.push('&');
                out.push_str(entity);
                out.push(';');
            }
        }
        rest = &after[semi + 1..];
    }
    out.push_str(rest);
    out
}

fn xml_local_name(tag_head: &str) -> &str {
    let name = tag_head
        .split(|c: char| c.is_ascii_whitespace() || c == '/')
        .next()
        .unwrap_or("");
    name.rsplit(':').next().unwrap_or(name)
}

/// 零依赖解析 WebDAV PROPFIND XML 响应中的 `<*:href>` 元素，严格校验标签闭合。
fn dav_names(bytes: &[u8], base: &Url) -> Result<Vec<BackupItem>, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "WebDAV 目录响应不是有效 XML")?;
    let mut result = Vec::new();
    let mut pos = 0usize;
    let mut in_href = false;
    let mut saw_tag = false;
    let mut href_buf = String::new();

    while pos < text.len() {
        let slice = &text[pos..];
        if let Some(lt) = slice.find('<') {
            if in_href && lt > 0 {
                href_buf.push_str(&slice[..lt]);
            }
            pos += lt;
            let rem = &text[pos..];
            if rem.starts_with("<!--") {
                let end = rem.find("-->").ok_or("WebDAV 目录响应不是有效 XML")?;
                pos += end + 3;
            } else if rem.starts_with("<![CDATA[") {
                let end = rem.find("]]>").ok_or("WebDAV 目录响应不是有效 XML")?;
                if in_href {
                    href_buf.push_str(&rem[9..end]);
                }
                pos += end + 3;
            } else if rem.starts_with("<?") {
                let end = rem.find("?>").ok_or("WebDAV 目录响应不是有效 XML")?;
                pos += end + 2;
            } else {
                let gt = rem.find('>').ok_or("WebDAV 目录响应不是有效 XML")?;
                let inner = rem[1..gt].trim();
                saw_tag = true;
                if let Some(closing) = inner.strip_prefix('/') {
                    if xml_local_name(closing.trim()) == "href" && in_href {
                        let decoded = unescape_xml(href_buf.trim());
                        if let Ok(url) = base.join(decoded.trim()) {
                            if url.origin() == base.origin() {
                                if let Some(name) =
                                    url.path().strip_prefix(base.path()).and_then(item)
                                {
                                    result.push(name);
                                }
                            }
                        }
                        href_buf.clear();
                        in_href = false;
                    }
                } else if !inner.ends_with('/') && xml_local_name(inner) == "href" {
                    in_href = true;
                    href_buf.clear();
                }
                pos += gt + 1;
            }
        } else {
            break;
        }
    }
    if !saw_tag || in_href {
        return Err("WebDAV 目录响应不是有效 XML".into());
    }
    Ok(result)
}

fn list(target: &Target, password: &str) -> Result<Vec<BackupItem>, String> {
    let mut result: Vec<_> = if target.webdav {
        dav_names(
            &dav(target, password, "PROPFIND", None, None)?,
            &endpoint(&target.location)?,
        )?
    } else {
        fs::read_dir(local_dir(&target.location)?)
            .map_err(|e| e.to_string())?
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
            .filter_map(|entry| item(&entry.file_name().to_string_lossy()))
            .collect()
    };
    result.sort_by(|a, b| b.name.cmp(&a.name));
    result.dedup_by(|a, b| a.name == b.name);
    Ok(result)
}

fn config_file(state: &AppState) -> Result<PathBuf, String> {
    let dir = state
        .handle
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("skill-backup.json"))
}

#[tauri::command]
pub async fn pick_backup_folder() -> Result<String, String> {
    #[cfg(windows)]
    return super::folder_picker::pick_folder().await;
    #[cfg(not(windows))]
    Err("请直接填写备份文件夹路径".into())
}

#[tauri::command]
pub fn skill_backup_target(state: State<'_, AppState>) -> Result<Target, String> {
    match fs::read(config_file(&state)?) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Target::default()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn skill_backup_list(
    state: State<'_, AppState>,
    target: Target,
    password: String,
) -> Result<Vec<BackupItem>, String> {
    let config = config_file(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let password = Zeroizing::new(password);
        let result = list(&target, &password)?;
        super::mcp::write_recoverable(
            &config,
            &serde_json::to_vec(&target).map_err(|e| e.to_string())?,
        )?;
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn skill_backup_create(
    state: State<'_, AppState>,
    target: Target,
    password: String,
    passphrase: String,
) -> Result<BackupResult, String> {
    let root = PathBuf::from(state.config.lock().unwrap().skills_root.clone());
    let config = config_file(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = skill_sync::SYNC
            .try_lock()
            .map_err(|_| "已有备份或同步正在进行")?;
        let password = Zeroizing::new(password);
        let passphrase = Zeroizing::new(passphrase);
        let name = backup_name()?;
        let directory = if target.webdav {
            endpoint(&target.location)?;
            std::env::temp_dir()
        } else {
            prepare_backup_dir(&root, &target.location)?
        };
        let workspace = scratch(&directory)?;
        let pending = workspace.0.join(&name);
        let files = write_snapshot(&root, &pending, &passphrase)?;
        let path = if target.webdav {
            dav(&target, &password, "PUT", Some(&name), Some(&pending))?;
            String::new()
        } else {
            let file = directory.join(&name);
            fs::rename(&pending, &file).map_err(|e| e.to_string())?;
            file.to_string_lossy().into_owned()
        };
        // The snapshot is already durable. Remembering the location is best
        // effort so a settings I/O failure cannot turn a good backup into an error.
        let _ = super::mcp::write_recoverable(
            &config,
            &serde_json::to_vec(&target).map_err(|e| e.to_string())?,
        );
        Ok(BackupResult { name, path, files })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn skill_backup_restore(
    state: State<'_, AppState>,
    target: Target,
    password: String,
    passphrase: String,
    name: String,
) -> Result<BackupResult, String> {
    let root = PathBuf::from(state.config.lock().unwrap().skills_root.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = skill_sync::SYNC
            .try_lock()
            .map_err(|_| "已有备份或同步正在进行")?;
        let password = Zeroizing::new(password);
        let passphrase = Zeroizing::new(passphrase);
        item(&name).ok_or("快照名称无效")?;
        let download = scratch(&std::env::temp_dir())?;
        let source = if target.webdav {
            let path = download.0.join(&name);
            dav_to_file(&target, &password, "GET", Some(&name), None, &path)?;
            path
        } else {
            local_dir(&target.location)?.join(&name)
        };
        let (path, files) = restore_snapshot(&root, &source, &passphrase)?;
        Ok(BackupResult {
            name,
            path: path.to_string_lossy().into_owned(),
            files,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader},
        net::TcpListener,
        time::Duration,
    };

    #[test]
    fn local_backup_destination_must_be_outside_the_real_library() {
        let parent = super::super::test_scratch("backup_destination_boundary");
        let root = parent.join("中央技能库");
        let sibling = parent.join("中央技能库-备份");
        fs::create_dir_all(root.join("开发/样例技能")).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        for target in [root.clone(), root.join("开发/样例技能/备份"), sibling.join("../中央技能库/新建备份")] {
            assert!(prepare_backup_dir(&root, target.to_str().unwrap()).err().unwrap().contains("技能库"));
        }
        assert!(!root.join("开发/样例技能/备份").exists());
        assert!(!root.join("新建备份").exists());
        let target = sibling.join("新建/中文 备份");
        assert_eq!(prepare_backup_dir(&root, target.to_str().unwrap()).unwrap(), target.canonicalize().unwrap());
        let dotdot = root.join("../中央技能库-备份/其他");
        assert_eq!(prepare_backup_dir(&root, dotdot.to_str().unwrap()).unwrap(), sibling.join("其他").canonicalize().unwrap());
        #[cfg(windows)]
        {
            let alias = parent.join("外部别名");
            super::super::deploy::create_junction(&alias, &root).unwrap();
            assert!(prepare_backup_dir(&root, alias.join("别名下的新备份").to_str().unwrap()).is_err());
            assert!(!root.join("别名下的新备份").exists());
            super::super::deploy::remove_junction(&alias).unwrap();
        }
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn existing_snapshots_inside_a_library_can_still_be_listed_and_restored() {
        let parent = super::super::test_scratch("backup_existing_inside_library");
        let root = parent.join("技能库");
        let old_folder = root.join("样例技能/旧备份");
        fs::create_dir_all(&old_folder).unwrap();
        let pass = "fixture-legacy-long-passphrase";
        let name = backup_name().unwrap();
        let entries = vec![Entry { path: "样例技能/SKILL.md".into(), data: scan::b64_encode(b"legacy") }];
        let snapshot = old_folder.join(&name);
        fs::write(&snapshot, seal(&entries, pass).unwrap()).unwrap();
        assert!(prepare_backup_dir(&root, old_folder.to_str().unwrap()).is_err());
        let listed = list(&Target { location: old_folder.to_string_lossy().into_owned(), ..Default::default() }, "").unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, name);
        let (restored, count) = restore_snapshot(&root, &snapshot, pass).unwrap();
        assert_eq!(count, 1);
        assert_eq!(fs::read(restored.join("样例技能/SKILL.md")).unwrap(), b"legacy");
        assert!(snapshot.is_file());
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn streamed_snapshot_supports_large_chinese_libraries_and_v1_restore() {
        let parent = super::super::test_scratch("stream_backup_large");
        let root = parent.join("当前 技能库");
        let skill = root.join("软件开发/编码流程/样例 技能");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "# 大文件技能").unwrap();
        fs::write(skill.join("空文件"), []).unwrap();
        let mut large = fs::File::create(skill.join("资源.bin")).unwrap();
        let chunk = vec![0xAD; CHUNK_SIZE];
        for _ in 0..49 {
            large.write_all(&chunk).unwrap();
        }
        drop(large);
        fs::write(skill.join(".env"), "fixture secret").unwrap();
        let backup_dir =
            prepare_local_dir(parent.join("尚未创建/备份 中文").to_str().unwrap()).unwrap();
        let snapshot = backup_dir.join(backup_name().unwrap());
        let pass = "这是十二个以上字符的备份测试口令";
        assert_eq!(write_snapshot(&root, &snapshot, pass).unwrap(), 3);
        let listed = list(
            &Target {
                location: backup_dir.to_string_lossy().into_owned(),
                ..Default::default()
            },
            "",
        )
        .unwrap();
        assert_eq!(listed.len(), 1);
        let (restored, files) = restore_snapshot(&root, &snapshot, pass).unwrap();
        assert_eq!(files, 3);
        let restored_skill = restored.join("软件开发/编码流程/样例 技能");
        assert_eq!(
            fs::metadata(restored_skill.join("资源.bin")).unwrap().len(),
            49 * CHUNK_SIZE as u64
        );
        let mut restored_file = fs::File::open(restored_skill.join("资源.bin")).unwrap();
        let mut bytes = vec![0; CHUNK_SIZE];
        for _ in 0..49 {
            restored_file.read_exact(&mut bytes).unwrap();
            assert_eq!(bytes, chunk);
        }
        assert_eq!(
            fs::metadata(restored_skill.join("空文件")).unwrap().len(),
            0
        );
        assert!(!restored_skill.join(".env").exists());
        assert!(skill.join(".env").is_file());
        let original = fs::read(skill.join("SKILL.md")).unwrap();
        assert_eq!(fs::read(restored_skill.join("SKILL.md")).unwrap(), original);

        // Existing encrypted v1 backups still restore through the same public path.
        let legacy = backup_dir.join(backup_name().unwrap());
        let legacy_entries = vec![Entry {
            path: "旧版/样例/SKILL.md".into(),
            data: scan::b64_encode(b"legacy contents"),
        }];
        fs::write(&legacy, seal(&legacy_entries, pass).unwrap()).unwrap();
        let (restored_legacy, count) = restore_snapshot(&root, &legacy, pass).unwrap();
        assert_eq!(count, 1);
        assert_eq!(
            fs::read(restored_legacy.join("旧版/样例/SKILL.md")).unwrap(),
            b"legacy contents"
        );
        drop(restored_file);
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn streamed_snapshot_rejects_bad_password_truncation_and_invalid_destinations() {
        let parent = super::super::test_scratch("stream_backup_failures");
        let root = parent.join("library");
        fs::create_dir_all(root.join("demo")).unwrap();
        fs::write(root.join("demo/SKILL.md"), "contents").unwrap();
        let snapshot = parent.join(backup_name().unwrap());
        let pass = "fixture-long-passphrase";
        write_snapshot(&root, &snapshot, pass).unwrap();
        assert!(restore_snapshot(&root, &snapshot, "wrong-password")
            .err()
            .unwrap()
            .contains("口令"));
        let complete = fs::read(&snapshot).unwrap();
        fs::write(&snapshot, &complete[..complete.len() - 5]).unwrap();
        assert!(restore_snapshot(&root, &snapshot, pass)
            .err()
            .unwrap()
            .contains("损坏"));
        let mut modified = complete;
        *modified.last_mut().unwrap() ^= 1;
        fs::write(&snapshot, modified).unwrap();
        assert!(restore_snapshot(&root, &snapshot, pass)
            .err()
            .unwrap()
            .contains("损坏"));
        assert!(prepare_local_dir("relative/folder").is_err());
        assert!(prepare_local_dir(snapshot.to_str().unwrap())
            .err()
            .unwrap()
            .contains("写入权限"));
        assert!(local_dir(parent.join("missing").to_str().unwrap()).is_err());
        assert_eq!(
            fs::read_dir(&parent).unwrap().count(),
            2,
            "failed restores leave no partial or restored directory"
        );
        assert_eq!(fs::read(root.join("demo/SKILL.md")).unwrap(), b"contents");
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    #[cfg(windows)]
    fn encrypted_snapshot_rejects_links_in_deep_wrapper_directories() {
        let tmp = super::super::test_scratch("backup_deep_link");
        let root = tmp.join("library");
        let outside = tmp.join("outside");
        fs::create_dir_all(root.join("外层/内层")).unwrap();
        fs::create_dir_all(outside.join("demo")).unwrap();
        fs::write(outside.join("demo/SKILL.md"), "---\nname: demo\n---").unwrap();
        let link = root.join("外层/内层/链接");
        super::super::deploy::create_junction(&link, &outside).unwrap();
        assert!(collect(&root).err().unwrap().contains("链接"));
        let mut paths = Vec::new();
        assert!(skill_sync::local_files(&link.join("demo"), &root, &mut paths).is_err());
        super::super::deploy::remove_junction(&link).unwrap();
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn encrypted_snapshot_round_trip_preserves_live_library() {
        let parent = super::super::test_scratch("encrypted_backup");
        let root = parent.join("current");
        let skill = root.join("外层/再包一层/分类/样例");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "# fixture skill").unwrap();
        fs::write(skill.join("data.bin"), [0, 255, 26, 10]).unwrap();
        fs::write(skill.join(".env"), "fixture secret").unwrap();
        let entries = collect(&root).unwrap();
        assert_eq!(entries.len(), 2);
        let pass = "fixture-long-passphrase";
        let sealed = seal(&entries, pass).unwrap();
        assert!(unseal(&sealed, "different-passphrase").is_err());
        let mut corrupted = sealed.clone();
        *corrupted.last_mut().unwrap() ^= 1;
        assert!(unseal(&corrupted, pass).is_err());
        let restored = restore(&root, &unseal(&sealed, pass).unwrap()).unwrap();
        assert_eq!(
            fs::read(restored.join("外层/再包一层/分类/样例/data.bin")).unwrap(),
            [0, 255, 26, 10]
        );
        assert!(!restored.join("外层/再包一层/分类/样例/.env").exists());
        assert!(skill.join(".env").exists());
        let first_run = parent.join("new-computer/skills");
        let restored = restore(&first_run, &unseal(&sealed, pass).unwrap()).unwrap();
        assert!(restored.join("外层/再包一层/分类/样例/SKILL.md").is_file());
        assert!(!first_run.exists());
        for invalid in [
            "../SKILL.md",
            "foo/AUX.txt",
            "foo/.git/config",
            "foo/stream:config",
        ] {
            assert!(validate_entries(&[
                Entry {
                    path: "foo/SKILL.md".into(),
                    data: String::new()
                },
                Entry {
                    path: invalid.into(),
                    data: String::new()
                },
            ])
            .is_err());
        }
    }

    #[test]
    fn webdav_upload_list_and_download_use_the_same_encrypted_bytes() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = server.local_addr().unwrap();
        let name = backup_name().unwrap();
        let content = vec![0x1A, 0, 255, 10, 13];
        let content_in = content.clone();
        let name_in = name.clone();
        let handler = std::thread::spawn(move || {
            for method in ["PUT", "PROPFIND", "GET"] {
                let (stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut stream = BufReader::new(stream);
                let mut request = String::new();
                stream.read_line(&mut request).unwrap();
                let path = if method == "PROPFIND" {
                    "/skills/".into()
                } else {
                    format!("/skills/{name_in}")
                };
                assert!(request.starts_with(&format!("{method} {path} ")));
                let mut headers = Vec::new();
                loop {
                    let mut line = String::new();
                    assert_ne!(stream.read_line(&mut line).unwrap(), 0);
                    if line == "\r\n" {
                        break;
                    }
                    headers.push(line.trim().to_ascii_lowercase());
                }
                assert!(headers
                    .iter()
                    .any(|line| line.starts_with("authorization: basic ")));
                let (status, response) = match method {
                    "PUT" => {
                        assert!(headers.iter().any(|line| line == "if-none-match: *"));
                        if headers.iter().any(|line| line == "expect: 100-continue") {
                            stream
                                .get_mut()
                                .write_all(b"HTTP/1.1 100 Continue\r\n\r\n")
                                .unwrap();
                        }
                        let mut body = vec![0; content_in.len()];
                        stream.read_exact(&mut body).unwrap();
                        assert_eq!(body, content_in);
                        ("201 Created", vec![])
                    }
                    "PROPFIND" => {
                        assert!(headers.iter().any(|line| line == "depth: 1"));
                        let xml = format!("<D:multistatus xmlns:D=\"DAV:\"><D:response><D:href>/skills/{name_in}</D:href></D:response><D:response><D:href>/another/{name_in}</D:href></D:response></D:multistatus>");
                        ("207 Multi-Status", xml.into_bytes())
                    }
                    _ => ("200 OK", content_in.clone()),
                };
                write!(
                    stream.get_mut(),
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    response.len()
                )
                .unwrap();
                stream.get_mut().write_all(&response).unwrap();
            }
        });
        let tmp = scratch(&std::env::temp_dir()).unwrap();
        let file = tmp.0.join(&name);
        fs::write(&file, &content).unwrap();
        let target = Target {
            location: format!("http://{addr}/skills/"),
            username: "fixture".into(),
            webdav: true,
        };
        dav(&target, "test-password", "PUT", Some(&name), Some(&file)).unwrap();
        let items = list(&target, "test-password").unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].name, name);
        assert_eq!(
            dav(&target, "test-password", "GET", Some(&name), None).unwrap(),
            content
        );
        handler.join().unwrap();
    }
}
