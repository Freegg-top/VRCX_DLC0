#![allow(non_snake_case)]

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::error::AppError;

/// 弹出系统的「选择文件夹」对话框（用于选择下载保存位置）；用户取消时返回 None。
#[tauri::command]
#[specta::specta]
pub async fn media__pick_folder(
    app_handle: AppHandle,
    title: Option<String>,
) -> Result<Option<String>, AppError> {
    let mut builder = app_handle.dialog().file();
    if let Some(title) = title {
        builder = builder.set_title(title);
    }
    let picked = super::dialog::pick_folder(builder).await;
    match picked {
        Some(file_path) => {
            let path = file_path
                .into_path()
                .map_err(|error| AppError::Custom(error.to_string()))?;
            Ok(Some(path.to_string_lossy().to_string()))
        }
        None => Ok(None),
    }
}
