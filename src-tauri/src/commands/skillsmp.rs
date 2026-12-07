//! SkillsMP's documented REST API: https://skillsmp.com/openapi.json
use super::{scan, MarketSkill};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{Manager, State};
use zeroize::Zeroizing;

#[derive(Serialize)]
pub struct Page {
    pub skills: Vec<MarketSkill>,
    pub page: u32,
    pub has_more: bool,
}

#[derive(Deserialize, Serialize, Default)]
struct Access {
    #[serde(default)]
    api_key: String,
}

fn access_file(state: &super::super::AppState) -> Result<PathBuf, String> {
    let dir = state
        .handle
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("skillsmp-access.json"))
}

pub fn access_key(state: &super::super::AppState) -> Result<Zeroizing<String>, String> {
    let key = match std::fs::read(access_file(state)?) {
        Ok(bytes) if bytes.len() <= 4096 => {
            serde_json::from_slice::<Access>(&bytes)
                .map_err(|_| "SkillsMP 认证设置损坏，请重新保存 API Key")?
                .api_key
        }
        Ok(_) => return Err("SkillsMP 认证设置无效".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("无法读取 SkillsMP 认证设置：{e}")),
    };
    Ok(Zeroizing::new(key))
}

#[tauri::command]
pub fn market_skillsmp_access(state: State<'_, super::super::AppState>) -> Result<bool, String> {
    Ok(!access_key(&state)?.is_empty())
}

#[tauri::command]
pub fn market_set_skillsmp_key(
    state: State<'_, super::super::AppState>,
    api_key: String,
) -> Result<bool, String> {
    let api_key = Zeroizing::new(api_key.trim().to_string());
    if api_key.len() > 1024
        || api_key
            .bytes()
            .any(|b| !b.is_ascii_graphic() || b == b'"' || b == b'\\')
    {
        return Err("API Key 格式无效".into());
    }
    let bytes = Zeroizing::new(
        serde_json::to_vec(&Access {
            api_key: api_key.to_string(),
        })
        .map_err(|e| e.to_string())?,
    );
    super::super::mcp::write_recoverable(&access_file(&state)?, &bytes)?;
    Ok(!api_key.is_empty())
}

fn decode_segment(value: &str) -> Result<String, String> {
    let mut out = Vec::new();
    let bytes = value.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("GitHub 路径编码无效".into());
            }
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|_| "路径编码无效")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "路径编码无效")?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "GitHub 路径不是 UTF-8".into())
}

pub struct GithubSkill {
    pub repo: String,
    pub revision: String,
    pub path: String,
}
pub fn github_skill(value: &str) -> Result<GithubSkill, String> {
    if value
        .split('/')
        .any(|part| decode_segment(part).is_ok_and(|part| part == "." || part == ".."))
    {
        return Err("GitHub 技能路径不能包含 . 或 ..".into());
    }
    let url = url::Url::parse(value).map_err(|_| "SkillsMP 返回的仓库地址无效")?;
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("SkillsMP 技能必须提供有效的 GitHub HTTPS 仓库地址".into());
    }
    let parts = url
        .path_segments()
        .ok_or("GitHub 路径无效")?
        .map(decode_segment)
        .collect::<Result<Vec<_>, _>>()?;
    if parts.len() < 2 {
        return Err("GitHub 仓库地址不完整".into());
    }
    let repo = format!("{}/{}", parts[0], parts[1]);
    if !super::skills_sh::valid_repo(&repo) {
        return Err("GitHub 仓库名称无效".into());
    }
    let (revision, mut path) = if parts.len() == 2 {
        (String::from("HEAD"), String::new())
    } else {
        if parts.len() < 4 || !["tree", "blob"].contains(&parts[2].as_str()) {
            return Err("不支持的 GitHub 技能路径".into());
        }
        (parts[3].clone(), parts[4..].join("/"))
    };
    if let Some(parent) = path.strip_suffix("/SKILL.md") {
        path = parent.into();
    } else if path == "SKILL.md" {
        path.clear();
    }
    if revision.is_empty() || revision.len() > 200 || revision.chars().any(|c| c.is_control()) {
        return Err("GitHub 分支名称无效".into());
    }
    super::validate_repository_path(&path)?;
    Ok(GithubSkill {
        repo,
        revision,
        path,
    })
}

pub fn parse(value: Value, root: &str) -> Result<Page, String> {
    if value["success"].as_bool() != Some(true) {
        return Err(value
            .pointer("/error/message")
            .and_then(Value::as_str)
            .unwrap_or("SkillsMP 搜索失败")
            .into());
    }
    let rows = value
        .pointer("/data/skills")
        .and_then(Value::as_array)
        .ok_or("SkillsMP 响应缺少技能列表")?;
    let installed = scan::skill_names(root);
    let mut skills = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in rows {
        let name = row["name"].as_str().unwrap_or_default();
        let github = row["githubUrl"].as_str().unwrap_or_default();
        if name.is_empty()
            || scan::validate_category(name).is_err()
            || !seen.insert((github.to_lowercase(), name.to_lowercase()))
        {
            continue;
        }
        let Ok(source) = github_skill(github) else {
            continue;
        };
        let author = source.repo.split('/').next().unwrap_or_default();
        skills.push(MarketSkill {
            name: name.into(),
            display_name: name.into(),
            description: row["description"].as_str().unwrap_or_default().into(),
            downloads: 0,
            updated_ts: row["updatedAt"].as_u64().unwrap_or_default(),
            installed: installed.contains(&name.to_lowercase()),
            reference: name.into(),
            owner: github.into(),
            icon: String::new(),
            version: String::new(),
            topics: Vec::new(),
            featured: false,
            owner_image: format!("https://github.com/{author}.png?size=80"),
            source_kind: "skillsmp".into(),
            security: String::new(),
            icon_url: String::new(),
            category: "SkillsMP".into(),
            stars: row["stars"].as_u64().unwrap_or_default(),
        });
    }
    Ok(Page {
        skills,
        page: value
            .pointer("/data/pagination/page")
            .and_then(Value::as_u64)
            .unwrap_or(1) as u32,
        has_more: value
            .pointer("/data/pagination/hasNext")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

pub fn browse(query: &str, page: u32, root: &str, key: &str) -> Result<Page, String> {
    if query.trim().is_empty() || query.len() > 200 {
        return Err("请输入 1–200 字的 SkillsMP 搜索关键词".into());
    }
    let mut url = url::Url::parse("https://skillsmp.com/api/v1/skills/search").unwrap();
    url.query_pairs_mut()
        .append_pair("q", query.trim())
        .append_pair("page", &page.max(1).to_string())
        .append_pair("limit", &super::super::catalog::PAGE_SIZE.to_string())
        .append_pair("sortBy", "stars");
    let body = super::super::market_http::get(url.as_str(), key)?;
    parse(
        serde_json::from_str(&body).map_err(|_| "SkillsMP 返回的内容不是有效 JSON")?,
        root,
    )
}

#[tauri::command]
pub async fn market_skillsmp_search(
    state: State<'_, super::super::AppState>,
    query: String,
    page: u32,
) -> Result<Page, String> {
    let root = state.config.lock().unwrap().skills_root.clone();
    let key = access_key(&state)?;
    tauri::async_runtime::spawn_blocking(move || browse(&query, page, &root, &key))
        .await
        .map_err(|e| e.to_string())?
}

pub fn install(github: &str, name: &str, root: &str) -> Result<String, String> {
    let source = github_skill(github)?;
    super::github_install_named_at(
        &source.repo,
        Some(&source.path),
        root,
        name,
        &source.revision,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn parses_public_search_and_hidden_repository_skill_paths() {
        let url = "https://github.com/owner/repo/tree/main/.agents/skills/demo";
        let source = github_skill(url).unwrap();
        assert_eq!(source.path, ".agents/skills/demo");
        assert!(github_skill("https://evil.example/owner/repo/tree/main/demo").is_err());
        assert!(
            github_skill("https://github.com/owner/repo/tree/main/skills/%2e%2e/demo").is_err()
        );
        let page=parse(json!({"success":true,"data":{"skills":[{"name":"demo","githubUrl":url,"description":"中文说明","stars":42}],"pagination":{"page":2,"hasNext":true}}}),"missing-fixture-root").unwrap();
        assert_eq!(page.skills.len(), 1);
        assert_eq!(page.skills[0].stars, 42);
        assert_eq!(page.page, 2);
        assert!(page.has_more);
        assert!(parse(json!({"success":false,"error":{"message":"quota"}}), "").is_err());
    }
    #[test]
    #[ignore = "requires ASH_SKILLSMP_PAGE pointing to separately downloaded official API JSON"]
    fn parses_downloaded_public_skillsmp_response() {
        let page =
            std::fs::read(std::env::var_os("ASH_SKILLSMP_PAGE").expect("set ASH_SKILLSMP_PAGE"))
                .unwrap();
        let body = String::from_utf8(page).unwrap();
        let body = body.trim_start_matches('\u{feff}');
        let result = parse(serde_json::from_str(body).unwrap(), "").unwrap();
        assert!(result.skills.len() > 10);
        assert!(result
            .skills
            .iter()
            .all(|s| s.owner.starts_with("https://github.com/")));
        println!(
            "Parsed {} real SkillsMP results, has_more={}",
            result.skills.len(),
            result.has_more
        );
    }
}
