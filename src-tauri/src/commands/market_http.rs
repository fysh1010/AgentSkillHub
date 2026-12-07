//! Public market requests, with bounded responses and optional user-supplied authentication.
use std::io::Write;
use std::process::Stdio;
use zeroize::Zeroizing;

pub fn get(url: &str, bearer: &str) -> Result<String, String> {
    request("GET", url, bearer, None)
}

#[cfg(test)]
mod tests {
    use std::{io::{Read,Write},net::TcpListener};

    #[test]
    fn public_get_follows_redirect_but_authenticated_request_does_not() {
        let listener=TcpListener::bind("127.0.0.1:0").unwrap();
        let base=format!("http://{}",listener.local_addr().unwrap());
        let target=format!("{base}/catalog");
        let server=std::thread::spawn(move||{
            for stream in listener.incoming().take(3) {
                let mut stream=stream.unwrap();stream.set_read_timeout(Some(std::time::Duration::from_secs(3))).unwrap();
                let mut buf=[0;4096];let size=stream.read(&mut buf).unwrap();let request=String::from_utf8_lossy(&buf[..size]);
                if request.starts_with("GET /redirect ") {
                    write!(stream,"HTTP/1.1 308 Permanent Redirect\r\nLocation: {target}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                } else {
                    assert!(request.starts_with("GET /catalog "));
                    stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}").unwrap();
                }
            }
        });
        assert_eq!(super::get(&format!("{base}/redirect"),"").unwrap(),"{}");
        assert!(super::get(&format!("{base}/redirect"),"fixture-only-token").unwrap_err().contains("308"));
        server.join().unwrap();
    }
}

/// 目录查询使用来源自己的只读 GET/PUT/POST 接口，不调用服务业务工具。
pub fn request(method: &str, url: &str, bearer: &str, body: Option<&serde_json::Value>) -> Result<String, String> {
    if !["GET", "PUT", "POST"].contains(&method) { return Err("目录请求方法无效".into()); }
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
    let mut command = super::hidden_command("curl");
    command.args([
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
            "8388608",
            "--proto",
            "=https,http",
            "--write-out",
            "\n%{http_code}",
            "--url",
            url,
        ]).args(["--request", method]);
    // 公开页面（如 skills.sh 的域名重定向）允许有限次跳转；认证请求维持原有边界。
    if method=="GET"&&bearer.is_empty(){command.args(["--location","--max-redirs","3","--proto-redir","=https,http"]);}
    if let Some(body) = body { command.args(["--header", "Content-Type: application/json", "--data-binary", &body.to_string()]); }
    let mut child = command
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
    if !output.status.success() || output.stdout.len() > 8 * 1024 * 1024 + 10 {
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
