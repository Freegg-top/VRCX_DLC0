import { useSilentAccountRestore } from './useSilentAccountRestore';

/**
 * 静默账号恢复的挂载点（不渲染任何 UI）。
 *
 * 挂在路由内容里而不是某个页面：无论当前在哪个路由，
 * 有保存凭据时都会在后台尝试恢复会话，且不阻塞界面。
 */
export function SilentAccountRestoreHost(): null {
    useSilentAccountRestore();
    return null;
}
