//! MCP.so public server-rendered catalog and configuration snippets.
//! Parses data/string literals only; never evaluates page scripts.
use serde_json::{json, Map, Value};

fn string_at(text: &str) -> Result<(String, usize), String> {
    let mut stream = serde_json::Deserializer::from_str(text).into_iter::<String>();
    let value = stream
        .next()
        .ok_or("缺少字符串")?
        .map_err(|_| "MCP.so 字符串格式已变化")?;
    Ok((value, stream.byte_offset()))
}

fn fields(text: &str) -> Result<Map<String, Value>, String> {
    let mut rest = text.trim().trim_start_matches('{');
    let mut result = Map::new();
    loop {
        rest = rest.trim_start_matches(|c: char| c.is_whitespace() || c == ',');
        if rest.starts_with('}') || rest.is_empty() {
            break;
        }
        let (key, tail) = if rest.starts_with('"') {
            let (key, n) = string_at(rest)?;
            (key, &rest[n..])
        } else {
            let n = rest.find(':').ok_or("MCP.so 字段格式已变化")?;
            (rest[..n].trim().to_string(), &rest[n..])
        };
        rest = tail
            .trim_start()
            .strip_prefix(':')
            .ok_or("MCP.so 字段缺少分隔符")?
            .trim_start();
        if rest.starts_with('"') {
            let (value, n) = string_at(rest)?;
            result.insert(key, Value::String(value));
            rest = &rest[n..];
        } else {
            let n = rest.find([',', '}']).unwrap_or(rest.len());
            let raw = rest[..n].trim();
            if let Ok(value) = serde_json::from_str(raw) {
                result.insert(key, value);
            }
            rest = &rest[n..];
        }
    }
    Ok(result)
}

fn objects_in_array(text: &str) -> Result<(Vec<&str>, usize), String> {
    let bytes = text.as_bytes();
    let mut array = 0usize;
    let mut object = 0usize;
    let mut quoted = false;
    let mut escaped = false;
    let mut start = 0;
    let mut out = Vec::new();
    for (i, &b) in bytes.iter().enumerate() {
        if quoted {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                quoted = false;
            }
            continue;
        }
        match b {
            b'"' => quoted = true,
            b'[' => array += 1,
            b']' => {
                array = array.checked_sub(1).ok_or("MCP.so 列表格式无效")?;
                if array == 0 {
                    return Ok((out, i + 1));
                }
            }
            b'{' => {
                if object == 0 {
                    start = i;
                }
                object += 1;
            }
            b'}' => {
                object = object.checked_sub(1).ok_or("MCP.so 列表对象无效")?;
                if object == 0 {
                    out.push(&text[start..=i]);
                }
            }
            _ => {}
        }
    }
    Err("MCP.so 列表数据已截断".into())
}

fn valid_slug(slug: &str) -> bool {
    !slug.is_empty()
        && slug.len() <= 200
        && slug
            .chars()
            .all(|c| c.is_alphanumeric() || "-_.".contains(c))
        && slug != "."
        && slug != ".."
}

pub fn parse_list(html: &str, page: u32, search: bool) -> Result<Value, String> {
    let marker = html
        .find("servers:$R[")
        .or_else(|| html.find("\"servers\":"))
        .ok_or("MCP.so 未返回公开服务数据，可能被网络验证拦截；请重试")?;
    let tail = &html[marker..];
    let start = tail
        .find("=[")
        .map(|n| n + 1)
        .or_else(|| tail.find('['))
        .ok_or("MCP.so 服务列表格式已变化")?;
    let (objects, end) = objects_in_array(&tail[start..])?;
    let after = &tail[start + end..];
    let mut rows = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for object in objects {
        let v = fields(object)?;
        let name = v.get("name").and_then(Value::as_str).unwrap_or_default();
        let slug = v.get("slug").and_then(Value::as_str).unwrap_or_default();
        if name.is_empty() || !valid_slug(slug) || !seen.insert(slug.to_string()) {
            continue;
        }
        rows.push(json!({"server":{"name":slug,"title":name,"description":v.get("tagline").and_then(Value::as_str).unwrap_or_default(),"version":"MCP.so","icons":[{"src":v.get("iconUrl").and_then(Value::as_str).unwrap_or_default()}],"detail_slug":slug,"source_url":format!("https://mcp.so/servers/{slug}")}}));
    }
    let total = after
        .strip_prefix(",total:")
        .and_then(|s| s.split(|c: char| !c.is_ascii_digit()).next())
        .and_then(|s| s.parse::<u64>().ok());
    // Search returns its server matches in one page; directory pages contain 60 entries.
    let next = if !search && !rows.is_empty() && total.is_some_and(|n| n > page as u64 * 60) {
        Some((page + 1).to_string())
    } else {
        None
    };
    Ok(json!({"servers":rows,"metadata":{"nextCursor":next,"totalCount":total}}))
}

pub fn search(query: &str, cursor: Option<&str>) -> Result<Value, String> {
    let page=super::catalog::page_number(cursor)?;
    let size=super::catalog::PAGE_SIZE;
    let offset=(page-1)*size;
    let searching = !query.trim().is_empty();
    let fetch=|upstream_page:usize|->Result<Value,String>{
        let mut url=url::Url::parse(if searching{"https://mcp.so/search"}else{"https://mcp.so/servers"}).unwrap();
        if searching{url.query_pairs_mut().append_pair("q",query.trim());}else{url.query_pairs_mut().append_pair("page",&upstream_page.to_string());}
        super::catalog::cached(url.as_str(),||parse_list(&super::market_http::get(url.as_str(),"")?,upstream_page as u32,searching))
    };
    // 应用页大小与来源每页60项对齐，常规翻页只需读取一个上游页面。
    let upstream_page=if searching{1}else{offset/60+1};
    let value=fetch(upstream_page)?;
    let rows=value["servers"].as_array().ok_or("MCP.so 未返回服务列表")?;
    let total=if searching{Some(rows.len()as u64)}else{value["metadata"]["totalCount"].as_u64()};
    let local_offset=if searching{offset}else{offset%60};
    let mut selected:Vec<_>=rows.iter().skip(local_offset).take(size).cloned().collect();
    if !searching&&selected.len()<size&&value["metadata"]["nextCursor"].is_string(){
        let next=fetch(upstream_page+1)?;
        selected.extend(next["servers"].as_array().into_iter().flatten().take(size-selected.len()).cloned());
    }
    let more=total.is_some_and(|total|(offset+selected.len())<(total as usize));
    Ok(json!({"servers":selected,"metadata":{"totalCount":total,"nextCursor":if more{Some((page+1).to_string())}else{None}}}))
}

fn decode_html(text: &str) -> String {
    let mut output = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        output.push_str(&rest[..at]);
        let tail = &rest[at + 1..];
        let Some(end) = tail.find(';').filter(|n| *n < 12) else {
            output.push('&');
            rest = tail;
            continue;
        };
        let code = &tail[..end];
        let decoded = match code {
            "quot" => Some('"'),
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "apos" => Some('\''),
            _ if code.starts_with("#x") => u32::from_str_radix(&code[2..], 16)
                .ok()
                .and_then(char::from_u32),
            _ if code.starts_with('#') => code[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        if let Some(c) = decoded {
            output.push(c);
        } else {
            output.push('&');
            output.push_str(code);
            output.push(';');
        }
        rest = &tail[end + 1..];
    }
    output.push_str(rest);
    output
}

fn strip_tags(text: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in text.chars() {
        match c {
            '<' => tag = true,
            '>' => tag = false,
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    decode_html(&out)
}

pub fn parse_detail(html: &str) -> Result<Value, String> {
    let mut configs = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for pre in html.split("<pre").skip(1) {
        let Some((_, body)) = pre.split_once('>') else {
            continue;
        };
        let Some((body, _)) = body.split_once("</pre>") else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(strip_tags(body).trim()) else {
            continue;
        };
        let Some(servers) = value.get("mcpServers").and_then(Value::as_object) else {
            continue;
        };
        for (name, config) in servers {
            if !config.is_object()
                || !(config.get("command").is_some()
                    || config.get("url").is_some()
                    || config.get("serverUrl").is_some())
            {
                continue;
            }
            let key = format!("{name}:{}", config);
            if seen.insert(key) {
                configs.push(json!({"name":name,"config":config}));
            }
        }
    }
    if configs.is_empty() {
        return Err("该 MCP.so 服务尚未公开可导入的 MCP JSON 配置，未生成或写入任何配置".into());
    }
    Ok(json!({"configurations":configs}))
}

pub fn detail(slug: &str) -> Result<Value, String> {
    if !valid_slug(slug) {
        return Err("MCP.so 服务标识无效".into());
    }
    let url = format!(
        "https://mcp.so/servers/{}",
        super::market::urlencoding_lite_pub(slug)
    );
    parse_detail(&super::market_http::get(&url, "")?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_list_is_decoded_without_running_javascript() {
        let html = r#"<script>servers:$R[2]=[$R[3]={slug:"demo",name:"中文 Demo",tagline:"a,\"b\"",iconUrl:"https://example.org/a.png",stars:42,status:"published"}],total:120,page:1</script>"#;
        let page = parse_list(html, 1, false).unwrap();
        assert_eq!(page["servers"][0]["server"]["title"], "中文 Demo");
        assert_eq!(page["metadata"]["nextCursor"], "2");
        assert!(parse_list("<html>challenge</html>", 1, false).is_err());
    }
    #[test]
    fn detail_imports_only_published_json_and_deduplicates() {
        let code="<pre><code>{&quot;mcpServers&quot;:{&quot;demo&quot;:{&quot;command&quot;:&quot;npx&quot;,&quot;args&quot;:[&quot;demo&quot;]}}}</code></pre>";
        let data = parse_detail(&format!("{code}{code}")).unwrap();
        assert_eq!(data["configurations"].as_array().unwrap().len(), 1);
        assert_eq!(data["configurations"][0]["config"]["args"][0], "demo");
        assert!(parse_detail("<pre>npx do-not-run</pre>").is_err());
    }
    #[test]
    #[ignore = "requires ASH_MCPSO_LIST / ASH_MCPSO_DETAIL pointing to separately downloaded public pages"]
    fn parses_downloaded_public_mcpso_pages() {
        let list = std::fs::read_to_string(
            std::env::var_os("ASH_MCPSO_LIST").expect("set ASH_MCPSO_LIST"),
        )
        .unwrap();
        let detail = std::fs::read_to_string(
            std::env::var_os("ASH_MCPSO_DETAIL").expect("set ASH_MCPSO_DETAIL"),
        )
        .unwrap();
        let listings = parse_list(&list, 1, false).unwrap();
        assert!(listings["servers"].as_array().unwrap().len() > 10);
        let configs = parse_detail(&detail).unwrap();
        assert!(configs["configurations"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["config"]["command"] == "npx"));
        println!(
            "Parsed {} MCP.so listings and {} actual configuration variants",
            listings["servers"].as_array().unwrap().len(),
            configs["configurations"].as_array().unwrap().len()
        );
    }
}
