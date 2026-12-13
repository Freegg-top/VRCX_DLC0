import { describe, expect, it } from 'vitest';

import {
    mobileQueryScopeKey,
    resolveMobileQueryScope
} from './mobileQueryScope';

function account(userId: string, feedCount: number | null = 10) {
    return { userId, feedCount };
}

describe('resolveMobileQueryScope', () => {
    it('never sends an owner range for a single account', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a')],
            focusedUserId: null,
            activeUserId: 'usr_a'
        });
        expect(scope.mode).toBe('single');
        expect(scope.ownerUserIds).toBeNull();
        expect(scope.ownerAccountIds).toEqual(['usr_a']);
        expect(mobileQueryScopeKey(scope)).toBe('');
    });

    it('never sends an owner range when the master switch is off', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: false,
            accounts: [account('usr_a'), account('usr_b')],
            focusedUserId: 'usr_b',
            activeUserId: 'usr_a'
        });
        expect(scope.mode).toBe('single');
        expect(scope.ownerUserIds).toBeNull();
    });

    it('keeps the active account on the main-session path when it is the focused one', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a'), account('usr_b')],
            focusedUserId: 'usr_a',
            activeUserId: 'usr_a'
        });
        expect(scope.mode).toBe('focused');
        expect(scope.ownerUserIds).toBeNull();
        expect(scope.ownerAccountIds).toEqual(['usr_a']);
    });

    it('queries only the focused account for a secondary focus', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a'), account('usr_b')],
            focusedUserId: 'usr_b',
            activeUserId: 'usr_a'
        });
        expect(scope.mode).toBe('focused');
        expect(scope.ownerUserIds).toEqual(['usr_b']);
        expect(scope.ownerAccountIds).toEqual(['usr_b']);
    });

    it('merges every account in aggregate mode', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a'), account('usr_b'), account('usr_c')],
            focusedUserId: null,
            activeUserId: 'usr_a'
        });
        expect(scope.mode).toBe('aggregate');
        expect(scope.ownerUserIds).toEqual(['usr_a', 'usr_b', 'usr_c']);
    });

    it('keeps only accounts with data for the feed, and always the active one', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [
                account('usr_a', 0),
                account('usr_b', 12),
                account('usr_c', null),
                account('usr_d', 0)
            ],
            focusedUserId: null,
            activeUserId: 'usr_a',
            onlyAccountsWithData: true
        });
        // usr_a 计数为 0 也参与（保证实时行有归属）；usr_c 计数未知按有数据处理。
        // 顺序与桌面一致：有数据的账号在前，当前账号补在后面（后端位次按 user id 排）。
        expect(scope.ownerUserIds).toEqual(['usr_b', 'usr_c', 'usr_a']);
    });

    it('falls back to the single-account path when only the active account has data', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a', 0), account('usr_b', 0)],
            focusedUserId: null,
            activeUserId: 'usr_a',
            onlyAccountsWithData: true
        });
        expect(scope.mode).toBe('aggregate');
        expect(scope.ownerUserIds).toBeNull();
        expect(scope.ownerAccountIds).toEqual(['usr_a']);
    });

    it('drops blank ids and de-duplicates', () => {
        const scope = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [
                account('usr_a'),
                account('  '),
                account('usr_a'),
                account('usr_b')
            ],
            focusedUserId: null,
            activeUserId: 'usr_a'
        });
        expect(scope.ownerUserIds).toEqual(['usr_a', 'usr_b']);
    });

    it('keys the scope by its owner list', () => {
        const aggregate = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a'), account('usr_b')],
            focusedUserId: null,
            activeUserId: 'usr_a'
        });
        const focused = resolveMobileQueryScope({
            multiAccountEnabled: true,
            accounts: [account('usr_a'), account('usr_b')],
            focusedUserId: 'usr_b',
            activeUserId: 'usr_a'
        });
        expect(mobileQueryScopeKey(aggregate)).not.toBe(
            mobileQueryScopeKey(focused)
        );
    });
});
