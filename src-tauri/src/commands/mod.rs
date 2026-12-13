// Android 目标只编译桌面宿主生态里可用的模块；桌面专属模块的判定标准见
// `bindings_export.rs` 的 `define_command_surfaces!` 与本文件内联的 cfg 注释。
pub mod application;
#[cfg(not(target_os = "android"))]
pub mod asset_bundle;
pub(crate) mod blocking;
#[cfg(not(target_os = "android"))]
pub mod database;
pub mod host;
pub mod integrations;
pub mod local;
#[cfg(not(target_os = "android"))]
pub mod log_watcher;
pub mod storage;
pub mod vrchat;
