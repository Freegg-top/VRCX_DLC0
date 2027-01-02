import type { TFunction } from 'i18next';

import { isDemoAccountUserId } from '@/shared/accounts/demoAccount';
import type { AccountRecord } from '@/shared/accounts/identity';
import { HOUR_MS, MINUTE_MS } from '@/shared/constants/time';

type AccountSyncSource = Pick<
    AccountRecord,
    'session' | 'syncStatus' | 'lastSyncedAt'
> & {
    /** 账号 id（可选：部分调用方 / 测试只构造同步态字段；示例账号据此补标注）。 */
    userId?: string;
};

/**
 * 温备态文案（阶段②）。
 *
 * - syncing → 「同步中…」
 * - stale_credentials → 「凭据过期，请重新登录」
 * - logged_out → 「已下线（保留账号数据）」（按账号登出：温备与通道都已停）
 * - idle → 「同步于 N 分钟前」（超过 1 小时改用小时；从未同步 → 「尚未同步」）
 * - realtime → 「实时」（该账号有独立 WS 通道连接中）
 * - 活跃会话 / 同步态未知 → null（调用方退回原有文案）
 *
 * 注意：`resolveWarmSessionState` 会把 realtime 推导成 session='active'，
 * 因此正常记录在下面的 active 早退处就返回 null，走不到 realtime 分支；
 * 这里兜住「会话态尚未重新推导」的记录（如补丁尚未合并），
 * 聚焦分支（SidePanelSelfHeader）则在 active 之前显式判 realtime。
 */
export function accountSyncStatusText(
    t: TFunction,
    account: AccountSyncSource,
    nowMs: number
): string | null {
    if (account.session === 'active') {
        return null;
    }
    switch (account.syncStatus) {
        case 'syncing':
            return t('accounts.sync.syncing');
        case 'stale_credentials':
            return t('accounts.sync.stale_credentials');
        case 'logged_out':
            return t('accounts.sync.logged_out');
        case 'realtime':
            return t('accounts.status.realtime');
        case 'idle': {
            const syncedAtMs = account.lastSyncedAt
                ? Date.parse(account.lastSyncedAt)
                : Number.NaN;
            if (!Number.isFinite(syncedAtMs)) {
                return t('accounts.sync.never_synced');
            }
            const elapsedMs = Math.max(0, nowMs - syncedAtMs);
            return elapsedMs >= HOUR_MS
                ? t('accounts.sync.synced_ago_hours', {
                      hours: Math.max(1, Math.floor(elapsedMs / HOUR_MS))
                  })
                : t('accounts.sync.synced_ago', {
                      minutes: Math.max(1, Math.floor(elapsedMs / MINUTE_MS))
                  });
        }
        default:
            return null;
    }
}

/** 账号区 tooltip：`名字 · 示例账号 · 温备态`（活跃账号 / 同步态未知时省掉温备态）。 */
export function accountTooltipText(
    t: TFunction,
    account: AccountSyncSource,
    name: string,
    nowMs: number
): string {
    const parts = [name];
    if (isDemoAccountUserId(account.userId)) {
        parts.push(t('accounts.demo.badge'));
    }
    const syncText = accountSyncStatusText(t, account, nowMs);
    if (syncText) {
        parts.push(syncText);
    }
    return parts.join(' · ');
}
