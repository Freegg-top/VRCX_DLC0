//! Bindings 导出入口。
//!
//! 默认导出桌面全集到 `src/platform/tauri/bindings.ts`；传 `--mobile` 时导出
//! 移动端命令面到 `src/platform/tauri/bindings.mobile.ts`。
//! 也支持环境变量 `VRCX_BINDINGS_TARGET=mobile`，方便 CI/脚本使用。
fn main() {
    let mobile = std::env::args().skip(1).any(|arg| arg == "--mobile")
        || std::env::var("VRCX_BINDINGS_TARGET")
            .map(|target| target.eq_ignore_ascii_case("mobile"))
            .unwrap_or(false);

    if mobile {
        vrcx_0::bindings_export::export_mobile_bindings()
            .expect("failed to export mobile typescript bindings");
        println!("Generated src/platform/tauri/bindings.mobile.ts");
    } else {
        vrcx_0::bindings_export::export_bindings().expect("failed to export typescript bindings");
        println!("Generated src/platform/tauri/bindings.ts");
    }
}
