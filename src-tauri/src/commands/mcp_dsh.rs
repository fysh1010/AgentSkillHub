//! DeepSeek Harness（DSH）profile 的 cordis.patch.yml MCP 适配。
//!
//! DSH 把 MCP 服务器写成 `@deepseek-ai/dsh-mcp-client` 插件实例（YAML patch
//! 的 `insert` 列表）。这里只解析/改写这些实例块，其余 patch、注释和
//! `!!js` 表达式保持原文不动。
use serde_json::{Map, Value};

const PLUGIN_NAME: &str = "@deepseek-ai/dsh-mcp-client";

fn indent_of(line: &str) -> usize {
    line.chars().take_while(|c| *c == ' ').count()
}
fn is_comment(line: &str) -> bool {
    line.trim_start().starts_with('#')
}
fn is_blank_or_comment(line: &str) -> bool {
    line.trim().is_empty() || is_comment(line)
}

#[derive(Clone)]
struct ListBlock {
    start: usize,
    end: usize,
    indent: usize,
    first: String,
}

fn list_blocks(lines: &[String]) -> Vec<ListBlock> {
    let mut out = Vec::new();
    for i in 0..lines.len() {
        let line = &lines[i];
        if is_blank_or_comment(line) {
            continue;
        }
        let indent = indent_of(line);
        let rest = &line[indent..];
        if !rest.starts_with('-') {
            continue;
        }
        let after = &rest[1..];
        if !(after.is_empty() || after.starts_with(' ')) {
            continue;
        }
        let mut end = i + 1;
        while end < lines.len() {
            let next = &lines[end];
            if next.trim().is_empty() {
                end += 1;
                continue;
            }
            let ind = indent_of(next);
            if is_comment(next) {
                if ind <= indent {
                    break;
                }
                end += 1;
                continue;
            }
            if ind <= indent {
                break;
            }
            end += 1;
        }
        while end > i + 1 && lines[end - 1].trim().is_empty() {
            end -= 1;
        }
        out.push(ListBlock {
            start: i,
            end,
            indent,
            first: after.trim_start().to_string(),
        });
    }
    out
}

fn split_kv(text: &str) -> Option<(String, String)> {
    let bytes = text.as_bytes();
    let mut quote = 0u8;
    let mut escaped = false;
    for (i, b) in bytes.iter().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != 0 {
            if *b == b'\\' && quote == b'"' {
                escaped = true;
            } else if *b == quote {
                quote = 0;
            }
            continue;
        }
        if *b == b'"' || *b == b'\'' {
            quote = *b;
        } else if *b == b':' {
            let key = text[..i].trim().trim_matches('"').trim_matches('\'').to_string();
            if key.is_empty() {
                return None;
            }
            return Some((key, text[i + 1..].trim().to_string()));
        }
    }
    None
}

fn strip_inline_comment(text: &str) -> &str {
    if text.starts_with("!!js") {
        return text.trim_end();
    }
    let bytes = text.as_bytes();
    let mut quote = 0u8;
    let mut escaped = false;
    for (i, b) in bytes.iter().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != 0 {
            if *b == b'\\' && quote == b'"' {
                escaped = true;
            } else if *b == quote {
                quote = 0;
            }
            continue;
        }
        if *b == b'"' || *b == b'\'' {
            quote = *b;
        } else if *b == b'#' && i > 0 && text.as_bytes()[i - 1] == b' ' {
            return text[..i].trim_end();
        }
    }
    text.trim_end()
}

fn parse_scalar(raw: &str) -> Value {
    let s = raw.trim();
    if s.is_empty() {
        return Value::Null;
    }
    if s.starts_with("!!js") {
        return Value::String(s.to_string());
    }
    if s.starts_with('"') {
        if let Ok(v) = serde_json::from_str::<String>(s) {
            return Value::String(v);
        }
    }
    if s.starts_with('\'') && s.ends_with('\'') && s.len() >= 2 {
        return Value::String(s[1..s.len() - 1].replace("''", "'"));
    }
    let clean = strip_inline_comment(s);
    if clean == "null" || clean == "~" {
        return Value::Null;
    }
    if clean == "true" {
        return Value::Bool(true);
    }
    if clean == "false" {
        return Value::Bool(false);
    }
    if let Ok(n) = clean.parse::<i64>() {
        return Value::from(n);
    }
    Value::String(clean.to_string())
}

fn split_inline_list(text: &str) -> Result<Vec<String>, String> {
    let inner = text
        .trim()
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .ok_or("YAML 行内数组格式错误")?;
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut quote = 0u8;
    let mut depth = 0i32;
    let mut escaped = false;
    for (i, b) in inner.bytes().enumerate() {
        if escaped {
            escaped = false;
            continue;
        }
        if quote != 0 {
            if b == b'\\' && quote == b'"' {
                escaped = true;
            } else if b == quote {
                quote = 0;
            }
            continue;
        }
        match b {
            b'"' | b'\'' => quote = b,
            b'[' | b'{' => depth += 1,
            b']' | b'}' => depth -= 1,
            b',' if depth == 0 => {
                parts.push(inner[start..i].trim().to_string());
                start = i + 1;
            }
            _ => {}
        }
    }
    if inner[start..].trim().is_empty() && parts.is_empty() {
        return Ok(Vec::new());
    }
    parts.push(inner[start..].trim().to_string());
    Ok(parts)
}

fn parse_inline_value(raw: &str) -> Result<Value, String> {
    let s = raw.trim();
    if s.starts_with('[') {
        let parts = split_inline_list(s)?;
        return Ok(Value::Array(
            parts.iter().map(|p| parse_scalar(p)).collect(),
        ));
    }
    if s.starts_with('{') && s.ends_with('}') {
        let mut map = Map::new();
        let inner = &s[1..s.len() - 1];
        if !inner.trim().is_empty() {
            for part in split_inline_list(&format!("[{inner}]"))? {
                let (k, v) = split_kv(&part).ok_or("YAML 行内对象格式错误")?;
                map.insert(k, parse_scalar(&v));
            }
        }
        return Ok(Value::Object(map));
    }
    Ok(parse_scalar(s))
}

fn next_content(lines: &[String], mut i: usize, end: usize) -> usize {
    while i < end && is_blank_or_comment(&lines[i]) {
        i += 1;
    }
    i
}

fn parse_nested(lines: &[String], start: usize, end: usize, indent: usize) -> Result<(Value, usize), String> {
    let first = &lines[start][indent..];
    if first == "-" || first.starts_with("- ") {
        let mut arr = Vec::new();
        let mut i = start;
        while i < end {
            if is_blank_or_comment(&lines[i]) {
                i += 1;
                continue;
            }
            let ind = indent_of(&lines[i]);
            if ind < indent {
                break;
            }
            if ind != indent {
                return Err("YAML 列表缩进异常".into());
            }
            let text = &lines[i][ind..];
            if !(text == "-" || text.starts_with("- ")) {
                break;
            }
            let after = text[1..].trim_start();
            if after.is_empty() {
                let j = next_content(lines, i + 1, end);
                if j < end && indent_of(&lines[j]) > indent {
                    let (v, next) = parse_nested(lines, j, end, indent_of(&lines[j]))?;
                    arr.push(v);
                    i = next;
                } else {
                    arr.push(Value::Null);
                    i += 1;
                }
            } else if after.starts_with('[') || after.starts_with('{') {
                arr.push(parse_inline_value(after)?);
                i += 1;
            } else {
                arr.push(parse_scalar(after));
                i += 1;
            }
        }
        Ok((Value::Array(arr), i))
    } else {
        let mut map = Map::new();
        let mut i = start;
        while i < end {
            if is_blank_or_comment(&lines[i]) {
                i += 1;
                continue;
            }
            let ind = indent_of(&lines[i]);
            if ind < indent {
                break;
            }
            if ind != indent {
                return Err("YAML 映射缩进异常".into());
            }
            let text = &lines[i][ind..];
            if text == "-" || text.starts_with("- ") {
                break;
            }
            let (key, rest) = split_kv(text).ok_or("YAML 字段格式错误")?;
            if rest.is_empty() {
                let j = next_content(lines, i + 1, end);
                if j < end && indent_of(&lines[j]) > indent {
                    let (v, next) = parse_nested(lines, j, end, indent_of(&lines[j]))?;
                    map.insert(key, v);
                    i = next;
                } else {
                    map.insert(key, Value::Null);
                    i += 1;
                }
            } else {
                map.insert(key, parse_inline_value(&rest)?);
                i += 1;
            }
        }
        Ok((Value::Object(map), i))
    }
}

fn block_mapping_base(lines: &[String], block: &ListBlock) -> usize {
    let after = &lines[block.start][block.indent + 1..];
    let gap = after.len() - after.trim_start().len();
    block.indent + 1 + gap
}

fn block_has_plugin_name(lines: &[String], block: &ListBlock) -> bool {
    let base = block_mapping_base(lines, block);
    let after = &lines[block.start][block.indent + 1..];
    if let Some((k, v)) = split_kv(after.trim_start()) {
        if k == "name" && parse_scalar(&v) == Value::String(PLUGIN_NAME.into()) {
            return true;
        }
    }
    for line in &lines[(block.start + 1)..block.end] {
        if is_blank_or_comment(line) || indent_of(line) != base {
            continue;
        }
        if let Some((k, v)) = split_kv(&line[base..]) {
            if k == "name" && parse_scalar(&v) == Value::String(PLUGIN_NAME.into()) {
                return true;
            }
        }
    }
    false
}

fn parse_fields(lines: &[String], block: &ListBlock) -> Result<Map<String, Value>, String> {
    let after = &lines[block.start][block.indent + 1..];
    let base = block_mapping_base(lines, block);
    let field_text = after.trim_start();
    let mut fields = Map::new();
    let mut positions: Vec<(usize, String, String)> = Vec::new();
    if let Some((k, v)) = split_kv(field_text) {
        positions.push((block.start, k, v));
    }
    for idx in (block.start + 1)..block.end {
        let line = &lines[idx];
        if is_blank_or_comment(line) {
            continue;
        }
        if indent_of(line) == base {
            if let Some((k, v)) = split_kv(&line[base..]) {
                positions.push((idx, k, v));
            }
        }
    }
    for (pos, (idx, key, rest)) in positions.iter().enumerate() {
        let content_start = if *idx == block.start { block.start + 1 } else { *idx + 1 };
        let content_end = positions.get(pos + 1).map(|(i, _, _)| *i).unwrap_or(block.end);
        if rest.is_empty() {
            let next_idx = next_content(lines, content_start, content_end);
            if next_idx < content_end && indent_of(&lines[next_idx]) > base {
                let (value, _) = parse_nested(lines, next_idx, content_end, indent_of(&lines[next_idx]))?;
                fields.insert(key.clone(), value);
            } else {
                fields.insert(key.clone(), Value::Null);
            }
        } else {
            fields.insert(key.clone(), parse_inline_value(rest)?);
        }
    }
    Ok(fields)
}

fn config_to_standard(fields: &Map<String, Value>) -> Result<(String, Value), String> {
    let config = fields
        .get("config")
        .and_then(Value::as_object)
        .ok_or("DSH MCP 实例缺少 config 对象")?;
    let server_name = config
        .get("serverName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("DSH MCP 实例缺少 serverName")?
        .to_string();
    let transport = config
        .get("transport")
        .and_then(Value::as_str)
        .ok_or_else(|| format!("DSH MCP「{server_name}」缺少 transport"))?;
    let mut standard = Map::new();
    for (k, v) in config {
        if k == "serverName" || k == "transport" {
            continue;
        }
        if k == "type" {
            continue;
        }
        standard.insert(k.clone(), v.clone());
    }
    match transport {
        "stdio" => {
            if !standard
                .get("command")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.trim().is_empty())
            {
                return Err(format!("DSH MCP「{server_name}」缺少 command"));
            }
        }
        "streamable-http" | "http" => {
            if !standard
                .get("url")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.trim().is_empty())
            {
                return Err(format!("DSH MCP「{server_name}」缺少 url"));
            }
        }
        other => {
            return Err(format!("DSH MCP「{server_name}」使用了不支持的 transport: {other}"));
        }
    }
    Ok((server_name, Value::Object(standard)))
}

fn parse_block_as_mcp(lines: &[String], block: &ListBlock) -> Result<Option<DshMcpBlock>, String> {
    if !block_has_plugin_name(lines, block) {
        return Ok(None);
    }
    let fields = parse_fields(lines, block)?;
    let Some(name) = fields.get("name").and_then(Value::as_str) else {
        return Ok(None);
    };
    if name != PLUGIN_NAME {
        return Ok(None);
    }
    let (server_name, config) = config_to_standard(&fields)?;
    Ok(Some(DshMcpBlock {
        start: block.start,
        end: block.end,
        id: fields.get("id").and_then(Value::as_str).map(str::to_string),
        server_name,
        config,
    }))
}

#[derive(Clone)]
struct DshMcpBlock {
    start: usize,
    end: usize,
    id: Option<String>,
    server_name: String,
    config: Value,
}

fn scan_mcp_blocks(lines: &[String]) -> Result<Vec<DshMcpBlock>, String> {
    let mut out = Vec::new();
    for block in list_blocks(lines) {
        if let Some(found) = parse_block_as_mcp(lines, &block)? {
            out.push(found);
        }
    }
    Ok(out)
}

pub fn parse_entry_map(text: &str) -> Result<Map<String, Value>, String> {
    let lines: Vec<String> = text.trim_start_matches('\u{feff}').split('\n').map(str::to_string).collect();
    let blocks = scan_mcp_blocks(&lines)?;
    let mut map = Map::new();
    for b in blocks {
        if map.contains_key(&b.server_name) {
            return Err(format!("DSH 配置中存在重复的 MCP serverName「{}」", b.server_name));
        }
        map.insert(b.server_name, b.config);
    }
    Ok(map)
}

fn yaml_string(value: &str) -> Result<String, String> {
    serde_json::to_string(value).map_err(|e| e.to_string())
}

fn slug(value: &str) -> String {
    let mut out = String::new();
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "mcp".into()
    } else {
        trimmed.to_string()
    }
}

fn generate_block(name: &str, config: &Value, indent: usize, id: Option<&str>) -> Result<Vec<String>, String> {
    let obj = config
        .as_object()
        .ok_or_else(|| format!("DSH MCP「{name}」配置必须是对象"))?;
    let allowed = ["command", "args", "env", "cwd", "url", "headers", "type"];
    if let Some(extra) = obj.keys().find(|k| !allowed.contains(&k.as_str())) {
        return Err(format!("DSH 不支持字段 {extra}（来自 {name}），请先编辑为 DSH 可用配置"));
    }
    let transport = if let Some(t) = obj.get("type").and_then(Value::as_str) {
        if t == "sse" {
            return Err("DSH 仅支持 stdio 或 streamable-http，不支持 SSE".into());
        }
        t.to_string()
    } else if obj.contains_key("command") {
        "stdio".into()
    } else if obj.contains_key("url") {
        "streamable-http".into()
    } else {
        return Err(format!("DSH MCP「{name}」必须包含 command 或 url"));
    };
    if transport == "sse" {
        return Err("DSH 仅支持 stdio 或 streamable-http，不支持 SSE".into());
    }
    let is_stdio = obj.contains_key("command");
    let pad = " ".repeat(indent);
    let inner = " ".repeat(indent + 2);
    let config_indent = " ".repeat(indent + 4);
    let field_indent = " ".repeat(indent + 6);
    let item_indent = " ".repeat(indent + 8);
    let id = id
        .map(str::to_string)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("agent-skillhub-mcp-{}", slug(name)));
    let mut lines = vec![
        format!("{pad}- id: {}", yaml_string(&id)?),
        format!("{inner}name: {}", yaml_string(PLUGIN_NAME)?),
        format!("{inner}config:"),
        format!("{config_indent}serverName: {}", yaml_string(name)?),
        format!(
            "{config_indent}transport: {}",
            yaml_string(if is_stdio { "stdio" } else { "streamable-http" })?
        ),
    ];
    if let Some(command) = obj.get("command").and_then(Value::as_str) {
        lines.push(format!(
            "{config_indent}command: {}",
            yaml_string(command)?
        ));
    }
    if let Some(args) = obj.get("args") {
        let arr = args
            .as_array()
            .ok_or_else(|| format!("DSH MCP「{name}」的 args 必须是字符串数组"))?;
        if !arr.is_empty() {
            lines.push(format!("{config_indent}args:"));
            for item in arr {
                let s = item
                    .as_str()
                    .ok_or_else(|| format!("DSH MCP「{name}」的 args 必须是字符串数组"))?;
                lines.push(format!("{item_indent}- {}", yaml_string(s)?));
            }
        }
    }
    if let Some(env) = obj.get("env") {
        let map = env
            .as_object()
            .ok_or_else(|| format!("DSH MCP「{name}」的 env 必须是字符串键值对象"))?;
        if !map.is_empty() {
            lines.push(format!("{config_indent}env:"));
            for (k, v) in map {
                let s = v
                    .as_str()
                    .ok_or_else(|| format!("DSH MCP「{name}」的 env 必须是字符串键值对象"))?;
                lines.push(format!("{field_indent}{}: {}", yaml_string(k)?, yaml_string(s)?));
            }
        }
    }
    if let Some(cwd) = obj.get("cwd").and_then(Value::as_str) {
        lines.push(format!("{config_indent}cwd: {}", yaml_string(cwd)?));
    }
    if let Some(url) = obj.get("url").and_then(Value::as_str) {
        lines.push(format!("{config_indent}url: {}", yaml_string(url)?));
    }
    if let Some(headers) = obj.get("headers") {
        let map = headers
            .as_object()
            .ok_or_else(|| format!("DSH MCP「{name}」的 headers 必须是字符串键值对象"))?;
        if !map.is_empty() {
            lines.push(format!("{config_indent}headers:"));
            for (k, v) in map {
                let s = v
                    .as_str()
                    .ok_or_else(|| format!("DSH MCP「{name}」的 headers 必须是字符串键值对象"))?;
                lines.push(format!("{field_indent}{}: {}", yaml_string(k)?, yaml_string(s)?));
            }
        }
    }
    Ok(lines)
}

#[derive(Clone)]
struct Container {
    start: usize,
    end: usize,
    child_indent: usize,
    mcp_count: usize,
}

fn find_containers(lines: &[String], blocks: &[ListBlock], mcp_blocks: &[DshMcpBlock]) -> Vec<Container> {
    let mut out = Vec::new();
    for block in blocks {
        if block.indent != 0 {
            continue;
        }
        let key = split_kv(&block.first).map(|(k, _)| k);
        if key.as_deref() != Some("insert") {
            continue;
        }
        let mut child_indent = 4usize;
        if let Some(next) = (block.start + 1..block.end).find(|i| !is_blank_or_comment(&lines[*i])) {
            child_indent = indent_of(&lines[next]);
        }
        let mcp_count = mcp_blocks
            .iter()
            .filter(|m| m.start > block.start && m.end <= block.end)
            .count();
        out.push(Container {
            start: block.start,
            end: block.end,
            child_indent,
            mcp_count,
        });
    }
    out
}

pub fn encode_patch(before: Option<&[u8]>, map: &Map<String, Value>) -> Result<Vec<u8>, String> {
    let text = before
        .map(|bytes| std::str::from_utf8(bytes).map_err(|_| "配置不是 UTF-8"))
        .transpose()?
        .unwrap_or("")
        .trim_start_matches('\u{feff}');
    let had_trailing_newline = text.ends_with('\n') || text.is_empty();
    let lines: Vec<String> = if text.is_empty() {
        Vec::new()
    } else {
        text.trim_end_matches('\n').split('\n').map(str::to_string).collect()
    };
    let blocks = list_blocks(&lines);
    let mcp_blocks = scan_mcp_blocks(&lines)?;
    let containers = find_containers(&lines, &blocks, &mcp_blocks);

    let mut remove = vec![false; lines.len()];
    let mut generated: Vec<String> = Vec::new();
    for (name, desired) in map {
        let old = mcp_blocks.iter().find(|b| &b.server_name == name);
        if old.is_some_and(|b| &b.config == desired) {
            continue;
        }
        if let Some(old) = old {
            for i in old.start..old.end {
                remove[i] = true;
            }
        }
        generated.push(name.clone());
    }
    for b in &mcp_blocks {
        if !map.contains_key(&b.server_name) {
            for i in b.start..b.end {
                remove[i] = true;
            }
        }
    }

    let target_container = containers
        .iter()
        .find(|c| c.mcp_count > 0)
        .or_else(|| containers.first());
    let mut insert_at = None;
    let mut generated_lines: Vec<String> = Vec::new();
    if let Some(container) = target_container {
        insert_at = Some(container.end);
        let insert_indent = container.child_indent.max(2);
        for name in &generated {
            let desired = map.get(name).cloned().unwrap_or(Value::Null);
            let old_id = mcp_blocks
                .iter()
                .find(|b| &b.server_name == name)
                .and_then(|b| b.id.as_deref());
            generated_lines.extend(generate_block(name, &desired, insert_indent, old_id)?);
        }
        if generated_lines.is_empty() {
            // 如果 insert 容器内只剩本应用移除的 MCP 块，清掉空容器。
            let remaining = (container.start..container.end).any(|i| {
                !remove[i] && i != container.start && {
                    let l = &lines[i];
                    !l.trim().is_empty() && !is_comment(l)
                }
            });
            if !remaining {
                for i in container.start..container.end {
                    remove[i] = true;
                }
                insert_at = None;
            }
        }
    } else if !generated.is_empty() {
        for name in &generated {
            let desired = map.get(name).cloned().unwrap_or(Value::Null);
            generated_lines.extend(generate_block(name, &desired, 4, None)?);
        }
    }

    // 清理其它因移除 MCP 块而变空的 insert 容器。
    for container in &containers {
        let is_target = target_container
            .is_some_and(|t| t.start == container.start && t.end == container.end);
        if is_target && insert_at.is_some() {
            continue;
        }
        let remaining = (container.start..container.end).any(|i| {
            !remove[i] && i != container.start && {
                let l = &lines[i];
                !l.trim().is_empty() && !is_comment(l)
            }
        });
        if !remaining {
            for i in container.start..container.end {
                remove[i] = true;
            }
        }
    }

    let mut out: Vec<String> = Vec::new();
    let mut inserted = false;
    for i in 0..=lines.len() {
        if Some(i) == insert_at && !generated_lines.is_empty() {
            out.extend(generated_lines.iter().cloned());
            inserted = true;
        }
        if i < lines.len() && !remove[i] {
            out.push(lines[i].clone());
        }
    }
    if !generated_lines.is_empty() && !inserted {
        while out.last().is_some_and(|l| l.trim().is_empty()) {
            out.pop();
        }
        if !out.is_empty() {
            out.push(String::new());
        }
        out.push("- insert:".into());
        out.extend(generated_lines);
    }
    if had_trailing_newline && !out.ends_with(&[String::new()]) {
        out.push(String::new());
    }
    if out.is_empty() {
        out.push(String::new());
    }
    Ok(out.join("\n").into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_dsh_mcp_insert_and_preserves_other_patch_lines() {
        let text = r#"# profile patch
- id: ui-theme
  name: "@deepseek-ai/dsh-client-ui-theme"
  config:
    preference: system
- insert: # keep
    - id: magpie-mcp-magpie
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: "magpie"
        transport: "streamable-http"
        url: "http://127.0.0.1:3425/mcp/magpie/hub/dsh"
- id: web
  name: "@deepseek-ai/dsh-web"
  config:
    token: !!js process.env.TOKEN
"#;
        let map = parse_entry_map(text).unwrap();
        assert_eq!(map.len(), 1);
        assert_eq!(map["magpie"], json!({"url":"http://127.0.0.1:3425/mcp/magpie/hub/dsh"}));
        let next = parse_entry_map(text).unwrap();
        let mut desired = next.clone();
        desired.insert(
            "local".into(),
            json!({"command":"npx","args":["-y","server"],"env":{"KEY":"value"},"cwd":"C:/work"}),
        );
        let encoded = encode_patch(Some(text.as_bytes()), &desired).unwrap();
        let out = String::from_utf8(encoded).unwrap();
        assert!(out.contains("# profile patch"));
        assert!(out.contains("token: !!js process.env.TOKEN"));
        assert!(out.contains("magpie-mcp-magpie"));
        assert!(out.contains("agent-skillhub-mcp-local"));
        let parsed = parse_entry_map(&out).unwrap();
        assert_eq!(parsed["local"], desired["local"]);
        assert_eq!(parsed["magpie"], desired["magpie"]);
        // 二次写入同一内容应保持不变（幂等，保留已有块与注释）。
        let again = encode_patch(Some(out.as_bytes()), &desired).unwrap();
        assert_eq!(String::from_utf8(again).unwrap(), out);
    }

    #[test]
    fn removes_managed_dsh_entry_and_cleans_empty_insert_container() {
        let text = "- id: ui-theme\n  name: x\n  config:\n    a: 1\n- insert:\n    - id: x\n      name: \"@deepseek-ai/dsh-mcp-client\"\n      config:\n        serverName: \"demo\"\n        transport: \"stdio\"\n        command: \"node\"\n";
        let map = parse_entry_map(text).unwrap();
        assert!(map.contains_key("demo"));
        let out = encode_patch(Some(text.as_bytes()), &Map::new()).unwrap();
        let out = String::from_utf8(out).unwrap();
        assert!(out.contains("- id: ui-theme"));
        assert!(!out.contains("insert:"));
        assert!(!out.contains("dsh-mcp-client"));
    }

    #[test]
    fn rejects_unsupported_dsh_transport_and_preserves_js_expression_entries() {
        let text = "- insert:\n    - id: js\n      name: \"@deepseek-ai/dsh-mcp-client\"\n      config:\n        serverName: \"js\"\n        transport: \"stdio\"\n        command: \"node\"\n        env:\n          TOKEN: !!js process.env.TOKEN\n";
        let map = parse_entry_map(text).unwrap();
        assert_eq!(map["js"]["env"]["TOKEN"], "!!js process.env.TOKEN");
        let out = encode_patch(Some(text.as_bytes()), &map).unwrap();
        assert!(String::from_utf8(out).unwrap().contains("TOKEN: !!js process.env.TOKEN"));
        let bad = Map::from_iter([("sse".into(), json!({"type":"sse","url":"http://x"}))]);
        assert!(encode_patch(None, &bad).is_err());
    }
}
