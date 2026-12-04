//! Public market requests, with bounded responses and optional user-supplied authentication.
use std::io::Write;
use std::process::Stdio;
use zeroize::Zeroizing;

pub fn get(url: &str, bearer: &str) -> Result<String, String> {
    if bearer.len() > 1024
        || bearer
            .bytes()
            .any(|b| !b.is_ascii_graphic() || b == b'"' || b == b'\\')
    {
        return Err("API Key 格式无效".into());
    }
    let headers = Zeroizing::new(if bearer.is_empty() {
        String::new()
    } else {
        format!("header = \"Authorization: Bearer {bearer}\"\n")
    });
    let mut child = super::hidden_command("curl")
        .args([
            "-q",
            "--config",
            "-",
            "--silent",
            "--show-error",
            "--compressed",
            "--globoff",
            "--connect-timeout",
            "10",
            "--max-time",
            "35",
            "--max-filesize",
            "4194304",
            "--proto",
            "=https,http",
            "--write-out",
            "\n%{http_code}",
            "--url",
            url,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("无法启动市场请求：{e}"))?;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(headers.as_bytes())
        .map_err(|_| "无法发送市场请求")?;
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    if !output.status.success() || output.stdout.len() > 4 * 1024 * 1024 + 10 {
        return Err("市场连接超时或响应过大，请检查网络后重试".into());
    }
    let body = String::from_utf8(output.stdout).map_err(|_| "市场响应不是 UTF-8")?;
    let (body, status) = body.rsplit_once('\n').ok_or("市场响应缺少状态码")?;
    if status != "200" {
        let detail = serde_json::from_str::<serde_json::Value>(body)
            .ok()
            .and_then(|v| {
                v.pointer("/error/message")
                    .and_then(|x| x.as_str())
                    .map(str::to_owned)
            });
        return Err(match status {
            "401" => "来源要求认证或 API Key 无效，请在来源设置中配置".into(),
            "403" => "来源拒绝访问（HTTP 403），请检查认证、网络或稍后重试".into(),
            "429" => "来源搜索额度或频率已用完（HTTP 429），请稍后重试或配置自己的 API Key".into(),
            _ => format!(
                "市场请求失败（HTTP {status}）{}",
                detail
                    .map(|s| format!("：{}", s.chars().take(240).collect::<String>()))
                    .unwrap_or_default()
            ),
        });
    }
    Ok(body.into())
}
