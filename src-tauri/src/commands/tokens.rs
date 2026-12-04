//! Token 上下文预算：估算每个 Agent 已启用技能的常驻上下文开销。
//!
//! Agent Skills 的约定是 SKILL.md 的 frontmatter（name + description）会常驻
//! Agent 上下文，正文按需加载。这里用经验系数估算：CJK 字符约 1.5 字符/token，
//! 其余（拉丁/空白/符号）约 4 字符/token，纯整数运算，零依赖。

use crate::models::{AgentDef, AgentTokenStats, AppConfig, SkillTokens};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

/// 单文件 token 估算缓存：SKILL.md 路径 → (文件 mtime, (resident, body))
fn token_cache() -> &'static crate::commands::cache::MtimeCache<(u64, u64)> {
    static CACHE: std::sync::OnceLock<crate::commands::cache::MtimeCache<(u64, u64)>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

/// 估算文本的 token 数（中英混排）。
/// CJK 区间（含全角标点）按 2/3 字符每 token（≈1.5 字符/token），
/// 其余按 4 字符/token。
pub fn estimate_tokens(text: &str) -> u64 {
    let mut cjk = 0u64;
    let mut other = 0u64;
    for c in text.chars() {
        let u = c as u32;
        let is_cjk = (0x4e00..=0x9fff).contains(&u)
            || (0x3000..=0x303f).contains(&u)
            || (0xff00..=0xffef).contains(&u)
            || (0x3400..=0x4dbf).contains(&u);
        if is_cjk {
            cjk += 1;
        } else {
            other += 1;
        }
    }
    cjk * 2 / 3 + other / 4
}

/// frontmatter 常驻部分之外的结构开销（工具名、加载机制说明等，经验值）
const RESIDENT_OVERHEAD: u64 = 20;

/// 单技能的 token 估算（带文件级 mtime 缓存）
fn skill_tokens(path: &Path) -> (u64, u64) {
    let md_path = path.join("SKILL.md");
    let fingerprint = fs::metadata(&md_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    crate::commands::cache::cached(token_cache(), md_path.clone(), fingerprint, move || {
        let content = fs::read_to_string(&md_path).unwrap_or_default();
        let (name, display, desc, _, _) = crate::commands::scan::read_skill_md_pub(&md_path);
        let resident_meta = format!("{name} {display} {desc}");
        let resident = estimate_tokens(&resident_meta) + RESIDENT_OVERHEAD;
        (resident, estimate_tokens(&content))
    })
}

/// 全库技能索引：目录名 → 所有 key（用于旧分类 key 的回退解析）。
pub fn skill_index(root: &str) -> HashMap<String, Vec<String>> {
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for skill in crate::commands::scan::scan_skills(root) {
        map.entry(skill.name).or_default().push(skill.key);
    }
    map
}

/// 解析启用 key 对应的技能目录。
/// 库被重新分层后，旧 key 可能失效；部署以目录 basename 作为链接名，
/// 因此仅当全库同名技能唯一时回退，绝不按同名猜测。
fn resolve_enabled_path(
    root: &str,
    key: &str,
    index: Option<&HashMap<String, Vec<String>>>,
) -> Option<(String, std::path::PathBuf)> {
    if let Some(path) = crate::commands::scan::resolve_skill_target(root, key) {
        return Some((key.to_string(), path));
    }
    let base = key.rsplit('/').next().filter(|s| !s.is_empty())?;
    let keys = index?.get(base)?;
    if keys.len() != 1 {
        return None;
    }
    let resolved = keys[0].clone();
    let path = Path::new(root).join(&resolved);
    path.is_dir().then(|| (resolved, path))
}

/// 计算单个 Agent 的 token 统计（不带旧 key 回退索引）。
#[cfg(test)]
pub fn agent_token_stats(agent: &AgentDef, cfg: &AppConfig) -> AgentTokenStats {
    agent_token_stats_with_index(agent, cfg, None)
}

/// 计算单个 Agent 的 token 统计；索引存在时对失效的旧分类 key 做唯一 basename 回退。
pub fn agent_token_stats_with_index(
    agent: &AgentDef,
    cfg: &AppConfig,
    index: Option<&HashMap<String, Vec<String>>>,
) -> AgentTokenStats {
    let enabled: Vec<String> = cfg
        .agent_configs
        .get(&agent.id)
        .map(|c| c.enabled_skills.clone())
        .unwrap_or_default();
    let mut skills: Vec<SkillTokens> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for key in &enabled {
        let Some((resolved_key, path)) = resolve_enabled_path(&cfg.skills_root, key, index) else {
            continue; // 失效且无法唯一回退的技能不计入
        };
        if !seen.insert(resolved_key.clone()) {
            continue;
        }
        let (resident, body) = skill_tokens(&path);
        let display = crate::commands::scan::read_skill_md_pub(&path.join("SKILL.md"));
        let name = if !display.1.is_empty() {
            display.1.clone()
        } else if !display.0.is_empty() {
            display.0.clone()
        } else {
            resolved_key.rsplit('/').next().unwrap_or(&resolved_key).to_string()
        };
        skills.push(SkillTokens {
            skill_key: resolved_key,
            name,
            resident_tokens: resident,
            body_tokens: body,
        });
    }
    skills.sort_by_key(|item| std::cmp::Reverse(item.resident_tokens));
    let resident_tokens = skills.iter().map(|s| s.resident_tokens).sum();
    let body_tokens = skills.iter().map(|s| s.body_tokens).sum();
    let over_budget = cfg.token_budget > 0 && resident_tokens > cfg.token_budget;
    AgentTokenStats {
        agent_id: agent.id.clone(),
        agent_name: agent.name.clone(),
        enabled_count: enabled.len(),
        resident_tokens,
        body_tokens,
        budget: cfg.token_budget,
        over_budget,
        skills,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimate_english() {
        // 40 个英文字符 ≈ 10 tokens
        assert_eq!(estimate_tokens("abcdefghijabcdefghijabcdefghijabcdefghij"), 10);
    }

    #[test]
    fn estimate_chinese() {
        // 6 个汉字 → 6*2/3 = 4 tokens
        assert_eq!(estimate_tokens("技能管理工具"), 4);
    }

    #[test]
    fn estimate_mixed_and_empty() {
        assert_eq!(estimate_tokens(""), 0);
        // 3 汉字 + 4 字母 → 2 + 1 = 3
        assert_eq!(estimate_tokens("技能测试test"), 3);
    }

    #[test]
    fn over_budget_flag() {
        let cfg = AppConfig {
            skills_root: std::env::temp_dir().to_string_lossy().to_string(),
            token_budget: 8000,
            ..AppConfig::default()
        };
        let agent = AgentDef {
            id: "t".into(),
            name: "T".into(),
            skills_dir: std::env::temp_dir().to_string_lossy().to_string(),
            builtin: false,
        };
        // 空 enabled 列表，不超预算
        let st = agent_token_stats(&agent, &cfg);
        assert!(!st.over_budget);
        assert_eq!(st.resident_tokens, 0);
    }

    #[test]
    fn stale_category_key_falls_back_to_unique_basename() {
        let root = crate::commands::test_scratch("tokens-fallback");
        let dir = root.join("01-新分类/foo");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            "---\nname: foo\ndescription: 回退测试技能\n---\n\n# foo\n\n正文内容。\n",
        )
        .unwrap();
        let root_str = root.to_string_lossy().to_string();
        let mut cfg = AppConfig {
            skills_root: root_str.clone(),
            token_budget: 8000,
            ..AppConfig::default()
        };
        cfg.agent_configs.insert(
            "a".into(),
            crate::models::AgentConfig {
                enabled_skills: vec!["旧分类/foo".into()],
            },
        );
        let agent = AgentDef {
            id: "a".into(),
            name: "A".into(),
            skills_dir: root_str.clone(),
            builtin: false,
        };
        let index = skill_index(&root_str);
        let st = agent_token_stats_with_index(&agent, &cfg, Some(&index));
        assert_eq!(st.skills.len(), 1, "旧 key 应唯一回退到新位置");
        assert_eq!(st.skills[0].skill_key, "01-新分类/foo");
        assert!(st.resident_tokens > 0);
        // 同名技能不唯一时不得猜测
        let dup = root.join("02-另一分类/foo");
        fs::create_dir_all(&dup).unwrap();
        fs::write(dup.join("SKILL.md"), "---\nname: foo\ndescription: 同名\n---\n").unwrap();
        let index = skill_index(&root_str);
        let st = agent_token_stats_with_index(&agent, &cfg, Some(&index));
        assert!(st.skills.is_empty(), "同名不唯一时应跳过");
    }
}
