// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileCloudLookupStore } from '../state/mobileCloudLookupStore';
import { useMobileDlcxStore } from '../state/mobileDlcxStore';
import {
    addMobileCloudLookupTarget,
    cancelMobileCloudSearch,
    clearMobileCloudIsolatedCache,
    continueMobileCloudSearch,
    isMobileCloudAvailable,
    loadMobileCloudCompanions,
    loadMobileCloudHistory,
    loadMobileCloudLookup,
    loadMoreMobileCloudHistory,
    queryMobileCloudRoster,
    removeMobileCloudLookupTarget,
    resetMobileCloudLookup,
    resumeMobileCloudLookupPolling,
    startMobileCloudLookupJob,
    startMobileCloudSearch,
    stopMobileCloudLookupPolling,
    syncMobileCloudAvailability
} from './mobileCloudLookupController';

/**
 * 云端查询控制器：命令口径（卡密门 / 目标落库 / 账号范围 / 宿主不可用）、
 * 搜索与回溯的确认 + 轮询 + 取消 + 续查、历史的游标分页与合并、
 * 同行 / 名册的隔离名单 fail-closed、401 / 403 回写卡密状态。
 */
const mocks = vi.hoisted(() => ({
    external: vi.fn(),
    configList: vi.fn(),
    configSet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appWebExecuteExternal: (...args: unknown[]) => mocks.external(...args),
        appConfigListValues: (...args: unknown[]) => mocks.configList(...args),
        appConfigSetValues: (...args: unknown[]) => mocks.configSet(...args)
    }
}));

const LICENSE_KEY = 'dlcx-key';
const TARGETS_DB_KEY = 'config:vrcx_oversee_cloudlookuptargets';
const LICENSE_DB_KEY = 'config:vrcx_oversee_licensekey';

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

function json(status: number, payload: unknown) {
    return { status, data: JSON.stringify(payload) };
}

function configRows(targets: string[] = []) {
    return [
        { key: LICENSE_DB_KEY, value: LICENSE_KEY },
        { key: TARGETS_DB_KEY, value: JSON.stringify(targets) }
    ];
}

function targetState(userId: string) {
    return useMobileCloudLookupStore.getState().targetsById[userId];
}

/** 按 URL 片段分发云端响应。 */
function routeExternal(
    routes: Array<[match: string, response: () => unknown]>
) {
    mocks.external.mockImplementation(async (input: { url: string }) => {
        for (const [match, response] of routes) {
            if (input.url.includes(match)) {
                return response();
            }
        }
        return json(404, {});
    });
}

describe('mobileCloudLookupController', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mocks.external.mockReset();
        mocks.configList.mockReset().mockResolvedValue(configRows());
        mocks.configSet.mockReset().mockResolvedValue(null);
        window.__TAURI_INTERNALS__ = {};
        resetMobileCloudLookup();
        clearMobileCloudIsolatedCache();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
        useMobileDlcxStore.setState({
            status: 'ready',
            licenseKey: LICENSE_KEY,
            apiBase: 'https://cloud.test',
            licenseStatus: 'ok'
        });
    });

    afterEach(() => {
        stopMobileCloudLookupPolling();
        vi.useRealTimers();
    });

    it('进页面：读卡密 + 目标列表（与桌面同一个配置键）', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));

        await loadMobileCloudLookup();

        const state = useMobileCloudLookupStore.getState();
        expect(state.status).toBe('ready');
        expect(state.ownerUserId).toBe('usr_self');
        expect(state.targets).toEqual(['usr_alice']);
        // 卡密来自第 1 波的同一份设置镜像。
        expect(useMobileDlcxStore.getState().licenseKey).toBe(LICENSE_KEY);
    });

    it('落库的非法 targets 归一为空列表', async () => {
        mocks.configList.mockResolvedValue([
            { key: LICENSE_DB_KEY, value: LICENSE_KEY },
            { key: TARGETS_DB_KEY, value: '{"not":"an array"}' }
        ]);

        await loadMobileCloudLookup();

        expect(useMobileCloudLookupStore.getState().targets).toEqual([]);
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileCloudLookup();
        await addMobileCloudLookupTarget('usr_alice');
        await loadMobileCloudHistory('usr_alice');

        expect(mocks.configList).not.toHaveBeenCalled();
        expect(mocks.configSet).not.toHaveBeenCalled();
        expect(mocks.external).not.toHaveBeenCalled();
        expect(useMobileCloudLookupStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileCloudLookup();

        expect(mocks.configList).not.toHaveBeenCalled();
        expect(useMobileCloudLookupStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('添加 / 移除目标：写配置并回写镜像；重复 / 非法不写', async () => {
        expect(await addMobileCloudLookupTarget('USR_Alice')).toBe('added');
        expect(mocks.configSet).toHaveBeenLastCalledWith([
            { key: TARGETS_DB_KEY, value: '["usr_alice"]' }
        ]);
        expect(useMobileCloudLookupStore.getState().targets).toEqual([
            'usr_alice'
        ]);

        expect(await addMobileCloudLookupTarget('usr_alice')).toBe('duplicate');
        expect(await addMobileCloudLookupTarget('nope')).toBe('invalid');
        expect(mocks.configSet).toHaveBeenCalledTimes(1);

        expect(await removeMobileCloudLookupTarget('usr_alice')).toBe(true);
        expect(mocks.configSet).toHaveBeenLastCalledWith([
            { key: TARGETS_DB_KEY, value: '[]' }
        ]);
        expect(useMobileCloudLookupStore.getState().targets).toEqual([]);
    });

    it('添加目标失败：回滚镜像', async () => {
        mocks.configSet.mockRejectedValue(new Error('boom'));

        expect(await addMobileCloudLookupTarget('usr_alice')).toBe('failed');
        expect(useMobileCloudLookupStore.getState().targets).toEqual([]);
    });

    it('卡密门：无卡密 / 已过期时不发云端请求', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);

        useMobileDlcxStore.setState({
            licenseKey: '',
            licenseStatus: 'invalid'
        });
        expect(isMobileCloudAvailable()).toBe(false);
        await loadMobileCloudHistory('usr_alice');
        await loadMobileCloudCompanions('usr_alice');
        await queryMobileCloudRoster('wrld_a:1');
        expect(mocks.external).not.toHaveBeenCalled();

        useMobileDlcxStore.setState({
            licenseKey: LICENSE_KEY,
            licenseStatus: 'expired'
        });
        expect(isMobileCloudAvailable()).toBe(false);

        // unknown / checking 允许尝试请求（桌面同口径）。
        useMobileDlcxStore.setState({ licenseStatus: 'unknown' });
        expect(isMobileCloudAvailable()).toBe(true);
    });

    it('卡密变得不可用：停轮询并把搜索 / 回溯复位', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        useMobileCloudLookupStore.getState().updateTarget('usr_alice', {
            searchState: 'pending',
            searchId: 's1',
            lookupState: 'running'
        });

        syncMobileCloudAvailability(false);

        expect(targetState('usr_alice').searchState).toBe('idle');
        expect(targetState('usr_alice').searchId).toBe('s1');
        expect(targetState('usr_alice').lookupState).toBe('idle');
    });

    it('历史：首屏 → 游标加载更多 → 重取时与旧页合并去重', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            [
                '/v1/user/usr_alice/history',
                () =>
                    json(200, {
                        user: { display_name: 'Alice' },
                        history: [
                            {
                                at: '2026-01-02T10:00:00Z',
                                location: 'wrld_a:1',
                                world_id: 'wrld_a'
                            },
                            {
                                at: '2026-01-02T09:00:00Z',
                                location: 'wrld_a:1',
                                world_id: 'wrld_a'
                            }
                        ],
                        previous_names: [
                            {
                                display_name: 'alice',
                                first_seen: '2025-01-01T00:00:00Z',
                                last_seen: '2025-06-01T00:00:00Z',
                                observations: 3
                            },
                            {
                                display_name: 'Old Name',
                                first_seen: '2024-01-01T00:00:00Z',
                                last_seen: '2024-06-01T00:00:00Z',
                                observations: 7
                            }
                        ],
                        archive: 'offline',
                        has_more: true,
                        next_cursor: {
                            at: '2026-01-02T09:00:00Z',
                            location: 'wrld_a:1'
                        }
                    })
            ]
        ]);

        await loadMobileCloudHistory('usr_alice');

        const first = targetState('usr_alice').history;
        expect(first.initialized).toBe(true);
        expect(first.entries).toHaveLength(2);
        expect(first.previousNames).toHaveLength(2);
        expect(first.archive).toBe('offline');
        expect(first.hasMore).toBe(true);
        expect(first.nextCursor).toEqual({
            at: '2026-01-02T09:00:00Z',
            location: 'wrld_a:1'
        });
        expect(first.pageCount).toBe(1);
        expect(mocks.external).toHaveBeenLastCalledWith(
            expect.objectContaining({
                url: expect.stringContaining(
                    '/v1/user/usr_alice/history?limit=200&offset=0'
                ),
                headers: { Authorization: `Bearer ${LICENSE_KEY}` }
            })
        );

        // 「加载更多」按游标取下一页。
        await loadMoreMobileCloudHistory('usr_alice');
        expect(mocks.external).toHaveBeenLastCalledWith(
            expect.objectContaining({
                url: expect.stringContaining(
                    'before_at=2026-01-02T09%3A00%3A00Z'
                )
            })
        );
        expect(targetState('usr_alice').history.pageCount).toBe(2);

        // 搜索完成后重取首屏：与已加载的两页合并去重（2 条旧 + 0 条新）。
        await loadMobileCloudHistory('usr_alice');
        expect(targetState('usr_alice').history.entries).toHaveLength(2);
        expect(targetState('usr_alice').history.pageCount).toBe(2);
    });

    it('历史失败：保留已加载记录并标记失败的操作', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            [
                '/v1/user/usr_alice/history',
                () =>
                    json(200, {
                        history: [
                            {
                                at: '2026-01-02T10:00:00Z',
                                location: 'wrld_a:1'
                            }
                        ],
                        has_more: true,
                        next_cursor: {
                            at: '2026-01-02T10:00:00Z',
                            location: 'wrld_a:1'
                        }
                    })
            ]
        ]);
        await loadMobileCloudHistory('usr_alice');

        routeExternal([['/v1/user/usr_alice/history', () => json(500, {})]]);
        await loadMoreMobileCloudHistory('usr_alice');

        const history = targetState('usr_alice').history;
        expect(history.entries).toHaveLength(1);
        expect(history.errorKind).toBe('server');
        expect(history.failedOperation).toBe('more');
        expect(history.loadingMore).toBe(false);
    });

    it('401 / 403：回写卡密状态（设置页看到同一份）', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([['/v1/user/usr_alice/history', () => json(401, {})]]);

        await loadMobileCloudHistory('usr_alice');

        expect(useMobileDlcxStore.getState().licenseStatus).toBe('invalid');
        expect(targetState('usr_alice').history.errorKind).toBe('unauthorized');
    });

    it('同行：隔离名单不可知时 fail-closed（不请求关系列表）', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([['/v1/isolated', () => json(500, {})]]);

        await loadMobileCloudCompanions('usr_alice');

        const companions = targetState('usr_alice').companions;
        expect(companions.isolationBlocked).toBe(true);
        expect(companions.entries).toEqual([]);
        expect(companions.initialized).toBe(true);
        expect(mocks.external).toHaveBeenCalledTimes(1);
    });

    it('同行：过滤隔离用户并按同处次数倒序', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/isolated', () => json(200, { user_ids: ['USR_BLOCKED'] })],
            [
                '/v1/connections/usr_alice',
                () =>
                    json(200, {
                        results: [
                            {
                                other_id: 'usr_low',
                                display_name: 'Low',
                                co_seen_count: 2
                            },
                            {
                                other_id: 'usr_blocked',
                                display_name: 'Blocked',
                                co_seen_count: 99
                            },
                            {
                                other_id: 'usr_high',
                                display_name: 'High',
                                co_seen_count: 20
                            }
                        ]
                    })
            ]
        ]);

        await loadMobileCloudCompanions('usr_alice');

        const companions = targetState('usr_alice').companions;
        expect(companions.isolationBlocked).toBe(false);
        expect(companions.entries.map((row) => row.other_id)).toEqual([
            'usr_high',
            'usr_low'
        ]);
    });

    it('实例名册：location 编码进 URL，隔离用户过滤掉', async () => {
        routeExternal([
            ['/v1/isolated', () => json(200, { user_ids: ['usr_blocked'] })],
            [
                '/v1/instance/',
                () =>
                    json(200, {
                        results: [
                            { user_id: 'usr_a', display_name: '', at: 'x' },
                            { user_id: 'usr_blocked', display_name: 'B' }
                        ]
                    })
            ]
        ]);

        await queryMobileCloudRoster('wrld_a:1');

        expect(mocks.external).toHaveBeenLastCalledWith(
            expect.objectContaining({
                url: expect.stringContaining(
                    '/v1/instance/wrld_a%3A1?limit=200'
                )
            })
        );
        const roster = useMobileCloudLookupStore.getState().roster;
        expect(roster.location).toBe('wrld_a:1');
        expect(roster.entries.map((row) => row.user_id)).toEqual(['usr_a']);
    });

    it('回溯：额度 → 确认 → 创建 → 轮询到 done，历史收到刷新信号', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })],
            ['/v1/search/s1', () => json(200, { status: 'done' })],
            [
                '/v1/user/usr_alice/search',
                () => json(200, { search_id: 's1', status: 'pending' })
            ]
        ]);
        const confirm = vi.fn().mockResolvedValue(true);

        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm
        });

        expect(confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                descriptionParams: { name: 'Alice', count: 5 }
            })
        );
        expect(targetState('usr_alice').searchState).toBe('pending');
        expect(targetState('usr_alice').quotaLoading).toBe(false);

        await vi.advanceTimersByTimeAsync(2000);

        expect(targetState('usr_alice').searchState).toBe('done');
        expect(targetState('usr_alice').refreshToken).toBe(1);
    });

    it('回溯：用户取消确认时不创建搜索', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })]
        ]);

        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm: vi.fn().mockResolvedValue(false)
        });

        expect(mocks.external).toHaveBeenCalledTimes(1);
        expect(targetState('usr_alice').searchState).toBe('idle');
    });

    it('回溯：额度为 0 / 额度读不到时不创建搜索', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 0 })]
        ]);
        const confirm = vi.fn();

        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm
        });

        expect(confirm).not.toHaveBeenCalled();
        expect(targetState('usr_alice').searchErrorKind).toBe('noQuota');

        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: null })]
        ]);
        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm
        });
        expect(targetState('usr_alice').searchErrorKind).toBe(
            'quotaUnavailable'
        );
    });

    it('回溯：创建返回 409 → 忙碌；轮询失败后可用 search_id 续查', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })],
            ['/v1/user/usr_alice/search', () => json(409, { code: 'busy' })]
        ]);

        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm: vi.fn().mockResolvedValue(true)
        });
        expect(targetState('usr_alice').searchErrorKind).toBe('createBusy');

        // 这次创建成功，但轮询连续失败 → pollFailed，且可以续查。
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })],
            ['/v1/search/s2', () => json(500, {})],
            ['/v1/user/usr_alice/search', () => json(200, { search_id: 's2' })]
        ]);
        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm: vi.fn().mockResolvedValue(true)
        });
        await vi.advanceTimersByTimeAsync(2000 * 6);

        expect(targetState('usr_alice').searchErrorKind).toBe('pollFailed');
        expect(targetState('usr_alice').canResume).toBe(true);

        routeExternal([
            ['/v1/search/s2', () => json(200, { status: 'partial' })]
        ]);
        continueMobileCloudSearch('usr_alice');
        await vi.advanceTimersByTimeAsync(0);
        expect(targetState('usr_alice').searchState).toBe('partial');
    });

    it('回溯：隔离玩家 404 → 明确的「已被隔离」文案', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })],
            ['/v1/isolated', () => json(200, { user_ids: ['usr_alice'] })],
            ['/v1/user/usr_alice/search', () => json(404, {})]
        ]);

        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm: vi.fn().mockResolvedValue(true)
        });

        expect(targetState('usr_alice').searchErrorKind).toBe('createIsolated');
    });

    it('回溯：取消只停本地轮询', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })],
            ['/v1/search/s1', () => json(200, { status: 'pending' })],
            ['/v1/user/usr_alice/search', () => json(200, { search_id: 's1' })]
        ]);
        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm: vi.fn().mockResolvedValue(true)
        });

        cancelMobileCloudSearch('usr_alice');
        const callsBefore = mocks.external.mock.calls.length;
        await vi.advanceTimersByTimeAsync(2000 * 3);

        expect(targetState('usr_alice').searchState).toBe('cancelled');
        expect(mocks.external.mock.calls.length).toBe(callsBefore);
    });

    it('全量回溯：确认 → 提交 → 进度轮询到 done', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            [
                '/v1/user/usr_alice/lookup-status',
                () =>
                    json(200, {
                        status: 'running',
                        progress: { scanned: 3, total: 9 }
                    })
            ],
            ['/v1/user/usr_alice/lookup', () => json(200, {})]
        ]);
        const confirm = vi.fn().mockResolvedValue(true);

        await startMobileCloudLookupJob({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm
        });
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(targetState('usr_alice').lookupState).toBe('running');

        await vi.advanceTimersByTimeAsync(3000);
        expect(targetState('usr_alice').lookupProgress).toEqual({
            scanned: 3,
            total: 9
        });

        routeExternal([
            [
                '/v1/user/usr_alice/lookup-status',
                () => json(200, { status: 'done' })
            ],
            ['/v1/user/usr_alice/lookup', () => json(200, {})]
        ]);
        await vi.advanceTimersByTimeAsync(3000);

        expect(targetState('usr_alice').lookupState).toBe('done');
        expect(targetState('usr_alice').refreshToken).toBe(1);
    });

    it('离开页面停轮询、重新进入按镜像续轮询', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 5 })],
            ['/v1/search/s1', () => json(200, { status: 'pending' })],
            ['/v1/user/usr_alice/search', () => json(200, { search_id: 's1' })]
        ]);
        await startMobileCloudSearch({
            userId: 'usr_alice',
            displayName: 'Alice',
            confirm: vi.fn().mockResolvedValue(true)
        });

        stopMobileCloudLookupPolling();
        const callsBefore = mocks.external.mock.calls.length;
        await vi.advanceTimersByTimeAsync(2000 * 3);
        expect(mocks.external.mock.calls.length).toBe(callsBefore);

        routeExternal([['/v1/search/s1', () => json(200, { status: 'done' })]]);
        resumeMobileCloudLookupPolling();
        await vi.advanceTimersByTimeAsync(0);

        expect(targetState('usr_alice').searchState).toBe('done');
    });

    it('换账号：镜像清空，迟到的旧结果作废', async () => {
        useMobileCloudLookupStore.getState().setTargets(['usr_alice']);
        let resolveHistory: (value: unknown) => void = () => undefined;
        mocks.external.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveHistory = resolve;
                })
        );

        const pending = loadMobileCloudHistory('usr_alice');
        resetMobileCloudLookup();
        resolveHistory(
            json(200, {
                history: [{ at: '2026-01-02T10:00:00Z', location: 'wrld_a:1' }]
            })
        );
        await pending;

        const state = useMobileCloudLookupStore.getState();
        expect(state.targets).toEqual([]);
        expect(state.status).toBe('idle');
    });
});
