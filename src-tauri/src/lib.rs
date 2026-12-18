//! VRCX_DLC0 的 Tauri 壳（库形态）。
//!
//! 桌面上 `main.rs` 调 [`run`]；Android 上 `tauri::mobile_entry_point` 生成的
//! `start_app` 符号也会调回同一个 [`run`]，由它按目标分派到桌面 / 移动实现。

mod app;
pub mod bindings_export;
mod bootstrap;
mod commands;
mod desktop_notification_activation;
mod error;
mod localization;
#[cfg(target_os = "macos")]
mod macos_menu;
#[cfg(not(target_os = "android"))]
mod media_session;
// 移动端壳在桌面目标下也参与类型检查（`cargo check -p vrcx-0` 能抓到错误），
// 但桌面运行时绝不会调用它，所以桌面目标下允许 dead_code。
#[cfg_attr(desktop, allow(dead_code))]
mod mobile;
// 单实例互斥只在桌面有意义（Windows 具名互斥量 + CopyData 唤醒；其他平台是空壳）。
#[cfg(desktop)]
mod single_instance_gate;
mod state;

pub use app::run;
