import { commands } from '@/platform/tauri/bindings';
import type { AppIconMode, AppIconState } from '@/platform/tauri/bindings';

/**
 * 应用图标（窗口 / 任务栏 / 托盘 / 桌面与开始菜单快捷方式）的后端调用。
 *
 * 界面组件只依赖这里，不直接引用 `commands`，这样后端命令改名或换签名时
 * 只需要改这一个文件。
 */

/** 读取当前生效的图标模式与自定义图标信息。 */
export function getAppIconState(): Promise<AppIconState> {
    return commands.appAppIconGet();
}

/** 切换图标模式；返回的状态即实际生效的结果。 */
export function setAppIconMode(mode: AppIconMode): Promise<AppIconState> {
    return commands.appAppIconSet(mode);
}

/**
 * 选择自定义图标。
 *
 * `path` 传 `null` 时由后端弹出系统文件对话框；用户取消时后端原样返回当前状态。
 * 显式路径只留给自动化核对使用，界面不传。
 */
export function pickCustomAppIcon(
    path: string | null = null
): Promise<AppIconState> {
    return commands.appAppIconPickCustom(path);
}
