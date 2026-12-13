// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { FavoriteImportStatus } from '../bindings';
import {
    handleMobileFavoriteImportStatus,
    resetMobileFavoriteImport
} from '../runtime/mobileFavoriteImportController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFavoriteImportStore } from '../state/mobileFavoriteImportStore';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';
import { FavoriteImportPage } from './FavoriteImportPage';

/**
 * 收藏导入页：粘贴 → 处理 → 表格 → 选目标 → 导入；取消与关闭。
 */
const mocks = vi.hoisted(() => ({
    appFavoriteImportStart: vi.fn(),
    appFavoriteImportStatus: vi.fn(),
    appFavoriteImportCancel: vi.fn(),
    appFavoriteImportDismiss: vi.fn(),
    appSocialFavoritesBaselineGet: vi.fn(),
    appFavoriteLocalSnapshot: vi.fn(),
    appFavoriteLocalCustomOrder: vi.fn(),
    appFavoriteDetailsHydrate: vi.fn(),
    appAvatarResolveSummaries: vi.fn(),
    appAvatarHistoryList: vi.fn(),
    appVrchatUsersGetCached: vi.fn(),
    appVrchatUserGet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFavoriteImportStart: (...args: unknown[]) =>
            mocks.appFavoriteImportStart(...args),
        appFavoriteImportStatus: (...args: unknown[]) =>
            mocks.appFavoriteImportStatus(...args),
        appFavoriteImportCancel: (...args: unknown[]) =>
            mocks.appFavoriteImportCancel(...args),
        appFavoriteImportDismiss: (...args: unknown[]) =>
            mocks.appFavoriteImportDismiss(...args),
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
        appVrchatUsersGetCached: (...args: unknown[]) =>
            mocks.appVrchatUsersGetCached(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args)
    }
}));

const WORLD_ID = 'wrld_12345678-1234-1234-1234-123456789012';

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

function status(
    overrides: Partial<FavoriteImportStatus>
): FavoriteImportStatus {
    return {
        runId: 'run-1',
        status: 'running',
        operation: 'hydrate',
        kind: 'world',
        authScopeGeneration: 0,
        actingUserId: null,
        total: 1,
        processed: 0,
        succeeded: 0,
        failed: 0,
        cancelRequested: false,
        items: [],
        startedAt: null,
        finishedAt: null,
        lastError: null,
        ...overrides
    };
}

function renderPage(kind = 'world') {
    return render(
        <MemoryRouter initialEntries={[`/favorites/import?kind=${kind}`]}>
            <FavoriteImportPage />
        </MemoryRouter>
    );
}

describe('FavoriteImportPage', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appFavoriteImportStart.mockResolvedValue(status({}));
        // 默认没有在途的导入运行（否则页面会认领它并停在 loading）。
        mocks.appFavoriteImportStatus.mockResolvedValue(
            status({ status: 'idle', runId: '' })
        );
        mocks.appFavoriteImportCancel.mockResolvedValue(status({}));
        mocks.appFavoriteImportDismiss.mockResolvedValue(true);
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue({
            userId: 'usr_self',
            stale: false,
            count: 0,
            snapshot: {
                currentUserId: 'usr_self',
                favoriteLimits: {},
                favoritesSortOrder: [],
                remoteFavoritesById: {},
                favoriteFriendIds: [],
                groupedFavoriteFriendIdsByGroupKey: {},
                favoriteWorldIds: [],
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
                        count: 0,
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
            }
        });
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [],
            groups: []
        });
        mocks.appFavoriteDetailsHydrate.mockResolvedValue({
            detailsById: {},
            availabilityById: {},
            cachedCount: 0,
            fetchedAt: ''
        });
        window.__TAURI_INTERNALS__ = {};
        resetMobileFavoriteImport();
        useMobileFavoritesStore.getState().reset();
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
        resetMobileFavoriteImport();
    });

    it('进入页面打开导入会话并读取目标分组', async () => {
        renderPage();

        await waitFor(() =>
            expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled()
        );
        const store = useMobileFavoriteImportStore.getState();
        expect(store.open).toBe(true);
        expect(store.type).toBe('world');
        // 目标分组来自收藏基线。
        expect(await screen.findByText('Worlds 1 (0/100)')).toBeTruthy();
    });

    it('处理列表后把解析结果渲染成表格行', async () => {
        renderPage();
        await waitFor(() =>
            expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled()
        );

        fireEvent.change(
            screen.getByLabelText('favorites.import.placeholder'),
            { target: { value: WORLD_ID } }
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.import.process' })
        );

        await waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalled()
        );
        // 等 watcher 挂上（start 返回之后才会注册）。
        await new Promise((resolve) => setTimeout(resolve, 0));
        act(() => {
            handleMobileFavoriteImportStatus(
                status({
                    status: 'completed',
                    processed: 1,
                    succeeded: 1,
                    items: [
                        {
                            id: WORLD_ID,
                            state: 'succeeded',
                            message: '',
                            entity: { id: WORLD_ID, name: 'World A' }
                        }
                    ]
                })
            );
        });

        expect(await screen.findByText('World A')).toBeTruthy();
    });

    it('没选分组时导入按钮禁用；选了分组才能导入', async () => {
        renderPage();
        await waitFor(() =>
            expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled()
        );
        useMobileFavoriteImportStore
            .getState()
            .setRows([{ id: WORLD_ID, name: 'World A' }]);

        const importButton = await screen.findByRole('button', {
            name: 'favorites.import.import'
        });
        expect((importButton as HTMLButtonElement).disabled).toBe(true);

        fireEvent.click(await screen.findByText('Worlds 1 (0/100)'));
        await waitFor(() =>
            expect(
                (
                    screen.getByRole('button', {
                        name: 'favorites.import.import'
                    }) as HTMLButtonElement
                ).disabled
            ).toBe(false)
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'favorites.import.import' })
        );
        await waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'world',
                    operation: 'import',
                    ids: [WORLD_ID]
                }),
                null
            )
        );
    });

    it('kind 非法时跳回收藏页', async () => {
        renderPage('bogus');

        expect(useMobileFavoriteImportStore.getState().open).toBe(false);
        expect(mocks.appFavoriteImportStart).not.toHaveBeenCalled();
    });
});
