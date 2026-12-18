#![allow(non_snake_case)]

use tauri::AppHandle;

use crate::error::AppError;
use crate::media_session::{app_state, run_on_main_thread, MediaSessionUpdate};

/// 设置系统媒体控制里的标题 / 歌手 / 专辑 / 封面 / 时长 / 播放状态。
///
/// 第一次调用时在主线程创建系统媒体控制对象并开始接收媒体键。
#[tauri::command]
#[specta::specta]
pub async fn app__media_session_update(
    app_handle: AppHandle,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    cover_url: Option<String>,
    duration_ms: Option<f64>,
    position_ms: Option<f64>,
    playing: bool,
) -> Result<(), AppError> {
    let update = MediaSessionUpdate {
        title,
        artist,
        album,
        cover_url,
        duration_ms,
        position_ms,
        playing,
    };

    run_on_main_thread(
        &app_handle,
        "system media session update",
        move |app_handle| {
            let state = app_state(app_handle)?;
            state.media_session().update(app_handle, &update)
        },
    )
    .await
}

/// 只更新播放状态与进度（界面每隔几秒以及播放 / 暂停时调用）。
#[tauri::command]
#[specta::specta]
pub async fn app__media_session_playback(
    app_handle: AppHandle,
    playing: bool,
    position_ms: f64,
) -> Result<(), AppError> {
    run_on_main_thread(
        &app_handle,
        "system media session playback",
        move |app_handle| {
            let state = app_state(app_handle)?;
            state.media_session().playback(playing, position_ms)
        },
    )
    .await
}

/// 清除系统里的播放项并停止接收媒体键，直到下一次 `app__media_session_update`。
#[tauri::command]
#[specta::specta]
pub async fn app__media_session_clear(app_handle: AppHandle) -> Result<(), AppError> {
    run_on_main_thread(
        &app_handle,
        "system media session clear",
        move |app_handle| {
            let state = app_state(app_handle)?;
            state.media_session().clear()
        },
    )
    .await
}
