/**
 * 移动端唯一的命令出口。
 *
 * 移动端页面 / 控制器只允许从这里取 `commands` 与 IPC 类型，不允许直接 import
 * `@/platform/tauri/bindings`（由 `src/mobile/importBoundary.test.ts` 强制）。
 *
 * 这里导出的是**移动端命令面**（`bindings.mobile.ts`，由 Rust 侧
 * `bindings_export::export_mobile_bindings()` 生成）：桌面命令的子集、签名相同，
 * 只包含「共用 + 移动专属」命令（当前 420 条）。页面代码只依赖命令的名字与签名，
 * 对「命令在移动端不存在」必须能降级（例：`platform.ts` 的 `appOpenLink`）。
 *
 * 重新生成：见 `agents-work/android-setup/build-android.sh`
 * （`cargo run --features bindings-export --bin export-bindings -- --mobile`）。
 */
export * from '../platform/tauri/bindings.mobile';
