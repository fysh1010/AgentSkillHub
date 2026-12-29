//! 目录/文件级的「按指纹失效」缓存，供大小统计、安全扫描、token 估算复用。
//! 全量重扫每次勾选/部署后都会发生，指纹未变就直接命中，避免重复递归遍历。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

pub(crate) type MtimeCache<V> = Mutex<HashMap<PathBuf, (u64, V)>>;

/// 条目上限；仅淘汰一项，避免触达上限时清空所有缓存。
const MAX_ENTRIES: usize = 256;

/// 只读查询；指纹仍需调用方重新核对。
pub(crate) fn peek<V: Clone>(cache: &MtimeCache<V>, key: &std::path::Path) -> Option<(u64, V)> {
    cache.lock().ok()?.get(key).cloned()
}

/// 命中返回缓存值；否则用 `compute` 算一次并写入。
/// `fingerprint` 由调用方提供（文件 mtime 或目录内容指纹），同一 key 下变了即失效。
pub(crate) fn cached<V: Clone, F: FnOnce() -> V>(
    cache: &MtimeCache<V>,
    key: PathBuf,
    fingerprint: u64,
    compute: F,
) -> V {
    if let Ok(guard) = cache.lock() {
        if let Some((fp, value)) = guard.get(&key) {
            if *fp == fingerprint {
                return value.clone();
            }
        }
    }
    let value = compute();
    if let Ok(mut guard) = cache.lock() {
        if guard.len() >= MAX_ENTRIES && !guard.contains_key(&key) {
            if let Some(victim) = guard.keys().next().cloned() {
                guard.remove(&victim);
            }
        }
        guard.insert(key, (fingerprint, value.clone()));
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capacity_evicts_one_entry_and_keeps_other_cached_values() {
        let cache = Mutex::new(HashMap::new());
        for i in 0..=MAX_ENTRIES {
            assert_eq!(cached(&cache, PathBuf::from(i.to_string()), 1, || i), i);
        }
        let guard = cache.lock().unwrap();
        assert_eq!(guard.len(), MAX_ENTRIES);
        let (key, (_, expected)) = guard.iter().next().unwrap();
        let (key, expected) = (key.clone(), *expected);
        drop(guard);
        assert_eq!(cached(&cache, key, 1, || panic!("未淘汰的条目应命中缓存")), expected);
    }

    #[test]
    fn updating_existing_entry_at_capacity_does_not_evict_others() {
        let cache = Mutex::new(HashMap::new());
        for i in 0..MAX_ENTRIES {
            cached(&cache, PathBuf::from(i.to_string()), 1, || i);
        }
        assert_eq!(cached(&cache, PathBuf::from("0"), 2, || 42), 42);
        assert_eq!(cache.lock().unwrap().len(), MAX_ENTRIES);
        for i in 1..MAX_ENTRIES {
            assert_eq!(cached(&cache, PathBuf::from(i.to_string()), 1, || panic!("其他条目不应被清除")), i);
        }
    }
}
