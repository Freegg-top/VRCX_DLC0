// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    clearMobileCloudIsolatedCache,
    resetMobileCloudLookup,
    stopMobileCloudLookupPolling
} from '../runtime/mobileCloudLookupController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileDlcxStore } from '../state/mobileDlcxStore';
import { CloudLookupPage } from './CloudLookupPage';

/**
 * 云端查询页：卡密门（无卡密 / 过期）、目标输入与列表、四个数据区块的展开与取数、
 * 二次确认（移除 / 回溯 / 全量回溯）、客户端分页、宿主不可用、聚合态不发命令。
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
const LICENSE_DB_KEY = 'config:vrcx_oversee_licensekey';
const TARGETS_DB_KEY = 'config:vrcx_oversee_cloudlookuptargets';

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

function configRows(targets: string[] = [], withLicense = true) {
    return [
        ...(withLicense ? [{ key: LICENSE_DB_KEY, value: LICENSE_KEY }] : []),
        { key: TARGETS_DB_KEY, value: JSON.stringify(targets) }
    ];
}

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

function LocationProbe() {
    const location = useLocation();
    return <div data-testid="navigated">{location.pathname}</div>;
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/cloud-lookup']}>
            <Routes>
                <Route path="/cloud-lookup" element={<CloudLookupPage />} />
                <Route path="/friend/:userId" element={<LocationProbe />} />
                <Route path="/worlds/:worldId" element={<LocationProbe />} />
                <Route path="/settings" element={<LocationProbe />} />
            </Routes>
        </MemoryRouter>
    );
}

describe('CloudLookupPage', () => {
    beforeEach(() => {
        mocks.external.mockReset();
        mocks.configList.mockReset().mockResolvedValue(configRows());
        mocks.configSet.mockReset().mockResolvedValue(null);
        window.__TAURI_INTERNALS__ = {};
        resetMobileCloudLookup();
        clearMobileCloudIsolatedCache();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
            }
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
        cleanup();
        stopMobileCloudLookupPolling();
    });

    it('没有卡密：显示卡密引导卡，不发任何云端请求', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice'], false));

        renderPage();

        expect(await screen.findByTestId('cloud-lookup-license')).toBeTruthy();
        expect(
            screen.getByText('cloudlookup.license_status_missing')
        ).toBeTruthy();
        // 目标输入区仍然可用（桌面同口径：加目标不依赖卡密）。
        expect(screen.getByTestId('cloud-lookup-player-input')).toBeTruthy();
        expect(mocks.external).not.toHaveBeenCalled();
    });

    it('卡密已过期：给出过期说明 + 重新检测入口', async () => {
        mocks.configList.mockResolvedValue(configRows([], true));
        useMobileDlcxStore.setState({ licenseStatus: 'expired' });

        renderPage();

        expect(await screen.findByTestId('cloud-lookup-license')).toBeTruthy();
        expect(screen.getByText('cloudlookup.probe_expired')).toBeTruthy();
        expect(screen.getByTestId('cloud-lookup-probe')).toBeTruthy();
    });

    it('卡密有效但没有目标：空态', async () => {
        renderPage();

        expect(
            await screen.findByTestId('cloud-lookup-targets-empty')
        ).toBeTruthy();
        expect(screen.queryByTestId('cloud-lookup-license')).toBeNull();
        expect(mocks.external).not.toHaveBeenCalled();
    });

    it('按 user id 添加目标：落库并渲染卡片与三个数据区块', async () => {
        renderPage();
        await screen.findByTestId('cloud-lookup-targets-empty');

        fireEvent.change(screen.getByTestId('cloud-lookup-player-input'), {
            target: { value: 'usr_target1' }
        });
        fireEvent.click(screen.getByTestId('cloud-lookup-add-target'));

        expect(
            await screen.findByTestId('cloud-lookup-target-usr_target1')
        ).toBeTruthy();
        expect(mocks.configSet).toHaveBeenCalledWith([
            { key: TARGETS_DB_KEY, value: '["usr_target1"]' }
        ]);
        expect(screen.getByText('cloudlookup.added')).toBeTruthy();

        const card = screen.getByTestId('cloud-lookup-target-usr_target1');
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-history-section-usr_target1"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-lookup-section-usr_target1"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-companions-section-usr_target1"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-backfill-usr_target1"]'
            )
        ).not.toBeNull();
        // 实例名册整页只有一块（不在卡片里重复）。
        expect(
            screen.getAllByTestId('cloud-lookup-roster-section')
        ).toHaveLength(1);
        // 添加目标绝不创建云端搜索。
        expect(mocks.external).not.toHaveBeenCalled();
    });

    it('输入无法解析的名称：提示改用 ID / 资料链接，不写配置', async () => {
        renderPage();
        await screen.findByTestId('cloud-lookup-targets-empty');

        fireEvent.change(screen.getByTestId('cloud-lookup-player-input'), {
            target: { value: 'Nobody' }
        });
        fireEvent.click(screen.getByTestId('cloud-lookup-add-target'));

        expect(
            await screen.findByText('cloudlookup.input_not_found')
        ).toBeTruthy();
        expect(mocks.configSet).not.toHaveBeenCalled();
    });

    it('已有目标：点名字进资料页', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');

        fireEvent.click(
            screen.getByTestId('cloud-lookup-target-name-usr_alice')
        );

        expect((await screen.findByTestId('navigated')).textContent).toBe(
            '/friend/usr_alice'
        );
    });

    it('移除目标：先二次确认，确认后才落库', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');

        fireEvent.click(screen.getByTestId('cloud-lookup-remove-usr_alice'));

        expect(
            await screen.findByText('cloudlookup.remove_confirm_description')
        ).toBeTruthy();
        expect(mocks.configSet).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('cloud-lookup-confirm'));

        await waitFor(() =>
            expect(mocks.configSet).toHaveBeenCalledWith([
                { key: TARGETS_DB_KEY, value: '[]' }
            ])
        );
        expect(await screen.findByText('cloudlookup.removed')).toBeTruthy();
        expect(
            screen.queryByTestId('cloud-lookup-target-usr_alice')
        ).toBeNull();
    });

    it('移除确认面板里点取消：什么都不做', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');

        fireEvent.click(screen.getByTestId('cloud-lookup-remove-usr_alice'));
        fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));

        await waitFor(() =>
            expect(
                screen.queryByText('cloudlookup.remove_confirm_description')
            ).toBeNull()
        );
        expect(mocks.configSet).not.toHaveBeenCalled();
        expect(
            screen.getByTestId('cloud-lookup-target-usr_alice')
        ).toBeTruthy();
    });

    it('历史区块：展开才取数，分段 + 曾用名 + 冷归档提示逐条渲染', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));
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
                                world_id: 'wrld_a',
                                world_name: 'World A'
                            },
                            {
                                at: '2026-01-02T09:00:00Z',
                                location: 'wrld_a:1',
                                world_id: 'wrld_a',
                                world_name: 'World A'
                            },
                            {
                                at: '2026-01-01T09:00:00Z',
                                location: 'wrld_b:2',
                                world_id: 'wrld_b'
                            }
                        ],
                        previous_names: [
                            {
                                display_name: 'Old Alice',
                                first_seen: '2025-01-01T00:00:00Z',
                                last_seen: '2025-06-01T00:00:00Z',
                                observations: 4
                            }
                        ],
                        archive: 'offline',
                        has_more: false
                    })
            ]
        ]);

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');
        expect(mocks.external).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByTestId('cloud-lookup-history-section-usr_alice-toggle')
        );

        // 同世界相邻观测合并成一段：2 段。
        expect(
            await screen.findAllByTestId('cloud-lookup-history-entry')
        ).toHaveLength(2);
        expect(screen.getByText('World A')).toBeTruthy();
        expect(screen.getByText('cloudlookup.archive_offline')).toBeTruthy();
        expect(screen.getByText('Old Alice')).toBeTruthy();
        expect(
            screen.getByTestId('cloud-lookup-history-count-usr_alice')
                .textContent
        ).toBe('cloudlookup.history_loaded');
    });

    it('历史区块：「加载更多」失败时保留已加载记录并可重试', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));
        routeExternal([
            [
                '/v1/user/usr_alice/history',
                () =>
                    json(200, {
                        history: [
                            {
                                at: '2026-01-02T10:00:00Z',
                                location: 'wrld_a:1',
                                world_id: 'wrld_a'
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

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');
        fireEvent.click(
            screen.getByTestId('cloud-lookup-history-section-usr_alice-toggle')
        );
        expect(
            await screen.findAllByTestId('cloud-lookup-history-entry')
        ).toHaveLength(1);

        routeExternal([['/v1/user/usr_alice/history', () => json(500, {})]]);
        fireEvent.click(screen.getByTestId('cloud-lookup-load-more-usr_alice'));

        expect(
            await screen.findByTestId('cloud-lookup-history-error-usr_alice')
        ).toBeTruthy();
        // 已有记录保留（桌面同口径）。
        expect(
            screen.getAllByTestId('cloud-lookup-history-entry')
        ).toHaveLength(1);
    });

    it('同行区块：隔离名单不可知时不渲染同行数据', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));
        routeExternal([['/v1/isolated', () => json(500, {})]]);

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');

        fireEvent.click(
            screen.getByTestId(
                'cloud-lookup-companions-section-usr_alice-toggle'
            )
        );

        expect(
            await screen.findByTestId(
                'cloud-lookup-companions-isolation-usr_alice'
            )
        ).toBeTruthy();
        expect(
            screen.getByText('cloudlookup.isolation_unavailable')
        ).toBeTruthy();
        // 只请求了隔离名单，关系列表没发。
        expect(mocks.external).toHaveBeenCalledTimes(1);
    });

    it('同行区块：客户端分页 + 点名字进资料页', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));
        routeExternal([
            ['/v1/isolated', () => json(200, { user_ids: [] })],
            [
                '/v1/connections/usr_alice',
                () =>
                    json(200, {
                        results: Array.from({ length: 25 }, (_, index) => ({
                            other_id: `usr_c${index}`,
                            display_name: `Companion ${index}`,
                            co_seen_count: 25 - index,
                            last_seen: '2026-01-02T10:00:00Z'
                        }))
                    })
            ]
        ]);

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');
        fireEvent.click(
            screen.getByTestId(
                'cloud-lookup-companions-section-usr_alice-toggle'
            )
        );

        expect(
            await screen.findByTestId('cloud-lookup-companions-entry-usr_c0')
        ).toBeTruthy();
        expect(
            screen.queryByTestId('cloud-lookup-companions-entry-usr_c24')
        ).toBeNull();

        fireEvent.click(
            screen.getByTestId('cloud-lookup-companions-show-more-usr_alice')
        );
        expect(
            await screen.findByTestId('cloud-lookup-companions-entry-usr_c24')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByTestId('cloud-lookup-companions-name-usr_c0')
        );
        expect((await screen.findByTestId('navigated')).textContent).toBe(
            '/friend/usr_c0'
        );
    });

    it('实例名册：非法 location 给提示且不请求；合法 location 出名单', async () => {
        routeExternal([
            ['/v1/isolated', () => json(200, { user_ids: [] })],
            [
                '/v1/instance/',
                () =>
                    json(200, {
                        results: [
                            {
                                user_id: 'usr_r1',
                                display_name: '',
                                at: '2026-01-02T10:00:00Z'
                            }
                        ]
                    })
            ]
        ]);

        renderPage();
        await screen.findByTestId('cloud-lookup-targets-empty');
        fireEvent.click(
            screen.getByTestId('cloud-lookup-roster-section-toggle')
        );

        const input = screen.getByTestId('cloud-lookup-roster-input');
        fireEvent.change(input, { target: { value: 'not-a-location' } });
        expect(
            screen.getByText('cloudlookup.roster_input_invalid')
        ).toBeTruthy();
        expect(
            screen
                .getByTestId('cloud-lookup-roster-query')
                .hasAttribute('disabled')
        ).toBe(true);
        expect(mocks.external).not.toHaveBeenCalled();

        fireEvent.change(input, { target: { value: 'wrld_a:1' } });
        fireEvent.click(screen.getByTestId('cloud-lookup-roster-query'));

        expect(
            await screen.findByTestId('cloud-lookup-roster-entry-usr_r1')
        ).toBeTruthy();
        // display_name 为空时兜底显示 user id。
        expect(screen.getAllByText('usr_r1').length).toBeGreaterThan(0);
    });

    it('回溯：点按钮弹确认面板，确认后才创建云端搜索', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));
        routeExternal([
            ['/v1/license/info', () => json(200, { search_remaining: 3 })],
            ['/v1/user/usr_alice/search', () => json(200, { search_id: 's1' })],
            ['/v1/search/s1', () => json(200, { status: 'pending' })]
        ]);

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');
        fireEvent.click(screen.getByTestId('cloud-lookup-backfill-usr_alice'));

        expect(
            await screen.findByText('cloudlookup.backfill_confirm_description')
        ).toBeTruthy();
        // 只查了额度，没有创建搜索。
        expect(mocks.external).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('cloud-lookup-confirm'));

        expect(
            await screen.findByTestId('cloud-lookup-search-progress-usr_alice')
        ).toBeTruthy();
        expect(mocks.external).toHaveBeenCalledTimes(2);
    });

    it('全量回溯：确认后提交工单', async () => {
        mocks.configList.mockResolvedValue(configRows(['usr_alice']));
        routeExternal([
            [
                '/v1/user/usr_alice/lookup-status',
                () => json(200, { status: 'running' })
            ],
            ['/v1/user/usr_alice/lookup', () => json(200, {})]
        ]);

        renderPage();
        await screen.findByTestId('cloud-lookup-target-usr_alice');
        fireEvent.click(
            screen.getByTestId('cloud-lookup-lookup-section-usr_alice-toggle')
        );
        fireEvent.click(
            screen.getByTestId('cloud-lookup-lookup-submit-usr_alice')
        );

        expect(
            await screen.findByText('cloudlookup.lookup_confirm_description')
        ).toBeTruthy();
        expect(mocks.external).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('cloud-lookup-confirm'));

        expect(
            await screen.findByTestId('cloud-lookup-lookup-progress-usr_alice')
        ).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        renderPage();

        expect(
            await screen.findByText('cloudlookup.host_unavailable')
        ).toBeTruthy();
        expect(mocks.configList).not.toHaveBeenCalled();
        expect(mocks.external).not.toHaveBeenCalled();
    });

    it('聚合态：页面不发任何命令（外壳同时整页锁定）', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        renderPage();

        await screen.findByTestId('cloud-lookup-targets-empty');
        expect(mocks.configList).not.toHaveBeenCalled();
        expect(mocks.external).not.toHaveBeenCalled();
    });
});
