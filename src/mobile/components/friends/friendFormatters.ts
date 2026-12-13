import type { TFunction } from 'i18next';

import { userStatusFromValue } from '@/shared/utils/friendStatus';

/**
 * 资料卡只读字段的格式化（纯函数，方便单测）。
 */

/** 后端给的信任等级是英文原值（`Trusted User` / `Known User` / …），界面按词表本地化。 */
const TRUST_LABEL_KEYS: Record<string, string> = {
    'trusted user': 'friends.trust_trusted_user',
    'known user': 'friends.trust_known_user',
    user: 'friends.trust_user',
    'new user': 'friends.trust_new_user',
    visitor: 'friends.trust_visitor'
};

export function localizeTrustLevel(
    level: unknown,
    t: TFunction<'mobile'>
): string {
    const value = String(level ?? '').trim();
    if (!value) {
        return '';
    }
    const key = TRUST_LABEL_KEYS[value.toLowerCase()];
    return key ? t(key) : value;
}

const PLATFORM_LABEL_KEYS: Record<string, string> = {
    standalonewindows: 'friends.platform_windows',
    android: 'friends.platform_android',
    ios: 'friends.platform_ios',
    web: 'friends.platform_web',
    quest: 'friends.platform_quest'
};
export function localizePlatform(
    platform: unknown,
    t: TFunction<'mobile'>
): string {
    const value = String(platform ?? '').trim();
    if (!value) {
        return '';
    }
    const key = PLATFORM_LABEL_KEYS[value.toLowerCase()];
    return key ? t(key) : value;
}

/**
 * 远端档案（非好友 / 资料卡）的状态文案键。
 *
 * 名册行有自己的状态口径（`resolveFriendStatusLabelKey` 还要看实时在场）；
 * 档案只有 VRChat 的 `status` 字段，按同一词表本地化。
 */
const PROFILE_STATUS_LABEL_KEYS: Record<string, string> = {
    offline: 'friends.status_offline',
    active: 'friends.status_active',
    'join me': 'friends.status_join_me',
    'ask me': 'friends.status_ask_me',
    busy: 'friends.status_busy'
};

export function resolveProfileStatusLabelKey(profile: unknown): string {
    const status = userStatusFromValue(
        isRecord(profile) ? profile.status : profile
    );
    return (
        PROFILE_STATUS_LABEL_KEYS[status] ?? PROFILE_STATUS_LABEL_KEYS.active
    );
}

/** 时间戳 → 本地化日期时间；非法值返回空串（调用方据此隐藏该行）。 */
export function formatTimestamp(
    value: unknown,
    locale: string | undefined
): string {
    const raw = String(value ?? '').trim();
    if (!raw) {
        return '';
    }
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    try {
        return date.toLocaleString(locale || undefined, {
            dateStyle: 'medium',
            timeStyle: 'short'
        });
    } catch {
        return date.toISOString();
    }
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

/** 时长 → 「3 年 2 个月」/「5 天」/「12 小时」；≤ 0 或非法返回空串。 */
export function formatDuration(
    durationMs: number,
    t: TFunction<'mobile'>
): string {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
        return '';
    }
    if (durationMs >= YEAR_MS) {
        const years = Math.floor(durationMs / YEAR_MS);
        const months = Math.floor((durationMs % YEAR_MS) / MONTH_MS);
        return t('friends.duration_years_months', { years, months });
    }
    if (durationMs >= MONTH_MS) {
        const months = Math.floor(durationMs / MONTH_MS);
        const days = Math.floor((durationMs % MONTH_MS) / DAY_MS);
        return t('friends.duration_months_days', { months, days });
    }
    if (durationMs >= DAY_MS) {
        return t('friends.duration_days', {
            days: Math.floor(durationMs / DAY_MS)
        });
    }
    if (durationMs >= HOUR_MS) {
        return t('friends.duration_hours', {
            hours: Math.floor(durationMs / HOUR_MS)
        });
    }
    return t('friends.duration_minutes', {
        minutes: Math.max(1, Math.floor(durationMs / MINUTE_MS))
    });
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function timestampValue(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) {
        return '';
    }
    const time = new Date(raw).getTime();
    return Number.isNaN(time) ? '' : raw;
}

/**
 * 「加为好友的时间」。
 *
 * 字段名与桌面资料卡 `resolveFriendedAt` 的候选表保持一致（VRChat 载荷在不同
 * 版本 / 不同来源里字段名不统一），后端没给就返回空串，界面不显示这一行。
 */
export function resolveFriendSince(profile: unknown): string {
    if (!isRecord(profile)) {
        return '';
    }
    const friendship = isRecord(profile.friendship) ? profile.friendship : {};
    const relationship = isRecord(profile.relationship)
        ? profile.relationship
        : {};
    const candidates = [
        profile.friendedAt,
        profile.friended_at,
        profile.friendDate,
        profile.friend_date,
        profile.friendAt,
        profile.friend_at,
        profile.friendSince,
        profile.friend_since,
        profile.friendshipCreatedAt,
        profile.friendship_created_at,
        profile.friendshipDate,
        profile.friendship_date,
        friendship.createdAt,
        friendship.created_at,
        friendship.date,
        relationship.createdAt,
        relationship.created_at,
        relationship.date
    ];
    for (const candidate of candidates) {
        const value = timestampValue(candidate);
        if (value) {
            return value;
        }
    }
    return '';
}

/** 「好友时长」文案；没有加好友时间时返回空串。 */
export function formatFriendDuration(
    friendSince: unknown,
    t: TFunction<'mobile'>
): string {
    const raw = timestampValue(friendSince);
    if (!raw) {
        return '';
    }
    return formatDuration(Date.now() - new Date(raw).getTime(), t);
}
