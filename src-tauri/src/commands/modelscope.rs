//! 魔搭的公开 Skills/MCP 聚合目录；服务端分页，只取当前页。
use super::{catalog, scan};
use crate::models::{MarketSkill, MarketSkillDetail, MarketSkillFile};
use serde_json::{json, Value};

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}
fn data(value: &Value) -> Result<&Value, String> {
    if value["Code"] != 200 {
        return Err(format!("魔搭目录请求失败：{}", text(value, "Message")));
    }
    Ok(&value["Data"])
}
pub fn list(kind: &str, query: &str, page: usize) -> Result<Value, String> {
    let resource = match kind {
        "skills" => "skills",
        "mcp" => "mcpServers",
        _ => return Err("目录类型无效".into()),
    };
    catalog::json(
        "PUT",
        &format!("https://modelscope.cn/api/v1/dolphin/{resource}"),
        Some(&json!({
            "PageSize":catalog::PAGE_SIZE,"PageNumber":page,"Query":query,"Criterion":[],"Sort":"Default","WithTopCollection":false
        })),
    )
}
pub fn skill_page(value: &Value, root: &str) -> Result<(Vec<MarketSkill>, u64), String> {
    let data = data(value)?;
    let rows = data["SkillList"].as_array().ok_or("魔搭未返回技能列表")?;
    let installed = scan::skill_names(root);
    let rows = rows
        .iter()
        .take(catalog::PAGE_SIZE)
        .filter_map(|row| {
            let name = text(row, "Name");
            let scope = text(row, "Path");
            if scan::validate_category(name).is_err() || scope.is_empty() {
                return None;
            }
            Some(MarketSkill {
                name: name.into(),
                display_name: if text(row, "DisplayName").is_empty() {
                    name
                } else {
                    text(row, "DisplayName")
                }
                .into(),
                description: text(row, "Description").into(),
                downloads: row["DownloadCount"].as_u64().unwrap_or(0),
                updated_ts: row["GmtModify"].as_u64().unwrap_or(0),
                installed: installed.contains(&name.to_lowercase()),
                reference: name.into(),
                owner: format!("{scope}/{name}"),
                source_kind: "modelscope".into(),
                icon: String::new(),
                version: String::new(),
                topics: vec![],
                featured: false,
                owner_image: row
                    .pointer("/Organization/Avatar")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .into(),
                security: String::new(),
                icon_url: String::new(),
                category: row
                    .pointer("/L1/ChineseName")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .into(),
                stars: row["Likes"].as_u64().unwrap_or(0),
            })
        })
        .collect();
    Ok((rows, data["TotalCount"].as_u64().unwrap_or(0)))
}
pub fn mcp_page(value: &Value, page: usize) -> Result<Value, String> {
    let data = &data(value)?["McpServer"];
    let rows = data["McpServers"].as_array().ok_or("魔搭未返回 MCP 列表")?;
    let total = data["TotalCount"].as_u64().unwrap_or(0);
    let servers:Vec<_>=rows.iter().take(catalog::PAGE_SIZE).map(|row| {
        let scope=text(row,"Path");let name=text(row,"Name");
        let description=["AbstractCN","OriginalAbstract","Abstract","TranslatedAbstract"].iter().map(|key|text(row,key)).find(|s|!s.is_empty()).unwrap_or_default();
        json!({"server":{
            "name":format!("{scope}/{name}"),"title":if text(row,"ChineseName").is_empty(){name}else{text(row,"ChineseName")},
            "description":description,
            "category":row["Category"].as_array().and_then(|a|a.first()).and_then(Value::as_str).unwrap_or_default(),
            "icons":[{"src":text(row,"FromSiteIcon")}],"repository":{"url":text(row,"FromSiteUrl")},
            "stars":row["Stars"].as_u64().unwrap_or(0),"popularity":row["CallVolume"].as_u64().unwrap_or(0),"popularity_label":"调用量",
            "detail_slug":format!("{scope}/{name}"),"source_url":format!("https://modelscope.cn/mcp/servers/{scope}/{name}")
        }})
    }).collect();
    Ok(
        json!({"servers":servers,"metadata":{"totalCount":total,"nextCursor":if page*catalog::PAGE_SIZE<(total as usize){Some((page+1).to_string())}else{None}}}),
    )
}
fn resource_url(resource: &str, path: &str) -> Result<String, String> {
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() != 2
        || parts.iter().any(|p| {
            p.is_empty()
                || *p == "."
                || *p == ".."
                || p.len() > 150
                || p.chars().any(char::is_control)
        })
    {
        return Err("魔搭条目标识无效".into());
    }
    let mut url = url::Url::parse(&format!("https://modelscope.cn/api/v1/{resource}/")).unwrap();
    url.path_segments_mut()
        .unwrap()
        .pop_if_empty()
        .extend(parts);
    Ok(url.to_string())
}
pub fn mcp_detail(path: &str) -> Result<Value, String> {
    let value = catalog::json("GET", &resource_url("mcpServers", path)?, None)?;
    let row = data(&value)?;
    let mut configs = Vec::new();
    for entry in row["ServerConfig"].as_array().into_iter().flatten() {
        if let Some(map) = entry["mcpServers"].as_object() {
            for (name, config) in map {
                if config["command"].is_string() || config["url"].is_string() {
                    configs.push(json!({"name":name,"config":config}));
                }
            }
        }
    }
    Ok(
        json!({"configurations":configs,"source_url":format!("https://modelscope.cn/mcp/servers/{path}")}),
    )
}
pub fn skill_detail(path: &str) -> Result<MarketSkillDetail, String> {
    let value = catalog::json("GET", &resource_url("skills", path)?, None)?;
    let row = data(&value)?;
    let content = text(row, "ReadMeContent").to_string();
    Ok(MarketSkillDetail {
        description: text(row, "Description").into(),
        skill_md: content.clone(),
        owner_name: text(row, "Path").into(),
        files: vec![MarketSkillFile {
            path: "SKILL.md".into(),
            size_bytes: content.len() as u64,
        }],
        ..Default::default()
    })
}
pub fn install(path: &str, root: &str) -> Result<String, String> {
    resource_url("skills", path)?;
    let name = path.rsplit('/').next().unwrap();
    scan::validate_category(name)?;
    let metadata = catalog::json("GET", &resource_url("skills", path)?, None)?;
    let source = text(data(&metadata)?, "SourceURL");
    if source.starts_with("https://github.com/") {
        let skill = super::market::skillsmp::github_skill(source)?;
        return super::market::github_install_named_at(
            &skill.repo,
            if skill.path.is_empty() {
                None
            } else {
                Some(&skill.path)
            },
            root,
            name,
            &skill.revision,
        );
    }
    let work = std::path::Path::new(root).join("_modelscope-download");
    std::fs::create_dir(&work).map_err(|e| e.to_string())?;
    let repo = work.join("repo");
    let url = format!("https://modelscope.cn/skills/{path}.git");
    let output = super::hidden_command("git")
        .args([
            "clone",
            "--depth",
            "1",
            "--no-checkout",
            "--single-branch",
            "--",
            &url,
        ])
        .arg(&repo)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_HTTP_LOW_SPEED_LIMIT", "1024")
        .env("GIT_HTTP_LOW_SPEED_TIME", "20")
        .output()
        .map_err(|e| format!("无法启动 Git：{e}"))?;
    if !output.status.success() {
        return Err("无法下载魔搭技能仓库，请检查来源、Git 和网络后重试".into());
    }
    let archive = work.join("skill.tar");
    let output = super::hidden_command("git")
        .arg("-C")
        .arg(&repo)
        .args(["archive", "--format=tar", "--prefix=source/", "-o"])
        .arg(&archive)
        .arg("HEAD")
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err("无法读取技能仓库内容".into());
    }
    let extracted =
        super::market::extract_github_skill(&archive, &work.join("unpacked"), None, name)?;
    super::market::copy_dir_all(&extracted, &std::path::Path::new(root).join(name))?;
    Ok(name.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paginated_catalog_preserves_counts_and_never_makes_up_commands() {
        let value = json!({"Code":200,"Data":{"McpServer":{"TotalCount":13111,"McpServers":[{"Path":"@org","Name":"fetch","CallVolume":12,"OriginalAbstract":"来源原始说明"}]}}});
        let page = mcp_page(&value, 1).unwrap();
        assert_eq!(page["metadata"]["nextCursor"], "2");
        assert_eq!(page["metadata"]["totalCount"], 13111);
        assert!(page["servers"][0]["server"]["config"].is_null());
        assert_eq!(page["servers"][0]["server"]["description"], "来源原始说明");
        assert!(resource_url("skills", "../escape").is_err());
        assert!(resource_url("skills", "a/b/c").is_err());
    }
    #[test]
    fn skills_page_caps_results_but_preserves_real_total_and_installed_state() {
        let root = crate::commands::test_scratch("modelscope-catalog-page");
        std::fs::create_dir_all(root.join("skill-0")).unwrap();
        std::fs::write(root.join("skill-0/SKILL.md"), "name: skill-0").unwrap();
        let rows:Vec<_>=(0..125).map(|id|json!({"Path":"publisher","Name":format!("skill-{id}"),"DownloadCount":125-id})).collect();
        let value = json!({"Code":200,"Data":{"TotalCount":125,"SkillList":rows}});
        let (rows, total) = skill_page(&value, &root.to_string_lossy()).unwrap();
        assert_eq!(rows.len(), 60);
        assert_eq!(total, 125);
        assert!(rows[0].installed);
        assert_eq!(rows[0].owner, "publisher/skill-0");
        assert!(!rows[1].installed);
        let _ = std::fs::remove_dir_all(root);
    }
}
