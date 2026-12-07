//! 公开目录的短期缓存和分页。只缓存公开响应，不缓存安装状态或用户凭证。
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

pub const PAGE_SIZE: usize = 60;
type Responses = HashMap<String, (Instant, Value)>;
pub fn cached(key: &str, fetch: impl FnOnce() -> Result<Value, String>) -> Result<Value, String> {
    static CACHE: OnceLock<Mutex<Responses>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some((when, value)) = cache.lock().unwrap().get(key) {
        if when.elapsed() < Duration::from_secs(300) {
            return Ok(value.clone());
        }
    }
    let value = fetch()?;
    let mut values = cache.lock().unwrap();
    values.retain(|_, (when, _)| when.elapsed() < Duration::from_secs(300));
    if values.len() >= 32 {
        if let Some(key) = values.keys().next().cloned() {
            values.remove(&key);
        }
    }
    values.insert(key.into(), (Instant::now(), value.clone()));
    Ok(value)
}
pub fn json(method: &str, url: &str, body: Option<&Value>) -> Result<Value, String> {
    let key = format!(
        "{method}:{url}:{}",
        body.map(Value::to_string).unwrap_or_default()
    );
    cached(&key, || {
        serde_json::from_str(&super::market_http::request(method, url, "", body)?)
            .map_err(|_| "目录响应不是有效 JSON".into())
    })
}
pub fn page_number(cursor: Option<&str>) -> Result<usize, String> {
    cursor
        .filter(|c| !c.is_empty())
        .map(|c| {
            c.parse::<usize>()
                .ok()
                .filter(|n| (1..=100_000).contains(n))
                .ok_or_else(|| "分页游标无效".into())
        })
        .unwrap_or(Ok(1))
}

#[cfg(test)]
mod tests {
    #[test]
    fn public_catalog_reuses_response_and_retries_failed_requests() {
        let key = format!("catalog-test-{:?}", std::thread::current().id());
        assert!(super::cached(&key, || Err("offline".into())).is_err());
        assert_eq!(
            super::cached(&key, || Ok(serde_json::json!({"page":1}))).unwrap()["page"],
            1
        );
        assert_eq!(
            super::cached(&key, || panic!("cached page must not fetch again")).unwrap()["page"],
            1
        );
        assert!(super::page_number(Some("0")).is_err());
    }
}
