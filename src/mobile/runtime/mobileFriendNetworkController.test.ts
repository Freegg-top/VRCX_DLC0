// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import {
    MOBILE_DLCX_DEFAULT_API_BASE,
    MOBILE_DLCX_FEATURE_DEFAULTS,
    useMobileDlcxStore
} from '../state/mobileDlcxStore';
import { useMobileFriendNetworkStore } from '../state/mobileFriendNetworkStore';
import {
    cancelMobileFriendNetworkAnalysis,
    getMobileFriendNetworkResults,
    loadMobileFriendNetworkCloud,
    loadMobileFriendNetworkPool,
    loadMobileFriendNetworkProfile,
    refreshMobileFriendNetwork,
    resetMobileFriendNetwork,
    selectMobileFriendNetworkFriend,
    syncMobileFriendNetworkPool
} from './mobileFriendNetworkController';

/**
 * 好友网络控制器：取数账号口径（单账号不传范围 / 聚焦显式传 / 聚合态不发命令）、
 * 已保存结果的保鲜与读回、逐个反查与落库、403/404 记 unavailable 不落库、
 * 取消、强制重新查询、云端预测的开关 / 隔离名单 fail-closed、行档案。
 */
const mocks = vi.hoisted(() => ({
    appFriendNetworkAnalysisGet: vi.fn(),
    appFriendNetworkAnalysisSave: vi.fn(),
    appUserMutualFriendsListGet: vi.fn(),
    appVrchatUserGet: vi.fn(),
    appWebExecuteExternal: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendNetworkAnalysisGet: (...args: unknown[]) =>
            mocks.appFriendNetworkAnalysisGet(...args),
        appFriendNetworkAnalysisSave: (...args: unknown[]) =>
            mocks.appFriendNetworkAnalysisSave(...args),
        appUserMutualFriendsListGet: (...args: unknown[]) =>
            mocks.appUserMutualFriendsListGet(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args),
        appWebExecuteExternal: (...args: unknown[]) =>
            mocks.appWebExecuteExternal(...args)
    }
}));

vi.mock('@/services/runtime-event-bridge/subscription', () => ({
    subscribeRuntimeEvent: () => Promise.resolve(() => undefined)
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

function persistedRow(
    userId: string,
    overrides: Partial<{
        friendIds: string[];
        lastFetchedAt: string;
        optedOut: boolean;
    }> = {}
) {
    return {
        userId,
        friendIds: ['usr_friend'],
        lastFetchedAt: new Date().toISOString(),
        optedOut: false,
        ...overrides
    };
}

function enableCloud() {
    useMobileDlcxStore.setState({
        status: 'ready',
        licenseKey: 'license-key',
        apiBase: 'https://api.test',
        licenseStatus: 'ok',
        features: { ...MOBILE_DLCX_FEATURE_DEFAULTS, enableTrace: true }
    });
}

describe('mobileFriendNetworkController', () => {
    beforeEach(() => {
        mocks.appFriendNetworkAnalysisGet.mockReset().mockResolvedValue([]);
        mocks.appFriendNetworkAnalysisSave.mockReset().mockResolvedValue(null);
        mocks.appUserMutualFriendsListGet
            .mockReset()
            .mockResolvedValue({ rows: [], persisted: false });
        mocks.appVrchatUserGet.mockReset();
        mocks.appWebExecuteExternal.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileFriendNetwork();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        // 默认单账号（只有当前会话账号）。
        hydrateScope([scopeAccount('usr_self', true)]);
        // 默认云端关闭（没配卡密）：零云端请求。
        useMobileDlcxStore.setState({
            status: 'ready',
            licenseKey: '',
            apiBase: MOBILE_DLCX_DEFAULT_API_BASE,
            licenseStatus: 'unknown',
            features: { ...MOBILE_DLCX_FEATURE_DEFAULTS }
        });
    });

    afterEach(() => {
        // 停掉后台循环（令牌换新，旧循环醒来后直接退出）。
        resetMobileFriendNetwork();
    });

    it('单账号：读已保存结果不传范围，反查走主会话，结果逐条落库', async () => {
        mocks.appUserMutualFriendsListGet.mockResolvedValue({
            rows: [{ id: 'usr_friend' }, { id: ' ' }],
            persisted: false
        });

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(mocks.appFriendNetworkAnalysisGet).toHaveBeenCalledWith(null);
        await vi.waitFor(() =>
            expect(getMobileFriendNetworkResults().get('usr_target')).toEqual({
                state: 'some',
                friendIds: new Set(['usr_friend'])
            })
        );
        expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledWith(
            { userId: 'usr_target' },
            null
        );
        await vi.waitFor(() =>
            expect(mocks.appFriendNetworkAnalysisSave).toHaveBeenCalledWith(
                {
                    userId: 'usr_target',
                    friendIds: ['usr_friend'],
                    optedOut: false
                },
                null
            )
        );
        expect(useMobileFriendNetworkStore.getState().loaded).toBe(true);
        expect(useMobileFriendNetworkStore.getState().analysis.total).toBe(1);
    });

    it('聚焦副号：读 / 写 / 反查都锁定聚焦账号', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(mocks.appFriendNetworkAnalysisGet).toHaveBeenCalledWith([
            'usr_other'
        ]);
        await vi.waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledWith(
                { userId: 'usr_target' },
                'usr_other'
            )
        );
        await vi.waitFor(() =>
            expect(mocks.appFriendNetworkAnalysisSave).toHaveBeenCalledWith(
                expect.objectContaining({ userId: 'usr_target' }),
                'usr_other'
            )
        );
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(mocks.appFriendNetworkAnalysisGet).not.toHaveBeenCalled();
        expect(mocks.appUserMutualFriendsListGet).not.toHaveBeenCalled();
        expect(useMobileFriendNetworkStore.getState().status).toBe('idle');
        expect(useMobileFriendNetworkStore.getState().loaded).toBe(false);
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(mocks.appFriendNetworkAnalysisGet).not.toHaveBeenCalled();
        expect(useMobileFriendNetworkStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('保鲜期内的已保存结果直接用，不重复反查', async () => {
        mocks.appFriendNetworkAnalysisGet.mockResolvedValue([
            persistedRow('usr_target', { friendIds: ['usr_friend'] })
        ]);

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(getMobileFriendNetworkResults().get('usr_target')).toEqual({
            state: 'some',
            friendIds: new Set(['usr_friend'])
        });
        expect(mocks.appUserMutualFriendsListGet).not.toHaveBeenCalled();
    });

    it('过期的已保存结果重新反查', async () => {
        mocks.appFriendNetworkAnalysisGet.mockResolvedValue([
            persistedRow('usr_target', {
                lastFetchedAt: new Date(
                    Date.now() - 30 * 24 * 3600 * 1000
                ).toISOString()
            })
        ]);

        await loadMobileFriendNetworkPool(['usr_target']);

        await vi.waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledWith(
                { userId: 'usr_target' },
                null
            )
        );
    });

    it('旧版 optedOut 行按 unavailable 读回，且保鲜期内不重复反查', async () => {
        mocks.appFriendNetworkAnalysisGet.mockResolvedValue([
            persistedRow('usr_target', { optedOut: true, friendIds: [] })
        ]);

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(getMobileFriendNetworkResults().get('usr_target')).toEqual({
            state: 'unavailable',
            friendIds: new Set()
        });
        expect(mocks.appUserMutualFriendsListGet).not.toHaveBeenCalled();
    });

    it('官方 403/404：记 unavailable 且不落库', async () => {
        mocks.appUserMutualFriendsListGet.mockRejectedValue(
            new Error(
                'VRChat mutual friends request is unavailable (403 or 404).'
            )
        );

        await loadMobileFriendNetworkPool(['usr_target']);

        await vi.waitFor(() =>
            expect(
                getMobileFriendNetworkResults().get('usr_target')?.state
            ).toBe('unavailable')
        );
        expect(mocks.appFriendNetworkAnalysisSave).not.toHaveBeenCalled();
    });

    it('瞬态失败：保持未分析状态（后续可重试），进度照走', async () => {
        mocks.appUserMutualFriendsListGet.mockRejectedValue(
            new Error('network down')
        );

        await loadMobileFriendNetworkPool(['usr_target']);

        await vi.waitFor(() =>
            expect(useMobileFriendNetworkStore.getState().analysis.done).toBe(1)
        );
        expect(getMobileFriendNetworkResults().has('usr_target')).toBe(false);
    });

    it('读取已保存结果失败：给一行失败提示，仍然继续反查', async () => {
        mocks.appFriendNetworkAnalysisGet.mockRejectedValue(new Error('boom'));

        await loadMobileFriendNetworkPool(['usr_target']);

        expect(useMobileFriendNetworkStore.getState().loadError).toBe('boom');
        expect(useMobileFriendNetworkStore.getState().loaded).toBe(true);
        await vi.waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalled()
        );
    });

    it('落库失败：降级为仅本次会话，不再重试写入', async () => {
        mocks.appFriendNetworkAnalysisSave.mockRejectedValue(new Error('nope'));

        await loadMobileFriendNetworkPool(['usr_a', 'usr_b']);

        await vi.waitFor(() =>
            expect(
                useMobileFriendNetworkStore.getState().persistenceUnavailable
            ).toBe(true)
        );
        await vi.waitFor(
            () =>
                expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledTimes(
                    2
                ),
            { timeout: 3000 }
        );
        expect(mocks.appFriendNetworkAnalysisSave).toHaveBeenCalledTimes(1);
    });

    it('取消：停掉队列与循环，保留已经查到的结果', async () => {
        let resolveSecond: (value: {
            rows: unknown[];
            persisted: boolean;
        }) => void = () => undefined;
        mocks.appUserMutualFriendsListGet
            .mockResolvedValueOnce({
                rows: [{ id: 'usr_friend' }],
                persisted: false
            })
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );

        await loadMobileFriendNetworkPool(['usr_a', 'usr_b']);
        await vi.waitFor(
            () =>
                expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledTimes(
                    2
                ),
            { timeout: 3000 }
        );

        cancelMobileFriendNetworkAnalysis();

        expect(useMobileFriendNetworkStore.getState().analysis.running).toBe(
            false
        );
        resolveSecond({ rows: [{ id: 'usr_friend' }], persisted: false });
        await Promise.resolve();
        await Promise.resolve();

        expect(getMobileFriendNetworkResults().has('usr_a')).toBe(true);
        expect(getMobileFriendNetworkResults().has('usr_b')).toBe(false);
    });

    it('强制重新查询：已分析过的目标重查（绕过保鲜集）', async () => {
        await loadMobileFriendNetworkPool(['usr_target']);
        await vi.waitFor(
            () =>
                expect(
                    useMobileFriendNetworkStore.getState().analysis.running
                ).toBe(false),
            { timeout: 3000 }
        );
        mocks.appUserMutualFriendsListGet.mockClear();

        await refreshMobileFriendNetwork(['usr_target']);

        await vi.waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledWith(
                { userId: 'usr_target' },
                null
            )
        );
    });

    it('名册漂移补池：只入队新出现的目标', async () => {
        await loadMobileFriendNetworkPool(['usr_a']);
        await vi.waitFor(
            () =>
                expect(
                    useMobileFriendNetworkStore.getState().analysis.running
                ).toBe(false),
            { timeout: 3000 }
        );
        mocks.appUserMutualFriendsListGet.mockClear();

        syncMobileFriendNetworkPool(['usr_a', 'usr_b']);

        await vi.waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledTimes(1)
        );
        expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledWith(
            { userId: 'usr_b' },
            null
        );
    });

    it('云端预测：开关 + 卡密放行才请求，隔离玩家被剔除', async () => {
        enableCloud();
        mocks.appWebExecuteExternal.mockImplementation(
            async (input: { url: string }) => {
                if (input.url.includes('/v1/isolated')) {
                    return {
                        status: 200,
                        data: JSON.stringify({ user_ids: ['usr_isolated'] }),
                        raw: null
                    };
                }
                return {
                    status: 200,
                    data: JSON.stringify({
                        results: [
                            {
                                other_id: 'usr_x',
                                display_name: 'X',
                                avatar_url: '',
                                co_seen_count: 3,
                                last_seen: '2026-12-01T00:00:00.000Z'
                            },
                            {
                                other_id: 'usr_isolated',
                                display_name: 'Isolated',
                                avatar_url: '',
                                co_seen_count: 9,
                                last_seen: ''
                            }
                        ]
                    }),
                    raw: null
                };
            }
        );
        await loadMobileFriendNetworkPool([]);

        await loadMobileFriendNetworkCloud('usr_friend');

        const cloud = useMobileFriendNetworkStore.getState().cloud;
        expect(cloud.status).toBe('ready');
        expect(cloud.friendId).toBe('usr_friend');
        expect(cloud.rows.map((row) => row.id)).toEqual(['usr_x']);
        expect(cloud.isolatedIds?.has('usr_isolated')).toBe(true);
    });

    it('云端预测：开关关闭时零请求', async () => {
        useMobileDlcxStore.setState({
            status: 'ready',
            licenseKey: 'license-key',
            licenseStatus: 'ok',
            features: { ...MOBILE_DLCX_FEATURE_DEFAULTS, enableTrace: false }
        });
        await loadMobileFriendNetworkPool([]);

        await loadMobileFriendNetworkCloud('usr_friend');

        expect(mocks.appWebExecuteExternal).not.toHaveBeenCalled();
        expect(useMobileFriendNetworkStore.getState().cloud.status).toBe(
            'idle'
        );
    });

    it('云端预测：隔离名单不可知 → fail-closed，不给任何云端行', async () => {
        enableCloud();
        mocks.appWebExecuteExternal.mockResolvedValue({
            status: 500,
            data: '',
            raw: null
        });
        await loadMobileFriendNetworkPool([]);

        await loadMobileFriendNetworkCloud('usr_friend');

        const cloud = useMobileFriendNetworkStore.getState().cloud;
        expect(cloud.status).toBe('unavailable');
        expect(cloud.rows).toEqual([]);
        expect(cloud.isolatedIds).toBeNull();
    });

    it('云端预测：池子还没查询时不发请求', async () => {
        enableCloud();

        await loadMobileFriendNetworkCloud('usr_friend');

        expect(mocks.appWebExecuteExternal).not.toHaveBeenCalled();
        expect(useMobileFriendNetworkStore.getState().cloud.status).toBe(
            'idle'
        );
    });

    it('选中好友会触发云端预测；取消选择会清空', async () => {
        enableCloud();
        mocks.appWebExecuteExternal.mockResolvedValue({
            status: 200,
            data: JSON.stringify({ results: [], user_ids: [] }),
            raw: null
        });
        await loadMobileFriendNetworkPool([]);

        selectMobileFriendNetworkFriend('usr_friend');
        await vi.waitFor(() =>
            expect(useMobileFriendNetworkStore.getState().cloud.status).toBe(
                'ready'
            )
        );

        selectMobileFriendNetworkFriend('');
        expect(useMobileFriendNetworkStore.getState().selectedFriendId).toBe(
            ''
        );
        expect(useMobileFriendNetworkStore.getState().cloud.status).toBe(
            'idle'
        );
    });

    it('行档案：按取数账号身份取一次，失败静默', async () => {
        mocks.appVrchatUserGet.mockResolvedValue({
            status: 200,
            data: JSON.stringify({
                id: 'usr_x',
                displayName: 'X',
                iconUrl: 'https://img.test/x.png'
            }),
            raw: null
        });

        await loadMobileFriendNetworkProfile('usr_x');

        expect(mocks.appVrchatUserGet).toHaveBeenCalledWith({
            userId: 'usr_x',
            force: false,
            dialog: true,
            isFriend: false
        });
        expect(
            useMobileFriendNetworkStore.getState().profilesById.usr_x
        ).toMatchObject({
            displayName: 'X',
            iconUrl: 'https://img.test/x.png'
        });

        mocks.appVrchatUserGet.mockClear();
        await loadMobileFriendNetworkProfile('usr_x');
        expect(mocks.appVrchatUserGet).not.toHaveBeenCalled();

        mocks.appVrchatUserGet.mockRejectedValue(new Error('nope'));
        await loadMobileFriendNetworkProfile('usr_y');
        expect(
            useMobileFriendNetworkStore.getState().profilesById.usr_y
        ).toBeUndefined();
    });
});
