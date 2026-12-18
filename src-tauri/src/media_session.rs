//! 桌面系统媒体控制（Windows 上为 System Media Transport Controls，经 `souvlaki` 封装）。
//!
//! 三个命令 `app__media_session_*`（见 `commands/host/media_session.rs`）共用这里的
//! 状态与控制对象：
//! - 控制对象与事件回调注册状态挂在 `AppState`（`state.rs`）里，不使用全局可变状态；
//! - Windows 创建控制对象需要主窗口 HWND，且必须在创建窗口的主线程上完成，
//!   所以创建、更新、清理都通过 `AppHandle::run_on_main_thread` 调度；
//! - 系统媒体键 / 系统播放浮窗事件统一转换成 `media-session-action` 事件发给界面。

use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::state::AppState;

/// 发给界面的动作事件名（界面侧按这个字符串订阅）。
pub const MEDIA_SESSION_ACTION_EVENT: &str = "media-session-action";

const MEDIA_PLAYER_DBUS_NAME: &str = "com.vrcx_dlc0.app";
const MEDIA_PLAYER_DISPLAY_NAME: &str = "VRCX_DLC0";
/// 媒体时长 / 进度的防御上限（约 31 年，远大于任何真实曲目，避免异常浮点输入溢出）。
const MAX_MEDIA_MILLIS: f64 = 1_000_000_000_000.0;

/// 系统媒体控制动作（序列化后与接口约定一致：`play` / `pause` / `toggle` /
/// `next` / `previous` / `stop` / `seekTo`）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaSessionAction {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
    Stop,
    SeekTo,
}

/// `media-session-action` 事件的载荷。
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionActionPayload {
    pub action: MediaSessionAction,
    pub position_ms: Option<f64>,
}

impl MediaSessionActionPayload {
    fn without_position(action: MediaSessionAction) -> Self {
        Self {
            action,
            position_ms: None,
        }
    }
}

/// `app__media_session_update` 的参数集合（独立成结构体便于单元测试）。
#[derive(Clone, Debug, PartialEq)]
pub struct MediaSessionUpdate {
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub cover_url: Option<String>,
    pub duration_ms: Option<f64>,
    pub position_ms: Option<f64>,
    pub playing: bool,
}

impl MediaSessionUpdate {
    /// 转换成 `souvlaki` 元数据。缺失的歌手 / 专辑用空字符串显式覆盖，
    /// 否则 `souvlaki` 在 `None` 时会保留上一首歌的文本。
    pub fn metadata(&self) -> MediaMetadata<'_> {
        MediaMetadata {
            title: Some(self.title.as_str()),
            artist: Some(self.artist.as_deref().unwrap_or("")),
            album: Some(self.album.as_deref().unwrap_or("")),
            cover_url: self
                .cover_url
                .as_deref()
                .map(str::trim)
                .filter(|url| !url.is_empty()),
            duration: self.duration_ms.map(millis_to_duration),
        }
    }

    /// 转换成 `souvlaki` 播放状态（含进度）。
    pub fn playback(&self) -> MediaPlayback {
        playback_state(self.playing, self.position_ms)
    }
}

/// 把「是否在播放 + 进度（毫秒）」转换成 `souvlaki` 播放状态。
pub fn playback_state(playing: bool, position_ms: Option<f64>) -> MediaPlayback {
    let progress = position_ms.map(|millis| MediaPosition(millis_to_duration(millis)));
    if playing {
        MediaPlayback::Playing { progress }
    } else {
        MediaPlayback::Paused { progress }
    }
}

/// 把系统媒体控制事件映射成接口约定的动作载荷；不支持的按钮返回 `None`。
///
/// Windows 上 `Play` / `Pause` 是分开的事件，分别映射成 `play` / `pause`；
/// 系统若只给出合并的切换事件则映射成 `toggle`；拖动进度映射成带目标毫秒的 `seekTo`。
pub fn action_for_control_event(event: MediaControlEvent) -> Option<MediaSessionActionPayload> {
    let payload = match event {
        MediaControlEvent::Play => {
            MediaSessionActionPayload::without_position(MediaSessionAction::Play)
        }
        MediaControlEvent::Pause => {
            MediaSessionActionPayload::without_position(MediaSessionAction::Pause)
        }
        MediaControlEvent::Toggle => {
            MediaSessionActionPayload::without_position(MediaSessionAction::Toggle)
        }
        MediaControlEvent::Next => {
            MediaSessionActionPayload::without_position(MediaSessionAction::Next)
        }
        MediaControlEvent::Previous => {
            MediaSessionActionPayload::without_position(MediaSessionAction::Previous)
        }
        MediaControlEvent::Stop => {
            MediaSessionActionPayload::without_position(MediaSessionAction::Stop)
        }
        MediaControlEvent::SetPosition(MediaPosition(position)) => MediaSessionActionPayload {
            action: MediaSessionAction::SeekTo,
            position_ms: Some(duration_to_millis(position)),
        },
        _ => return None,
    };
    Some(payload)
}

fn millis_to_duration(millis: f64) -> Duration {
    if !millis.is_finite() || millis <= 0.0 {
        return Duration::ZERO;
    }
    let clamped = millis.min(MAX_MEDIA_MILLIS);
    Duration::try_from_secs_f64(clamped / 1000.0).unwrap_or(Duration::ZERO)
}

fn duration_to_millis(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

/// 系统媒体控制状态：控制对象 + 事件回调注册状态。
///
/// 放在 `AppState` 里；所有会触碰 `MediaControls` 的操作都必须在主线程执行。
pub struct MediaSessionState {
    inner: Mutex<Option<RegisteredControl>>,
}

struct RegisteredControl {
    controls: MediaControls,
    event_handler_registered: bool,
}

impl MediaSessionState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
        }
    }

    fn lock(&self) -> Result<MutexGuard<'_, Option<RegisteredControl>>, AppError> {
        self.inner
            .lock()
            .map_err(|_| AppError::Custom("System media session state is poisoned.".into()))
    }

    /// 只在主线程调用：第一次调用时创建控制对象并注册事件回调，然后设置元数据与播放状态。
    pub(crate) fn update(
        &self,
        app_handle: &AppHandle,
        update: &MediaSessionUpdate,
    ) -> Result<(), AppError> {
        let mut slot = self.lock()?;
        if slot.is_none() {
            *slot = Some(RegisteredControl::create(app_handle)?);
        }
        let control = slot
            .as_mut()
            .expect("media session control was just created");
        control.apply_update(update)
    }

    /// 只在主线程调用：只更新播放状态与进度。尚未创建控制对象时什么也不做。
    pub(crate) fn playback(&self, playing: bool, position_ms: f64) -> Result<(), AppError> {
        let mut slot = self.lock()?;
        let Some(control) = slot.as_mut() else {
            return Ok(());
        };
        control.apply_playback(playing, position_ms)
    }

    /// 只在主线程调用：清除系统里的播放项并停止接收媒体键，释放控制对象。
    pub(crate) fn clear(&self) -> Result<(), AppError> {
        let mut slot = self.lock()?;
        let Some(control) = slot.take() else {
            return Ok(());
        };
        control.clear_and_release()
    }

    /// 应用退出时在主线程调用：即使清理系统项失败也要释放控制对象（停止接收按键）。
    pub(crate) fn shutdown(&self) {
        let Ok(mut slot) = self.inner.lock() else {
            return;
        };
        let Some(control) = slot.take() else {
            return;
        };
        if let Err(error) = control.clear_and_release() {
            tracing::warn!(
                error = %error,
                "failed to release system media session during application exit"
            );
        }
    }
}

impl Default for MediaSessionState {
    fn default() -> Self {
        Self::new()
    }
}

impl RegisteredControl {
    /// 只在主线程调用：取主窗口 HWND 创建 `MediaControls`，并注册系统事件回调。
    fn create(app_handle: &AppHandle) -> Result<Self, AppError> {
        let window = app_handle.get_webview_window("main").ok_or_else(|| {
            AppError::Custom("Main window is not available for system media controls.".into())
        })?;

        #[cfg(windows)]
        let hwnd = {
            let hwnd = window.hwnd().map_err(|error| {
                AppError::Custom(format!(
                    "Failed to resolve the main window handle for system media controls: {error}"
                ))
            })?;
            Some(hwnd.0)
        };
        #[cfg(not(windows))]
        let hwnd = {
            let _ = window;
            None
        };

        let config = PlatformConfig {
            display_name: MEDIA_PLAYER_DISPLAY_NAME,
            dbus_name: MEDIA_PLAYER_DBUS_NAME,
            hwnd,
        };
        let mut controls = MediaControls::new(config).map_err(|error| {
            AppError::Custom(format!("Failed to create system media controls: {error}"))
        })?;

        let callback_app = app_handle.clone();
        controls
            .attach(move |event| {
                let Some(payload) = action_for_control_event(event) else {
                    return;
                };
                if let Err(error) = callback_app.emit(MEDIA_SESSION_ACTION_EVENT, &payload) {
                    tracing::warn!(
                        error = %error,
                        "failed to emit system media session action"
                    );
                }
            })
            .map_err(|error| {
                AppError::Custom(format!(
                    "Failed to register system media control events: {error}"
                ))
            })?;

        Ok(Self {
            controls,
            event_handler_registered: true,
        })
    }

    fn apply_update(&mut self, update: &MediaSessionUpdate) -> Result<(), AppError> {
        if !self.event_handler_registered {
            return Err(AppError::Custom(
                "System media control events are not registered.".into(),
            ));
        }
        self.controls
            .set_metadata(update.metadata())
            .map_err(|error| {
                AppError::Custom(format!("Failed to update system media metadata: {error}"))
            })?;
        self.controls
            .set_playback(update.playback())
            .map_err(|error| {
                AppError::Custom(format!(
                    "Failed to update system media playback state: {error}"
                ))
            })
    }

    fn apply_playback(&mut self, playing: bool, position_ms: f64) -> Result<(), AppError> {
        self.controls
            .set_playback(playback_state(playing, Some(position_ms)))
            .map_err(|error| {
                AppError::Custom(format!(
                    "Failed to update system media playback state: {error}"
                ))
            })
    }

    /// 清除系统里的文本 / 时长、置为停止、注销事件回调并释放控制对象。
    ///
    /// 每一步都尽量执行，最后返回第一个错误。
    fn clear_and_release(mut self) -> Result<(), AppError> {
        let mut first_error: Option<AppError> = None;

        let cleared_metadata = MediaMetadata {
            title: Some(""),
            artist: Some(""),
            album: Some(""),
            cover_url: None,
            duration: None,
        };
        if let Err(error) = self.controls.set_metadata(cleared_metadata) {
            first_error = Some(AppError::Custom(format!(
                "Failed to clear system media metadata: {error}"
            )));
        }
        if let Err(error) = self.controls.set_playback(MediaPlayback::Stopped) {
            if first_error.is_none() {
                first_error = Some(AppError::Custom(format!(
                    "Failed to stop system media playback: {error}"
                )));
            }
        }
        if self.event_handler_registered {
            if let Err(error) = self.controls.detach() {
                if first_error.is_none() {
                    first_error = Some(AppError::Custom(format!(
                        "Failed to detach system media controls: {error}"
                    )));
                }
            }
            self.event_handler_registered = false;
        }

        // `control` 在这里被释放；`MediaControls` 的 Drop 会再次尝试 detach（忽略错误）。
        match first_error {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }
}

/// 把任务调度到主线程并等待结果；调用方在异步命令里 `await`，不阻塞主线程也不阻塞
/// 异步工作线程。
pub(crate) async fn run_on_main_thread<T, F>(
    app_handle: &AppHandle,
    label: &'static str,
    task: F,
) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce(&AppHandle) -> Result<T, AppError> + Send + 'static,
{
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let main_app = app_handle.clone();
    app_handle
        .run_on_main_thread(move || {
            let result = task(&main_app);
            if sender.send(result).is_err() {
                tracing::warn!(
                    task = label,
                    "system media session main-thread task finished after its caller went away"
                );
            }
        })
        .map_err(|error| {
            AppError::Custom(format!(
                "Failed to schedule system media session task ({label}) on the main thread: {error}"
            ))
        })?;

    receiver.await.map_err(|error| {
        AppError::Custom(format!(
            "System media session task ({label}) ended before returning a result: {error}"
        ))
    })?
}

pub(crate) fn app_state(app_handle: &AppHandle) -> Result<tauri::State<'_, AppState>, AppError> {
    app_handle.try_state::<AppState>().ok_or_else(|| {
        AppError::Custom("Application state is not available for system media controls.".into())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use souvlaki::{MediaControlEvent, MediaPosition, SeekDirection};

    fn sample_update() -> MediaSessionUpdate {
        MediaSessionUpdate {
            title: "Song".into(),
            artist: Some("Artist".into()),
            album: Some("Album".into()),
            cover_url: Some("https://example.com/cover.jpg".into()),
            duration_ms: Some(245_000.0),
            position_ms: Some(12_000.0),
            playing: true,
        }
    }

    #[test]
    fn metadata_maps_title_artist_album_cover_and_duration() {
        let update = sample_update();
        let metadata = update.metadata();

        assert_eq!(metadata.title, Some("Song"));
        assert_eq!(metadata.artist, Some("Artist"));
        assert_eq!(metadata.album, Some("Album"));
        assert_eq!(metadata.cover_url, Some("https://example.com/cover.jpg"));
        assert_eq!(metadata.duration, Some(Duration::from_millis(245_000)));
    }

    #[test]
    fn missing_text_fields_clear_previous_values_and_blank_cover_is_ignored() {
        let update = MediaSessionUpdate {
            title: "Song".into(),
            artist: None,
            album: None,
            cover_url: Some("   ".into()),
            duration_ms: None,
            position_ms: None,
            playing: false,
        };
        let metadata = update.metadata();

        assert_eq!(metadata.title, Some("Song"));
        assert_eq!(metadata.artist, Some(""));
        assert_eq!(metadata.album, Some(""));
        assert_eq!(metadata.cover_url, None);
        assert_eq!(metadata.duration, None);
    }

    #[test]
    fn update_converts_playing_state_and_position() {
        let update = sample_update();
        assert_eq!(
            update.playback(),
            MediaPlayback::Playing {
                progress: Some(MediaPosition(Duration::from_secs(12)))
            }
        );

        let paused = MediaSessionUpdate {
            playing: false,
            position_ms: None,
            ..sample_update()
        };
        assert_eq!(paused.playback(), MediaPlayback::Paused { progress: None });
    }

    #[test]
    fn playback_state_maps_playing_and_position() {
        assert_eq!(
            playback_state(true, Some(42_500.0)),
            MediaPlayback::Playing {
                progress: Some(MediaPosition(Duration::from_millis(42_500)))
            }
        );
        assert_eq!(
            playback_state(false, Some(0.0)),
            MediaPlayback::Paused {
                progress: Some(MediaPosition(Duration::ZERO))
            }
        );
        assert_eq!(
            playback_state(false, None),
            MediaPlayback::Paused { progress: None }
        );
    }

    #[test]
    fn millisecond_conversion_tolerates_invalid_and_extreme_values() {
        assert_eq!(millis_to_duration(1_500.0), Duration::from_millis(1_500));
        assert_eq!(millis_to_duration(-5.0), Duration::ZERO);
        assert_eq!(millis_to_duration(0.0), Duration::ZERO);
        assert_eq!(millis_to_duration(f64::NAN), Duration::ZERO);
        assert_eq!(millis_to_duration(f64::INFINITY), Duration::ZERO);
        assert_eq!(millis_to_duration(f64::NEG_INFINITY), Duration::ZERO);
        assert_eq!(
            millis_to_duration(MAX_MEDIA_MILLIS * 10.0),
            Duration::from_secs_f64(MAX_MEDIA_MILLIS / 1000.0)
        );
        assert_eq!(duration_to_millis(Duration::from_millis(42_500)), 42_500.0);
    }

    #[test]
    fn media_keys_map_to_contract_action_names() {
        let cases = [
            (MediaControlEvent::Play, "play"),
            (MediaControlEvent::Pause, "pause"),
            (MediaControlEvent::Toggle, "toggle"),
            (MediaControlEvent::Next, "next"),
            (MediaControlEvent::Previous, "previous"),
            (MediaControlEvent::Stop, "stop"),
        ];

        for (event, expected_action) in cases {
            let payload = action_for_control_event(event).expect("supported media key");
            assert_eq!(payload.position_ms, None);
            assert_eq!(
                serde_json::to_value(&payload).unwrap(),
                serde_json::json!({
                    "action": expected_action,
                    "positionMs": null
                })
            );
        }
    }

    #[test]
    fn seeking_position_maps_to_seek_to_with_milliseconds() {
        let payload = action_for_control_event(MediaControlEvent::SetPosition(MediaPosition(
            Duration::from_millis(42_500),
        )))
        .expect("seek event");

        assert_eq!(payload.action, MediaSessionAction::SeekTo);
        assert_eq!(payload.position_ms, Some(42_500.0));
        assert_eq!(
            serde_json::to_value(&payload).unwrap(),
            serde_json::json!({
                "action": "seekTo",
                "positionMs": 42_500.0
            })
        );
    }

    #[test]
    fn unsupported_system_events_are_ignored() {
        assert!(
            action_for_control_event(MediaControlEvent::Seek(SeekDirection::Forward)).is_none()
        );
        assert!(action_for_control_event(MediaControlEvent::SeekBy(
            SeekDirection::Backward,
            Duration::from_secs(5)
        ))
        .is_none());
        assert!(action_for_control_event(MediaControlEvent::Raise).is_none());
        assert!(action_for_control_event(MediaControlEvent::Quit).is_none());
    }

    #[test]
    fn playback_and_clear_without_an_active_session_are_no_ops() {
        let state = MediaSessionState::new();

        assert!(state.playback(true, 1_000.0).is_ok());
        assert!(state.clear().is_ok());
        state.shutdown();
    }
}
