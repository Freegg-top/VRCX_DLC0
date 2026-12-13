// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldProfileRecord } from '@/domain/entities/world';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileWorldDetailStore } from '../state/mobileWorldDetailStore';
import {
    loadMobileActiveInstances,
    loadMobileWorldDetail,
    loadMobileWorldMemo,
    refreshMobileWorldDetail,
    requestMobileWorldInstanceDetails,
    resetMobileWorldDetail,
    saveMobileWorldMemo,
    setMobileWorldInstanceSource,
    showMoreMobileWorldInstances
} from './mobileWorldDetailController';

/**
 * 世界详情控制器：取数口径（首屏 `dialog: true` / 刷新 `force: true`）、失败保留已加载的世界、
 * 「找不到世界」识别、备注读写、活跃实例的身份传法、房间详情补全（不重复发）、
 * 宿主不可用与聚合态不发命令、迟到的结果丢弃。
 */
const mocks = vi.hoisted(() => ({
    getWorldProfile: vi.fn(),
    getInstance: vi.fn(),
    appMemoGetWorld: vi.fn(),
    appMemoSaveWorld: vi.fn(),
    appVrchatInstancesActiveGet: vi.fn()
}));

vi.mock('@/repositories/worldProfileRepository', () => ({
    default: {
        normalize: (value: unknown) => value,
        getWorldProfile: (...args: unknown[]) => mocks.getWorldProfile(...args)
    }
}));

vi.mock('@/repositories/vrchatInstanceRepository', () => ({
    default: {
        getInstance: (...args: unknown[]) => mocks.getInstance(...args)
    }
}));

vi.mock('../bindings', () => ({
    commands: {
        appMemoGetWorld: (...args: unknown[]) => mocks.appMemoGetWorld(...args),
        appMemoSaveWorld: (...args: unknown[]) =>
            mocks.appMemoSaveWorld(...args),
        appVrchatInstancesActiveGet: (...args: unknown[]) =>
            mocks.appVrchatInstancesActiveGet(...args)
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

function world(
    overrides: Partial<WorldProfileRecord> = {}
): WorldProfileRecord {
    return {
        id: 'wrld_a',
        name: 'World A',
        description: '',
        authorId: 'usr_author',
        authorName: 'Author',
        capacity: 32,
        createdAt: '',
        updatedAt: '',
        favorites: 0,
        heat: 0,
        imageUrl: '',
        isLabs: false,
        occupants: 0,
        platforms: [],
        popularity: 0,
        publicationDate: null,
        recommendedCapacity: 16,
        releaseStatus: 'public',
        tags: [],
        thumbnailImageUrl: '',
        visits: 0,
        ...overrides
    };
}

describe('mobileWorldDetailController', () => {
    beforeEach(() => {
        mocks.getWorldProfile.mockReset();
        mocks.getInstance.mockReset();
        mocks.appMemoGetWorld.mockReset().mockResolvedValue(null);
        mocks.appMemoSaveWorld.mockReset();
        mocks.appVrchatInstancesActiveGet.mockReset().mockResolvedValue([]);
        window.__TAURI_INTERNALS__ = {};
        resetMobileWorldDetail();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('首屏：整页重置后按 dialog 口径取世界资料，并顺带读备注', async () => {
        mocks.getWorldProfile.mockResolvedValue(world());

        await loadMobileWorldDetail('wrld_a');

        expect(mocks.getWorldProfile).toHaveBeenCalledWith({
            worldId: 'wrld_a',
            force: false,
            dialog: true
        });
        const state = useMobileWorldDetailStore.getState();
        expect(state.status).toBe('ready');
        expect(state.world?.id).toBe('wrld_a');
        await vi.waitFor(() =>
            expect(mocks.appMemoGetWorld).toHaveBeenCalledWith('wrld_a')
        );
    });

    it('没有世界 id：不发命令，停在 idle', async () => {
        await loadMobileWorldDetail('   ');

        expect(mocks.getWorldProfile).not.toHaveBeenCalled();
        expect(useMobileWorldDetailStore.getState().status).toBe('idle');
    });

    it('刷新：force 取一次；失败保留已加载的世界', async () => {
        mocks.getWorldProfile.mockResolvedValue(world());
        await loadMobileWorldDetail('wrld_a');

        mocks.getWorldProfile.mockResolvedValue(world({ name: 'World A v2' }));
        await refreshMobileWorldDetail();

        expect(mocks.getWorldProfile).toHaveBeenLastCalledWith({
            worldId: 'wrld_a',
            force: true,
            dialog: false
        });
        expect(useMobileWorldDetailStore.getState().world?.name).toBe(
            'World A v2'
        );
        expect(useMobileWorldDetailStore.getState().action.successKey).toBe(
            'worlddetail.refreshed'
        );

        mocks.getWorldProfile.mockRejectedValue(new Error('boom'));
        await refreshMobileWorldDetail();

        const state = useMobileWorldDetailStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        // 刷新失败不清空世界。
        expect(state.world?.name).toBe('World A v2');
        expect(state.refreshing).toBe(false);
    });

    it('世界不存在：落成 notFound 标记', async () => {
        mocks.getWorldProfile.mockRejectedValue(
            new Error('World wrld_a not found.')
        );

        await loadMobileWorldDetail('wrld_a');

        const state = useMobileWorldDetailStore.getState();
        expect(state.status).toBe('error');
        expect(state.notFound).toBe(true);
        expect(state.world).toBeNull();
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileWorldDetail('wrld_a');

        expect(mocks.getWorldProfile).not.toHaveBeenCalled();
        expect(useMobileWorldDetailStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('聚合态：不发任何命令（整页锁定，绝不回退到当前会话账号）', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileWorldDetail('wrld_a');
        await loadMobileActiveInstances();

        expect(mocks.getWorldProfile).not.toHaveBeenCalled();
        expect(mocks.appVrchatInstancesActiveGet).not.toHaveBeenCalled();
        expect(useMobileWorldDetailStore.getState().status).toBe('idle');
    });

    it('备注：读取 / 保存 / 清空 / 失败不谎报成功', async () => {
        mocks.getWorldProfile.mockResolvedValue(world());
        mocks.appMemoGetWorld.mockResolvedValue({
            worldId: 'wrld_a',
            editedAt: '2026-12-01T00:00:00.000Z',
            memo: 'note'
        });
        await loadMobileWorldDetail('wrld_a');
        await vi.waitFor(() =>
            expect(useMobileWorldDetailStore.getState().memo).toBe('note')
        );

        mocks.appMemoSaveWorld.mockResolvedValue({
            entityId: 'wrld_a',
            editedAt: '2026-12-02T00:00:00.000Z',
            memo: 'next'
        });
        await saveMobileWorldMemo('next');

        expect(mocks.appMemoSaveWorld).toHaveBeenCalledWith('wrld_a', 'next');
        expect(useMobileWorldDetailStore.getState().memo).toBe('next');
        expect(useMobileWorldDetailStore.getState().action.successKey).toBe(
            'worlddetail.memo_saved'
        );

        mocks.appMemoSaveWorld.mockResolvedValue({
            entityId: 'wrld_a',
            editedAt: '2026-12-02T00:00:00.000Z',
            memo: ''
        });
        await saveMobileWorldMemo('');
        expect(useMobileWorldDetailStore.getState().action.successKey).toBe(
            'worlddetail.memo_cleared'
        );

        mocks.appMemoSaveWorld.mockRejectedValue(new Error('nope'));
        await saveMobileWorldMemo('boom');
        const state = useMobileWorldDetailStore.getState();
        expect(state.action.errorKey).toBe('worlddetail.memo_save_failed');
        expect(state.action.error).toBe('nope');
        expect(state.memo).toBe('');
    });

    it('备注读取失败：备注区降级为空，不影响世界资料', async () => {
        mocks.getWorldProfile.mockResolvedValue(world());
        mocks.appMemoGetWorld.mockRejectedValue(new Error('memo down'));

        await loadMobileWorldDetail('wrld_a');
        await loadMobileWorldMemo('wrld_a');

        const state = useMobileWorldDetailStore.getState();
        expect(state.status).toBe('ready');
        expect(state.memoStatus).toBe('error');
        expect(state.memo).toBe('');
    });

    it('活跃房间：单账号走主会话（null），聚焦副号带该账号身份', async () => {
        mocks.appVrchatInstancesActiveGet.mockResolvedValue([
            { location: 'wrld_a:1~region(us)', userCount: 2 }
        ]);

        await loadMobileActiveInstances();
        expect(mocks.appVrchatInstancesActiveGet).toHaveBeenCalledWith(null);
        expect(
            useMobileWorldDetailStore.getState().activeInstanceRows
        ).toHaveLength(1);

        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        await loadMobileActiveInstances();
        expect(mocks.appVrchatInstancesActiveGet).toHaveBeenLastCalledWith(
            'usr_other'
        );
    });

    it('活跃房间失败：保留已加载的行', async () => {
        mocks.appVrchatInstancesActiveGet.mockResolvedValue([
            { location: 'wrld_a:1~region(us)' }
        ]);
        await loadMobileActiveInstances();

        mocks.appVrchatInstancesActiveGet.mockRejectedValue(new Error('boom'));
        await loadMobileActiveInstances();

        const state = useMobileWorldDetailStore.getState();
        expect(state.instancesStatus).toBe('error');
        expect(state.instancesError).toBe('boom');
        expect(state.activeInstanceRows).toHaveLength(1);
    });

    it('切到「活跃房间」来源才按需加载', async () => {
        setMobileWorldInstanceSource('active');
        await vi.waitFor(() =>
            expect(mocks.appVrchatInstancesActiveGet).toHaveBeenCalled()
        );

        mocks.appVrchatInstancesActiveGet.mockClear();
        setMobileWorldInstanceSource('active');
        expect(mocks.appVrchatInstancesActiveGet).not.toHaveBeenCalled();
    });

    it('房间详情补全：补过的位置不重复发，单个失败静默跳过', async () => {
        mocks.getInstance.mockImplementation(
            async ({ instanceId }: { instanceId: string }) => {
                if (instanceId.startsWith('2')) {
                    throw new Error('nope');
                }
                return { json: { n_users: 5, capacity: 20 } };
            }
        );
        const targets = [
            {
                location: 'wrld_a:1~region(us)',
                worldId: 'wrld_a',
                instanceId: '1~region(us)'
            },
            {
                location: 'wrld_a:2~region(us)',
                worldId: 'wrld_a',
                instanceId: '2~region(us)'
            }
        ];

        requestMobileWorldInstanceDetails(targets);
        await vi.waitFor(() =>
            expect(
                Object.keys(
                    useMobileWorldDetailStore.getState()
                        .instanceDetailsByLocation
                )
            ).toEqual(['wrld_a:1~region(us)'])
        );
        expect(mocks.getInstance).toHaveBeenCalledTimes(2);

        // 已补过的不重发；失败的会在下一轮再试一次（桌面同口径）。
        mocks.getInstance.mockClear();
        requestMobileWorldInstanceDetails(targets);
        await Promise.resolve();
        expect(mocks.getInstance).toHaveBeenCalledTimes(1);
        expect(mocks.getInstance).toHaveBeenCalledWith({
            worldId: 'wrld_a',
            instanceId: '2~region(us)'
        });
    });

    it('「加载更多」：多渲染一页', () => {
        showMoreMobileWorldInstances();
        expect(useMobileWorldDetailStore.getState().instancesVisibleCount).toBe(
            40
        );
    });

    it('换世界：上一个世界的资料 / 房间 / 备注全部作废，迟到的结果被丢弃', async () => {
        let resolveFirst: (value: WorldProfileRecord) => void = () => undefined;
        mocks.getWorldProfile
            .mockImplementationOnce(
                () =>
                    new Promise<WorldProfileRecord>((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(world({ id: 'wrld_b', name: 'World B' }));

        const first = loadMobileWorldDetail('wrld_a');
        const second = loadMobileWorldDetail('wrld_b');
        await second;
        resolveFirst(world());
        await first;

        const state = useMobileWorldDetailStore.getState();
        expect(state.worldId).toBe('wrld_b');
        expect(state.world?.name).toBe('World B');
    });
});
