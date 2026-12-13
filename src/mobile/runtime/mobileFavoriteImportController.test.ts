// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type {
    FavoriteBaselineSnapshot,
    FavoriteImportStatus
} from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFavoriteImportStore } from '../state/mobileFavoriteImportStore';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';
import {
    cancelMobileFavoriteImport,
    closeMobileFavoriteImport,
    countDetectedMobileFavoriteImportIds,
    describeMobileFavoriteImportRow,
    extractMobileFavoriteImportIds,
    handleMobileFavoriteImportStatus,
    importMobileFavoriteImportRows,
    openMobileFavoriteImport,
    processMobileFavoriteImportList,
    resetMobileFavoriteImport,
    setMobileFavoriteImportInput,
    setMobileFavoriteImportLocalGroup,
    setMobileFavoriteImportRemoteGroup
} from './mobileFavoriteImportController';

/**
 * 收藏导入控制器：解析 → 进度 → 取消 / 关闭，以及导入到 VRChat / 本地分组。
 */
const mocks = vi.hoisted(() => ({
    appFavoriteImportStart: vi.fn(),
    appFavoriteImportStatus: vi.fn(),
    appFavoriteImportCancel: vi.fn(),
    appFavoriteImportDismiss: vi.fn(),
    appSocialFavoritesBaselineGet: vi.fn(),
    appFavoriteLocalSnapshot: vi.fn(),
    appAvatarHistoryList: vi.fn(),
    appFavoriteLocalCustomOrder: vi.fn(),
    appFavoriteDetailsHydrate: vi.fn(),
    appAvatarResolveSummaries: vi.fn(),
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
        appAvatarHistoryList: (...args: unknown[]) =>
            mocks.appAvatarHistoryList(...args),
        appFavoriteLocalCustomOrder: (...args: unknown[]) =>
            mocks.appFavoriteLocalCustomOrder(...args),
        appFavoriteDetailsHydrate: (...args: unknown[]) =>
            mocks.appFavoriteDetailsHydrate(...args),
        appAvatarResolveSummaries: (...args: unknown[]) =>
            mocks.appAvatarResolveSummaries(...args),
        appVrchatUsersGetCached: (...args: unknown[]) =>
            mocks.appVrchatUsersGetCached(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args)
    }
}));

const WORLD_ID = 'wrld_12345678-1234-1234-1234-123456789012';
const AVATAR_ID = 'avtr_12345678-1234-1234-1234-123456789012';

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

const BASELINE_SNAPSHOT: FavoriteBaselineSnapshot = {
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
};

describe('mobileFavoriteImportController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appFavoriteImportCancel.mockResolvedValue(status({}));
        mocks.appFavoriteImportDismiss.mockResolvedValue(true);
        mocks.appFavoriteImportStatus.mockResolvedValue(status({}));
        mocks.appFavoriteImportStart.mockResolvedValue(status({}));
        mocks.appSocialFavoritesBaselineGet.mockResolvedValue({
            userId: 'usr_self',
            stale: false,
            count: 0,
            snapshot: BASELINE_SNAPSHOT
        });
        mocks.appFavoriteLocalSnapshot.mockResolvedValue({
            favorites: [],
            groups: []
        });
        // 导入页的目标分组读收藏页镜像里的基线（页面挂载时已经取过一份）。
        useMobileFavoritesStore.getState().reset();
        useMobileFavoritesStore.getState().setSnapshot(BASELINE_SNAPSHOT);
        window.__TAURI_INTERNALS__ = {};
        resetMobileFavoriteImport();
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
        resetMobileFavoriteImport();
    });

    it('从粘贴文本里抽 id（去重、按类别正则）', () => {
        expect(
            extractMobileFavoriteImportIds(
                'world',
                `${WORLD_ID}\n${WORLD_ID}\n${AVATAR_ID}`
            )
        ).toEqual([WORLD_ID]);
        expect(extractMobileFavoriteImportIds('avatar', AVATAR_ID)).toEqual([
            AVATAR_ID
        ]);
        expect(extractMobileFavoriteImportIds('world', '')).toEqual([]);
    });

    it('检测数量不包含已经在表格里的行', () => {
        expect(
            countDetectedMobileFavoriteImportIds(
                'world',
                `${WORLD_ID}\n${WORLD_ID}`,
                [{ id: WORLD_ID }]
            )
        ).toBe(0);
    });

    it('处理列表：解析成功的行落进表格，失败进错误区', async () => {
        openMobileFavoriteImport('world');
        setMobileFavoriteImportInput(WORLD_ID);
        mocks.appFavoriteImportStart.mockResolvedValue(
            status({ total: 1, processed: 0 })
        );

        const pending = processMobileFavoriteImportList();
        await vi.waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalled()
        );
        expect(mocks.appFavoriteImportStart.mock.calls[0][0]).toEqual({
            kind: 'world',
            operation: 'hydrate',
            ids: [WORLD_ID],
            target: null
        });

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
        await pending;

        const store = useMobileFavoriteImportStore.getState();
        expect(store.rows).toHaveLength(1);
        expect(store.rows[0].id).toBe(WORLD_ID);
        expect(store.loading).toBe(false);
        // 终态结果要 dismiss 掉，后端不留尾巴。
        expect(mocks.appFavoriteImportDismiss).toHaveBeenCalledWith('run-1');
    });

    it('处理列表：失败的条目累积到错误区', async () => {
        openMobileFavoriteImport('world');
        setMobileFavoriteImportInput(WORLD_ID);
        mocks.appFavoriteImportStart.mockResolvedValue(status({}));

        const pending = processMobileFavoriteImportList();
        await vi.waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalled()
        );
        handleMobileFavoriteImportStatus(
            status({
                status: 'completed',
                processed: 1,
                failed: 1,
                items: [
                    {
                        id: WORLD_ID,
                        state: 'failed',
                        message: 'not found',
                        entity: null
                    }
                ]
            })
        );
        await pending;

        expect(useMobileFavoriteImportStore.getState().errors).toContain(
            'not found'
        );
        expect(useMobileFavoriteImportStore.getState().rows).toHaveLength(0);
    });

    it('导入到远端分组：带 favoriteType，成功的行移除并对账', async () => {
        openMobileFavoriteImport('world');
        setMobileFavoriteImportRemoteGroup('worlds1');
        useMobileFavoriteImportStore
            .getState()
            .setRows([{ id: WORLD_ID, name: 'World A' }]);
        mocks.appFavoriteImportStart.mockResolvedValue(
            status({ operation: 'import' })
        );

        const pending = importMobileFavoriteImportRows();
        await vi.waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalled()
        );
        expect(mocks.appFavoriteImportStart.mock.calls[0][0]).toEqual({
            kind: 'world',
            operation: 'import',
            ids: [WORLD_ID],
            target: {
                location: 'remote',
                group: 'worlds1',
                favoriteType: 'world'
            }
        });

        handleMobileFavoriteImportStatus(
            status({
                operation: 'import',
                status: 'completed',
                processed: 1,
                succeeded: 1,
                items: [
                    {
                        id: WORLD_ID,
                        state: 'succeeded',
                        message: '',
                        entity: null
                    }
                ]
            })
        );
        await pending;

        expect(useMobileFavoriteImportStore.getState().rows).toHaveLength(0);
        // 导入成功后按同一个账号重拉收藏基线。
        expect(mocks.appSocialFavoritesBaselineGet).toHaveBeenCalled();
    });

    it('导入到本地分组：目标是分组 id', async () => {
        openMobileFavoriteImport('world');
        setMobileFavoriteImportLocalGroup('7');
        useMobileFavoriteImportStore.getState().setRows([{ id: WORLD_ID }]);
        mocks.appFavoriteImportStart.mockResolvedValue(
            status({ operation: 'import' })
        );

        const pending = importMobileFavoriteImportRows();
        await vi.waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalled()
        );
        expect(mocks.appFavoriteImportStart.mock.calls[0][0].target).toEqual({
            location: 'local',
            group: '7',
            favoriteType: null
        });
        handleMobileFavoriteImportStatus(
            status({ operation: 'import', status: 'completed', succeeded: 0 })
        );
        await pending;
    });

    it('取消：让在途结果作废并请求后端取消', async () => {
        openMobileFavoriteImport('world');
        setMobileFavoriteImportInput(WORLD_ID);
        mocks.appFavoriteImportStart.mockResolvedValue(status({}));

        const pending = processMobileFavoriteImportList();
        await vi.waitFor(() =>
            expect(mocks.appFavoriteImportStart).toHaveBeenCalled()
        );

        cancelMobileFavoriteImport();
        expect(mocks.appFavoriteImportCancel).toHaveBeenCalled();
        expect(useMobileFavoriteImportStore.getState().loading).toBe(false);

        // 取消之后才到的结果不能再落进表格。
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
                        entity: { id: WORLD_ID }
                    }
                ]
            })
        );
        await pending;
        expect(useMobileFavoriteImportStore.getState().rows).toHaveLength(0);
    });

    it('关闭：清空镜像并取消在途运行', async () => {
        openMobileFavoriteImport('world');
        setMobileFavoriteImportInput(WORLD_ID);

        closeMobileFavoriteImport();

        expect(mocks.appFavoriteImportCancel).toHaveBeenCalled();
        const store = useMobileFavoriteImportStore.getState();
        expect(store.open).toBe(false);
        expect(store.input).toBe('');
    });

    it('行的展示字段：好友取昵称 / 状态，实体取名字 / 作者', () => {
        expect(
            describeMobileFavoriteImportRow('friend', {
                id: 'usr_a',
                displayName: 'Alpha',
                statusDescription: 'hi'
            })
        ).toEqual({ name: 'Alpha', detail: 'hi', imageUrl: '' });
        expect(
            describeMobileFavoriteImportRow('world', {
                id: WORLD_ID,
                name: 'World A',
                authorName: 'Author',
                thumbnailImageUrl: 'https://img.test/a.png'
            })
        ).toEqual({
            name: 'World A',
            detail: 'Author',
            imageUrl: 'https://img.test/a.png'
        });
    });
});
