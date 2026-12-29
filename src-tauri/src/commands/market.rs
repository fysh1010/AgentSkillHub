//! 技能市场：ClawHub 社区市场 + 任意 GitHub 技能仓库
//! HTTP 用系统 curl.exe，zip 解压用系统 tar.exe（Win10+ 自带 bsdtar），零额外依赖。

use crate::commands::scan;
use crate::models::*;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const CLAWHUB_BASE: &str = "https://clawhub.ai";
const UA: &str = "AgentSkillHub/0.1";

#[path = "skills_sh.rs"]
pub mod skills_sh;
#[path = "skillsmp.rs"]
pub mod skillsmp;

/// 国内大型聚合技能仓库；按官方接口分页，不执行第三方安装脚本。
pub fn official_skill_sources() -> Vec<MarketSource> {
    vec![MarketSource { id:"builtin:modelscope-skills".into(), name:"阿里魔搭 Skills 仓库".into(),
        kind:"modelscope".into(),repo:"https://modelscope.cn/skills".into(),subpath:String::new() }]
}

/// 默认市场源（腾讯 SkillHub 排最前）
pub fn default_market_sources() -> Vec<MarketSource> {
    let mut sources = vec![
        MarketSource {
            id: "tencent-skillhub".into(),
            kind: "skillhub".into(),
            name: "腾讯 SkillHub".into(),
            repo: String::new(),
            subpath: String::new(),
        },
        MarketSource {
            id: "clawhub".into(),
            kind: "clawhub".into(),
            name: "ClawHub 社区市场".into(),
            repo: String::new(),
            subpath: String::new(),
        },
        MarketSource {
            id: "skills-sh".into(),
            kind: "skills-sh".into(),
            name: "skills.sh 本周趋势".into(),
            repo: "https://skills.sh/trending".into(),
            subpath: String::new(),
        },
        MarketSource {
            id: "skillsmp".into(), kind: "skillsmp".into(), name: "SkillsMP".into(),
            repo: "https://skillsmp.com/zh/categories/tools?domain=tools".into(), subpath: String::new(),
        },
    ];
    sources.splice(1..1, official_skill_sources());
    sources
}

pub fn validate_source(mut source: MarketSource) -> Result<MarketSource, String> {
    source.name = source.name.trim().into();
    source.repo = source.repo.trim().trim_end_matches('/').into();
    source.subpath = source.subpath.trim().trim_matches('/').into();
    if source.id.starts_with("builtin:") || source.id.is_empty() || source.id.len() > 240
        || ["clawhub", "tencent-skillhub", "skills-sh", "skillsmp"].contains(&source.id.as_str())
        || !source.id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./:".contains(&b))
        || source.name.is_empty() || source.name.len() > 200 { return Err("技能源名称或标识无效".into()); }
    match source.kind.as_str() {
        "github" => {
            if !skills_sh::valid_repo(&source.repo) { return Err("GitHub 仓库格式应为 owner/repo".into()); }
            scan::validate_category_path(&source.subpath)?;
        }
        "directory" => {
            let url = url::Url::parse(&source.repo).map_err(|_| "请输入完整的 HTTP(S) 目录地址")?;
            if !["http", "https"].contains(&url.scheme()) || url.host_str().is_none()
                || !url.username().is_empty() || url.password().is_some() || source.repo.len() > 2048 {
                return Err("目录源仅支持不含账号密码的 HTTP(S) 地址".into());
            }
            source.repo = url.to_string();
            source.subpath.clear();
        }
        _ => return Err("自定义技能源支持 GitHub 仓库或网站目录".into()),
    }
    Ok(source)
}

#[tauri::command]
pub fn open_market_link(url: String) -> Result<(), String> {
    let parsed = url::Url::parse(url.trim()).map_err(|_| "市场链接无效")?;
    if !["https", "http"].contains(&parsed.scheme()) || parsed.host_str().is_none()
        || !parsed.username().is_empty() || parsed.password().is_some() || url.len() > 2048
        || url.chars().any(char::is_control) { return Err("仅支持不含账号密码的 HTTP(S) 市场链接".into()); }
    super::native::open_url(parsed.as_str())
}

struct InstallTarget {
    key: String,
    path: PathBuf,
    fingerprint: Option<String>,
}

fn checked_library_dir(root: &Path, path: &Path) -> Result<(), String> {
    let relative = path.strip_prefix(root).map_err(|_| "目录不在技能库内")?;
    let mut current = root.to_path_buf();
    for part in relative.components() {
        if !matches!(part, std::path::Component::Normal(_)) { return Err("非法库内路径".into()); }
        current.push(part);
        if super::deploy::is_junction(&current) { return Err(format!("目录是外部链接，未改写：{}", current.display())); }
        if current.exists() && !current.is_dir() { return Err(format!("目录被文件占用：{}", current.display())); }
        if current.join("SKILL.md").is_file() { return Err("分类路径经过一个技能目录，不能在其内部安装".into()); }
    }
    Ok(())
}

fn prepare_install(root: &str, name: &str, force: bool, category: &str) -> Result<InstallTarget, String> {
    if name.is_empty() { return Err("技能名称为空".into()); }
    scan::validate_category(name)?;
    scan::validate_category_path(category)?;
    let existing = scan::find_skill_key(root, name)?;
    if !force && existing.is_some() { return Err(format!("技能已安装于 {}，请选择更新", existing.unwrap())); }
    if force && existing.is_none() { return Err("技能已被移除，请刷新市场后重新安装".into()); }
    let key = existing.unwrap_or_else(|| if category.is_empty() { name.into() } else { format!("{category}/{name}") });
    let path = Path::new(root).join(&key);
    let parent = path.parent().ok_or("安装目录无效")?;
    checked_library_dir(Path::new(root), parent)?;
    if parent != Path::new(root) && parent.join("SKILL.md").is_file() { return Err("分类目录本身是一个技能，不能在其内部安装".into()); }
    let fingerprint = if force {
        Some(super::skill_links::fingerprint(&path)?)
    } else {
        if std::fs::symlink_metadata(&path).is_ok() { return Err("安装位置已被其他内容占用".into()); }
        None
    };
    Ok(InstallTarget { key, path, fingerprint })
}

/// 下载成功后才替换实体目录，更新沿用原分类及 key，现有 Agent 链接无需变化。
fn commit_install(root: &str, plan: &InstallTarget, staged: &Path) -> Result<String, String> {
    if !staged.join("SKILL.md").is_file() { return Err("下载结果缺少 SKILL.md，原技能未改动".into()); }
    checked_library_dir(Path::new(root), plan.path.parent().ok_or("安装目录无效")?)?;
    if let Some(expected) = &plan.fingerprint {
        if super::skill_links::fingerprint(&plan.path)? != *expected { return Err("技能在下载期间被外部修改，未覆盖，请刷新重试".into()); }
    } else if std::fs::symlink_metadata(&plan.path).is_ok() {
        return Err("安装位置在下载期间被占用，未覆盖".into());
    }
    std::fs::create_dir_all(plan.path.parent().unwrap()).map_err(|e| e.to_string())?;
    checked_library_dir(Path::new(root), &Path::new(root).join("_archive/trash"))?;
    let backup = if plan.fingerprint.is_some() {
        Some(super::delete::move_to_trash(root, &plan.path, &plan.key)?)
    } else { None };
    if let Err(error) = std::fs::rename(staged, &plan.path) {
        let recovery = backup.map(|name| std::fs::rename(Path::new(root).join("_archive/trash").join(name), &plan.path));
        return Err(format!("安装归位失败：{error}；{}", match recovery {
            Some(Ok(())) => "原技能已恢复".into(),
            Some(Err(e)) => format!("原技能仍在回收站：{e}"),
            None => "现有内容未覆盖".into(),
        }));
    }
    Ok(plan.key.clone())
}

/// 三种市场源共用分类定位与更新保护，下载过程不触碰当前版本。
pub fn install_in_library(
    root: &str, kind: &str, repo: &str, reference: &str, owner: &str,
    icon_url: &str, force: bool, category: &str, before_commit: impl FnOnce() -> Result<(), String>,
) -> Result<String, String> {
    if !Path::new(root).is_absolute() { return Err("技能库必须使用绝对路径".into()); }
    let name = reference.rsplit('/').next().unwrap_or("");
    let plan = prepare_install(root, name, force, category)?;
    let archive = Path::new(root).join("_archive");
    checked_library_dir(Path::new(root), &archive)?;
    std::fs::create_dir_all(&archive).map_err(|e| e.to_string())?;
    let unique = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let staging = archive.join(format!("install-{}-{unique}", std::process::id()));
    std::fs::create_dir(&staging).map_err(|e| e.to_string())?;
    let stage_root = staging.to_string_lossy();
    let result = (|| {
        let key = match kind {
            "clawhub" => {
                let supplied = reference.split_once('/').map(|(owner, _)| owner).unwrap_or("");
                clawhub_install(name, if owner.is_empty() { supplied } else { owner }, &stage_root, icon_url)?
            }
            "github" => github_install(repo, reference, &stage_root)?,
            "skills-sh" => github_install_named(owner, None, &stage_root, name)?,
            "skillsmp" => skillsmp::install(owner, name, &stage_root)?,
            "skillhub" => skillhub_install(name, owner, &stage_root, icon_url)?,
            "modelscope" => super::modelscope::install(owner, &stage_root)?,
            _ => return Err(format!("未知源类型: {kind}")),
        };
        before_commit()?;
        // 再查同名条目，保护下载期间新增或移入其他分类的技能。
        let current = scan::find_skill_key(root, name)?;
        if current.as_deref() != plan.fingerprint.as_ref().map(|_| plan.key.as_str()) {
            return Err("技能库在下载期间发生变化，未覆盖，请刷新重试".into());
        }
        commit_install(root, &plan, &staging.join(key))
    })();
    // 只清理本次独占创建的暂存目录，不遍历技能库或外部链接。
    if !super::deploy::is_junction(&staging) { let _ = std::fs::remove_dir_all(&staging); }
    result
}

// ================= 基础工具 =================

/// 调用 curl 执行 GET，返回字节
fn http_get(url: &str) -> Result<Vec<u8>, String> {
    let out = crate::commands::hidden_command("curl")
        .args(["-sL", "--max-time", "60", "-A", UA, url])
        .output()
        .map_err(|e| format!("调用 curl 失败: {e}"))?;
    if !out.status.success() {
        return Err(format!("HTTP 请求失败 {}: {}", url, out.status));
    }
    Ok(out.stdout)
}

fn http_get_text(url: &str) -> Result<String, String> {
    let bytes = http_get(url)?;
    String::from_utf8(bytes).map_err(|e| format!("响应不是 UTF-8: {e}"))
}

fn tar_exe() -> &'static str {
    if cfg!(windows) { r"C:\Windows\System32\tar.exe" }
    else if cfg!(target_os = "macos") { "tar" }
    else { "bsdtar" }
}

/// 把 src 目录整体复制到 dst（dst 不能已存在）
pub(crate) fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| format!("创建目录失败: {e}"))?;
    let entries =
        std::fs::read_dir(src).map_err(|e| format!("读取目录失败 {}: {e}", src.display()))?;
    for e in entries.flatten() {
        let p = e.path();
        let name = e.file_name();
        let target = dst.join(&name);
        if p.is_dir() {
            copy_dir_all(&p, &target)?;
        } else {
            std::fs::copy(&p, &target).map_err(|e| format!("复制文件失败 {}: {e}", name.to_string_lossy()))?;
        }
    }
    Ok(())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ================= ClawHub =================

/// ClawHub 搜索（q 为空时浏览默认 feed）
pub fn clawhub_search(query: &str, skills_root: &str) -> Result<Vec<MarketSkill>, String> {
    let installed_names = scan::skill_names(skills_root);
    let q = urlencoding_lite(query);
    let url = format!("{CLAWHUB_BASE}/api/v1/search?q={q}&size={}",super::catalog::PAGE_SIZE);
    let v = super::catalog::json("GET", &url, None)?;
    let mut out = Vec::new();
    if let Some(items) = v.get("results").and_then(|r| r.as_array()) {
        for it in items {
            let reference = it
                .pointer("/install/reference")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            if reference.is_empty() {
                continue;
            }
            // reference 格式 "owner/slug"（全局技能无 owner）
            let (owner, slug) = match reference.split_once('/') {
                Some((o, s)) => (o.to_string(), s.to_string()),
                None => (String::new(), reference.clone()),
            };
            let display_name = it
                .get("displayName")
                .and_then(|x| x.as_str())
                .unwrap_or(&slug)
                .to_string();
            let description = it
                .pointer("/native/skill/summary")
                .or_else(|| it.get("summary"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let downloads = it.get("downloads").and_then(|x| x.as_u64()).unwrap_or(0);
            let updated_ms = it
                .pointer("/metrics/updatedAt")
                .and_then(|x| x.as_u64())
                .unwrap_or(0);
            let installed = installed_names.contains(&slug.to_lowercase());
            // --- 富字段：图标 / 主题 / 精选 / 作者头像 / 安全扫描 / 版本 ---
            let icon = it
                .get("icon")
                .or_else(|| it.pointer("/native/skill/icon"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let topics: Vec<String> = it
                .pointer("/native/skill/topics")
                .or_else(|| it.pointer("/native/skill/categories"))
                .and_then(|x| x.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|t| t.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            let featured = it.get("featured").and_then(|x| x.as_bool()).unwrap_or(false);
            let owner_image = it
                .pointer("/native/owner/image")
                .or_else(|| it.pointer("/owner/image"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let security = it
                .pointer("/trust/upstreamScanners")
                .and_then(|x| x.as_object())
                .map(|m| {
                    let mut has_warn = false;
                    for (_, v) in m {
                        if let Some(st) = v.get("status").and_then(|x| x.as_str()) {
                            if st == "fail" || st == "error" {
                                return "fail".to_string();
                            }
                            if st == "warn" {
                                has_warn = true;
                            }
                        }
                    }
                    if has_warn {
                        "warn".to_string()
                    } else if m.is_empty() {
                        String::new()
                    } else {
                        "pass".to_string()
                    }
                })
                .unwrap_or_default();
            // 真实最新版本号（顶层 version 字段）；stats.versions 是版本总数，不能当版本号
            let version = it
                .get("version")
                .and_then(|x| x.as_str())
                .filter(|x| !x.is_empty())
                .map(|v| format!("v{v}"))
                .unwrap_or_default();
            // 官方分类与 star 数。
            // 注意：ClawHub 的 icon 字段恒为 null（该平台不提供技能图标），
            // 前端改用 publisher/owner 头像作为官方视觉。
            let category = it
                .pointer("/native/skill/categories")
                .and_then(|x| x.as_array())
                .and_then(|a| a.first())
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let stars = it
                .pointer("/native/skill/stats/stars")
                .and_then(|x| x.as_u64())
                .unwrap_or(0);
            out.push(MarketSkill {
                name: slug,
                display_name,
                description,
                downloads,
                updated_ts: updated_ms / 1000,
                installed,
                reference: reference.clone(),
                owner,
                icon,
                version,
                topics,
                featured,
                owner_image,
                source_kind: "clawhub".into(),
                security,
                icon_url: String::new(),
                category,
                stars,
            });
        }
    }
    Ok(out)
}

/// 把 ClawHub 列表接口的一个 items 数组转换成 MarketSkill
fn clawhub_list_items(
    v: &serde_json::Value,
    skills_root: &str,
) -> (Vec<MarketSkill>, Option<String>) {
    let installed_names = scan::skill_names(skills_root);
    let mut out = Vec::new();
    for it in v.get("items").and_then(|x| x.as_array()).unwrap_or(&vec![]) {
        let slug = it.get("slug").and_then(|x| x.as_str()).unwrap_or("");
        if slug.is_empty() {
            continue;
        }
        let owner = it
            .get("ownerHandle")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let downloads = it
            .pointer("/stats/downloads")
            .and_then(|x| x.as_u64())
            .unwrap_or(0);
        let stars = it.pointer("/stats/stars").and_then(|x| x.as_u64()).unwrap_or(0);
        let topics: Vec<String> = it
            .get("topics")
            .and_then(|x| x.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|t| t.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        out.push(MarketSkill {
            name: slug.to_string(),
            display_name: it
                .get("displayName")
                .and_then(|x| x.as_str())
                .filter(|x| !x.is_empty())
                .unwrap_or(slug)
                .to_string(),
            description: it
                .get("summary")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string(),
            downloads,
            updated_ts: it
                .get("updatedAt")
                .and_then(|x| x.as_u64())
                .unwrap_or(0)
                / 1000,
            installed: installed_names.contains(&slug.to_lowercase()),
            reference: if owner.is_empty() {
                slug.to_string()
            } else {
                format!("{owner}/{slug}")
            },
            owner,
            icon: String::new(),
            version: it
                .pointer("/tags/latest")
                .and_then(|x| x.as_str())
                .map(|v| format!("v{v}"))
                .unwrap_or_default(),
            topics: topics.clone(),
            featured: false,
            owner_image: String::new(),
            source_kind: "clawhub".into(),
            security: String::new(),
            icon_url: String::new(),
            category: topics.first().cloned().unwrap_or_default(),
            stars,
        });
    }
    let cursor = v
        .get("nextCursor")
        .and_then(|x| x.as_str())
        .map(String::from)
        .filter(|c| !c.is_empty());
    (out, cursor)
}

/// 拉取一个排序维度下的指定页（page 从 1 开始，单页约 25 条）。
/// cursor 只能顺序前进，取第 N 页需要从第 1 页逐步走过去；
/// 首页只需 1 个请求，配合前端懒加载把首次打开的耗时压到最低。
fn clawhub_fetch_page(
    sort: &str,
    page: u32,
    skills_root: &str,
) -> Result<Vec<MarketSkill>, String> {
    let mut cursor: Option<String> = None;
    for p in 1..=page {
        let url = match &cursor {
            Some(c) => format!(
                "{CLAWHUB_BASE}/api/v1/skills?sort={sort}&cursor={}",
                urlencoding_lite(c)
            ),
            None => format!("{CLAWHUB_BASE}/api/v1/skills?sort={sort}"),
        };
        let body = http_get_text(&url)?;
        let v: serde_json::Value =
            serde_json::from_str(&body).map_err(|e| format!("解析 ClawHub 列表失败: {e}"))?;
        let (items, next) = clawhub_list_items(&v, skills_root);
        cursor = next;
        if p == page {
            return Ok(items);
        }
        if cursor.is_none() {
            return Ok(Vec::new());
        }
    }
    Ok(Vec::new())
}

/// ClawHub 默认推荐 feed：列表接口 `/api/v1/skills` 不带关键词也能查。
/// 按「下载量」和「star 数」两条线并行取第 page 页（首次只取第 1 页，约 50 条，
/// 用户滚到底部再翻页），合并去重后作为各分类的精选推荐。
/// 列表项没有官方分类字段，用首个 topic 充当分组维度。
pub fn clawhub_browse(skills_root: &str, page: u32) -> Result<Vec<MarketSkill>, String> {
    let page = page.max(1);
    let root_a = skills_root.to_string();
    let root_b = skills_root.to_string();
    let h_dl = std::thread::spawn(move || clawhub_fetch_page("downloads", page, &root_a));
    let h_star = std::thread::spawn(move || clawhub_fetch_page("stars", page, &root_b));
    // join() 返回 Result<Result<Vec,_>,_>：外层是线程 panic，内层是任务本身的错误
    let dl = h_dl.join().map_err(|_| "线程异常".to_string())??;
    let star = h_star.join().map_err(|_| "线程异常".to_string())??;

    let mut merged: Vec<MarketSkill> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for s in dl.into_iter().chain(star) {
        if seen.insert(s.name.clone()) {
            merged.push(s);
        }
    }
    // 合并后整体按下载量降序，前端再按分类分组
    merged.sort_by_key(|item| std::cmp::Reverse(item.downloads));
    Ok(merged)
}

/// 页号到游标的转换只前进一步；后续翻页复用公开响应缓存。
pub fn clawhub_page(root:&str,page:u32)->Result<(Vec<MarketSkill>,Option<String>),String>{
    static CURSORS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<u32,(std::time::Instant,Option<String>)>>> = std::sync::OnceLock::new();
    let cache=CURSORS.get_or_init(||std::sync::Mutex::new(std::collections::HashMap::new()));
    let cursor=if page==1{None}else{
        let cache=cache.lock().unwrap();
        cache.get(&page).filter(|(when,_)|when.elapsed()<std::time::Duration::from_secs(300)).map(|(_,v)|v.clone()).ok_or("分页已过期，请刷新来源后重试")?
    };
    let mut url=url::Url::parse(&format!("{CLAWHUB_BASE}/api/v1/skills")).unwrap();
    url.query_pairs_mut().append_pair("sort","downloads").append_pair("limit",&super::catalog::PAGE_SIZE.to_string());
    if let Some(cursor)=cursor{url.query_pairs_mut().append_pair("cursor",&cursor);}
    let value=super::catalog::json("GET",url.as_str(),None)?;
    let (rows,next)=clawhub_list_items(&value,root);
    let mut cache=cache.lock().unwrap();cache.retain(|_,(when,_)|when.elapsed()<std::time::Duration::from_secs(300));
    if cache.len()>256{cache.clear();}cache.insert(page+1,(std::time::Instant::now(),next.clone()));
    Ok((rows,next))
}

/// ClawHub 下载安装：zip 解压后内容直接拷贝到 skills_root/{slug}
/// icon_url：市场卡片展示的图（ClawHub 无技能图标时为发布者头像），装完落盘
pub fn clawhub_install(
    slug: &str,
    owner: &str,
    skills_root: &str,
    icon_url: &str,
) -> Result<String, String> {
    if slug.is_empty() || slug.contains('/') || slug.contains("..") {
        return Err(format!("非法 slug: {slug}"));
    }
    let target = Path::new(skills_root).join(slug);
    if target.exists() || scan::find_skill_key(skills_root, slug)?.is_some() {
        return Err(format!("技能库已存在同名技能「{slug}」，请先处理冲突"));
    }
    let mut url = format!("{CLAWHUB_BASE}/api/download?slug={}", urlencoding_lite(slug));
    if !owner.is_empty() {
        url.push_str(&format!("&ownerHandle={}", urlencoding_lite(owner)));
    }
    let bytes = http_get(&url)?;
    if bytes.len() < 4 || &bytes[..2] != b"PK" {
        return Err(format!("下载失败:{}", String::from_utf8_lossy(&bytes[..bytes.len().min(80)])).to_string());
    }
    let tmp = std::env::temp_dir().join(format!("ash_dl_{}", now_secs()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| format!("创建临时目录失败: {e}"))?;
    let zip_path = tmp.join("skill.zip");
    std::fs::write(&zip_path, &bytes).map_err(|e| format!("写临时文件失败: {e}"))?;
    let result = (|| -> Result<(), String> {
        let out = crate::commands::hidden_command(tar_exe())
            .args([
                "-xf",
                &zip_path.to_string_lossy(),
                "-C",
                &tmp.to_string_lossy(),
            ])
            .output()
            .map_err(|e| format!("调用 tar 失败: {e}"))?;
        if !out.status.success() {
            return Err(format!("解压失败: {}", String::from_utf8_lossy(&out.stderr)));
        }
        // zip 内容平铺在 tmp 根（SKILL.md 等），整目录拷入技能库
        copy_dir_all(&tmp, &target)?;
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    result?;
    // 官方图（或发布者头像）落盘：失败不阻塞安装
    if !icon_url.trim().is_empty() {
        let _ = ensure_skill_icon(slug, icon_url.trim(), skills_root);
    }
    Ok(slug.to_string())
}


// ================= 腾讯 SkillHub =================

/// 腾讯 SkillHub 官方 HTTP 接口。
/// 搜索直连（免去本地 Python CLI 的启动开销与控制台窗口）；
/// 安装仍走本地 CLI，以保留其签名校验链路。
const SKILLHUB_API: &str = "https://api.skillhub.cn";

const SKILLHUB_INSTALL_HINT: &str = "curl -fsSL https://skillhub-1388575217.cos.ap-guangzhou.myqcloud.com/install/install.sh | bash";

/// 本机腾讯 SkillHub CLI 路径（官方安装器装在 ~/.skillhub/skills_store_cli.py）
fn skillhub_cli_path() -> Result<PathBuf, String> {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map_err(|_| "无法定位用户主目录".to_string())?;
    let p = Path::new(&home).join(".skillhub").join("skills_store_cli.py");
    if p.is_file() {
        Ok(p)
    } else {
        Err(format!(
            "未检测到腾讯 SkillHub CLI（{}）。\n请先安装：{SKILLHUB_INSTALL_HINT}",
            p.display()
        ))
    }
}

/// 调用 python 执行 skillhub CLI。
///
/// 必须强制 UTF-8：CLI 收尾会 `print("✓ Installed: …")`，而 GUI 进程继承的
/// 系统环境里 python 默认输出编码是 GBK，该字符无法编码 → UnicodeEncodeError
/// → 退出码非零。此时技能其实已经装好，属于「假失败」。
/// `PYTHONUTF8=1` 同时覆盖 stdin/stdout/stderr，`PYTHONIOENCODING` 兜底。
fn run_skillhub(args: &[&str]) -> Result<String, String> {
    let cli = skillhub_cli_path()?;
    let py = if cfg!(windows) { "python" } else { "python3" };
    let out = crate::commands::hidden_command(py)
        .arg(&cli)
        .args(args)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .output()
        .map_err(|e| format!("调用 skillhub CLI 失败: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "skillhub 命令失败: {}",
            skillhub_err_message(&out.stderr)
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// 从 CLI 的 stderr 中提取真正有价值的错误信息。
///
/// CLI 把进度提示（`info:`、`Downloading:`）和错误写在同一流里，直接取第一行
/// 往往只拿到噪音。这里优先取 `Error:` 行；没有就退回最后一行（异常结论行）。
fn skillhub_err_message(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if let Some(e) = lines.iter().find(|l| l.starts_with("Error:")) {
        return (*e).to_string();
    }
    lines
        .last()
        .map(|s| s.to_string())
        .unwrap_or_else(|| "未知错误".to_string())
}

/// 腾讯 SkillHub 搜索：直连官方搜索接口。
/// 相比调用本地 Python CLI（实测约 1.9s，且会弹出控制台窗口），直连约 0.5s，
/// 且能拿到 icon_url / category / downloads / stars / 官方中文描述等原始字段。
/// page 从 1 开始（服务端每页 60 条，前端用「加载更多」翻页）。
pub fn skillhub_search(query: &str, skills_root: &str, page: u32) -> Result<Vec<MarketSkill>, String> {
    skillhub_page(query,skills_root,page).map(|(rows,_)|rows)
}

pub fn skillhub_page(query:&str,skills_root:&str,page:u32)->Result<(Vec<MarketSkill>,u64),String>{
    // 官网当前使用 /api/skills；旧 /api/v1/search 会忽略 page/offset，重复返回首批。
    let mut url=url::Url::parse(&format!("{SKILLHUB_API}/api/skills")).unwrap();
    url.query_pairs_mut().append_pair("page",&page.max(1).to_string()).append_pair("pageSize",&super::catalog::PAGE_SIZE.to_string())
        .append_pair("sortBy","downloads").append_pair("order","desc");
    if !query.trim().is_empty(){url.query_pairs_mut().append_pair("keyword",query.trim());}
    parse_skillhub_page(&super::catalog::json("GET",url.as_str(),None)?,skills_root)
}

fn parse_skillhub_page(v:&serde_json::Value,skills_root:&str)->Result<(Vec<MarketSkill>,u64),String>{
    if v["code"]!=0{return Err("腾讯 SkillHub 未返回有效目录，请稍后重试".into());}
    let installed_names=scan::skill_names(skills_root);
    let mut out = Vec::new();
    if let Some(items) = v.pointer("/data/skills").and_then(|r| r.as_array()) {
        for it in items {
            let slug = it.get("slug").and_then(|x| x.as_str()).unwrap_or("");
            if slug.is_empty() {
                continue;
            }
            let display_name = it
                .get("name")
                .or_else(||it.get("displayName"))
                .and_then(|x| x.as_str())
                .filter(|x| !x.is_empty())
                .unwrap_or(slug);
            // 官方双语描述：优先展示中文
            let description = it
                .get("description_zh")
                .and_then(|x| x.as_str())
                .filter(|x| !x.is_empty())
                .or_else(|| it.get("description").and_then(|x| x.as_str()))
                .or_else(|| it.get("summary").and_then(|x| x.as_str()))
                .unwrap_or("")
                .to_string();
            let version = it.get("version").and_then(|x| x.as_str()).unwrap_or("");
            let handle = it
                .pointer("/namespace/handle")
                .and_then(|x| x.as_str())
                .unwrap_or("");
            let owner = if handle.is_empty() {
                it.get("ownerName").or_else(||it.get("owner_name")).and_then(|x| x.as_str()).unwrap_or("")
            } else {
                handle
            };
            out.push(MarketSkill {
                name: slug.to_string(),
                display_name: display_name.to_string(),
                description,
                downloads: it.get("downloads").and_then(|x| x.as_u64()).unwrap_or(0),
                updated_ts: it
                    .get("updated_at")
                    .or_else(|| it.get("updatedAt"))
                    .and_then(|x| x.as_u64())
                    .unwrap_or(0)
                    / 1000,
                installed: installed_names.contains(&slug.to_lowercase()),
                reference: slug.to_string(),
                owner: owner.to_string(),
                icon: String::new(),
                version: if version.is_empty() {
                    String::new()
                } else {
                    format!("v{version}")
                },
                topics: it
                    .get("tags")
                    .and_then(|x| x.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|t| t.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default(),
                featured: false,
                owner_image: String::new(),
                source_kind: "skillhub".into(),
                security: String::new(),
                icon_url: it
                    .get("iconUrl")
                    .or_else(||it.get("icon_url"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                category: it
                    .get("category")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string(),
                stars: it.get("stars").and_then(|x| x.as_u64()).unwrap_or(0),
            });
        }
    }
    Ok((out,v.pointer("/data/total").and_then(|n|n.as_u64()).ok_or("腾讯目录缺少总数")?))
}

/// 按公开 slug 读取官方详情、文件清单与 SKILL.md；文件预览失败时仍返回详情。
pub fn skillhub_detail(slug: &str, namespace: Option<&str>) -> Result<crate::models::MarketSkillDetail, String> {
    use crate::models::{MarketSkillDetail, MarketSkillFile};

    let slug = slug.trim();
    if slug.is_empty() || slug.len() > 200 || slug.contains("..") || slug.contains('/') || slug.contains('\\') {
        return Err("无效的技能标识".into());
    }
    let base = format!("{SKILLHUB_API}/api/v1/skills/{}", urlencoding_lite(slug));
    let namespace=namespace.filter(|s|!s.is_empty());
    if let Some(namespace)=namespace{scan::validate_category(namespace)?;}
    let scoped=|url:String|{let mut url=url::Url::parse(&url).unwrap();if let Some(namespace)=namespace{url.query_pairs_mut().append_pair("namespace",namespace);}url.to_string()};
    let body = http_get_text(&scoped(base.clone()))?;
    let response: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("解析 SkillHub 详情失败: {e}"))?;
    let skill = response.get("skill").ok_or_else(|| {
        response
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("SkillHub 未返回技能详情")
            .to_string()
    })?;
    let latest = response.get("latestVersion");
    let owner = response.get("owner");
    let string = |value: Option<&serde_json::Value>| {
        value.and_then(|v| v.as_str()).unwrap_or("").to_string()
    };
    let number = |value: Option<&serde_json::Value>| {
        value.and_then(|v| v.as_u64()).unwrap_or(0)
    };
    let labels = skill.get("labels");
    let mut detail = MarketSkillDetail {
        description: string(
            skill
                .get("summary_zh")
                .filter(|v| v.as_str().is_some_and(|s| !s.is_empty()))
                .or_else(|| skill.get("summary")),
        ),
        version: string(latest.and_then(|v| v.get("version"))),
        changelog: string(latest.and_then(|v| v.get("changelog"))),
        owner_name: string(owner.and_then(|v| v.get("displayName"))),
        publisher_source: string(skill.get("source")),
        category: string(skill.get("category")),
        downloads: number(skill.pointer("/stats/downloads")),
        stars: number(skill.pointer("/stats/stars")),
        installs: number(skill.pointer("/stats/installs")),
        versions: number(skill.pointer("/stats/versions")),
        created_ts: number(skill.get("createdAt")) / 1000,
        updated_ts: number(skill.get("updatedAt")) / 1000,
        requires_api_key: labels
            .and_then(|v| v.get("requires_api_key"))
            .and_then(|v| v.as_str())
            .map(|v| v == "true"),
        pricing_type: string(labels.and_then(|v| v.get("pricing_type"))),
        files: Vec::new(),
        skill_md: String::new(),
        preview_error: String::new(),
    };
    let version_query = if detail.version.is_empty() {
        String::new()
    } else {
        format!("version={}", urlencoding_lite(&detail.version))
    };
    let files_url = if version_query.is_empty() {
        format!("{base}/files")
    } else {
        format!("{base}/files?{version_query}")
    };
    match http_get_text(&scoped(files_url)) {
        Ok(body) => {
            match serde_json::from_str::<serde_json::Value>(&body) {
                Ok(response) => {
                    if let Some(error) = response.get("error").and_then(|v| v.as_str()) {
                        detail.preview_error = error.to_string();
                        return Ok(detail);
                    }
                    detail.files = response
                        .get("files")
                        .and_then(|v| v.as_array())
                        .into_iter()
                        .flatten()
                        .filter_map(|file| Some(MarketSkillFile {
                            path: file.get("path")?.as_str()?.to_string(),
                            size_bytes: number(file.get("size")),
                        }))
                        .collect();
                    if detail.files.iter().any(|file| file.path.eq_ignore_ascii_case("SKILL.md")) {
                        let file_url = if version_query.is_empty() {
                            format!("{base}/file?path=SKILL.md")
                        } else {
                            format!("{base}/file?path=SKILL.md&{version_query}")
                        };
                        match http_get_text(&scoped(file_url)) {
                            Ok(content) if !content.trim_start().starts_with("{\"error\"") => {
                                detail.skill_md = content;
                            }
                            Ok(_) => detail.preview_error = "官方文件预览暂时不可用".into(),
                            Err(error) => detail.preview_error = error,
                        }
                    } else {
                        detail.preview_error = "该技能没有公开 SKILL.md 预览".into();
                    }
                }
                Err(error) => detail.preview_error = format!("解析文件清单失败: {error}"),
            }
        }
        Err(error) => detail.preview_error = error,
    }
    Ok(detail)
}

/// 腾讯 SkillHub 安装：CLI install --namespace --dir
/// 注意：CLI 实际安装到 skills_root/@<namespace>/<slug> 的嵌套结构
pub fn skillhub_install(
    public_slug: &str,
    namespace: &str,
    skills_root: &str,
    icon_url: &str,
) -> Result<String, String> {
    let slug = public_slug.trim();
    if slug.is_empty() || slug.contains("..") || slug.contains(['/', '\\']) {
        return Err(format!("非法技能名: {public_slug}"));
    }
    let ns = namespace.trim();
    scan::validate_category(ns)?;
    // 冲突检查：平铺路径与 @namespace 嵌套路径都不能已存在
    let flat = Path::new(skills_root).join(slug);
    let nested = if ns.is_empty() {
        flat.clone()
    } else {
        Path::new(skills_root).join(format!("@{ns}")).join(slug)
    };
    if flat.exists() || nested.exists() || scan::find_skill_key(skills_root, slug)?.is_some() {
        return Err(format!("技能库已存在同名技能「{slug}」，请先处理冲突"));
    }
    let mut args = vec!["install", slug, "--dir", skills_root];
    if !ns.is_empty() {
        args.push("--namespace");
        args.push(ns);
    }
    // CLI 的失败有可能发生在「安装已完成、只是收尾输出报错」之后
    // （典型是 GBK 环境下打印 "✓ Installed" 抛 UnicodeEncodeError）。
    // 因此只要目标目录已落盘，就认定安装成功，不再把假失败抛给用户。
    match run_skillhub(&args) {
        Ok(text) => {
            if !nested.is_dir() && !flat.is_dir() {
                return Err(format!(
                    "skillhub 报告成功但未找到安装目录：{} 或 {}。\n{}",
                    nested.display(),
                    flat.display(),
                    text.lines().take(3).collect::<Vec<_>>().join("\n")
                ));
            }
        }
        Err(e) => {
            if !nested.is_dir() && !flat.is_dir() {
                return Err(e);
            }
        }
    }
    // 将 CLI 的 namespace 层归一化，最终分类位置由 install_in_library 统一决定。
    if nested.is_dir() && !flat.exists() {
        std::fs::rename(&nested, &flat).map_err(|e| {
            format!(
                "安装成功，但从 {} 归位到 {} 失败: {e}",
                nested.display(),
                flat.display()
            )
        })?;
        // 搬走后 @namespace 目录若已空，顺手清掉
        if let Some(ns_dir) = nested.parent() {
            if let Ok(mut rd) = std::fs::read_dir(ns_dir) {
                if rd.next().is_none() {
                    let _ = std::fs::remove_dir(ns_dir);
                }
            }
        }
    }
    // 官方图标落盘：失败不阻塞安装（图标只是锦上添花）
    if !icon_url.trim().is_empty() {
        let _ = ensure_skill_icon(slug, icon_url.trim(), skills_root);
    }
    Ok(slug.to_string())
}
// ================= GitHub 仓库源 =================

/// 只列出真实 SKILL.md，排除技能内部的 references/evals 示例及重复副本。
fn github_skill_paths(tree: &serde_json::Value, subpath: &str) -> Result<Vec<String>, String> {
    if tree["truncated"].as_bool() == Some(true) { return Err("仓库目录过大，GitHub 返回了截断结果，请配置更小的技能源".into()); }
    let rows = tree["tree"].as_array().ok_or("GitHub 响应缺少目录树")?;
    let sub = subpath.trim_matches('/');
    let mut paths: Vec<String> = rows.iter().filter(|row| row["type"] == "blob")
        .filter_map(|row| row["path"].as_str())
        .filter_map(|path| path.strip_suffix("/SKILL.md"))
        .filter(|path| sub.is_empty() || *path == sub || path.starts_with(&format!("{sub}/")))
        .filter(|path| !path.split('/').any(|p| p.starts_with('.') || ["node_modules", "_archive"].contains(&p)))
        .map(str::to_owned).collect();
    paths.sort_by_key(|p| (p.matches('/').count(), p.clone()));
    let mut out: Vec<String> = Vec::new();
    let mut boundaries = std::collections::HashSet::new();
    for path in paths {
        if !path.match_indices('/').any(|(index,_)| boundaries.contains(&path[..index])) {
            boundaries.insert(path.clone()); out.push(path);
        }
    }
    out.sort();
    Ok(out)
}

#[tauri::command]
pub async fn market_github_detail(repo: String, path: String) -> Result<MarketSkillDetail, String> {
    if !skills_sh::valid_repo(&repo) { return Err("GitHub 仓库格式无效".into()); }
    scan::validate_category_path(&path)?;
    if path.is_empty() { return Err("技能路径为空".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("https://api.github.com/repos/{repo}/contents/{path}/SKILL.md");
        let body = http_get_text(&url)?;
        let value: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
        if value["encoding"] != "base64" { return Err("GitHub 未返回可预览的技能正文".into()); }
        let encoded: String = value["content"].as_str().unwrap_or_default().chars().filter(|c| !c.is_whitespace()).collect();
        let content = String::from_utf8(scan::b64_decode(&encoded)?).map_err(|e| e.to_string())?;
        Ok(MarketSkillDetail { description: scan::extract_description(&content), skill_md: content,
            owner_name: repo, files: vec![MarketSkillFile {path:"SKILL.md".into(),size_bytes:value["size"].as_u64().unwrap_or(0)}],
            ..Default::default() })
    }).await.map_err(|e| e.to_string())?
}

pub fn github_list(repo: &str, subpath: &str, skills_root: &str) -> Result<Vec<MarketSkill>, String> {
    if !skills_sh::valid_repo(repo) { return Err("GitHub 仓库格式无效".into()); }
    scan::validate_category_path(subpath)?;
    let tree = super::catalog::json("GET", &format!("https://api.github.com/repos/{repo}/git/trees/HEAD?recursive=1"), None)?;
    let paths = github_skill_paths(&tree, subpath)?;
    let installed_names = scan::skill_names(skills_root);
    let stars = 0;
    Ok(paths.into_iter().map(|path| {
        let name = path.rsplit('/').next().unwrap_or(&path).to_string();
        let relative = path.strip_prefix(subpath.trim_matches('/')).unwrap_or(&path).trim_matches('/');
        let category = relative.split_once('/').map(|(c, _)| c).unwrap_or("github");
        MarketSkill {
            installed: installed_names.contains(&name.to_lowercase()),
            reference: path.clone(), display_name: name.clone(), name,
            description: format!("{repo} 仓库技能 · {path}。使用要求请查看来源中的 SKILL.md。"),
            downloads: 0, updated_ts: 0, owner: repo.into(), icon: String::new(), version: String::new(),
            topics: vec![path.clone()], featured: false,
            owner_image: format!("https://github.com/{}.png", repo.split('/').next().unwrap_or_default()),
            source_kind: "github".into(), security: String::new(), icon_url: String::new(),
            category: category.into(), stars,
        }
    }).collect())
}

/// GitHub 仓库安装：下载 tarball → 解压 → 拷贝对应技能目录
pub fn github_install(repo: &str, skill_path: &str, skills_root: &str) -> Result<String, String> {
    let name = skill_path.rsplit('/').next().unwrap_or(skill_path);
    github_install_named(repo, Some(skill_path), skills_root, name)
}

// ================= 通用 Git 仓库导入 =================

#[derive(Clone, serde::Serialize)]
pub struct GitSkillCandidate {
    pub name: String,
    pub path: String,
    pub description: String,
}

fn valid_git_url(url: &str) -> bool {
    let url = url.trim();
    !url.is_empty()
        && url.len() <= 2048
        && !url.starts_with('-')
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && (url.starts_with("https://")
            || url.starts_with("http://")
            || url.starts_with("ssh://")
            || url.starts_with("git://")
            || url.starts_with("file://")
            || (url.starts_with("git@") && url.contains(':')))
}

fn valid_git_reference(reference: &str) -> bool {
    let reference = reference.trim();
    reference.len() <= 200
        && !reference.starts_with('-')
        && !reference.chars().any(|c| c.is_control() || c.is_whitespace() || "<>\\".contains(c))
}

/// 浅克隆到独立临时目录；调用方持有 TempRepo，Drop 时清理。凭据提示一律关闭，
/// 私有仓库由本机已有 SSH key / credential helper 决定，本工具不读取也不保存凭据。
struct TempRepo {
    path: PathBuf,
}
impl Drop for TempRepo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn clone_repo(url: &str, reference: &str) -> Result<TempRepo, String> {
    let url = url.trim().trim_end_matches('/');
    if !valid_git_url(url) {
        return Err("请输入有效的 Git 仓库地址（https://、ssh:// 或 git@host:owner/repo.git）".into());
    }
    let reference = reference.trim();
    if !valid_git_reference(reference) {
        return Err("分支或标签名称无效".into());
    }
    let unique = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let dest = std::env::temp_dir().join(format!("ash_git_{}_{unique}", std::process::id()));
    std::fs::create_dir(&dest).map_err(|e| format!("创建临时目录失败: {e}"))?;
    let mut cmd = crate::commands::hidden_command("git");
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .args(["-c", "credential.helper=", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=60", "clone", "--depth", "1", "--single-branch", "--no-tags"]);
    if !reference.is_empty() {
        cmd.args(["--branch", reference]);
    }
    cmd.arg("--").arg(url).arg(&dest);
    let out = cmd.output().map_err(|e| {
        let _ = std::fs::remove_dir_all(&dest);
        format!("调用 git 失败（请确认已安装 Git）: {e}")
    })?;
    if !out.status.success() {
        let _ = std::fs::remove_dir_all(&dest);
        let stderr = String::from_utf8_lossy(&out.stderr);
        let tail: Vec<&str> = stderr.lines().filter(|l| !l.trim().is_empty()).rev().take(4).collect();
        return Err(format!("克隆失败: {}", tail.into_iter().rev().collect::<Vec<_>>().join(" | ")));
    }
    Ok(TempRepo { path: dest })
}

fn collect_git_skills(root: &Path) -> Vec<GitSkillCandidate> {
    fn walk(root: &Path, dir: &Path, depth: usize, visited: &mut usize, out: &mut Vec<GitSkillCandidate>) {
        if depth > 6 || *visited >= 4000 || out.len() >= 500 {
            return;
        }
        *visited += 1;
        let marker = dir.join("SKILL.md");
        if marker.is_file() {
            if let Ok(rel) = dir.strip_prefix(root) {
                let rel = rel.to_string_lossy().replace('\\', "/");
                let (name, _, description, _, _) = scan::read_skill_md_pub(&marker);
                if !rel.is_empty() && !name.is_empty() && !description.is_empty() {
                    out.push(GitSkillCandidate { name, path: rel, description });
                }
            }
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut children: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        children.sort();
        for child in children {
            if !child.is_dir() {
                continue;
            }
            let Some(name) = child.file_name().and_then(|n| n.to_str()) else { continue };
            if matches!(name, ".git" | "node_modules" | "target" | "dist" | "build" | ".next" | ".venv" | "__pycache__") || name.starts_with('.') {
                continue;
            }
            walk(root, &child, depth + 1, visited, out);
        }
    }
    if std::fs::symlink_metadata(root).is_ok_and(|m| m.file_type().is_symlink()) {
        return Vec::new();
    }
    let mut visited = 0;
    let mut out = Vec::new();
    walk(root, root, 0, &mut visited, &mut out);
    out
}

/// 克隆并列出仓库里可作为技能的目录；不执行仓库内任何脚本。
#[tauri::command]
pub async fn git_repo_preview(url: String, reference: String) -> Result<Vec<GitSkillCandidate>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let repo = clone_repo(&url, &reference)?;
        Ok(collect_git_skills(&repo.path))
    })
    .await
    .map_err(|e| format!("读取仓库任务失败: {e}"))?
}

/// 把仓库中明确勾选的技能复制进中央仓库；逐个定位并遵循同名冲突与分类校验。
#[tauri::command]
pub async fn git_install_skills(
    url: String, reference: String, paths: Vec<String>, category: String, force: bool, skills_root: String,
) -> Result<Vec<String>, String> {
    if skills_root.is_empty() || !Path::new(&skills_root).is_absolute() {
        return Err("中央技能库位置无效".into());
    }
    if paths.is_empty() || paths.len() > 100 {
        return Err("请选择要安装的技能".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let repo = clone_repo(&url, &reference)?;
        let root_canon = std::fs::canonicalize(&repo.path).map_err(|e| e.to_string())?;
        let archive = Path::new(&skills_root).join("_archive");
        checked_library_dir(Path::new(&skills_root), &archive)?;
        std::fs::create_dir_all(&archive).map_err(|e| e.to_string())?;
        let unique = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
        let staging = archive.join(format!("git-install-{}-{unique}", std::process::id()));
        std::fs::create_dir(&staging).map_err(|e| e.to_string())?;
        let result = (|| -> Result<Vec<String>, String> {
            let candidates = collect_git_skills(&repo.path);
            let mut installed = Vec::new();
            for chosen in &paths {
                validate_repository_path(chosen)?;
                let Some(candidate) = candidates.iter().find(|c| &c.path == chosen) else {
                    return Err(format!("仓库中不存在技能目录: {chosen}"));
                };
                let source = root_canon.join(chosen);
                let canonical = std::fs::canonicalize(&source).map_err(|e| e.to_string())?;
                if !canonical.starts_with(&root_canon) || !canonical.join("SKILL.md").is_file() {
                    return Err(format!("技能路径无效: {chosen}"));
                }
                let folder = source.file_name().and_then(|n| n.to_str()).unwrap_or(&candidate.name);
                let plan = prepare_install(&skills_root, folder, force, &category)?;
                let staged = staging.join(format!("skill-{}", installed.len()));
                copy_dir_all(&canonical, &staged)?;
                installed.push(commit_install(&skills_root, &plan, &staged)?);
            }
            Ok(installed)
        })();
        let _ = std::fs::remove_dir_all(&staging);
        result
    })
    .await
    .map_err(|e| format!("安装任务失败: {e}"))?
}

pub(crate) fn extract_github_skill(archive: &Path, destination: &Path, skill_path: Option<&str>, name: &str) -> Result<PathBuf, String> {
    std::fs::create_dir_all(destination).map_err(|e| format!("创建解压目录失败: {e}"))?;
    // Locate using only skill markers first. Unrelated repository files can
    // contain Unix symlinks (e.g. Vercel's root CLAUDE.md), which Windows tar
    // cannot create without extra privileges and must not block this skill.
    let markers = crate::commands::hidden_command(tar_exe())
        .arg("-xzf").arg(archive).arg("-C").arg(destination)
        .args(["--include", "*/SKILL.md"])
        .output().map_err(|e| format!("调用 tar 失败: {e}"))?;
    if !markers.status.success() {
        return Err(format!("读取仓库技能标记失败: {}", String::from_utf8_lossy(&markers.stderr)));
    }
    let tops = std::fs::read_dir(destination).map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        .into_iter().filter(|entry| entry.path().is_dir()).map(|entry| entry.path()).collect::<Vec<_>>();
    if tops.len() != 1 { return Err("tarball 结构异常：需要唯一的仓库顶层目录".into()); }
    let top = &tops[0];
    let discovered;
    let path = if let Some(path) = skill_path { path } else {
        discovered = skills_sh::resolve_archive_path(top, name)?;
        &discovered
    };
    let source = top.join(path);
    if !source.join("SKILL.md").is_file() { return Err("原仓库技能目录缺少 SKILL.md，未安装".into()); }
    let selected = source.strip_prefix(destination).map_err(|_| "技能不在临时仓库内")?.to_string_lossy().replace('\\', "/");
    let content = crate::commands::hidden_command(tar_exe())
        .arg("-xzf").arg(archive).arg("-C").arg(destination).arg("--").arg(&selected)
        .output().map_err(|e| format!("调用 tar 失败: {e}"))?;
    if !content.status.success() {
        return Err(format!("解压所选技能失败（技能内可能含不兼容的链接）: {}", String::from_utf8_lossy(&content.stderr)));
    }
    Ok(source)
}

fn github_install_named(repo: &str, skill_path: Option<&str>, skills_root: &str, name: &str) -> Result<String, String> {
    github_install_named_at(repo, skill_path, skills_root, name, "HEAD")
}

fn validate_repository_path(path: &str) -> Result<(), String> {
    if path.len()>1024 || (!path.is_empty() && path.split('/').any(|part|part.is_empty() || part=="." || part==".." || part.chars().any(|c|c.is_control() || "<>:\"\\|?*".contains(c)))) {
        return Err("仓库技能路径无效".into());
    }
    Ok(())
}

pub(crate) fn github_install_named_at(repo: &str, skill_path: Option<&str>, skills_root: &str, name: &str, revision: &str) -> Result<String, String> {
    let repo = repo.trim_matches('/');
    if !skills_sh::valid_repo(repo) { return Err("GitHub 仓库格式应为 owner/repo".into()); }
    scan::validate_category(name)?;
    if let Some(path) = skill_path { validate_repository_path(path)?; }
    let target = Path::new(skills_root).join(name);
    if target.exists() || scan::find_skill_key(skills_root, name)?.is_some() {
        return Err(format!("技能库已存在同名技能「{name}」，请先处理冲突"));
    }
    let bytes = http_get(&format!("https://codeload.github.com/{repo}/tar.gz/{}", urlencoding_lite(revision)))?;
    let unique = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let tmp = std::env::temp_dir().join(format!("ash_dl_{}_{unique}", std::process::id()));
    std::fs::create_dir(&tmp).map_err(|e| format!("创建临时目录失败: {e}"))?;
    let tgz = tmp.join("repo.tar.gz");
    std::fs::write(&tgz, &bytes).map_err(|e| format!("写临时文件失败: {e}"))?;
    let result = (|| -> Result<(), String> {
        let ex = tmp.join("ex");
        let src = extract_github_skill(&tgz, &ex, skill_path, name)?;
        copy_dir_all(&src, &target)?;
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    result?;
    Ok(name.to_string())
}

/// 极简 URL 编码（字母数字和 -_.~ 之外全部转 %XX）
fn urlencoding_lite(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// 供翻译等其他模块复用
pub fn urlencoding_lite_pub(s: &str) -> String {
    urlencoding_lite(s)
}

// ================= 官方图标落盘 =================

/// 把市场里的官方图标下载保存为技能目录的 `_icon.<ext>`，
/// 这样本地扫描（find_icon_b64）就能直接识别，离线也有官方图标。
/// 已有任一可识别图标文件时直接跳过。
pub fn ensure_skill_icon(slug: &str, icon_url: &str, skills_root: &str) -> Result<String, String> {
    if slug.is_empty() || slug.contains("..") || slug.contains(['/', '\\']) {
        return Err(format!("非法技能名: {slug}"));
    }
    if icon_url.is_empty() || !icon_url.starts_with("http") {
        return Err("无效的图标地址".into());
    }
    let key = scan::find_skill_key(skills_root, slug)?.ok_or_else(|| format!("技能不存在: {slug}"))?;
    let dir = Path::new(skills_root).join(key);
    if !dir.is_dir() {
        return Err(format!("技能目录不存在: {}", dir.display()));
    }
    // 已有图标（含本地命名约定 _icon.*）就不重复下载
    for stem in ["_icon", "icon", "logo"] {
        for ext in ["png", "svg", "jpg", "jpeg", "webp", "gif", "ico"] {
            if dir.join(format!("{stem}.{ext}")).is_file() {
                return Ok("exists".into());
            }
        }
    }
    let bytes = http_get(icon_url)?;
    if bytes.is_empty() || bytes.len() > 3 * 1024 * 1024 {
        return Err("图标内容为空或超过 3MB".into());
    }
    // 按内容判别格式（比看 URL 扩展名可靠）
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(200)]);
    let ext = if bytes.starts_with(b"\x89PNG") {
        "png"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        "jpg"
    } else if head.trim_start().starts_with("<svg") || head.trim_start().starts_with("<?xml") {
        "svg"
    } else if bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
        "webp"
    } else {
        "png"
    };
    let dest = dir.join(format!("_icon.{ext}"));
    std::fs::write(&dest, &bytes).map_err(|e| format!("写图标失败: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

/// 收编：把 Agent 里的实体技能复制进技能库（含 .system 等系统技能，纯只读复制）
pub fn adopt(skills_dir: &str, dir_name: &str, skills_root: &str) -> Result<String, String> {
    if dir_name.is_empty() || dir_name.starts_with(['.', '_']) || dir_name.contains("..") || dir_name.contains('/') || dir_name.contains('\\') || dir_name.contains(':') {
        return Err(format!("非法目录名: {dir_name}"));
    }
    let src = Path::new(skills_dir).join(dir_name);
    if !src.is_dir() {
        return Err(format!("源目录不存在: {}", src.display()));
    }
    if !src.join("SKILL.md").is_file() { return Err("来源不是标准技能目录".into()); }
    let target = Path::new(skills_root).join(dir_name);
    if std::fs::symlink_metadata(&target).is_ok() || scan::find_skill_key(skills_root, dir_name)?.is_some() {
        return Err(format!("技能库已存在同名技能「{dir_name}」"));
    }
    std::fs::create_dir_all(skills_root).map_err(|e| format!("无法创建技能库：{e}"))?;
    let source = std::fs::canonicalize(&src).map_err(|e| e.to_string())?;
    let root = std::fs::canonicalize(skills_root).map_err(|e| e.to_string())?;
    if root.starts_with(&source) { return Err("不能将技能导入其自身目录内部".into()); }
    // 独占创建目标，避免另一个工具在检查后创建同名技能时被覆盖。
    std::fs::create_dir(&target).map_err(|e| format!("无法创建导入目录（可能存在同名技能）：{e}"))?;
    fn copy_skill(src: &Path, dst: &Path, depth: usize, count: &mut usize) -> Result<(), String> {
        if depth > 24 { return Err("技能目录层级过深".into()); }
        for entry in std::fs::read_dir(src).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name();
            if matches!(name.to_str(), Some(".git" | "node_modules")) { continue; }
            *count += 1;
            if *count > 12_000 { return Err("技能文件超过 12000 项，请先整理来源目录".into()); }
            let path = entry.path();
            let md = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if md.file_type().is_symlink() { return Err(format!("技能内部含外部链接，请先确认并整理：{}", path.display())); }
            let target = dst.join(name);
            if md.is_dir() {
                std::fs::create_dir(&target).map_err(|e| e.to_string())?;
                copy_skill(&path, &target, depth + 1, count)?;
            } else if md.is_file() {
                std::fs::copy(&path, &target).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }
    if let Err(error) = copy_skill(&source, &target, 0, &mut 0) {
        // 只清理刚才独占创建、且从未写入链接的目录。
        let _ = std::fs::remove_dir_all(&target);
        return Err(error);
    }
    Ok(dir_name.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn skillhub_official_page_retains_total_namespace_and_current_fields(){
        let root=crate::commands::test_scratch("skillhub-catalog-page");
        let value=serde_json::json!({"code":0,"data":{"total":125,"skills":[{"slug":"same-name","name":"中文技能","namespace":{"handle":"publisher-one"},"iconUrl":"https://example.org/icon.png","downloads":42},{"slug":"same-name","name":"同名不同发布者","namespace":{"handle":"publisher-two"}}]}});
        let(rows,total)=super::parse_skillhub_page(&value,&root.to_string_lossy()).unwrap();
        assert_eq!(total,125);assert_eq!(rows.len(),2);assert_ne!(rows[0].owner,rows[1].owner);
        assert_eq!(rows[0].display_name,"中文技能");assert_eq!(rows[0].icon_url,"https://example.org/icon.png");
        assert!(super::parse_skillhub_page(&serde_json::json!({"results":[]}),&root.to_string_lossy()).is_err());
        let _=std::fs::remove_dir_all(root);
    }
    #[test]
    fn github_nested_categories_exclude_non_skills_and_internal_examples() {
        let paths = super::github_skill_paths(&serde_json::json!({"tree":[
            {"type":"blob","path":"skills/aiml/agent/demo/SKILL.md"},
            {"type":"blob","path":"skills/aiml/agent/demo/references/example/SKILL.md"},
            {"type":"blob","path":"skills/core/tool/SKILL.md"},
            {"type":"blob","path":"skills/empty/README.md"},
            {"type":"blob","path":"outside/SKILL.md"},
            {"type":"blob","path":".agent/skills/internal/SKILL.md"}
        ]}), "skills").unwrap();
        assert_eq!(paths, vec!["skills/aiml/agent/demo", "skills/core/tool"]);
        assert!(super::github_skill_paths(&serde_json::json!({"tree":[],"truncated":true}), "skills").is_err());
    }

    use super::*;

    #[test]
    fn github_archive_extracts_only_selected_skill_after_metadata_resolution() {
        let root = crate::commands::test_scratch("github_selective_extract");
        let repo = root.join("source/repo-main");
        std::fs::create_dir_all(repo.join("skills/react-best-practices")).unwrap();
        std::fs::create_dir_all(repo.join("skills/other")).unwrap();
        std::fs::write(repo.join("README.md"), "unrelated repository contents").unwrap();
        std::fs::write(repo.join("skills/react-best-practices/SKILL.md"), "---\nname: vercel-react-best-practices\n---").unwrap();
        std::fs::write(repo.join("skills/react-best-practices/reference.txt"), "selected skill resource").unwrap();
        std::fs::write(repo.join("skills/other/SKILL.md"), "---\nname: other\n---").unwrap();
        std::fs::write(repo.join("skills/other/private-resource.txt"), "not selected").unwrap();
        let archive = root.join("repo.tar.gz");
        let created = crate::commands::hidden_command(tar_exe()).arg("-czf").arg(&archive)
            .arg("-C").arg(root.join("source")).arg("repo-main").output().unwrap();
        assert!(created.status.success(), "{}", String::from_utf8_lossy(&created.stderr));
        let extracted = root.join("extracted");
        let selected = extract_github_skill(&archive, &extracted, None, "vercel-react-best-practices").unwrap();
        assert_eq!(std::fs::read_to_string(selected.join("reference.txt")).unwrap(), "selected skill resource");
        assert!(!extracted.join("repo-main/README.md").exists());
        assert!(!extracted.join("repo-main/skills/other/private-resource.txt").exists());
        assert!(extract_github_skill(&archive, &root.join("missing"), None, "not-in-repository").is_err());
        let direct = extract_github_skill(&archive, &root.join("direct"), Some("skills/react-best-practices"), "react-best-practices").unwrap();
        assert_eq!(std::fs::read_to_string(direct.join("reference.txt")).unwrap(), "selected skill resource");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires ASH_GITHUB_ARCHIVE pointing to a downloaded vercel-labs/agent-skills tarball"]
    fn downloaded_vercel_archive_extracts_selected_skill_without_root_symlinks() {
        let archive = std::env::var_os("ASH_GITHUB_ARCHIVE").expect("set ASH_GITHUB_ARCHIVE to downloaded tarball");
        let root = crate::commands::test_scratch("vercel_archive_symlink");
        let selected = extract_github_skill(std::path::Path::new(&archive), &root, None, "vercel-react-best-practices").unwrap();
        let (name, _, _, _, _) = scan::read_skill_md_pub(&selected.join("SKILL.md"));
        assert_eq!(name, "vercel-react-best-practices");
        assert!(selected.join("AGENTS.md").is_file());
        assert!(!root.join("agent-skills-main/CLAUDE.md").exists());
        println!("Selected archive skill extracted successfully: {}", selected.display());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn categorized_install_rejects_duplicates_and_update_preserves_location() {
        let root = crate::commands::test_scratch("categorized_install");
        std::fs::create_dir_all(root.join("外层/开发/再一层/demo")).unwrap();
        std::fs::write(root.join("外层/开发/再一层/demo/SKILL.md"), "---\nname: demo\n---\nold").unwrap();
        let text = root.to_string_lossy();
        assert!(prepare_install(&text, "demo", false, "其他").is_err());
        assert!(adopt(&text, "demo", &text).is_err());
        let plan = prepare_install(&text, "demo", true, "其他").unwrap();
        assert_eq!(plan.key, "外层/开发/再一层/demo");
        let staged = root.join("_archive/staged/demo");
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::write(staged.join("SKILL.md"), "---\nname: demo\n---\nnew").unwrap();
        #[cfg(windows)]
        let link = {
            let link = root.join("_archive/agent/demo");
            super::super::deploy::create_junction(&link, &plan.path).unwrap();
            link
        };
        assert_eq!(commit_install(&text, &plan, &staged).unwrap(), "外层/开发/再一层/demo");
        assert!(std::fs::read_to_string(plan.path.join("SKILL.md")).unwrap().ends_with("new"));
        assert!(std::fs::read_to_string(root.join("_archive/trash/外层/开发/再一层/demo/SKILL.md")).unwrap().ends_with("old"));
        assert!(!root.join("其他/demo").exists());
        #[cfg(windows)]
        { assert!(std::fs::read_to_string(link.join("SKILL.md")).unwrap().ends_with("new")); super::super::deploy::remove_junction(&link).unwrap(); }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn staged_install_protects_modified_skills_and_invalid_downloads() {
        let root = crate::commands::test_scratch("install_modified");
        std::fs::create_dir_all(root.join("分类/demo")).unwrap();
        std::fs::write(root.join("分类/demo/SKILL.md"), "---\nname: demo\n---\nold").unwrap();
        let text = root.to_string_lossy();
        let plan = prepare_install(&text, "demo", true, "").unwrap();
        let stage = root.join("_archive/stage");
        std::fs::create_dir_all(&stage).unwrap();
        assert!(commit_install(&text, &plan, &stage).is_err());
        std::fs::write(stage.join("SKILL.md"), "new").unwrap();
        std::fs::write(plan.path.join("SKILL.md"), "externally modified").unwrap();
        assert!(commit_install(&text, &plan, &stage).unwrap_err().contains("外部修改"));
        assert_eq!(std::fs::read_to_string(plan.path.join("SKILL.md")).unwrap(), "externally modified");
        assert!(!root.join("_archive/trash").exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn new_install_can_use_a_category_and_never_overwrites_an_occupied_path() {
        let root = crate::commands::test_scratch("new_category_install");
        std::fs::create_dir_all(&root).unwrap();
        let text = root.to_string_lossy();
        assert!(prepare_install(&text, "demo", false, "../outside").is_err());
        let plan = prepare_install(&text, "demo", false, "文档").unwrap();
        let stage = root.join("_archive/staged");
        std::fs::create_dir_all(&stage).unwrap();
        std::fs::write(stage.join("SKILL.md"), "---\nname: demo\n---").unwrap();
        assert_eq!(commit_install(&text, &plan, &stage).unwrap(), "文档/demo");
        assert!(commit_install(&text, &plan, &stage).is_err());
        assert!(root.join("文档/demo/SKILL.md").is_file());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn url_encoding() {
        assert_eq!(urlencoding_lite("abc-123"), "abc-123");
        assert_eq!(urlencoding_lite("a b/c"), "a%20b%2Fc");
    }

    #[test]
    fn custom_skill_sources_validate_repo_and_directory_urls() {
        let source = MarketSource { id: "custom-one".into(), name: "团队源".into(), kind: "github".into(), repo: "owner/repo".into(), subpath: "skills/中文".into() };
        assert!(validate_source(source.clone()).is_ok());
        assert!(validate_source(MarketSource { subpath: "../outside".into(), ..source.clone() }).is_err());
        assert!(validate_source(MarketSource { id: "skills-sh".into(), ..source.clone() }).is_err());
        assert!(validate_source(MarketSource { repo: "owner/../outside".into(), ..source.clone() }).is_err());
        let directory = MarketSource { kind: "directory".into(), repo: "https://example.org/skills".into(), ..source };
        assert!(validate_source(directory.clone()).unwrap().subpath.is_empty());
        assert!(validate_source(MarketSource { repo: "javascript:alert(1)".into(), ..directory.clone() }).is_err());
        assert!(validate_source(MarketSource { repo: "https://name:secret@example.org".into(), ..directory }).is_err());
    }

    #[test]
    fn adopt_copies_and_rejects_conflict() {
        let tmp = crate::commands::test_scratch("mkt_test");
        let lib = tmp.join("lib");
        let agent = tmp.join("agent");
        std::fs::create_dir_all(lib.join("existing")).unwrap();
        std::fs::create_dir_all(agent.join("myskill")).unwrap();
        std::fs::write(
            agent.join("myskill").join("SKILL.md"),
            "---\nname: myskill\ndescription: 测试\n---\n正文",
        )
        .unwrap();
        // 正常收编
        let r = adopt(agent.to_str().unwrap(), "myskill", lib.to_str().unwrap());
        assert!(r.is_ok());
        assert!(lib.join("myskill").join("SKILL.md").is_file());
        // 重名拒绝
        let r2 = adopt(agent.to_str().unwrap(), "myskill", lib.to_str().unwrap());
        assert!(r2.is_err());
        let r3 = adopt(agent.to_str().unwrap(), "existing", lib.to_str().unwrap());
        assert!(r3.is_err());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[cfg(windows)]
    #[test]
    fn adopt_refuses_nested_links_and_leaves_source_and_conflicts_intact() {
        let tmp = crate::commands::test_scratch("adopt_link_guard");
        let source = tmp.join("source/demo");
        let root = tmp.join("library");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::create_dir_all(tmp.join("private")).unwrap();
        std::fs::write(source.join("SKILL.md"), "---\nname: demo\ndescription: demo\n---\n").unwrap();
        std::fs::write(tmp.join("private/keep.txt"), "private").unwrap();
        super::super::deploy::create_junction(&source.join("linked"), &tmp.join("private")).unwrap();
        assert!(adopt(&tmp.join("source").to_string_lossy(), "demo", &root.to_string_lossy()).is_err());
        assert!(!root.join("demo").exists());
        assert!(source.join("SKILL.md").is_file());
        assert_eq!(std::fs::read_to_string(tmp.join("private/keep.txt")).unwrap(), "private");
        super::super::deploy::remove_junction(&source.join("linked")).unwrap();
        std::fs::remove_dir_all(tmp).unwrap();
    }

}

#[cfg(test)]
mod e2e_tests {
    use super::*;

    /// 真实网络端到端测试：从 ClawHub 安装一个技能到临时目录
    #[ignore]
    #[test]
    fn clawhub_real_install() {
        let tmp = crate::commands::test_scratch("mkt_e2e");
        std::fs::create_dir_all(&tmp).unwrap();
        let r = clawhub_install("screenshot", "ivangdavila", tmp.to_str().unwrap(), "");
        assert!(r.is_ok(), "安装失败: {:?}", r.err());
        assert!(tmp.join("screenshot").join("SKILL.md").is_file(), "SKILL.md 应存在");
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
