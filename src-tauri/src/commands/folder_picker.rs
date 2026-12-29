//! Shared native directory picker. Selecting a folder never writes configuration.

/// 把选择结果转为路径文本；取消返回空字符串。
fn selection_path(picked: Option<std::path::PathBuf>) -> String {
    picked
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn pick_folder() -> Result<String, String> {
    // rfd 在 Windows 使用系统现代文件夹对话框（IFileOpenDialog），在 macOS/Linux 使用各自原生实现。
    tauri::async_runtime::spawn_blocking(|| {
        let picked = rfd::FileDialog::new()
            .set_title("选择项目文件夹")
            .pick_folder();
        Ok(selection_path(picked))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::selection_path;

    #[test]
    fn preserves_chinese_spaces_and_literal_path_characters() {
        let path = std::path::PathBuf::from(r"D:\中文项目 空格\文档转换 & 报告");
        assert_eq!(
            selection_path(Some(path)),
            r"D:\中文项目 空格\文档转换 & 报告"
        );
    }

    #[test]
    fn cancellation_returns_empty_selection() {
        assert_eq!(selection_path(None), "");
    }
}
