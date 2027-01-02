import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import { HOUR_MS, MINUTE_MS } from '@/shared/constants/time';

import { accountSyncStatusText, accountTooltipText } from './accountSyncStatus';

const NOW_MS = Date.parse('2026-12-09T12:00:00Z');

/** 记录 key + 插值参数的 t 桩。 */
function createT() {
    const calls: Array<{ key: string; options?: Record<string, unknown> }> = [];
    const t = ((key: string, options?: Record<string, unknown>) => {
        calls.push({ key, options });
        return options ? `${key}:${JSON.stringify(options)}` : key;
    }) as unknown as TFunction;
    return { t, calls };
}

function account(
    overrides: Partial<{
        session: 'active' | 'warm' | 'offline';
        syncStatus:
            | 'idle'
            | 'syncing'
            | 'stale_credentials'
            | 'realtime'
            | 'logged_out'
            | undefined;
        lastSyncedAt: string | null;
    }> = {}
) {
    return {
        session: 'warm' as const,
        syncStatus: 'idle' as const,
        lastSyncedAt: null,
        ...overrides
    };
}

describe('accountSyncStatusText', () => {
    it('reports the syncing state', () => {
        const { t, calls } = createT();
        expect(
            accountSyncStatusText(t, account({ syncStatus: 'syncing' }), NOW_MS)
        ).toBe('accounts.sync.syncing');
        expect(calls[0].key).toBe('accounts.sync.syncing');
    });

    it('reports the independent realtime channel', () => {
        const { t, calls } = createT();
        expect(
            accountSyncStatusText(
                t,
                // 会话态尚未重新推导的记录（正常记录会被推导成 active 而提前返回 null）。
                account({ session: 'warm', syncStatus: 'realtime' }),
                NOW_MS
            )
        ).toBe('accounts.status.realtime');
        expect(calls[0].key).toBe('accounts.status.realtime');
    });

    it('reports stale credentials', () => {
        const { t } = createT();
        expect(
            accountSyncStatusText(
                t,
                account({
                    session: 'offline',
                    syncStatus: 'stale_credentials'
                }),
                NOW_MS
            )
        ).toBe('accounts.sync.stale_credentials');
    });

    it('reports the per-account logged out state', () => {
        const { t } = createT();
        expect(
            accountSyncStatusText(
                t,
                account({
                    session: 'offline',
                    syncStatus: 'logged_out'
                }),
                NOW_MS
            )
        ).toBe('accounts.sync.logged_out');
    });

    it('reports minutes since the last sync for idle accounts', () => {
        const { t, calls } = createT();
        const text = accountSyncStatusText(
            t,
            account({
                lastSyncedAt: new Date(NOW_MS - 7 * MINUTE_MS).toISOString()
            }),
            NOW_MS
        );
        expect(text).toBe('accounts.sync.synced_ago:{"minutes":7}');
        expect(calls[0].options).toEqual({ minutes: 7 });
    });

    it('never reports zero minutes', () => {
        const { t, calls } = createT();
        accountSyncStatusText(
            t,
            account({
                lastSyncedAt: new Date(NOW_MS - 5_000).toISOString()
            }),
            NOW_MS
        );
        expect(calls[0].options).toEqual({ minutes: 1 });
    });

    it('switches to hours after an hour', () => {
        const { t, calls } = createT();
        accountSyncStatusText(
            t,
            account({
                lastSyncedAt: new Date(NOW_MS - 3 * HOUR_MS).toISOString()
            }),
            NOW_MS
        );
        expect(calls[0].key).toBe('accounts.sync.synced_ago_hours');
        expect(calls[0].options).toEqual({ hours: 3 });
    });

    it('falls back to never synced without a usable timestamp', () => {
        const { t } = createT();
        expect(accountSyncStatusText(t, account(), NOW_MS)).toBe(
            'accounts.sync.never_synced'
        );
        expect(
            accountSyncStatusText(
                t,
                account({ lastSyncedAt: 'not-a-date' }),
                NOW_MS
            )
        ).toBe('accounts.sync.never_synced');
    });

    it('stays silent for the active account and unknown states', () => {
        const { t } = createT();
        expect(
            accountSyncStatusText(
                t,
                account({ session: 'active', syncStatus: 'idle' }),
                NOW_MS
            )
        ).toBeNull();
        expect(
            accountSyncStatusText(
                t,
                account({ session: 'offline', syncStatus: undefined }),
                NOW_MS
            )
        ).toBeNull();
    });
});

describe('accountTooltipText', () => {
    it('appends the sync state to the account name', () => {
        const { t } = createT();
        expect(
            accountTooltipText(
                t,
                account({ syncStatus: 'syncing' }),
                'Alice',
                NOW_MS
            )
        ).toBe('Alice · accounts.sync.syncing');
    });

    it('keeps the bare name when there is no sync state', () => {
        const { t } = createT();
        expect(
            accountTooltipText(
                t,
                account({ session: 'active' }),
                'Alice',
                NOW_MS
            )
        ).toBe('Alice');
    });

    it('labels the demo account in the tooltip', () => {
        const { t } = createT();
        expect(
            accountTooltipText(
                t,
                {
                    ...account({ session: 'active' }),
                    userId: 'usr_demo_0001'
                },
                '示例用户 · 星野',
                NOW_MS
            )
        ).toBe('示例用户 · 星野 · accounts.demo.badge');
    });
});
