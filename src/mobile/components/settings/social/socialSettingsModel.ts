import {
    MUTUAL_SYNC_INTERVAL_MINUTES_DEFAULT,
    MUTUAL_SYNC_INTERVAL_MINUTES_MAX,
    MUTUAL_SYNC_INTERVAL_MINUTES_MIN,
    normalizeGroupInviteAutoDecline,
    normalizeMutualSyncIntervalMinutes,
    type GroupInviteAutoDeclinePreference
} from '@/state/preferencesStore';

/**
 * 「社交」区块的纯逻辑（无 React / 无 IPC）。
 *
 * 口径照桌面 `SettingsSocialTab` + `MutualFriendsSyncIntervalField`：
 * - 群组邀请自动拒绝只有三档（后端 `GroupInviteAutoDeclineMode::parse` 只认
 *   `NonFriends` / `Everyone`，其余一律 `Off`）；
 * - 共同好友同步间隔落 `mutualSyncIntervalMinutes`（0 = 关闭检测，>0 = 每 N 分钟一轮），
 *   范围与默认值直接复用共享常量，不在这里另立一套。
 */

export const GROUP_INVITE_AUTO_DECLINE_OPTIONS: readonly GroupInviteAutoDeclinePreference[] =
    ['Off', 'NonFriends', 'Everyone'];

export function groupInviteAutoDeclineLabelKey(
    value: GroupInviteAutoDeclinePreference
): string {
    switch (value) {
        case 'NonFriends':
            return 'settings.social_auto_decline_groups_non_friends';
        case 'Everyone':
            return 'settings.social_auto_decline_groups_everyone';
        default:
            return 'settings.social_auto_decline_groups_off';
    }
}

export function normalizeGroupInviteAutoDeclineValue(
    value: unknown
): GroupInviteAutoDeclinePreference {
    return normalizeGroupInviteAutoDecline(value);
}

export const MUTUAL_SYNC_INTERVAL = {
    min: MUTUAL_SYNC_INTERVAL_MINUTES_MIN,
    max: MUTUAL_SYNC_INTERVAL_MINUTES_MAX,
    fallback: MUTUAL_SYNC_INTERVAL_MINUTES_DEFAULT
} as const;

/** 已落盘的值 → 界面值（缺键 / 非法值回落到默认，范围外夹紧）。 */
export function normalizeMutualSyncInterval(value: unknown): number {
    return normalizeMutualSyncIntervalMinutes(value);
}

/** 输入框草稿 → 落库值（空串按默认值算，与桌面 `nextValue ?? DEFAULT` 同口径）。 */
export function parseMutualSyncIntervalDraft(draft: string): number {
    const trimmed = String(draft ?? '').trim();
    if (!trimmed) {
        return MUTUAL_SYNC_INTERVAL.fallback;
    }
    return normalizeMutualSyncIntervalMinutes(trimmed);
}

/** 加减一步（夹在范围内；0 = 关闭，不能再往下减）。 */
export function stepMutualSyncInterval(current: number, delta: number): number {
    const next = Number.isFinite(current)
        ? current
        : MUTUAL_SYNC_INTERVAL.fallback;
    return normalizeMutualSyncIntervalMinutes(next + delta);
}
