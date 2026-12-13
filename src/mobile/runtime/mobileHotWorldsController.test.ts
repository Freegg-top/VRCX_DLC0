// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileHotWorldsStore } from '../state/mobileHotWorldsStore';
import {
    closeMobileHotWorldDetail,
    loadMobileHotWorlds,
    openMobileHotWorldDetail,
    refreshMobileHotWorlds,
    resetMobileHotWorlds,
    setMobileHotWorldsDays,
    showMoreMobileHotWorldDetail,
    showMoreMobileHotWorlds
} from './mobileHotWorldsController';

/**
 * 热门世界控制器：命令口径（单账号不传范围 / 聚焦副号 / 聚合全部账号）、周期切换、
 * 刷新失败保留已加载的行、迟到的结果丢弃、世界名补全、好友详情与分页。
 */
const mocks = vi.hoisted(() => ({
    appHotWorldsGet: vi.fn(),
    appHotWorldFriendDetail: vi.fn(),
    appWorldSummariesGet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appHotWorldsGet: (...args: unknown[]) => mocks.appHotWorldsGet(...args),
        appHotWorldFriendDetail: (...args: unknown[]) =>
            mocks.appHotWorldFriendDetail(...args),
        appWorldSummariesGet: (...args: unknown[]) =>
            mocks.appWorldSummariesGet(...args)
    }
}));

function worldRow(overrides: Record<string, unknown> = {}) {
    return {
        worldId: 'wrld_a',
        worldName: 'World A',
        visitCount: 3,
        uniqueFriends: 2,
        lastVisited: '2026-12-01T10:00:00.000Z',
        trend: 'rising',
        ...overrides
    };
}

function friendRow(overrides: Record<string, unknown> = {}) {
    return {
        ownerUserId: 'usr_self',
        userId: 'usr_alice',
        displayName: 'Alice',
        visitCount: 2,
        lastVisit: '2026-12-01T10:00:00.000Z',
        ...overrides
    };
}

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

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

describe('mobileHotWorldsController', () => {
    beforeEach(() => {
        mocks.appHotWorldsGet.mockReset().mockResolvedValue([worldRow()]);
        mocks.appHotWorldFriendDetail
            .mockReset()
            .mockResolvedValue([friendRow()]);
        mocks.appWorldSummariesGet.mockReset().mockResolvedValue({});
        window.__TAURI_INTERNALS__ = {};
        resetMobileHotWorlds();
        // `reset` 刻意保留用户选的周期（与桌面一致），测试之间显式回到缺省周期。
        useMobileHotWorldsStore.getState().setDays(30);
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        // 默认单账号（只有当前会话账号）。
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('单账号：按当前会话取数，不传 ownerUserIds', async () => {
        await loadMobileHotWorlds();

        expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(30, null);
        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.worlds).toHaveLength(1);
        expect(state.worlds[0].worldName).toBe('World A');
        expect(state.days).toBe(30);
    });

    it('聚焦副号：范围显式指向聚焦账号（与当前会话账号无关）', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        await loadMobileHotWorlds();

        expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(30, ['usr_other']);
    });

    it('聚焦活跃账号自己：与单账号同一条主会话路径，不传范围', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_self'
        );

        await loadMobileHotWorlds();

        expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(30, null);
    });

    it('聚合态：传全部账号（后端跨账号合并），不做整页锁定', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileHotWorlds();

        expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(30, [
            'usr_self',
            'usr_other'
        ]);
        expect(useMobileHotWorldsStore.getState().status).toBe('ready');
    });

    it('未登录：不发命令，停在 idle 并清空榜单', async () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: '' }
        }));
        useMobileHotWorldsStore.getState().setWorlds([
            {
                worldId: 'wrld_old',
                worldName: 'Old',
                worldNameIsId: false,
                visitCount: 1,
                uniqueFriends: 1,
                lastVisited: '',
                trend: 'stable'
            }
        ]);

        await loadMobileHotWorlds();

        expect(mocks.appHotWorldsGet).not.toHaveBeenCalled();
        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('idle');
        expect(state.worlds).toEqual([]);
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileHotWorlds();

        expect(mocks.appHotWorldsGet).not.toHaveBeenCalled();
        expect(useMobileHotWorldsStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('空结果：ready + 空榜单（页面据此显示空态）', async () => {
        mocks.appHotWorldsGet.mockResolvedValue([]);

        await loadMobileHotWorlds();

        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.worlds).toEqual([]);
    });

    it('首次加载失败：error 态 + 一行原始文案，榜单为空', async () => {
        mocks.appHotWorldsGet.mockRejectedValue(new Error('boom'));

        await loadMobileHotWorlds();

        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.worlds).toEqual([]);
    });

    it('刷新失败：保留已加载的行', async () => {
        await loadMobileHotWorlds();

        mocks.appHotWorldsGet.mockRejectedValue(new Error('boom'));
        await refreshMobileHotWorlds();

        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.worlds).toHaveLength(1);
        expect(state.refreshing).toBe(false);
    });

    it('换周期：清空榜单与好友详情、重置分页，按新周期重查', async () => {
        await loadMobileHotWorlds();
        await openMobileHotWorldDetail('wrld_a');
        showMoreMobileHotWorlds();
        expect(useMobileHotWorldsStore.getState().visibleCount).toBe(20);

        mocks.appHotWorldsGet.mockClear();
        setMobileHotWorldsDays(7);

        expect(useMobileHotWorldsStore.getState().days).toBe(7);
        await vi.waitFor(() =>
            expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(7, null)
        );
        const state = useMobileHotWorldsStore.getState();
        expect(state.visibleCount).toBe(10);
        expect(state.selectedWorldId).toBe('');
        expect(state.friendDetail).toEqual([]);
    });

    it('非法周期：忽略，不发命令', async () => {
        await loadMobileHotWorlds();
        mocks.appHotWorldsGet.mockClear();

        setMobileHotWorldsDays(14);

        expect(mocks.appHotWorldsGet).not.toHaveBeenCalled();
        expect(useMobileHotWorldsStore.getState().days).toBe(30);
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appHotWorldsGet
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce([worldRow({ worldId: 'wrld_b' })]);

        const first = loadMobileHotWorlds();
        const second = loadMobileHotWorlds();
        await second;
        resolveFirst([worldRow({ worldId: 'wrld_a' })]);
        await first;

        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.worlds.map((world) => world.worldId)).toEqual(['wrld_b']);
    });

    it('世界名补全：只查名字是 ID 的行，带同一范围，解析回来局部更新', async () => {
        mocks.appHotWorldsGet.mockResolvedValue([
            worldRow({ worldId: 'wrld_a', worldName: 'wrld_a' }),
            worldRow({ worldId: 'wrld_b', worldName: 'World B' })
        ]);
        mocks.appWorldSummariesGet.mockResolvedValue({
            wrld_a: { id: 'wrld_a', name: 'Resolved A' }
        });
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        await loadMobileHotWorlds();

        await vi.waitFor(() =>
            expect(mocks.appWorldSummariesGet).toHaveBeenCalledWith(
                ['wrld_a'],
                ['usr_other']
            )
        );
        await vi.waitFor(() => {
            const worlds = useMobileHotWorldsStore.getState().worlds;
            expect(worlds[0].worldName).toBe('Resolved A');
            expect(worlds[0].worldNameIsId).toBe(false);
        });
        expect(useMobileHotWorldsStore.getState().worlds[1].worldName).toBe(
            'World B'
        );
    });

    it('世界名补全失败：静默，榜单继续显示 ID', async () => {
        mocks.appHotWorldsGet.mockResolvedValue([
            worldRow({ worldId: 'wrld_a', worldName: 'wrld_a' })
        ]);
        mocks.appWorldSummariesGet.mockRejectedValue(new Error('nope'));

        await loadMobileHotWorlds();

        await vi.waitFor(() =>
            expect(mocks.appWorldSummariesGet).toHaveBeenCalled()
        );
        const state = useMobileHotWorldsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.worlds[0].worldName).toBe('wrld_a');
        expect(state.worlds[0].worldNameIsId).toBe(true);
    });

    it('好友详情：按世界 + 周期 + 范围取名单，行归一化', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appHotWorldFriendDetail.mockResolvedValue([
            friendRow({ ownerUserId: 'usr_other' }),
            friendRow({ userId: 'usr_bob', displayName: '' })
        ]);

        await openMobileHotWorldDetail(' wrld_a ');

        expect(mocks.appHotWorldFriendDetail).toHaveBeenCalledWith(
            'wrld_a',
            30,
            ['usr_other']
        );
        const state = useMobileHotWorldsStore.getState();
        expect(state.selectedWorldId).toBe('wrld_a');
        expect(state.detailStatus).toBe('ready');
        expect(state.friendDetail).toHaveLength(2);
        expect(state.friendDetail[1].displayName).toBe('usr_bob');
    });

    it('好友详情失败：面板内报错，名单清空', async () => {
        mocks.appHotWorldFriendDetail.mockRejectedValue(
            new Error('detail boom')
        );

        await openMobileHotWorldDetail('wrld_a');

        const state = useMobileHotWorldsStore.getState();
        expect(state.detailStatus).toBe('error');
        expect(state.detailError).toBe('detail boom');
        expect(state.friendDetail).toEqual([]);
    });

    it('好友详情：迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appHotWorldFriendDetail
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce([friendRow({ userId: 'usr_bob' })]);

        const first = openMobileHotWorldDetail('wrld_a');
        const second = openMobileHotWorldDetail('wrld_b');
        await second;
        resolveFirst([friendRow({ userId: 'usr_alice' })]);
        await first;

        const state = useMobileHotWorldsStore.getState();
        expect(state.selectedWorldId).toBe('wrld_b');
        expect(state.friendDetail.map((row) => row.userId)).toEqual([
            'usr_bob'
        ]);
    });

    it('关闭好友详情：清空选择与名单，进行中的请求作废', async () => {
        await openMobileHotWorldDetail('wrld_a');

        closeMobileHotWorldDetail();

        const state = useMobileHotWorldsStore.getState();
        expect(state.selectedWorldId).toBe('');
        expect(state.friendDetail).toEqual([]);
        expect(state.detailStatus).toBe('idle');
    });

    it('分页：榜单与好友名单各自「加载更多」', async () => {
        await loadMobileHotWorlds();
        await openMobileHotWorldDetail('wrld_a');

        showMoreMobileHotWorlds();
        showMoreMobileHotWorldDetail();

        const state = useMobileHotWorldsStore.getState();
        expect(state.visibleCount).toBe(20);
        expect(state.detailVisibleCount).toBe(40);
    });

    it('reset：清空镜像但保留用户选的周期', async () => {
        setMobileHotWorldsDays(90);
        await vi.waitFor(() =>
            expect(useMobileHotWorldsStore.getState().days).toBe(90)
        );

        resetMobileHotWorlds();

        const state = useMobileHotWorldsStore.getState();
        expect(state.days).toBe(90);
        expect(state.worlds).toEqual([]);
        expect(state.status).toBe('idle');
    });
});
