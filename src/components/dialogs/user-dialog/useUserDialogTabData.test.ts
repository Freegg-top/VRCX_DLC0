// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EntityRecord } from '@/domain/entities/shared';

const mocks = vi.hoisted(() => ({
    getMyAvatars: vi.fn(),
    getString: vi.fn(),
    getUserGroups: vi.fn(),
    getAllMutualFriends: vi.fn(),
    appUserDialogTabCountsGet: vi.fn(),
    loadCloudMutualFallback: vi.fn()
}));

vi.mock('@/repositories/myAvatarRepository', () => ({
    default: { getMyAvatars: mocks.getMyAvatars }
}));
vi.mock('@/repositories/configRepository', () => ({
    default: { getString: mocks.getString, setString: vi.fn() }
}));
vi.mock('@/repositories/avatarSearchProviderRepository', () => ({
    default: {},
    AVATAR_SEARCH_PROVIDER_PREFERENCE_KEYS: []
}));
vi.mock('@/repositories/groupProfileRepository', () => ({
    default: { getUserGroups: mocks.getUserGroups }
}));
vi.mock('@/repositories/userProfileRepository', () => ({
    default: { getAllMutualFriends: mocks.getAllMutualFriends }
}));
vi.mock('@/repositories/vrchatFavoriteRepository', () => ({ default: {} }));
vi.mock('@/repositories/worldProfileRepository', () => ({ default: {} }));
vi.mock('@/platform/tauri/bindings', () => ({
    commands: { appUserDialogTabCountsGet: mocks.appUserDialogTabCountsGet }
}));
vi.mock('@/services/telemetry/telemetryDialogTabs', () => ({
    recordDialogTabLanding: vi.fn(),
    recordDialogTabSwitch: vi.fn()
}));
// 云端回退：判定逻辑用真实实现（服务层有自己的单测），只把网络请求换成探针。
vi.mock('@/services/dlcxMutualFallback', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/services/dlcxMutualFallback')>();
    return {
        ...actual,
        loadCloudMutualFallback: mocks.loadCloudMutualFallback
    };
});

import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';

import { useUserDialogTabData } from './useUserDialogTabData';

const SESSION_USER_ID = 'usr_session';
const FOCUSED_USER_ID = 'usr_focused';
const TARGET_USER_ID = 'usr_target';
const ENDPOINT = 'https://api.example.test';
const OFFICIAL_UNAVAILABLE_MESSAGE =
    'VRChat mutual friends request is unavailable (403 or 404).';

type TabDataInput = Parameters<typeof useUserDialogTabData>[0];

let resetActiveTab: (() => void) | undefined;

/**
 * 摆好账号视角：聚焦账号 + 活跃会话账号 + 多账号 UI 是否可见。
 * `resolveActingUserId()` 读的就是这几个 store。
 */
function setAccountScope({
    focusedUserId = null,
    activeUserId = SESSION_USER_ID,
    multiAccountVisible = true
}: {
    focusedUserId?: string | null;
    activeUserId?: string;
    multiAccountVisible?: boolean;
} = {}) {
    useAccountScopeStore.setState({ focusedUserId });
    useMultiAccountStore.setState({ enabled: multiAccountVisible });
    useAccountRegistryStore.setState({
        accounts: Array.from(
            { length: multiAccountVisible ? 2 : 1 },
            (_, index) => ({ userId: `usr_account_${index}` })
        ) as unknown as AccountRecord[]
    });
    useRuntimeSessionStateStore.setState({
        activeAccountUserId: activeUserId,
        onlineAccountIds: [],
        hydrated: true,
        source: 'command'
    });
}

function renderCurrentUserTabs() {
    const hook = renderHook(() =>
        useUserDialogTabData({
            profile: { id: 'usr_self' },
            reloadToken: 0,
            isCurrentUser: true,
            currentEndpoint: ENDPOINT,
            currentUserId: 'usr_self',
            currentAvatarId: 'avtr_current',
            previousAvatarSwapTime: 0,
            currentUserHasSharedConnectionsOptOut: false,
            friendsById: {},
            inGameGroupOrder: []
        })
    );
    resetActiveTab = () => hook.result.current.changeTab('info');
    return hook;
}

function renderTargetTabs(overrides: Partial<TabDataInput> = {}) {
    const hook = renderHook(
        (props: Partial<TabDataInput>) =>
            useUserDialogTabData({
                profile: { id: TARGET_USER_ID },
                reloadToken: 0,
                isCurrentUser: false,
                currentEndpoint: ENDPOINT,
                currentUserId: SESSION_USER_ID,
                currentUserHasSharedConnectionsOptOut: false,
                friendsById: {},
                inGameGroupOrder: [],
                ...props
            }),
        { initialProps: overrides }
    );
    resetActiveTab = () => hook.result.current.changeTab('info');
    return hook;
}

function tabValues(tabs: Array<{ value: string; hidden?: boolean }>) {
    return tabs.filter((tab) => !tab.hidden).map((tab) => tab.value);
}

function lastMutualRequest() {
    return mocks.getAllMutualFriends.mock.calls.at(-1)?.[0] as
        | Record<string, unknown>
        | undefined;
}

function lastCountsCall() {
    return mocks.appUserDialogTabCountsGet.mock.calls.at(-1) as
        | [Record<string, unknown>, string | null | undefined]
        | undefined;
}

function lastCountsRequest() {
    return lastCountsCall()?.[0];
}

function lastCountsActingUserId() {
    return lastCountsCall()?.[1];
}

describe('useUserDialogTabData', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getMyAvatars.mockReset();
        mocks.getString.mockReset();
        mocks.getString.mockResolvedValue('name');
        mocks.getUserGroups.mockReset();
        mocks.getUserGroups.mockResolvedValue([]);
        mocks.getAllMutualFriends.mockReset();
        mocks.getAllMutualFriends.mockResolvedValue({
            rows: [],
            persisted: false
        });
        mocks.appUserDialogTabCountsGet.mockReset();
        mocks.appUserDialogTabCountsGet.mockResolvedValue({});
        mocks.loadCloudMutualFallback.mockReset();
        mocks.loadCloudMutualFallback.mockResolvedValue({
            state: 'ready',
            rows: []
        });
        resetDLCXSettingsStoreForTests();
        useDLCXSettingsStore.setState({
            licenseKey: 'license-key',
            licenseStatus: 'ok',
            enableTrace: true,
            status: 'ready'
        });
        setAccountScope();
    });

    afterEach(() => {
        act(() => resetActiveTab?.());
        cleanup();
        resetActiveTab = undefined;
        setAccountScope();
    });

    it.each(['before', 'after'])(
        'ignores an older avatar failure %s the saved-sort request succeeds',
        async (failureOrder) => {
            const older = Promise.withResolvers<EntityRecord[]>();
            const newer = Promise.withResolvers<EntityRecord[]>();
            const savedSort = Promise.withResolvers<string>();
            mocks.getString.mockReturnValue(savedSort.promise);
            mocks.getMyAvatars
                .mockReturnValueOnce(older.promise)
                .mockReturnValueOnce(newer.promise);
            const { result } = renderCurrentUserTabs();

            await act(async () => result.current.changeTab('avatars'));
            expect(mocks.getMyAvatars).toHaveBeenCalledTimes(1);
            await act(async () => savedSort.resolve('update'));
            expect(mocks.getMyAvatars).toHaveBeenCalledTimes(2);

            if (failureOrder === 'before') {
                await act(async () =>
                    older.reject(new Error('Older avatar request failed'))
                );
                expect(result.current.remoteStatus.avatars).toBe('running');
                expect(result.current.remoteErrors.avatars).toBe('');
            }

            const avatars = [{ id: 'avtr_loaded', name: 'Loaded avatar' }];
            await act(async () => newer.resolve(avatars));

            if (failureOrder === 'after') {
                await act(async () =>
                    older.reject(new Error('Older avatar request failed'))
                );
            }

            expect(result.current.remoteStatus.avatars).toBe('ready');
            expect(result.current.remoteErrors.avatars).toBe('');
            expect(result.current.visibleProfileAvatars).toEqual(avatars);
        }
    );

    it('keeps the latest avatar rows when an older matching request succeeds later', async () => {
        const older = Promise.withResolvers<EntityRecord[]>();
        const newer = Promise.withResolvers<EntityRecord[]>();
        mocks.getMyAvatars
            .mockReturnValueOnce(older.promise)
            .mockReturnValueOnce(newer.promise);
        const { result } = renderCurrentUserTabs();

        await act(async () => result.current.changeTab('avatars'));
        act(() => {
            void result.current.loadTab('avatars', { force: true });
        });
        expect(mocks.getMyAvatars).toHaveBeenCalledTimes(2);

        const avatars = [{ id: 'avtr_new' }];
        await act(async () => newer.resolve(avatars));
        await act(async () => older.resolve([{ id: 'avtr_old' }]));

        expect(result.current.visibleProfileAvatars).toEqual(avatars);
        expect(result.current.remoteStatus.avatars).toBe('ready');
        expect(result.current.remoteErrors.avatars).toBe('');
    });

    it('preserves the latest avatar failure until a retry succeeds', async () => {
        const older = Promise.withResolvers<EntityRecord[]>();
        const newer = Promise.withResolvers<EntityRecord[]>();
        const retry = Promise.withResolvers<EntityRecord[]>();
        mocks.getMyAvatars
            .mockReturnValueOnce(older.promise)
            .mockReturnValueOnce(newer.promise)
            .mockReturnValueOnce(retry.promise);
        const { result } = renderCurrentUserTabs();

        await act(async () => result.current.changeTab('avatars'));
        act(() => {
            void result.current.loadTab('avatars', { force: true });
        });
        await act(async () =>
            newer.reject(new Error('Latest avatar request failed'))
        );
        await act(async () => older.resolve([{ id: 'avtr_old' }]));

        expect(result.current.remoteStatus.avatars).toBe('error');
        expect(result.current.remoteErrors.avatars).toBe(
            'Latest avatar request failed'
        );
        expect(result.current.remoteData.avatars).toEqual([]);

        act(() => {
            void result.current.loadTab('avatars', { force: true });
        });
        const avatars = [{ id: 'avtr_retried' }];
        await act(async () => retry.resolve(avatars));

        expect(result.current.remoteStatus.avatars).toBe('ready');
        expect(result.current.remoteErrors.avatars).toBe('');
        expect(result.current.visibleProfileAvatars).toEqual(avatars);
    });

    it('keeps loaded rows on screen while a tab refresh is running', async () => {
        const refresh = Promise.withResolvers<EntityRecord[]>();
        mocks.getUserGroups
            .mockResolvedValueOnce([{ id: 'grp_loaded', name: 'Loaded' }])
            .mockReturnValueOnce(refresh.promise);
        const { result } = renderCurrentUserTabs();

        await act(async () => result.current.changeTab('groups'));
        expect(result.current.profileGroups).toHaveLength(1);

        act(() => {
            void result.current.refreshGroups();
        });

        expect(result.current.remoteStatus.groups).toBe('running');
        expect(result.current.profileGroups).toHaveLength(1);

        await act(async () =>
            refresh.resolve([
                { id: 'grp_loaded', name: 'Loaded' },
                { id: 'grp_new', name: 'New' }
            ])
        );
        expect(result.current.profileGroups).toHaveLength(2);
    });

    it('keeps loaded rows when the whole dialog reloads the same user', async () => {
        const reload = Promise.withResolvers<EntityRecord[]>();
        mocks.getUserGroups
            .mockResolvedValueOnce([{ id: 'grp_loaded', name: 'Loaded' }])
            .mockReturnValueOnce(reload.promise);
        const { result, rerender } = renderHook(
            ({ reloadToken }) =>
                useUserDialogTabData({
                    profile: { id: 'usr_self' },
                    reloadToken,
                    isCurrentUser: true,
                    currentEndpoint: 'https://api.example.test',
                    currentUserId: 'usr_self',
                    currentAvatarId: 'avtr_current',
                    previousAvatarSwapTime: 0,
                    currentUserHasSharedConnectionsOptOut: false,
                    friendsById: {},
                    inGameGroupOrder: []
                }),
            { initialProps: { reloadToken: 0 } }
        );
        resetActiveTab = () => result.current.changeTab('info');

        await act(async () => result.current.changeTab('groups'));
        expect(result.current.profileGroups).toHaveLength(1);

        await act(async () => rerender({ reloadToken: 1 }));

        expect(result.current.activeTab).toBe('groups');
        expect(result.current.remoteStatus.groups).toBe('running');
        expect(result.current.profileGroups).toHaveLength(1);

        await act(async () => reload.resolve([]));
        expect(result.current.profileGroups).toHaveLength(0);
    });

    it('allows different tabs to finish loading independently', async () => {
        const avatars = Promise.withResolvers<EntityRecord[]>();
        const groups = Promise.withResolvers<EntityRecord[]>();
        mocks.getMyAvatars.mockReturnValueOnce(avatars.promise);
        mocks.getUserGroups.mockReturnValueOnce(groups.promise);
        const { result } = renderCurrentUserTabs();

        await act(async () => result.current.changeTab('avatars'));
        await act(async () => result.current.changeTab('groups'));
        await act(async () => groups.resolve([{ id: 'grp_loaded' }]));
        await act(async () => avatars.resolve([{ id: 'avtr_loaded' }]));

        expect(result.current.remoteStatus.groups).toBe('ready');
        expect(result.current.remoteData.groups).toEqual([
            { id: 'grp_loaded' }
        ]);
        expect(result.current.remoteStatus.avatars).toBe('ready');
        expect(result.current.remoteData.avatars).toEqual([
            { id: 'avtr_loaded' }
        ]);
    });

    describe('mutual friends tab under a focused account', () => {
        it('keeps the mutual tab when the session account opted out but an inactive account is focused', async () => {
            setAccountScope({ focusedUserId: FOCUSED_USER_ID });
            const { result } = renderTargetTabs({
                currentUserHasSharedConnectionsOptOut: true
            });

            expect(tabValues(result.current.tabs)).toContain('mutual');
            // 计数请求带动作身份（不再走「acting 路径不请求」的兜底）；
            // 会话账号的 opt out 开关仍按原口径关掉 mutual 计数请求。
            await act(async () => {});
            expect(lastCountsActingUserId()).toBe(FOCUSED_USER_ID);
            expect(lastCountsRequest()?.includeMutualFriends).toBe(false);
        });

        it('requests mutual counts as the focused inactive account', async () => {
            setAccountScope({ focusedUserId: FOCUSED_USER_ID });
            renderTargetTabs();

            await act(async () => {});

            expect(mocks.appUserDialogTabCountsGet).toHaveBeenCalledTimes(1);
            expect(lastCountsRequest()).toEqual({
                userId: TARGET_USER_ID,
                avatarReleaseStatus: 'all',
                includeMutualFriends: true,
                force: false
            });
            expect(lastCountsActingUserId()).toBe(FOCUSED_USER_ID);
        });

        it('keeps the main-session counts request byte-identical with a null acting identity', async () => {
            setAccountScope({ focusedUserId: null });
            renderTargetTabs();

            await act(async () => {});

            expect(mocks.appUserDialogTabCountsGet).toHaveBeenCalledTimes(1);
            expect(lastCountsRequest()).toEqual({
                userId: TARGET_USER_ID,
                avatarReleaseStatus: 'all',
                includeMutualFriends: true,
                force: false
            });
            expect(lastCountsActingUserId()).toBeNull();
        });

        it('requests mutual friends as the focused inactive account', async () => {
            setAccountScope({ focusedUserId: FOCUSED_USER_ID });
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(1);
            expect(lastMutualRequest()).toEqual({
                userId: TARGET_USER_ID,
                endpoint: ENDPOINT,
                actingUserId: FOCUSED_USER_ID
            });
            expect(result.current.actingUserId).toBe(FOCUSED_USER_ID);
        });

        it.each([
            ['main session', { focusedUserId: null }],
            ['focused inactive account', { focusedUserId: FOCUSED_USER_ID }]
        ])(
            'falls back to the profile-embedded mutual rows before the tab loads (%s)',
            async (_label, scope) => {
                setAccountScope(scope);
                const { result } = renderTargetTabs({
                    profile: {
                        id: TARGET_USER_ID,
                        mutualFriends: [{ id: 'usr_profile_friend' }]
                    }
                });

                // 详情未加载时仍回落档案内嵌行（acting 路径不再关掉这个回落）。
                expect(
                    result.current.mutualFriends.map((friend) => friend.id)
                ).toEqual(['usr_profile_friend']);
                expect(mocks.getAllMutualFriends).not.toHaveBeenCalled();
            }
        );

        it.each([
            [
                'aggregate view',
                { focusedUserId: null, multiAccountVisible: true }
            ],
            [
                'focused session account',
                {
                    focusedUserId: SESSION_USER_ID,
                    activeUserId: SESSION_USER_ID,
                    multiAccountVisible: true
                }
            ],
            [
                'single account',
                {
                    focusedUserId: FOCUSED_USER_ID,
                    multiAccountVisible: false
                }
            ]
        ])(
            'keeps the main-session path without an acting identity (%s)',
            async (_label, scope) => {
                setAccountScope(scope);
                const optedOut = renderTargetTabs({
                    currentUserHasSharedConnectionsOptOut: true
                });
                // 主会话路径的隐私行为必须保持：会话账号 opt out 时页签仍然隐藏。
                expect(tabValues(optedOut.result.current.tabs)).not.toContain(
                    'mutual'
                );
                optedOut.unmount();

                const { result } = renderTargetTabs({
                    currentUserHasSharedConnectionsOptOut: false
                });
                await act(async () => result.current.changeTab('mutual'));

                expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(1);
                const request = lastMutualRequest();
                expect(request).toEqual({
                    userId: TARGET_USER_ID,
                    endpoint: ENDPOINT
                });
                expect(request && 'actingUserId' in request).toBe(false);
                expect(result.current.actingUserId).toBe('');
            }
        );

        it('never mixes rows or counts from the previous acting account after the focus switches', async () => {
            const sessionRows = Promise.withResolvers<{
                rows: EntityRecord[];
                persisted: boolean;
            }>();
            const focusedRows = Promise.withResolvers<{
                rows: EntityRecord[];
                persisted: boolean;
            }>();
            const sessionCounts =
                Promise.withResolvers<Record<string, unknown>>();
            mocks.getAllMutualFriends
                .mockReturnValueOnce(sessionRows.promise)
                .mockReturnValueOnce(focusedRows.promise);
            mocks.appUserDialogTabCountsGet.mockReturnValueOnce(
                sessionCounts.promise
            );
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));
            expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(1);
            expect(lastMutualRequest()?.actingUserId).toBeUndefined();

            // 切聚焦：旧身份的飞行响应必须被丢弃，新身份重新请求。
            await act(async () => {
                useAccountScopeStore.setState({
                    focusedUserId: FOCUSED_USER_ID
                });
            });
            expect(mocks.getAllMutualFriends).toHaveBeenCalledTimes(2);
            expect(lastMutualRequest()?.actingUserId).toBe(FOCUSED_USER_ID);
            expect(result.current.mutualFriends).toEqual([]);
            // 计数同样按新身份重新请求：缓存键含动作账号，旧身份的响应不得命中。
            expect(mocks.appUserDialogTabCountsGet).toHaveBeenCalledTimes(2);
            expect(lastCountsActingUserId()).toBe(FOCUSED_USER_ID);

            await act(async () =>
                focusedRows.resolve({
                    rows: [{ id: 'usr_focused_friend' }],
                    persisted: false
                })
            );
            expect(
                result.current.mutualFriends.map((friend) => friend.id)
            ).toEqual(['usr_focused_friend']);

            // 旧身份的详情与 counts 这时才回来：不得覆盖新身份的结果。
            await act(async () => {
                sessionRows.resolve({
                    rows: [{ id: 'usr_session_friend' }],
                    persisted: false
                });
                sessionCounts.resolve({ mutualFriends: 7 });
            });

            expect(
                result.current.mutualFriends.map((friend) => friend.id)
            ).toEqual(['usr_focused_friend']);
            expect(result.current.remoteTabCounts.mutual).toBeUndefined();
        });
    });

    describe('cloud mutual fallback', () => {
        const cloudRow = {
            id: 'usr_cloud_friend',
            displayName: 'Cloud Friend',
            iconUrl: 'https://img.example/cloud',
            coSeenCount: 5,
            lastSeen: '2026-03-01T00:00:00Z'
        };

        it('never touches the cloud when the official request succeeds', async () => {
            mocks.getAllMutualFriends.mockResolvedValue({
                rows: [{ id: 'usr_official_friend' }],
                persisted: false
            });
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.loadCloudMutualFallback).not.toHaveBeenCalled();
            expect(result.current.mutualOfficialUnavailable).toBe(false);
            expect(result.current.cloudMutualFriends).toEqual([]);
            expect(result.current.cloudMutualStatus).toBe('idle');
        });

        it('falls back to the cloud on official 403/404 and exposes the cloud rows', async () => {
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error(OFFICIAL_UNAVAILABLE_MESSAGE)
            );
            mocks.loadCloudMutualFallback.mockResolvedValue({
                state: 'ready',
                rows: [cloudRow]
            });
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.loadCloudMutualFallback).toHaveBeenCalledWith(
                TARGET_USER_ID
            );
            expect(result.current.mutualOfficialUnavailable).toBe(true);
            expect(result.current.cloudMutualStatus).toBe('ready');
            expect(result.current.cloudMutualFriends).toEqual([cloudRow]);
            // 403/404 不是可重试的网络错误：不能挂进 remoteErrors 让用户反复重试。
            expect(result.current.remoteErrors.mutual).toBe('');
            expect(result.current.remoteStatus.mutual).not.toBe('error');
        });

        it('keeps ordinary network errors retryable without a cloud request', async () => {
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error('network down')
            );
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.loadCloudMutualFallback).not.toHaveBeenCalled();
            expect(result.current.mutualOfficialUnavailable).toBe(false);
            expect(result.current.remoteStatus.mutual).toBe('error');
            expect(result.current.remoteErrors.mutual).toBe('network down');
        });

        it('skips the cloud while the profile still carries mutual rows', async () => {
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error(OFFICIAL_UNAVAILABLE_MESSAGE)
            );
            const { result } = renderTargetTabs({
                profile: {
                    id: TARGET_USER_ID,
                    mutualFriends: [{ id: 'usr_profile_friend' }]
                }
            });

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.loadCloudMutualFallback).not.toHaveBeenCalled();
            expect(result.current.mutualOfficialUnavailable).toBe(true);
            expect(
                result.current.mutualFriends.map((friend) => friend.id)
            ).toEqual(['usr_profile_friend']);
        });

        it('makes no cloud request without a configured license key', async () => {
            useDLCXSettingsStore.setState({ licenseKey: '' });
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error(OFFICIAL_UNAVAILABLE_MESSAGE)
            );
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.loadCloudMutualFallback).not.toHaveBeenCalled();
            expect(result.current.mutualOfficialUnavailable).toBe(true);
            expect(result.current.cloudMutualStatus).toBe('idle');
        });

        it('makes no cloud request when the trace switch is off', async () => {
            useDLCXSettingsStore.setState({ enableTrace: false });
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error(OFFICIAL_UNAVAILABLE_MESSAGE)
            );
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(mocks.loadCloudMutualFallback).not.toHaveBeenCalled();
        });

        it('shows no cloud rows when the isolation list is unknown', async () => {
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error(OFFICIAL_UNAVAILABLE_MESSAGE)
            );
            mocks.loadCloudMutualFallback.mockResolvedValue({
                state: 'unavailable',
                rows: []
            });
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));

            expect(result.current.cloudMutualStatus).toBe('unavailable');
            expect(result.current.cloudMutualFriends).toEqual([]);
        });

        it('drops cloud rows that arrive after the dialog switched to another user', async () => {
            const staleCloud = Promise.withResolvers<{
                state: string;
                rows: unknown[];
            }>();
            const currentCloud = Promise.withResolvers<{
                state: string;
                rows: unknown[];
            }>();
            mocks.getAllMutualFriends.mockRejectedValue(
                new Error(OFFICIAL_UNAVAILABLE_MESSAGE)
            );
            mocks.loadCloudMutualFallback
                .mockReturnValueOnce(staleCloud.promise)
                .mockReturnValueOnce(currentCloud.promise);
            const { result } = renderTargetTabs();

            await act(async () => result.current.changeTab('mutual'));
            expect(mocks.loadCloudMutualFallback).toHaveBeenCalledTimes(1);

            await act(async () => {
                useAccountScopeStore.setState({
                    focusedUserId: FOCUSED_USER_ID
                });
            });
            expect(mocks.loadCloudMutualFallback).toHaveBeenCalledTimes(2);

            // 旧身份的云端响应这时才回来：不得落到新身份的名下。
            await act(async () =>
                staleCloud.resolve({ state: 'ready', rows: [cloudRow] })
            );

            expect(result.current.cloudMutualFriends).toEqual([]);
            expect(result.current.cloudMutualStatus).toBe('running');

            await act(async () =>
                currentCloud.resolve({ state: 'ready', rows: [] })
            );
            expect(result.current.cloudMutualFriends).toEqual([]);
            expect(result.current.cloudMutualStatus).toBe('ready');
        });
    });
});
