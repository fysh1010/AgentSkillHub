/** 轻量且防 XSS 的标准 Markdown（GFM）渲染器（零第三方依赖），供 SKILL.md 预览与技能详情共用。 */

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeHref(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return "";
}

function safeImageSrc(url: string): string {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? escapeHtml(trimmed) : "";
}

/** 行内强调：先处理 *** / ** / __ / ~~，再处理单 * / 单 _，避免嵌套误判。 */
function applyEmphasis(text: string): string {
  return text
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_([^_\n]+)_(?=[^_\w]|$)/g, "$1<em>$2</em>");
}

function renderInline(raw: string): string {
  const tokens: string[] = [];
  const stash = (html: string): string => {
    const id = tokens.length;
    tokens.push(html);
    return `\u0000T${id}\u0000`;
  };
  const restore = (html: string, depth = 0): string =>
    depth > 8 ? html : html.replace(/\u0000T(\d+)\u0000/g, (_, idx: string) => restore(tokens[Number(idx)] ?? "", depth + 1));

  let text = raw;
  // 反斜杠转义：保留字面字符，不再参与后续强调解析。
  text = text.replace(/\\([\\`*_{}\[\]()#+\-.!|~<>])/g, (_, ch: string) => stash(escapeHtml(ch)));
  // 行内代码：先占位，避免内部 * _ ~ 被当成强调。
  text = text.replace(/`+([^`\n]+?)`+/g, (_, code: string) => stash(`<code>${escapeHtml(code)}</code>`));
  // 图片 ![alt](url "title")
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt: string, url: string, title?: string) => {
    const src = safeImageSrc(url);
    if (!src) return stash(escapeHtml(alt));
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    return stash(`<img src="${src}" alt="${escapeHtml(alt)}"${titleAttr} loading="lazy" referrerpolicy="no-referrer" />`);
  });
  // 链接 [label](url "title")：label 内允许行内代码占位 / 粗斜体。
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label: string, url: string, title?: string) => {
    const href = safeHref(url);
    const content = applyEmphasis(escapeHtml(label));
    if (!href) return stash(content);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    return stash(`<a href="${href}" target="_blank" rel="noopener noreferrer"${titleAttr}>${content}</a>`);
  });
  // 自动链接 <https://...>
  text = text.replace(/<(https?:\/\/[^\s<>]+)>/g, (_, url: string) => stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`));
  // 其余文本转义后再处理强调。
  text = applyEmphasis(escapeHtml(text));
  return restore(text);
}

/** 隐藏 SKILL.md 顶部的 YAML frontmatter；仅当内容看起来是键值元数据时才剥离。 */
function stripFrontmatter(source: string): string {
  const match = source.replace(/^\uFEFF/, "").match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) return source;
  if (!/^\s*[\w-]+\s*:/m.test(match[1])) return source;
  return source.slice(source.indexOf(match[0]) + match[0].length);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const start = trimmed.startsWith("|") ? 1 : 0;
  const end = trimmed.endsWith("|") && !trimmed.endsWith("\\|") ? trimmed.length - 1 : trimmed.length;
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = start; i < end; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") { current += "|"; i++; continue; }
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) { cells.push(current.trim()); current = ""; continue; }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  if (!line.includes("|") || !line.includes("-")) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

type TableAlign = "" | "left" | "center" | "right";
function tableAlignments(line: string): TableAlign[] {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    return left && right ? "center" : right ? "right" : left ? "left" : "";
  });
}

interface ListMarker { indent: number; ordered: boolean; start: number; text: string }

function leadingIndent(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

function listMarker(line: string): ListMarker | null {
  const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
  if (!match) return null;
  const ordered = /^\d/.test(match[2]);
  return {
    indent: leadingIndent(match[1]),
    ordered,
    start: ordered ? Number.parseInt(match[2], 10) : 1,
    text: match[3],
  };
}

/** 递归渲染列表：支持嵌套、松散分段、有序起始序号与 GFM 任务列表。 */
function renderList(lines: string[], start: number, baseIndent: number): { html: string; next: number } {
  const first = listMarker(lines[start]);
  if (!first) return { html: "", next: start };
  const ordered = first.ordered;
  const items: string[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const next = j < lines.length ? listMarker(lines[j]) : null;
      if (next && next.indent >= baseIndent && next.ordered === ordered) { i = j; continue; }
      break;
    }
    const marker = listMarker(line);
    if (!marker) {
      if (leadingIndent(line) > baseIndent && items.length) {
        items[items.length - 1] += `<br />${renderInline(line.trim())}`;
        i++;
        continue;
      }
      break;
    }
    if (marker.indent < baseIndent) break;
    if (marker.indent > baseIndent) {
      if (!items.length) break;
      const nested = renderList(lines, i, marker.indent);
      if (nested.next <= i) break;
      items[items.length - 1] += nested.html;
      i = nested.next;
      continue;
    }
    if (marker.ordered !== ordered) break;
    let text = marker.text;
    let task: boolean | null = null;
    const taskMatch = text.match(/^\[([ xX])\]\s+(.*)$/);
    if (taskMatch) { task = taskMatch[1].trim().toLowerCase() === "x"; text = taskMatch[2]; }
    const content = task === null
      ? renderInline(text)
      : `<label class="md-task"><input type="checkbox" disabled${task ? " checked" : ""} /><span>${renderInline(text)}</span></label>`;
    items.push(content);
    i++;
  }
  const tag = ordered ? "ol" : "ul";
  const startAttr = ordered && first.start !== 1 ? ` start="${first.start}"` : "";
  return { html: `<${tag}${startAttr}>${items.map((item) => `<li>${item}</li>`).join("")}</${tag}>`, next: i };
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  if (/^\s*(?:`{3,}|~{3,})/.test(line)) return true;
  if (/^\s*#{1,6}\s/.test(line)) return true;
  if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (listMarker(line)) return true;
  if (i + 1 < lines.length && line.trim() && /^\s*(?:=+|-+)\s*$/.test(lines[i + 1])) return true;
  if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) return true;
  return false;
}

export function renderMarkdown(source: string): string {
  if (!source) return "";
  const lines = stripFrontmatter(source.replace(/\r\n?/g, "\n")).split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 空行
    if (!line.trim()) {
      i++;
      continue;
    }

    // 围栏代码块 ``` / ~~~
    const fence = line.match(/^\s*(`{3,}|~{3,})[ \t]*([\w.+-]*)[ \t]*$/);
    if (fence) {
      const marker = fence[1];
      const char = marker[0] === "`" ? "`" : "~";
      const close = new RegExp(`^\\s*${char}{${marker.length},}\\s*$`);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const cls = fence[2] ? ` class="language-${escapeHtml(fence[2])}"` : "";
      out.push(`<pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Setext 标题：标题文字下一行是 === / ---
    if (i + 1 < lines.length && line.trim() && /^\s*(?:=+|-+)\s*$/.test(lines[i + 1])) {
      const level = lines[i + 1].trim().startsWith("=") ? 1 : 2;
      out.push(`<h${level}>${renderInline(line.trim())}</h${level}>`);
      i += 2;
      continue;
    }

    // 分隔线
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // 标题 # ~ ######（允许缩进，与段落中断规则保持一致）
    const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    // GFM 表格（支持列对齐、转义竖线与单元格内行内代码）
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const aligns = tableAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i])) break;
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const alignAttr = (column: number) => (aligns[column] ? ` style="text-align:${aligns[column]}"` : "");
      const thead = `<thead><tr>${headers.map((h, column) => `<th${alignAttr(column)}>${renderInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows.map((row) => `<tr>${headers.map((_, column) => `<td${alignAttr(column)}>${renderInline(row[column] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>`
        : "";
      out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // 引用块
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${quoteLines.map(renderInline).join("<br />")}</blockquote>`);
      continue;
    }

    // 无序 / 有序列表（支持嵌套与任务列表）
    const marker = listMarker(line);
    if (marker) {
      const list = renderList(lines, i, marker.indent);
      if (list.next <= i) {
        out.push(`<p>${renderInline(line.trim())}</p>`);
        i++;
        continue;
      }
      out.push(list.html);
      i = list.next;
      continue;
    }

    // 普通段落
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
      para.push(lines[i].trim());
      i++;
    }
    if (!para.length) {
      // 中断规则命中了当前行，但前面的分支都不接受它（例如空标题「# 」「  # 」）。
      // 必须消费这一行，否则外层 while 会原地打转卡死界面。
      out.push(`<p>${renderInline(lines[i].trim())}</p>`);
      i++;
      continue;
    }
    out.push(`<p>${para.map(renderInline).join("<br />")}</p>`);
  }

  return out.join("\n");
}
