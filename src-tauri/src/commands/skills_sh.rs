//! skills.sh 公开趋势页。只解析页面内的 JSON 数据，不执行脚本或网站安装命令。
use super::{scan, MarketSkill};
use serde_json::Value;

pub fn valid_repo(repo: &str) -> bool {
    let parts = repo.split('/').collect::<Vec<_>>();
    parts.len() == 2
        && parts.iter().all(|part| {
            !part.is_empty()
                && *part != "."
                && *part != ".."
                && part.len() <= 100
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
}

fn initial_rows(html: &str) -> Result<Vec<Value>, String> {
    // Next.js 将数据放在字符串形式的 RSC payload 中；使用 serde 解码，避免 eval。
    for script in html.split("self.__next_f.push(").skip(1) {
        let Some((json, _)) = script.split_once(")</script>") else {
            continue;
        };
        let Ok(payload) = serde_json::from_str::<Value>(json) else {
            continue;
        };
        let Some(text) = payload.get(1).and_then(Value::as_str) else {
            continue;
        };
        let Some((_, rest)) = text.split_once("\"initialSkills\":") else {
            continue;
        };
        let rows = serde_json::Deserializer::from_str(rest)
            .into_iter::<Vec<Value>>()
            .next()
            .ok_or("趋势数据为空")?
            .map_err(|_| "skills.sh 趋势数据格式已变化，请打开来源网站查看")?;
        return Ok(rows);
    }
    Err("skills.sh 暂未返回公开趋势数据，请重试或打开来源网站查看".into())
}

#[cfg(test)]
pub fn parse(html: &str, query: &str, root: &str) -> Result<Vec<MarketSkill>, String> {
    parse_rows(&initial_rows(html)?,query,root)
}

fn parse_rows(rows:&[Value],query:&str,root:&str)->Result<Vec<MarketSkill>,String>{
    let installed = scan::skill_names(root);
    let query = query.trim().to_lowercase();
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for row in rows {
        let repo = row["source"].as_str().unwrap_or_default();
        let slug = row["skillId"].as_str().unwrap_or_default();
        if !valid_repo(repo)
            || slug.is_empty()
            || scan::validate_category(slug).is_err()
            || !seen.insert((repo.to_lowercase(), slug.to_lowercase()))
        {
            continue;
        }
        let name = row["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(slug);
        if !format!("{repo} {name} {slug}")
            .to_lowercase()
            .contains(&query)
        {
            continue;
        }
        let publisher = repo.split('/').next().unwrap_or_default();
        out.push(MarketSkill {
            name: slug.into(),
            display_name: name.into(),
            description: format!("来自 {repo} 的技能；安装前可查看原仓库。"),
            downloads: row["installs"].as_u64().unwrap_or_default(),
            updated_ts: 0,
            installed: installed.contains(&slug.to_lowercase()),
            reference: slug.into(),
            owner: repo.into(),
            icon: String::new(),
            version: String::new(),
            topics: vec![],
            featured: false,
            owner_image: format!("https://github.com/{publisher}.png?size=80"),
            source_kind: "skills-sh".into(),
            security: String::new(),
            icon_url: String::new(),
            category: "本周趋势".into(),
            stars: 0,
        });
    }
    Ok(out)
}

pub fn browse(query: &str, root: &str) -> Result<Vec<MarketSkill>, String> {
    // 复用有压缩传输和超时上限的请求；只缓存解析后的目录数据，后续页不重传/重解整份HTML。
    let rows = super::super::catalog::cached("skills.sh:trending:rows", || {
        let html=super::super::market_http::get("https://skills.sh/trending","")?;
        initial_rows(&html).map(Value::Array)
    })?;
    parse_rows(rows.as_array().ok_or("趋势数据格式无效")?,query,root)
}

pub fn resolve_archive_path(root: &std::path::Path, slug: &str) -> Result<String, String> {
    let matches_slug = |name: &str| name.eq_ignore_ascii_case(slug);
    // A repository-root skill owns its nested examples as well. Treat it as a
    // single skill boundary and verify identity rather than accepting any slug.
    if root.join("SKILL.md").is_file() {
        let (name, _, _, _, _) = scan::read_skill_md_pub(&root.join("SKILL.md"));
        let directory_name = root.file_name().unwrap_or_default().to_string_lossy();
        return if matches_slug(&name) || matches_slug(&directory_name) {
            Ok(String::new())
        } else {
            Err("原仓库根技能与所选技能名称不匹配，请确认来源仓库".into())
        };
    }
    // skills.sh identifies skills by frontmatter.name, which can differ from
    // the directory (e.g. vercel-react-best-practices vs react-best-practices).
    // Reuse the library's traversal and metadata parser; directory names remain
    // a fallback for older sources, with ambiguity checked in either mode.
    let mut metadata_matches = Vec::new();
    let mut directory_matches = Vec::new();
    scan::visit_skills(&root.to_string_lossy(), |path, directory_name, _, key| {
        let (name, _, _, _, _) = scan::read_skill_md_pub(&path.join("SKILL.md"));
        if matches_slug(&name) {
            metadata_matches.push(key.clone());
        }
        if matches_slug(&directory_name) {
            directory_matches.push(key);
        }
    });
    let mut matches = if metadata_matches.is_empty() {
        directory_matches
    } else {
        metadata_matches
    };
    match matches.len() {
        1 => Ok(matches.remove(0)),
        0 => Err("未能在原仓库定位该技能，请打开原仓库确认或添加 GitHub 子目录源".into()),
        _ => Err("原仓库有多个同名技能，请添加 GitHub 源并指定子目录".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn public_page_data_is_parsed_without_executing_scripts() {
        let payload = format!(
            "1:[null,{{\"initialSkills\":{}}}]",
            json!([
                {"source":"vercel-labs/skills","skillId":"find-skills","name":"查找技能","installs":42},
                {"source":"../outside","skillId":"evil","installs":99},
                {"source":"vercel-labs/skills","skillId":"find-skills","installs":42}
            ])
        );
        let html = format!(
            "<script>self.__next_f.push({})</script>",
            json!([1, payload])
        );
        let root = crate::commands::test_scratch("skills_sh_page");
        let rows = parse(&html, "vercel", root.to_str().unwrap()).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].display_name, "查找技能");
        assert_eq!(rows[0].downloads, 42);
        assert!(parse(&html, "no-match", root.to_str().unwrap())
            .unwrap()
            .is_empty());
        assert!(parse("<html>Access denied</html>", "", root.to_str().unwrap()).is_err());
    }
    #[test]
    fn install_path_requires_an_unambiguous_skill_directory() {
        let root = crate::commands::test_scratch("skills_sh_resolve");
        std::fs::create_dir_all(root.join("skills/demo")).unwrap();
        std::fs::write(root.join("skills/demo/SKILL.md"), "---\nname: demo\n---").unwrap();
        assert_eq!(resolve_archive_path(&root, "demo").unwrap(), "skills/demo");
        assert!(resolve_archive_path(&root, "missing").is_err());
        std::fs::create_dir_all(root.join("other/demo")).unwrap();
        std::fs::write(root.join("other/demo/SKILL.md"), "---\nname: demo\n---").unwrap();
        assert!(resolve_archive_path(&root, "demo").is_err());
        let root_skill = root.join("root-only");
        std::fs::create_dir_all(&root_skill).unwrap();
        std::fs::write(
            root_skill.join("SKILL.md"),
            "---\nname: demo\n---\nroot skill",
        )
        .unwrap();
        assert_eq!(resolve_archive_path(&root_skill, "demo").unwrap(), "");
        assert!(resolve_archive_path(&root_skill, "unrelated").is_err());
        std::fs::create_dir_all(root_skill.join("examples/demo")).unwrap();
        std::fs::write(
            root_skill.join("examples/demo/SKILL.md"),
            "---\nname: nested-example\n---",
        )
        .unwrap();
        assert_eq!(resolve_archive_path(&root_skill, "demo").unwrap(), "");
        assert!(resolve_archive_path(&root_skill, "nested-example").is_err());
        std::fs::remove_dir_all(root).unwrap();
        assert!(!valid_repo("https://github.com/owner/repo"));
    }
    #[test]
    fn install_path_prefers_frontmatter_identity_and_rejects_metadata_collisions() {
        let root = crate::commands::test_scratch("skills_sh_metadata_identity");
        let react = root.join("skills/react-best-practices");
        let composition = root.join("skills/composition-patterns");
        let directory_alias = root.join("legacy/vercel-react-best-practices");
        for (path, name) in [
            (&react, "vercel-react-best-practices"),
            (&composition, "vercel-composition-patterns"),
            (&directory_alias, "another-skill"),
        ] {
            std::fs::create_dir_all(path).unwrap();
            std::fs::write(
                path.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: fixture\n---"),
            )
            .unwrap();
        }
        assert_eq!(
            resolve_archive_path(&root, "vercel-react-best-practices").unwrap(),
            "skills/react-best-practices"
        );
        assert_eq!(
            resolve_archive_path(&root, "vercel-composition-patterns").unwrap(),
            "skills/composition-patterns"
        );
        assert_eq!(
            resolve_archive_path(&root, "react-best-practices").unwrap(),
            "skills/react-best-practices"
        );
        assert_eq!(
            resolve_archive_path(&root, "VERCEL-COMPOSITION-PATTERNS").unwrap(),
            "skills/composition-patterns"
        );
        std::fs::write(
            directory_alias.join("SKILL.md"),
            "---\nname: vercel-react-best-practices\n---",
        )
        .unwrap();
        assert!(resolve_archive_path(&root, "vercel-react-best-practices")
            .unwrap_err()
            .contains("多个同名"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires ASH_SKILLS_SH_REPO pointing to a separately extracted public repository"]
    fn resolve_downloaded_vercel_repository() {
        let root = std::env::var_os("ASH_SKILLS_SH_REPO")
            .expect("set ASH_SKILLS_SH_REPO to extracted repository");
        let root = std::path::Path::new(&root);
        for (slug, expected) in [
            ("vercel-react-best-practices", "skills/react-best-practices"),
            ("vercel-composition-patterns", "skills/composition-patterns"),
        ] {
            let actual = resolve_archive_path(root, slug).unwrap();
            println!("{slug} -> {actual}");
            assert_eq!(actual, expected);
        }
    }
    #[test]
    #[ignore = "requires ASH_SKILLS_SH_PAGE pointing to a separately downloaded public HTML page"]
    fn parse_downloaded_public_page() {
        let page = std::env::var_os("ASH_SKILLS_SH_PAGE")
            .expect("set ASH_SKILLS_SH_PAGE to downloaded HTML");
        let html = std::fs::read_to_string(page).unwrap();
        let root = crate::commands::test_scratch("skills_sh_live_page");
        let rows = parse(&html, "", root.to_str().unwrap()).unwrap();
        assert!(rows.len() > 10);
        assert!(rows
            .iter()
            .all(|s| valid_repo(&s.owner) && !s.name.is_empty()));
        println!("Parsed {} public skills.sh trending entries", rows.len());
    }
}
