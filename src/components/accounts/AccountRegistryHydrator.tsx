import { useAccounts } from './useAccounts';

/**
 * 账号注册表水合占位（不渲染任何 UI）。
 *
 * 账号区已从标题栏迁到右侧栏顶部，而右侧栏可以被关掉（关掉后整个 SidePanel
 * 卸载）。多账号形态（快捷键聚焦、Feed 来源列、好友纹章、首次使用欢迎卡）都读
 * 注册表，因此 shell 挂一个常驻水合点，保证侧栏关闭时注册表同样会被载入。
 *
 * `useAccounts()` 首帧幂等载入、会话变化后重载；与侧栏里的订阅方并发调用
 * 共享同一个 Promise（见 services/accountRegistryService）。
 */
export function AccountRegistryHydrator() {
    useAccounts();
    return null;
}
