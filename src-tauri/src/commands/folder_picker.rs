//! Shared native directory picker. Selecting a folder never writes configuration.

#[cfg(any(windows, test))]
fn selected_folder(success: bool, bytes: Vec<u8>) -> Result<String, String> {
    if !success {
        return Err("无法打开文件夹选择器".into());
    }
    String::from_utf8(bytes).map_err(|_| "无法读取选择的文件夹".into())
}

#[tauri::command]
pub async fn pick_folder() -> Result<String, String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(|| {
        let output = super::hidden_command("powershell.exe")
            .args([
                "-NoProfile",
                "-STA",
                "-Command",
                r#"
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'AgentSkillHub'
try {
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($dialog.SelectedPath)
  }
} finally { $dialog.Dispose() }
"#,
            ])
            .output()
            .map_err(|_| "无法打开文件夹选择器")?;
        selected_folder(output.status.success(), output.stdout)
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    tauri::async_runtime::spawn_blocking(|| {
        Ok(rfd::FileDialog::new().set_title("AgentSkillHub").pick_folder()
            .map(|path| path.to_string_lossy().into_owned()).unwrap_or_default())
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::selected_folder;

    #[test]
    fn preserves_chinese_spaces_and_literal_path_characters() {
        let path = r"D:\中文项目 空格\文档转换 & 报告";
        assert_eq!(selected_folder(true, path.as_bytes().to_vec()).unwrap(), path);
    }

    #[test]
    fn cancellation_returns_empty_selection() {
        assert_eq!(selected_folder(true, vec![]).unwrap(), "");
    }

    #[test]
    fn rejects_failed_picker_output_and_invalid_utf8() {
        assert!(selected_folder(false, b"D:\\not-a-selection".to_vec()).is_err());
        assert!(selected_folder(true, vec![0xff]).is_err());
    }
}
