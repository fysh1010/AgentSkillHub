//! 火山公开 MCP 目录：来源目前只提供全量接口，缓存后每次返回60项。
use super::catalog;
use serde_json::{json, Value};
fn listing() -> Result<Value, String> {
    catalog::json("POST","https://www.volcengine.com/anonymous-api/marketplace/mcp/ListVisibleMcpInfo?Action=ListVisibleMcpInfo&Version=2025-01-01",Some(&json!({})))
}
fn rows(value: &Value) -> Result<&Vec<Value>, String> {
    value
        .pointer("/Result/List")
        .and_then(Value::as_array)
        .ok_or_else(|| "火山引擎未返回 MCP 目录".into())
}
pub fn page(value: &Value, query: &str, page: usize) -> Result<Value, String> {
    let query = query.trim().to_lowercase();
    let filtered: Vec<_> = rows(value)?
        .iter()
        .filter(|row| {
            ["serviceName", "overview", "category", "tag", "source"]
                .iter()
                .any(|key| {
                    row[key]
                        .as_str()
                        .unwrap_or_default()
                        .to_lowercase()
                        .contains(&query)
                })
        })
        .collect();
    let total = filtered.len();
    let offset = (page - 1) * catalog::PAGE_SIZE;
    let servers:Vec<_>=filtered.into_iter().skip(offset).take(catalog::PAGE_SIZE).map(|r|json!({"server":{
        "name":format!("volcengine-{}",r["ID"]),"title":r["serviceName"],"description":r["overview"],"category":r["category"],
        "icons":[{"src":r["logo"]}],"repository":{"url":r["github"]},"detail_slug":r["ID"].to_string(),
        "source_url":format!("https://www.volcengine.com/ats/mcp_detail?name={}",url::form_urlencoded::byte_serialize(r["serviceName"].as_str().unwrap_or_default().as_bytes()).collect::<String>())
    }})).collect();
    Ok(
        json!({"servers":servers,"metadata":{"totalCount":total,"nextCursor":if offset+catalog::PAGE_SIZE<total{Some((page+1).to_string())}else{None}}}),
    )
}
pub fn search(query: &str, page_number: usize) -> Result<Value, String> {
    page(&listing()?, query, page_number)
}
pub fn detail(id: &str) -> Result<Value, String> {
    let id = id.parse::<u64>().map_err(|_| "火山条目标识无效")?;
    let value = listing()?;
    let row = rows(&value)?
        .iter()
        .find(|r| r["ID"].as_u64() == Some(id))
        .ok_or("目录条目已变化，请刷新")?;
    let mut configurations = Vec::new();
    if let Some(raw) = row
        .pointer("/serviceExtraInfo/LocalStartCommands")
        .and_then(Value::as_str)
    {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw) {
            for (label, v) in map {
                let config = if let Some(text) = v.as_str() {
                    serde_json::from_str::<Value>(text).ok()
                } else {
                    Some(v)
                };
                if let Some(config) = config.filter(|c| c["command"].is_string()) {
                    configurations
                        .push(json!({"name":format!("volcengine-{id}-{label}"),"config":config}));
                }
            }
        }
    }
    Ok(json!({"configurations":configurations}))
}
#[cfg(test)]
mod tests {
    #[test]
    fn catalog_pages_do_not_repeat() {
        let rows: Vec<_> = (0..125)
            .map(|id| serde_json::json!({"ID":id,"serviceName":format!("service-{id}")}))
            .collect();
        let value = serde_json::json!({"Result":{"List":rows}});
        let a = super::page(&value, "", 1).unwrap();
        let b = super::page(&value, "", 2).unwrap();
        assert_eq!(a["servers"].as_array().unwrap().len(), 60);
        assert_ne!(a["servers"][0], b["servers"][0]);
        assert_eq!(b["metadata"]["totalCount"], 125);
    }
}
