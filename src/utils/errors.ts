/** 把底层异常映射成更可读的中文提示；已可读的消息原样返回。 */
export function friendlyError(error: unknown): string {
  const raw = error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : String(error ?? "");
  const text = raw.trim();
  if (!text) return "操作失败，请查看部署记录或稍后重试";

  if (/os error 5\b/i.test(text) || /access is denied/i.test(text)) {
    return `没有权限访问目标位置：${text}。请确认目录未被占用，或尝试以管理员身份运行。`;
  }
  if (/os error 32\b/i.test(text) || /being used by another process/i.test(text) || /cannot access the file/i.test(text)) {
    return `文件正被其他程序占用：${text}。请关闭占用它的程序后重试。`;
  }
  if (/os error 3\b/i.test(text) || /cannot find the path/i.test(text)) {
    return `路径不存在：${text}。请检查技能库或目标目录是否已被移动。`;
  }
  if (/timed out|timeout/i.test(text)) {
    return `操作超时：${text}。请检查网络或在原工具中完成登录后重试。`;
  }
  if (/failed to fetch|network error|dns error/i.test(text)) {
    return `网络请求失败：${text}。请检查网络、代理或市场源地址。`;
  }
  return text;
}
