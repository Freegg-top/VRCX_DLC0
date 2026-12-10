import type { AccountRecord } from '@/shared/accounts/identity';

/**
 * 多账号模式的纯判定（无 IO、无 store 依赖）。
 *
 * 「多账号 UI 可见」= 总开关开 + 账号数 ≥ 2。
 * 任一条件不成立时全应用退回单账号样式：账号区不出现多账号形态、
 * 聚合侧栏头退化为自账号卡、Feed 来源列与好友纹章隐藏、聚焦快捷键失效。
 */
export function isMultiAccountUiVisible(
    multiAccountEnabled: boolean,
    accountCount: number
): boolean {
    return multiAccountEnabled && accountCount >= 2;
}

/**
 * 账号是否「在线」（聚合侧栏卡的入选条件）。
 *
 * - active：实时会话（当前登录账号，或独立实时通道推导出的 active）
 * - realtime：独立实时通道在线（session 可能尚未被推导成 active）
 * - warm：温备后台同步中
 * - offline / stale_credentials：离线，不出卡
 */
export function isAccountOnline(
    account: Pick<AccountRecord, 'session' | 'syncStatus'>
): boolean {
    return (
        account.session === 'active' ||
        account.session === 'warm' ||
        account.syncStatus === 'realtime'
    );
}

/** presence 三态（与 bindings 的 AccountPresenceState 对齐，避免 shared 依赖上层）。 */
type AccountPresenceStateLike = 'online' | 'idle' | 'offline';

/**
 * 实时在场（B 线 `appAccountPresenceList`）是否说明该账号在线。
 *
 * 注册表里的 `syncStatus` 最长要等一轮温备轮询（5 分钟）才刷新，
 * 启动时通道刚连上、注册表还停在 idle / stale 时会漏判；
 * presence 是后端通道内存快照（挂载即拉、30 秒一轮），能立刻反映真实连接。
 *
 * 后端对「没有通道 / 通道未连接」的账号一律给 `offline`，
 * 因此非 offline（online / idle）只在通道确实连上时出现，不会误判。
 */
export function isAccountPresenceOnline(
    presence: { state: AccountPresenceStateLike } | null | undefined
): boolean {
    return presence?.state === 'online' || presence?.state === 'idle';
}
