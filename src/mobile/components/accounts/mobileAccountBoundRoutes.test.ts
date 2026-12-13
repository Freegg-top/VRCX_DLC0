import { describe, expect, it } from 'vitest';

import {
    isMobileAccountBoundRoutePath,
    isMobileAggregateLockedRoutePath,
    resolveMobileAccountBoundLock
} from './mobileAccountBoundRoutes';

describe('isMobileAccountBoundRoutePath', () => {
    it('is empty now that every page reads the focused account', () => {
        // 通知历史页在第 3 波接上了 owner 范围：不再是账号绑定页面。
        expect(isMobileAccountBoundRoutePath('/notifications/history')).toBe(
            false
        );
        // 动态 / 通知 / 搜索已接入 owner 范围：不再是账号绑定页面。
        expect(isMobileAccountBoundRoutePath('/feed')).toBe(false);
        expect(isMobileAccountBoundRoutePath('/notifications')).toBe(false);
        expect(isMobileAccountBoundRoutePath('/search')).toBe(false);
        // 好友资料页已能按行 owner 取数（聚合只读 / 缺 owner 整页拒绝）。
        expect(isMobileAccountBoundRoutePath('/friend/:userId')).toBe(false);
        expect(isMobileAccountBoundRoutePath('/friends')).toBe(false);
        expect(isMobileAccountBoundRoutePath('/settings')).toBe(false);
        expect(isMobileAccountBoundRoutePath(undefined)).toBe(false);
    });
});

describe('isMobileAggregateLockedRoutePath', () => {
    it('covers pages that read the focused account and lock only in aggregate', () => {
        const paths = [
            '/moderation',
            '/friend-worlds',
            '/friend-groups',
            '/groups',
            '/groups/:groupId',
            '/mutual-friends',
            // 第 4 波内容页：桌面同样包在 AccountBoundPageGate 里。
            '/explore-instances',
            '/worlds/:worldId',
            '/instance',
            '/favorites',
            '/favorites/import',
            '/store',
            '/avatars',
            '/friend-avatars',
            '/inventory',
            // 第 5 波：桌面同样包在 AccountBoundPageGate 里。
            '/friend-network',
            '/cloud-lookup'
        ];
        for (const path of paths) {
            expect(isMobileAggregateLockedRoutePath(path)).toBe(true);
            // 这类页面聚焦任何账号都可用，不属于「还没接 owner 范围」那一类。
            expect(isMobileAccountBoundRoutePath(path)).toBe(false);
        }
        // 桌面没有给这两页加聚合门：移动端也不加（由页面自己按桌面口径取数）。
        expect(isMobileAggregateLockedRoutePath('/watched-users')).toBe(false);
        expect(isMobileAggregateLockedRoutePath('/friend-log')).toBe(false);
        expect(isMobileAggregateLockedRoutePath('/feed')).toBe(false);
        expect(isMobileAggregateLockedRoutePath(undefined)).toBe(false);
    });
});

describe('resolveMobileAccountBoundLock', () => {
    const base = {
        routePath: '/notifications/history',
        activeUserId: 'usr_a'
    };

    it('never locks account-agnostic routes', () => {
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                routePath: '/feed',
                mode: 'aggregate',
                focusedUserId: null
            })
        ).toBeNull();
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                routePath: '/notifications',
                mode: 'aggregate',
                focusedUserId: null
            })
        ).toBeNull();
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                routePath: '/search',
                mode: 'focused',
                focusedUserId: 'usr_b'
            })
        ).toBeNull();
    });

    it('keeps single-account mode untouched', () => {
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                mode: 'single',
                focusedUserId: null
            })
        ).toBeNull();
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                routePath: '/groups',
                mode: 'single',
                focusedUserId: null
            })
        ).toBeNull();
    });

    it('locks the whole page in aggregate mode for both kinds', () => {
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                routePath: '/groups',
                mode: 'aggregate',
                focusedUserId: null
            })
        ).toBe('aggregate');
        expect(
            resolveMobileAccountBoundLock({
                ...base,
                routePath: '/groups',
                mode: 'aggregate',
                focusedUserId: null
            })
        ).toBe('aggregate');
    });

    it('unlocks aggregate-only pages for any focused account', () => {
        for (const focusedUserId of ['usr_a', 'usr_b']) {
            expect(
                resolveMobileAccountBoundLock({
                    ...base,
                    routePath: '/groups',
                    mode: 'focused',
                    focusedUserId
                })
            ).toBeNull();
            expect(
                resolveMobileAccountBoundLock({
                    ...base,
                    routePath: '/moderation',
                    mode: 'focused',
                    focusedUserId
                })
            ).toBeNull();
        }
    });

    it('never locks a focused account now that the account-bound list is empty', () => {
        for (const focusedUserId of ['usr_a', 'usr_b']) {
            expect(
                resolveMobileAccountBoundLock({
                    ...base,
                    mode: 'focused',
                    focusedUserId
                })
            ).toBeNull();
        }
    });
});
