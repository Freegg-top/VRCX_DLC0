import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import {
    formatDuration,
    formatFriendDuration,
    formatTimestamp,
    localizePlatform,
    localizeTrustLevel,
    resolveFriendSince,
    resolveProfileStatusLabelKey
} from './friendFormatters';

/** 只回显 key 的假 `t`：断言「用了哪个文案键」。 */
const t = ((key: string, options?: Record<string, unknown>) =>
    options
        ? `${key}:${JSON.stringify(options)}`
        : key) as unknown as TFunction<'mobile'>;

describe('localizeTrustLevel', () => {
    it('maps the backend English levels to localized keys', () => {
        expect(localizeTrustLevel('Trusted User', t)).toBe(
            'friends.trust_trusted_user'
        );
        expect(localizeTrustLevel('known user', t)).toBe(
            'friends.trust_known_user'
        );
        expect(localizeTrustLevel('Visitor', t)).toBe('friends.trust_visitor');
    });

    it('falls back to the raw value and hides empty values', () => {
        expect(localizeTrustLevel('Something Else', t)).toBe('Something Else');
        expect(localizeTrustLevel('', t)).toBe('');
        expect(localizeTrustLevel(null, t)).toBe('');
    });
});

describe('localizePlatform', () => {
    it('maps known platforms and keeps unknown ones', () => {
        expect(localizePlatform('standalonewindows', t)).toBe(
            'friends.platform_windows'
        );
        expect(localizePlatform('android', t)).toBe('friends.platform_android');
        expect(localizePlatform('linux', t)).toBe('linux');
        expect(localizePlatform(undefined, t)).toBe('');
    });
});

describe('resolveProfileStatusLabelKey', () => {
    it('maps the remote profile status to the shared status keys', () => {
        expect(resolveProfileStatusLabelKey({ status: 'join me' })).toBe(
            'friends.status_join_me'
        );
        expect(resolveProfileStatusLabelKey({ status: 'askme' })).toBe(
            'friends.status_ask_me'
        );
        expect(resolveProfileStatusLabelKey({ status: 'busy' })).toBe(
            'friends.status_busy'
        );
        expect(resolveProfileStatusLabelKey({ status: 'offline' })).toBe(
            'friends.status_offline'
        );
        expect(resolveProfileStatusLabelKey({ status: 'active' })).toBe(
            'friends.status_active'
        );
    });

    it('falls back to online for unknown / missing status', () => {
        expect(resolveProfileStatusLabelKey({ status: 'weird' })).toBe(
            'friends.status_active'
        );
        expect(resolveProfileStatusLabelKey(null)).toBe(
            'friends.status_active'
        );
    });
});

describe('formatTimestamp', () => {
    it('formats valid timestamps and hides invalid ones', () => {
        expect(formatTimestamp('2024-05-06T07:08:09Z', 'en-US')).not.toBe('');
        expect(formatTimestamp('not-a-date', 'en-US')).toBe('');
        expect(formatTimestamp('', 'en-US')).toBe('');
    });
});

describe('formatDuration', () => {
    const DAY = 24 * 60 * 60 * 1000;

    it('picks the two largest units that fit', () => {
        expect(formatDuration(400 * DAY, t)).toBe(
            'friends.duration_years_months:{"years":1,"months":1}'
        );
        expect(formatDuration(45 * DAY, t)).toBe(
            'friends.duration_months_days:{"months":1,"days":15}'
        );
        expect(formatDuration(3 * DAY, t)).toBe(
            'friends.duration_days:{"days":3}'
        );
        expect(formatDuration(5 * 60 * 60 * 1000, t)).toBe(
            'friends.duration_hours:{"hours":5}'
        );
        expect(formatDuration(30 * 1000, t)).toBe(
            'friends.duration_minutes:{"minutes":1}'
        );
    });

    it('hides non-positive and non-finite durations', () => {
        expect(formatDuration(0, t)).toBe('');
        expect(formatDuration(-1, t)).toBe('');
        expect(formatDuration(Number.NaN, t)).toBe('');
    });
});

describe('resolveFriendSince', () => {
    it('reads the first valid candidate field in desktop order', () => {
        // 候选顺序与桌面 `resolveFriendedAt` 一致：`friendedAt` 优先于 `friendSince`。
        expect(
            resolveFriendSince({
                friendSince: '2024-01-01T00:00:00Z',
                friendedAt: '2023-01-01T00:00:00Z'
            })
        ).toBe('2023-01-01T00:00:00Z');
        expect(
            resolveFriendSince({
                friendship: { created_at: '2022-01-01T00:00:00Z' }
            })
        ).toBe('2022-01-01T00:00:00Z');
    });

    it('returns an empty string when the backend sends no friend-since field', () => {
        expect(resolveFriendSince({ id: 'usr_a' })).toBe('');
        expect(resolveFriendSince({ friendSince: 'not-a-date' })).toBe('');
        expect(resolveFriendSince(null)).toBe('');
    });
});

describe('formatFriendDuration', () => {
    it('formats the elapsed time since the friend-since timestamp', () => {
        const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
        expect(formatFriendDuration(threeDaysAgo.toISOString(), t)).toBe(
            'friends.duration_days:{"days":3}'
        );
    });

    it('hides the row when there is no usable timestamp', () => {
        expect(formatFriendDuration('', t)).toBe('');
        expect(formatFriendDuration('nope', t)).toBe('');
    });
});
