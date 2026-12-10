import { describe, expect, it } from 'vitest';

import {
    ACCOUNT_SLOT_COUNT,
    deriveAccountAbbreviation,
    deriveAccountSlot,
    deriveAccountSlotIndex,
    indexAccountIdentities,
    isAccountSyncStatus,
    resolveAccountIdentities,
    resolveAccountOrder,
    resolveWarmSessionState,
    sanitizeAccountIdentityMap,
    sanitizeAccountOrder,
    type AccountRecord
} from './identity';

function record(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: '',
        username: '',
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        ...overrides
    };
}

describe('deriveAccountSlotIndex', () => {
    it('is stable for the same user id', () => {
        const first = deriveAccountSlotIndex('usr_alpha');
        const second = deriveAccountSlotIndex('usr_alpha');
        expect(first).toBe(second);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(first).toBeLessThan(ACCOUNT_SLOT_COUNT);
    });

    it('re-rolls onto the next free slot when the base slot is taken', () => {
        const base = deriveAccountSlotIndex('usr_alpha');
        const taken = [base];
        const next = deriveAccountSlotIndex('usr_alpha', taken);

        expect(next).not.toBe(base);
        expect(next).toBe((base + 1) % ACCOUNT_SLOT_COUNT);
    });

    it('wraps around and always finds a free slot while fewer than six are taken', () => {
        const base = deriveAccountSlotIndex('usr_wrap');
        const taken = [
            base,
            (base + 1) % ACCOUNT_SLOT_COUNT,
            (base + 2) % ACCOUNT_SLOT_COUNT,
            (base + 3) % ACCOUNT_SLOT_COUNT,
            (base + 4) % ACCOUNT_SLOT_COUNT
        ];

        expect(deriveAccountSlotIndex('usr_wrap', taken)).toBe(
            (base + 5) % ACCOUNT_SLOT_COUNT
        );
    });

    it('falls back to the base slot when every slot is taken', () => {
        const base = deriveAccountSlotIndex('usr_full');
        const taken = Array.from(
            { length: ACCOUNT_SLOT_COUNT },
            (_, index) => index
        );

        expect(deriveAccountSlotIndex('usr_full', taken)).toBe(base);
    });

    it('exposes a 1..6 numbered variant', () => {
        const slot = deriveAccountSlot('usr_alpha');
        expect(slot).toBeGreaterThanOrEqual(1);
        expect(slot).toBeLessThanOrEqual(ACCOUNT_SLOT_COUNT);
        expect(deriveAccountSlot('usr_alpha', [slot])).not.toBe(slot);
    });
});

describe('deriveAccountAbbreviation', () => {
    it('prefers display name, then username, then user id', () => {
        expect(
            deriveAccountAbbreviation({
                displayName: 'Alice',
                username: 'alice99',
                userId: 'usr_x'
            }).text
        ).toBe('AL');
        expect(
            deriveAccountAbbreviation({ username: 'bob', userId: 'usr_x' }).text
        ).toBe('BO');
        expect(deriveAccountAbbreviation({ userId: 'usr_x' }).text).toBe('US');
    });

    it('uses a single character for CJK and Hangul', () => {
        expect(deriveAccountAbbreviation({ displayName: '张三' })).toEqual({
            text: '张',
            kind: 'cjk'
        });
        expect(deriveAccountAbbreviation({ displayName: '김민수' })).toEqual({
            text: '김',
            kind: 'cjk'
        });
        expect(deriveAccountAbbreviation({ displayName: 'さくら' })).toEqual({
            text: 'さ',
            kind: 'cjk'
        });
    });

    it('uppercases the first two graphemes for other scripts', () => {
        expect(deriveAccountAbbreviation({ displayName: 'émile' })).toEqual({
            text: 'ÉM',
            kind: 'latin'
        });
    });

    it('falls back to a placeholder when nothing is available', () => {
        expect(deriveAccountAbbreviation({})).toEqual({
            text: '?',
            kind: 'latin'
        });
    });
});

describe('account identity persistence helpers', () => {
    it('sanitizes persisted identity maps and order', () => {
        expect(
            sanitizeAccountIdentityMap({
                usr_ok: {
                    slot: 3,
                    abbreviation: 'AB',
                    abbreviationKind: 'latin'
                },
                usr_bad_slot: { slot: 9 },
                usr_not_object: 'nope',
                '': { slot: 1 }
            })
        ).toEqual({
            usr_ok: { slot: 3, abbreviation: 'AB', abbreviationKind: 'latin' }
        });
        expect(sanitizeAccountIdentityMap(null)).toEqual({});

        expect(
            sanitizeAccountOrder(['usr_a', '', 'usr_a', 'usr_b', 42])
        ).toEqual(['usr_a', 'usr_b']);
        expect(sanitizeAccountOrder('nope')).toEqual([]);
    });

    it('keeps persisted order and appends unknown accounts', () => {
        const records = [record('usr_a'), record('usr_b'), record('usr_c')];
        expect(resolveAccountOrder(records, ['usr_c', 'usr_zzz'])).toEqual([
            'usr_c',
            'usr_a',
            'usr_b'
        ]);
    });
});

describe('resolveAccountIdentities', () => {
    it('assigns unique slots and re-rolls persisted slots that collide', () => {
        const records = [
            record('usr_a', { displayName: 'Alice' }),
            record('usr_b', { displayName: 'Bob' }),
            record('usr_c', { displayName: 'Carol' })
        ];
        const resolved = resolveAccountIdentities({ records });

        expect(resolved.order).toEqual(['usr_a', 'usr_b', 'usr_c']);
        const slots = resolved.identities.map((identity) => identity.slot);
        expect(new Set(slots).size).toBe(slots.length);
        expect(resolved.identities[0].abbreviation).toBe('AL');

        // 让 usr_c 的持久化槽位与 usr_a 冲突：usr_a 先占位，usr_c 必须重新派生。
        const firstSlot = resolved.identityMap.usr_a.slot;
        const second = resolveAccountIdentities({
            records,
            order: resolved.order,
            persisted: {
                ...resolved.identityMap,
                usr_c: { ...resolved.identityMap.usr_c, slot: firstSlot }
            }
        });
        const secondSlots = second.identities.map((identity) => identity.slot);
        expect(new Set(secondSlots).size).toBe(secondSlots.length);
        expect(second.identityMap.usr_a.slot).toBe(firstSlot);
        expect(second.identityMap.usr_c.slot).not.toBe(firstSlot);
    });

    it('keeps a persisted slot when it is still free', () => {
        const records = [record('usr_a', { displayName: 'Alice' })];
        const resolved = resolveAccountIdentities({
            records,
            persisted: {
                usr_a: {
                    slot: 6,
                    abbreviation: 'AL',
                    abbreviationKind: 'latin'
                }
            }
        });

        expect(resolved.identities[0].slot).toBe(6);
        expect(resolved.identityMap.usr_a.slot).toBe(6);
    });

    it('indexes identities by user id', () => {
        const resolved = resolveAccountIdentities({
            records: [record('usr_a', { displayName: 'Alice' })]
        });
        expect(indexAccountIdentities(resolved.identities).usr_a).toEqual(
            resolved.identities[0]
        );
    });
});

describe('warm sync state', () => {
    it('accepts only the Rust sync status values', () => {
        expect(isAccountSyncStatus('idle')).toBe(true);
        expect(isAccountSyncStatus('syncing')).toBe(true);
        expect(isAccountSyncStatus('stale_credentials')).toBe(true);
        // 独立实时通道在线（阶段③+）也要放行，否则会被清洗成未知。
        expect(isAccountSyncStatus('realtime')).toBe(true);
        // 按账号登出（保留凭据）：温备状态直接来自概览命令。
        expect(isAccountSyncStatus('logged_out')).toBe(true);
        expect(isAccountSyncStatus('synced')).toBe(false);
        expect(isAccountSyncStatus(null)).toBe(false);
        expect(isAccountSyncStatus(undefined)).toBe(false);
    });

    it('derives the session state of inactive accounts', () => {
        // 新规格：「在线开关」= 活跃与否的唯一判据——
        // 温备/实时工作中（idle/syncing/realtime）一律 active，
        // 凭据失效或登出才 offline。
        expect(resolveWarmSessionState('idle')).toBe('active');
        expect(resolveWarmSessionState('syncing')).toBe('active');
        expect(resolveWarmSessionState('realtime')).toBe('active');
        expect(resolveWarmSessionState('stale_credentials')).toBe('offline');
        expect(resolveWarmSessionState('logged_out')).toBe('offline');
        // 未知（overview 读取失败）按「仅历史数据」处理。
        expect(resolveWarmSessionState(undefined)).toBe('offline');
    });
});
