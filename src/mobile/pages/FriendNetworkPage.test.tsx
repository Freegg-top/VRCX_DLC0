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

import { parseLocation } from '@/shared/utils/location';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import { resetMobileFriendNetwork } from '../runtime/mobileFriendNetworkController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import {
    MOBILE_DLCX_DEFAULT_API_BASE,
    MOBILE_DLCX_FEATURE_DEFAULTS,
    useMobileDlcxStore
} from '../state/mobileDlcxStore';
import { FriendNetworkPage } from './FriendNetworkPage';

/**
 * 好友网络页：候选池（只有实例房主信号）→ 开始查询 → 选好友 → 官方行 + 云端预测行
 * （来源徽标分开）；空池 / 未查询 / 宿主不可用 / 取消 / 强制重新查询二次确认。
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

/** 一位正在 friends 实例里的好友（房主 usr_owner）+ 一位离线的。 */
function seedRoster() {
    useFriendRosterStore.getState().setRosterSnapshot({
        currentUserId: 'usr_self',
        friendsById: {
            usr_friend: {
                id: 'usr_friend',
                displayName: 'Alpha',
                username: 'alpha',
                status: 'active',
                statusDescription: '',
                iconUrl: ''
            },
            usr_offline: {
                id: 'usr_offline',
                displayName: 'Beta',
                username: 'beta',
                status: 'offline',
                statusDescription: '',
                iconUrl: ''
            }
        },
        presenceById: {
            usr_friend: {
                rev: 1,
                view: {
                    kind: 'online',
                    place: {
                        location: parseLocation(
                            'wrld_a:123~friends(usr_owner)'
                        ),
                        travelingTo: null
                    },
                    platform: '',
                    onlineSinceMs: null
                }
            }
        },
        generation: 1
    });
}

function renderPage() {
    return render(
        <MemoryRouter>
            <FriendNetworkPage />
        </MemoryRouter>
    );
}

function selectFriend(name: string) {
    fireEvent.click(
        screen.getByRole('button', { name: 'friendnetwork.select_friend' })
    );
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
}

describe('FriendNetworkPage', () => {
    beforeEach(() => {
        mocks.appFriendNetworkAnalysisGet.mockReset().mockResolvedValue([]);
        mocks.appFriendNetworkAnalysisSave.mockReset().mockResolvedValue(null);
        mocks.appUserMutualFriendsListGet
            .mockReset()
            .mockResolvedValue({ rows: [], persisted: false });
        mocks.appVrchatUserGet.mockReset().mockResolvedValue({
            status: 200,
            data: JSON.stringify({
                id: 'usr_owner',
                displayName: 'Owner',
                iconUrl: ''
            }),
            raw: null
        });
        mocks.appWebExecuteExternal.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileFriendNetwork();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
        useMobileDlcxStore.setState({
            status: 'ready',
            licenseKey: '',
            apiBase: MOBILE_DLCX_DEFAULT_API_BASE,
            licenseStatus: 'unknown',
            features: { ...MOBILE_DLCX_FEATURE_DEFAULTS }
        });
        seedRoster();
    });

    afterEach(() => {
        cleanup();
        resetMobileFriendNetwork();
    });

    it('未查询时只给提示，不发命令（候选池从名册现算）', () => {
        renderPage();

        expect(screen.getByText('friendnetwork.need_pool')).toBeTruthy();
        expect(screen.getByText('friendnetwork.pool_count')).toBeTruthy();
        expect(mocks.appFriendNetworkAnalysisGet).not.toHaveBeenCalled();
        expect(mocks.appUserMutualFriendsListGet).not.toHaveBeenCalled();
    });

    it('候选池为空：如实显示空态，不造假数据', () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {},
            presenceById: {},
            generation: 2
        });

        renderPage();

        expect(screen.getByText('friendnetwork.pool_empty')).toBeTruthy();
        expect(screen.getByText('friendnetwork.pool_empty_hint')).toBeTruthy();
    });

    it('开始查询 → 选好友 → 官方行（实例房主）', async () => {
        mocks.appUserMutualFriendsListGet.mockResolvedValue({
            rows: [{ id: 'usr_friend' }],
            persisted: false
        });

        renderPage();
        fireEvent.click(
            screen.getByRole('button', { name: 'friendnetwork.start' })
        );

        await waitFor(() =>
            expect(mocks.appFriendNetworkAnalysisGet).toHaveBeenCalledWith(null)
        );
        expect(screen.getByText('friendnetwork.select_hint')).toBeTruthy();

        selectFriend('Alpha');

        expect(await screen.findByText('Owner')).toBeTruthy();
        expect(screen.getByText('friendnetwork.owner_signal')).toBeTruthy();
        expect(screen.getByText('friendnetwork.summary_local')).toBeTruthy();
    });

    it('云端预测行与官方行分开标注', async () => {
        useMobileDlcxStore.setState({
            status: 'ready',
            licenseKey: 'license-key',
            apiBase: 'https://api.test',
            licenseStatus: 'ok',
            features: { ...MOBILE_DLCX_FEATURE_DEFAULTS, enableTrace: true }
        });
        mocks.appUserMutualFriendsListGet.mockResolvedValue({
            rows: [{ id: 'usr_friend' }],
            persisted: false
        });
        mocks.appWebExecuteExternal.mockImplementation(
            async (input: { url: string }) => {
                if (input.url.includes('/v1/isolated')) {
                    return {
                        status: 200,
                        data: JSON.stringify({ user_ids: [] }),
                        raw: null
                    };
                }
                return {
                    status: 200,
                    data: JSON.stringify({
                        results: [
                            {
                                other_id: 'usr_cloud',
                                display_name: 'Cloudy',
                                avatar_url: '',
                                co_seen_count: 5,
                                last_seen: ''
                            }
                        ]
                    }),
                    raw: null
                };
            }
        );

        renderPage();
        fireEvent.click(
            screen.getByRole('button', { name: 'friendnetwork.start' })
        );
        await waitFor(() =>
            expect(mocks.appFriendNetworkAnalysisGet).toHaveBeenCalled()
        );
        selectFriend('Alpha');

        expect(await screen.findByText('Cloudy')).toBeTruthy();
        expect(screen.getByText('friendnetwork.owner_signal')).toBeTruthy();
        expect(
            screen.getAllByText('friendnetwork.cloud_predict_badge').length
        ).toBeGreaterThan(0);
        expect(screen.getByText('friendnetwork.summary_cloud')).toBeTruthy();
        expect(
            screen.getByText('friendnetwork.cloud_predict_note')
        ).toBeTruthy();
    });

    it('反查进行中可以取消，取消后回到「强制重新查询」', async () => {
        let resolveLookup: (value: {
            rows: unknown[];
            persisted: boolean;
        }) => void = () => undefined;
        mocks.appUserMutualFriendsListGet.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveLookup = resolve;
                })
        );

        renderPage();
        fireEvent.click(
            screen.getByRole('button', { name: 'friendnetwork.start' })
        );

        const cancelButton = await screen.findByRole('button', {
            name: 'friendnetwork.cancel'
        });
        expect(screen.getByText('friendnetwork.progress')).toBeTruthy();

        fireEvent.click(cancelButton);
        resolveLookup({ rows: [], persisted: false });

        expect(
            await screen.findByRole('button', { name: 'friendnetwork.refresh' })
        ).toBeTruthy();
    });

    it('强制重新查询先二次确认', async () => {
        renderPage();
        fireEvent.click(
            screen.getByRole('button', { name: 'friendnetwork.start' })
        );
        await waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalled()
        );
        await waitFor(
            () =>
                expect(
                    screen.getByRole('button', {
                        name: 'friendnetwork.refresh'
                    })
                ).toBeTruthy(),
            { timeout: 3000 }
        );
        mocks.appUserMutualFriendsListGet.mockClear();

        fireEvent.click(
            screen.getByRole('button', { name: 'friendnetwork.refresh' })
        );
        expect(screen.getByText('friendnetwork.refresh_confirm')).toBeTruthy();
        expect(mocks.appUserMutualFriendsListGet).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

        await waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalledWith(
                { userId: 'usr_owner' },
                null
            )
        );
    });

    it('宿主不可用：显示未连接宿主，不发命令', () => {
        delete window.__TAURI_INTERNALS__;

        renderPage();

        expect(screen.getByText('friendnetwork.host_unavailable')).toBeTruthy();
        expect(mocks.appFriendNetworkAnalysisGet).not.toHaveBeenCalled();
    });

    it('读取已保存结果失败：给一行失败提示，仍可继续查询', async () => {
        mocks.appFriendNetworkAnalysisGet.mockRejectedValue(new Error('boom'));

        renderPage();
        fireEvent.click(
            screen.getByRole('button', { name: 'friendnetwork.start' })
        );

        expect(
            await screen.findByText('friendnetwork.load_failed')
        ).toBeTruthy();
        expect(screen.queryByText('boom')).toBeNull();
        await waitFor(() =>
            expect(mocks.appUserMutualFriendsListGet).toHaveBeenCalled()
        );
    });
});
