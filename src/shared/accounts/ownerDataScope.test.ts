import { describe, expect, it, vi } from 'vitest';

import type { AccountRecord } from '@/shared/accounts/identity';

import {
    callWithOptionalOwnerScope,
    callWithOwnerScope,
    ownerDataScopeKey,
    resolveOwnerDataScope,
    resolveOwnerScopeKind
} from './ownerDataScope';

function account(userId: string): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: 0,
        feedCount: 0,
        unreadNotificationCount: 0
    };
}

describe('resolveOwnerDataScope', () => {
    it('returns null when the multi-account UI is not visible', () => {
        // 单账号用户 / 总开关关：必须不传参数，走旧的单活跃账号路径。
        expect(
            resolveOwnerDataScope({
                multiAccountUi: false,
                focusedUserId: null,
                accounts: [account('usr_self')]
            })
        ).toBeNull();
        expect(
            resolveOwnerDataScope({
                multiAccountUi: false,
                focusedUserId: 'usr_other',
                accounts: [account('usr_self'), account('usr_other')]
            })
        ).toBeNull();
    });

    it('returns every account in registry order for the merged view', () => {
        expect(
            resolveOwnerDataScope({
                multiAccountUi: true,
                focusedUserId: null,
                accounts: [
                    account('usr_self'),
                    account('usr_other'),
                    account('usr_third')
                ]
            })
        ).toEqual(['usr_self', 'usr_other', 'usr_third']);
    });

    it('returns a single element for the focused account', () => {
        // 聚焦的即使是活跃账号也要显式传：否则会退回合流、把其它账号混进来。
        expect(
            resolveOwnerDataScope({
                multiAccountUi: true,
                focusedUserId: 'usr_self',
                accounts: [account('usr_self'), account('usr_other')]
            })
        ).toEqual(['usr_self']);
        expect(
            resolveOwnerDataScope({
                multiAccountUi: true,
                focusedUserId: 'usr_other',
                accounts: [account('usr_self'), account('usr_other')]
            })
        ).toEqual(['usr_other']);
    });

    it('normalizes blanks and duplicates in the merged list', () => {
        expect(
            resolveOwnerDataScope({
                multiAccountUi: true,
                focusedUserId: null,
                accounts: [
                    account(' usr_self '),
                    account('usr_self'),
                    account('   '),
                    account('usr_other')
                ]
            })
        ).toEqual(['usr_self', 'usr_other']);
    });

    it('treats a blank focus as the merged view', () => {
        expect(
            resolveOwnerDataScope({
                multiAccountUi: true,
                focusedUserId: '   ',
                accounts: [account('usr_self'), account('usr_other')]
            })
        ).toEqual(['usr_self', 'usr_other']);
    });

    it('falls back to null when the merged list would be empty', () => {
        // 注册表尚未水合：不能把空列表当成「全部账号」，退回旧路径。
        expect(
            resolveOwnerDataScope({
                multiAccountUi: true,
                focusedUserId: null,
                accounts: []
            })
        ).toBeNull();
    });
});

describe('ownerDataScopeKey', () => {
    it('is empty for the single-account path and content based otherwise', () => {
        expect(ownerDataScopeKey(null)).toBe('');
        expect(ownerDataScopeKey(['usr_a', 'usr_b'])).toBe(
            ownerDataScopeKey(['usr_a', 'usr_b'])
        );
        expect(ownerDataScopeKey(['usr_a'])).not.toBe(
            ownerDataScopeKey(['usr_b'])
        );
    });
});

describe('resolveOwnerScopeKind', () => {
    it('maps the scope to single / focused / aggregate', () => {
        expect(resolveOwnerScopeKind(null)).toBe('single');
        expect(resolveOwnerScopeKind(['usr_a'])).toBe('focused');
        expect(resolveOwnerScopeKind(['usr_a', 'usr_b'])).toBe('aggregate');
    });
});

describe('callWithOwnerScope', () => {
    it('passes an explicit null owner argument when the scope is null', async () => {
        const command = vi.fn().mockResolvedValue('ok');

        await expect(callWithOwnerScope(command, null, 30)).resolves.toBe('ok');
        // 显式 null = Rust None（当前活跃会话），与不传参等价。
        expect(command).toHaveBeenCalledWith(30, null);
    });

    it('appends the scope as the trailing argument', async () => {
        const command = vi.fn().mockResolvedValue('ok');

        await expect(
            callWithOwnerScope(command, ['usr_a', 'usr_b'], 'wrld_1', 30)
        ).resolves.toBe('ok');
        expect(command).toHaveBeenCalledWith('wrld_1', 30, ['usr_a', 'usr_b']);
    });

    it('appends the scope for commands without arguments', async () => {
        const command = vi.fn().mockResolvedValue('ok');

        await expect(callWithOwnerScope(command, ['usr_a'])).resolves.toBe(
            'ok'
        );
        expect(command).toHaveBeenCalledWith(['usr_a']);
    });
});

describe('callWithOptionalOwnerScope', () => {
    it('passes an explicit null owner argument when the scope is null', async () => {
        const command = vi.fn().mockResolvedValue('ok');

        await expect(
            callWithOptionalOwnerScope(command, null, 'avatar')
        ).resolves.toBe('ok');
        // 显式 null = Rust None（当前活跃会话），与不传参完全等价。
        expect(command).toHaveBeenCalledWith('avatar', null);
    });

    it('appends the scope as the trailing argument for multi-account scopes', async () => {
        const command = vi.fn().mockResolvedValue('ok');

        await expect(
            callWithOptionalOwnerScope(command, ['usr_a'], 'avatar')
        ).resolves.toBe('ok');
        expect(command).toHaveBeenCalledWith('avatar', ['usr_a']);
    });

    it('appends the aggregate scope for commands without arguments', async () => {
        const command = vi.fn().mockResolvedValue('ok');

        await expect(
            callWithOptionalOwnerScope(command, ['usr_a', 'usr_b'])
        ).resolves.toBe('ok');
        expect(command).toHaveBeenCalledWith(['usr_a', 'usr_b']);
    });
});
