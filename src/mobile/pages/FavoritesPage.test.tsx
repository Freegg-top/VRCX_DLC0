// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import type { FavoriteBaselineSnapshot } from '../bindings';
import { resetMobileFavorites } from '../runtime/mobileFavoritesController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';
import { FavoritesPage } from './FavoritesPage';

/**
 * 收藏页：三类切换、分组胶囊、列表渲染、失败保留已加载的行、条目动作 + 二次确认、
 * 宿主不可用。
 */
const mocks = vi.hoisted(() => ({
    appSocialFavoritesBaselineGet: vi.fn(),
    appFavoriteLocalSnapshot: vi.fn(),
    appFavoriteLocalCustomOrder: vi.fn(),
    appFavoriteDetailsHydrate: vi.fn(),
    appAvatarResolveSummaries: vi.fn(),
    appAvatarHistoryList: vi.fn(),
    appAvatarHistoryClear: vi.fn(),
    appVrchatUsersGetCached: vi.fn(),
    appVrchatUserGet: vi.fn(),
    appVrchatFavoriteDelete: vi.fn(),
    appVrchatFavoriteAdd: vi.fn(),
    appLocalFavoriteRemove: vi.fn(),
    appLocalFavoriteAdd: vi.fn(),
    appLocalFavoriteGroupCreate: vi.fn(),
    appLocalFavoriteGroupRename: vi.fn(),
    appLocalFavoriteGroupDelete: vi.fn(),
    appLocalFavoriteGroupReorder: vi.fn(),
    appLocalFavoriteReorder: vi.fn(),
    appVrchatFavoriteGroupSave: vi.fn(),
    appVrchatFavoriteGroupClear: vi.fn(),
    appFavoritesRemoveSelection: vi.fn(),
    appFavoritesTransferSelection: vi.fn(),
    appFavoriteCacheSnapshot: vi.fn(),
    appFavoriteLocalWorldDetailsRefresh: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appSocialFavoritesBaselineGet: (...args: unknown[]) =>
            mocks.appSocialFavoritesBaselineGet(...args),
        appFavoriteLocalSnapshot: (...args: unknown[]) =>
            mocks.appFavoriteLocalSnapshot(...args),
        appFavoriteLocalCustomOrder: (...args: unknown[]) =>
            mocks.appFavoriteLocalCustomOrder(...args),
        appFavoriteDetailsHydrate: (...args: unknown[]) =>
            mocks.appFavoriteDetailsHydrate(...args),
        appAvatarResolveSummaries: (...args: unknown[]) =>
            mocks.appAvatarResolveSummaries(...args),
        appAvatarHistoryList: (...args: unknown[]) =>
            mocks.appAvatarHistoryList(...args),
        appAvatarHistoryClear: (...args: unknown[]) =>
            mocks.appAvatarHistoryClear(...args),
        appVrchatUsersGetCached: (...args: unknown[]) =>
            mocks.appVrchatUsersGetCached(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args),
        appVrchatFavoriteDelete: (...args: unknown[]) =>
            mocks.appVrchatFavoriteDelete(...args),
        appVrchatFavoriteAdd: (...args: unknown[]) =>
            mocks.appVrchatFavoriteAdd(...args),
        appLocalFavoriteRemove: (...args: unknown[]) =>
            mocks.appLocalFavoriteRemove(...args),
        appLocalFavoriteAdd: (...args: unknown[]) =>
            mocks.appLocalFavoriteAdd(...args),
        appLocalFavoriteGroupCreate: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupCreate(...args),
        appLocalFavoriteGroupRename: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupRename(...args),
        appLocalFavoriteGroupDelete: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupDelete(...args),
        appLocalFavoriteGroupReorder: (...args: unknown[]) =>
            mocks.appLocalFavoriteGroupReorder(...args),
        appLocalFavoriteReorder: (...args: unknown[]) =>
            mocks.appLocalFavoriteReorder(...args),
        appVrchatFavoriteGroupSave: (...args: unknown[]) =>
            mocks.appVrchatFavoriteGroupSave(...args),
        appVrchatFavoriteGroupClear: (...args: unknown[]) =>
            mocks.appVrchatFavoriteGroupClear(...args),
        appFavoritesRemoveSelection: (...args: unknown[]) =>
            mocks.appFavoritesRemoveSelection(...args),
        appFavoritesTransferSelection: (...args: unknown[]) =>
            mocks.appFavoritesTransferSelection(...args),
        appFavoriteCacheSnapshot: (...args: unknown[]) =>
            mocks.appFavoriteCacheSnapshot(...args),
        appFavoriteLocalWorldDetailsRefresh: (...args: unknown[]) =>
            mocks.appFavoriteLocalWorldDetailsRefresh(...args)
    }
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function worldSnapshot(): FavoriteBaselineSnapshot {
    return {
        currentUserId: 'usr_self',
        favoriteLimits: {},
        favoritesSortOrder: ['wrld_a'],
        remoteFavoritesById: {
            fav_1: {
                id: 'fav_1',
                type: 'world',
                favoriteId: 'wrld_a',
                tags: ['worlds1'],
                $groupKey: 'world:worlds1'
            }
        },
        favoriteFriendIds: [],
        groupedFavoriteFriendIdsByGroupKey: {},
        favoriteWorldIds: ['wrld_a'],
        groupedFavoriteWorldIdsByGroupKey: {},
        favoriteAvatarIds: [],
        cachedFavoriteGroupsById: {},
        favoriteFriendGroups: [],
        favoriteWorldGroups: [
            {
                assign: true,
                key: 'world:worlds1',
                type: 'world',
                name: 'worlds1',
                displayName: 'Worlds 1',
                capacity: 100,
                count: 1,
                visibility: 'public'
            }
        ],
        favoriteAvatarGroups: [],
        localAvatarFavorites: {},
        localFriendFavorites: {},
        localAvatarFavoriteGroups: [],
        localFriendFavoriteGroups: [],
        localAvatarFavoritesList: [],
        localFriendFavoritesList: [],
        detail: ''
    };
}

function renderPage() {
    return render(
        <MemoryRouter>
            <FavoritesPage />
        </MemoryRouter>
    );
}

describe('FavoritesPage', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue({
            userId: 'usr_self',
            stale: false,
            count: 1,
            snapshot: worldSnapshot()
        });
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [],
            groups: [{ id: 7, kind: 'world', name: '本地', shared: false }]
        });
        mocks.appFavoriteDetailsHydrate.mockResolvedValue({
            detailsById: { wrld_a: { id: 'wrld_a', name: 'World A' } },
            availabilityById: {},
            cachedCount: 1,
            fetchedAt: '2026-12-13T00:00:00.000Z'
        });
        mocks.appVrchatUsersGetCached.mockResolvedValue({});
        mocks.appAvatarHistoryList.mockResolvedValue([]);
        mocks.appVrchatFavoriteDelete.mockResolvedValue({
            status: 200,
            data: ''
        });
        window.__TAURI_INTERNALS__ = {};
        resetMobileFavorites();
        // `reset` 刻意保留页面选中的类别；测试之间回到世界类。
        useMobileFavoritesStore.getState().setKind('world');
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        useMobileAccountScopeStore.getState().setSnapshot({
            multiAccountEnabled: true,
            accounts: [scopeAccount('usr_self', true)],
            order: ['usr_self'],
            identitiesById: {},
            rostersByOwner: {}
        });
        useMobileAccountScopeStore.getState().setFocusedUserId('');
    });

    afterEach(() => {
        cleanup();
    });

    it('加载后渲染分组胶囊与收藏条目', async () => {
        renderPage();

        expect(await screen.findByText('World A')).toBeTruthy();
        expect(screen.getByText('Worlds 1')).toBeTruthy();
        expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled();
        // 世界类顺带拉本地世界收藏。
        expect(mocks.appFavoriteLocalSnapshot).toHaveBeenCalledWith(
            'world',
            null
        );
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        renderPage();

        expect(
            await screen.findByText('favorites.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appSocialFavoritesBaselineGet).not.toHaveBeenCalled();
    });

    it('刷新失败保留已加载的行，并在上方给一行失败提示', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        mocks.appSocialFavoritesBaselineGet.mockRejectedValue(
            new Error('boom')
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.refresh' })
        );

        expect(
            await screen.findByText('favorites.error.load_failed')
        ).toBeTruthy();
        expect(screen.getByText('World A')).toBeTruthy();
    });

    it('条目动作面板 → 移出 → 二次确认后发命令', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.item.actions' })
        );
        fireEvent.click(screen.getByText('favorites.item.remove'));

        // 二次确认面板。
        expect(
            screen.getByText('favorites.confirm.remove_description')
        ).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.action.remove' })
        );

        await waitFor(() =>
            expect(mocks.appVrchatFavoriteDelete).toHaveBeenCalledWith(
                { objectId: 'wrld_a' },
                null
            )
        );
    });

    it('切到好友类会重新取数', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();
        mocks.appSocialFavoritesBaselineGet.mockClear();

        fireEvent.click(
            screen.getByRole('tab', { name: 'favorites.kind.friend' })
        );

        await waitFor(() =>
            expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled()
        );
        expect(useMobileFavoritesStore.getState().kind).toBe('friend');
    });

    it('多选模式：勾选后出现批量条，全选 / 退出', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.selection.enter' })
        );
        fireEvent.click(screen.getByRole('checkbox', { name: 'World A' }));

        expect(screen.getByText('favorites.selection.count')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.selection.exit' })
        );
        expect(useMobileFavoritesStore.getState().selectedKeys).toEqual([]);
    });
});
