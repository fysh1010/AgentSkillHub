//! Platform-specific launchers; callers validate URLs and filesystem paths.
pub(crate) fn open_url(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = {
        let mut command = super::hidden_command("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = super::hidden_command("open");
    #[cfg(target_os = "linux")]
    let mut command = super::hidden_command("xdg-open");
    command.arg(url).spawn().map(|_| ()).map_err(|error| format!("打开浏览器失败: {error}"))
}

pub(crate) fn reveal(path: &std::path::Path) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = {
        let mut command = super::hidden_command("explorer.exe");
        if !path.is_dir() { command.arg("/select,"); }
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = super::hidden_command("open");
        if !path.is_dir() { command.arg("-R"); }
        command
    };
    #[cfg(target_os = "linux")]
    let mut command = super::hidden_command("xdg-open");
    #[cfg(target_os = "linux")]
    let path = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
    command.arg(path).spawn().map(|_| ()).map_err(|error| format!("打开文件管理器失败: {error}"))
}
