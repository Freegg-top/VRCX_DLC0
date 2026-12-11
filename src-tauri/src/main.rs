// Windows 上**始终**用 GUI 子系统：原来只在 release 构建生效（`not(debug_assertions)`），
// 而日常跑的 `target\debug\vrcx-0.exe` 是控制台子系统 —— 从桌面快捷方式双击启动会弹一个
// 黑框命令行窗口。现在 debug 构建也不分配控制台。
// 需要日志时用重定向（`vrcx-0.exe > log.txt 2>&1`，句柄照样继承）或 `vrcx-0-logger.exe`。
#![cfg_attr(windows, windows_subsystem = "windows")]

fn main() {
    vrcx_0::run();
}
