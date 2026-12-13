/**
 * 单账号同步档位（与后端 `app__mobile_account_sync_mode_*` 的字符串一一对应）。
 *
 * 三个档位对应 configs `accountRealtime_<userId>` 的三种落库状态：
 * - `realtime`：键 = true —— 定时轮询 + 常驻实时连接；
 * - `polling`：键缺失 —— 只做定时轮询（安卓副账号默认，省电）；桌面读不到这一档；
 * - `off`：键 = false —— 完全停用，历史数据仍可读。
 *
 * 2026-12-13 实测教训：安卓上把「只轮询」写成键 = false，会让温备 worker 把该账号
 * 整轮跳过，聚合列表里永远没有它的好友。所以省电档必须用「键缺失」表达，界面上也
 * 必须把三档分开显示，不能压成一个开 / 关。
 */
export type MobileAccountSyncMode = 'realtime' | 'polling' | 'off';

const MODES: readonly MobileAccountSyncMode[] = ['realtime', 'polling', 'off'];

export function isMobileAccountSyncMode(
    value: unknown
): value is MobileAccountSyncMode {
    return MODES.includes(value as MobileAccountSyncMode);
}

/** 读后端返回值：认不出来的值按「未知」处理（`null`），不猜成某个档位。 */
export function normalizeMobileAccountSyncMode(
    value: unknown
): MobileAccountSyncMode | null {
    return isMobileAccountSyncMode(value) ? value : null;
}
