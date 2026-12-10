import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 收藏状态的「账号维度」（多账号）。
 *
 * 覆盖：
 * - 目标账号 = 聚焦账号（聚焦态）或会话账号（聚合态 / 单账号）；
 * - 切换聚焦时同步清空上一个账号的收藏，并**全局**按新账号重拉（收藏页没打开时
 *   右栏收藏 tab 也要拿到数据）；
 * - 聚焦期间，别人的账号快照 / 加载态（启动 baseline、后台刷新）一律丢弃；
 * - 批量 / 导入写命令的「聚焦账号 ≠ 会话账号」安全锁。
 */

const mocks = vi.hoisted(() => ({
    bootstrapFavorites: vi.fn()
}));

vi.mock('@/services/favoriteBootstrapService', () => ({
    bootstrapFavorites: mocks.bootstrapFavorites
}));

import {
    isActingUnsupportedWriteLocked,
    resolveFavoritesTargetUserId,
    resolveFavoritesTargetUserSnapshot,
    useFavoriteStore
} from '@/state/favoriteStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const ENDPOINT = 'https://api.vrchat.cloud/api/1';

function signIn(userId: string) {
    useRuntimeStore.getState().setAuthBootstrap({
        currentUserId: userId,
        currentUserEndpoint: ENDPOINT,
        currentUserSnapshot: { id: userId, displayName: `${userId} display` }
    });
}

beforeEach(() => {
    mocks.bootstrapFavorites.mockReset();
    mocks.bootstrapFavorites.mockResolvedValue({
        count: 0,
        stale: false,
        userId: ''
    });
    // 先把会话清掉再复位账号范围：否则「取消聚焦」会按上一条用例的会话账号触发一次
    // 全局补拉，落到下一条用例的 mock 计数里。
    useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    useRuntimeStore.getState().resetRuntimeState();
    resetOwnerScopeStores();
    useFavoriteStore.getState().resetFavorites();
});

describe('favorites account scope', () => {
    it('targets the session account while no account is focused', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        expect(resolveFavoritesTargetUserId()).toBe('usr_self');
        expect(resolveFavoritesTargetUserSnapshot('usr_self')).toEqual({
            id: 'usr_self',
            displayName: 'usr_self display'
        });
        expect(mocks.bootstrapFavorites).not.toHaveBeenCalled();
    });

    it('targets the focused account and synthesizes its own snapshot', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        expect(resolveFavoritesTargetUserId()).toBe('usr_other');
        expect(resolveFavoritesTargetUserSnapshot('usr_other')).toEqual({
            id: 'usr_other',
            displayName: 'usr_other',
            username: 'usr_other'
        });
    });

    it('ignores a stale focus while the multi-account UI is hidden', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self']);
        focusOwnerScopeAccount('usr_other');

        expect(resolveFavoritesTargetUserId()).toBe('usr_self');
    });

    it('clears the previous account favorites and reloads globally on focus switch', async () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useFavoriteStore.getState().setFavoritesSnapshot({
            currentUserId: 'usr_self',
            favoriteFriendIds: ['usr_friend'],
            remoteFavoritesById: {
                favr_1: { id: 'favr_1', favoriteId: 'usr_friend' }
            }
        });
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([
            'usr_friend'
        ]);

        focusOwnerScopeAccount('usr_other');

        const state = useFavoriteStore.getState();
        expect(state.currentUserId).toBeNull();
        expect(state.loadStatus).toBe('idle');
        expect(state.favoriteFriendIds).toEqual([]);
        expect(state.remoteFavoritesById).toEqual({});

        // 全局补拉：不依赖收藏页是否挂载。
        await vi.waitFor(() =>
            expect(mocks.bootstrapFavorites).toHaveBeenCalledWith({
                currentUserSnapshot: {
                    id: 'usr_other',
                    displayName: 'usr_other',
                    username: 'usr_other'
                },
                endpoint: ENDPOINT,
                userId: 'usr_other'
            })
        );
    });

    it('reloads globally when focus returns to the session account', async () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        await vi.waitFor(() =>
            expect(mocks.bootstrapFavorites).toHaveBeenCalledWith(
                expect.objectContaining({ userId: 'usr_other' })
            )
        );
        mocks.bootstrapFavorites.mockClear();

        focusOwnerScopeAccount(null);

        await vi.waitFor(() =>
            expect(mocks.bootstrapFavorites).toHaveBeenCalledWith({
                currentUserSnapshot: {
                    id: 'usr_self',
                    displayName: 'usr_self display'
                },
                endpoint: ENDPOINT,
                userId: 'usr_self'
            })
        );
    });

    it('keeps the loaded account when focusing the account it already holds', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useFavoriteStore.getState().setFavoritesSnapshot({
            currentUserId: 'usr_self',
            favoriteFriendIds: ['usr_friend']
        });

        focusOwnerScopeAccount('usr_self');

        expect(useFavoriteStore.getState().currentUserId).toBe('usr_self');
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([
            'usr_friend'
        ]);
        expect(mocks.bootstrapFavorites).not.toHaveBeenCalled();
    });

    it('drops writes owned by another account while focused', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        // 会话账号的启动 baseline / 后台刷新：聚焦期间不得写进当前 scope。
        useFavoriteStore.getState().setFavoritesLoading('usr_self', 'loading');
        useFavoriteStore.getState().setFavoritesSnapshot({
            currentUserId: 'usr_self',
            favoriteFriendIds: ['usr_friend']
        });

        expect(useFavoriteStore.getState().currentUserId).toBeNull();
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([]);

        // 聚焦账号自己的结果照常落地。
        useFavoriteStore.getState().setFavoritesSnapshot({
            currentUserId: 'usr_other',
            favoriteFriendIds: ['usr_other_friend']
        });

        expect(useFavoriteStore.getState().currentUserId).toBe('usr_other');
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([
            'usr_other_friend'
        ]);
    });

    it('accepts session-account writes while no account is focused', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        useFavoriteStore.getState().setFavoritesSnapshot({
            currentUserId: 'usr_self',
            favoriteFriendIds: ['usr_friend']
        });

        expect(useFavoriteStore.getState().currentUserId).toBe('usr_self');
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([
            'usr_friend'
        ]);
    });
});

describe('acting unsupported write lock', () => {
    it('locks only while the focused account differs from the session account', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        expect(isActingUnsupportedWriteLocked()).toBe(false);

        focusOwnerScopeAccount('usr_self');
        expect(isActingUnsupportedWriteLocked()).toBe(false);

        focusOwnerScopeAccount('usr_other');
        expect(isActingUnsupportedWriteLocked()).toBe(true);

        focusOwnerScopeAccount(null);
        expect(isActingUnsupportedWriteLocked()).toBe(false);
    });

    it('stays unlocked for single-account users even with a stale focus', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self']);
        focusOwnerScopeAccount('usr_other');

        expect(isActingUnsupportedWriteLocked()).toBe(false);
    });

    it('follows the backend session mirror', () => {
        signIn('usr_self');
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        expect(isActingUnsupportedWriteLocked()).toBe(true);

        // 会话轮换到聚焦账号：不再需要切身份，锁解除。
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_other',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });

        expect(isActingUnsupportedWriteLocked()).toBe(false);
    });
});
