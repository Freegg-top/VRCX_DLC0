// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppToastOptions } from '@/services/toastService';

const mocks = vi.hoisted(() => ({
    acceptIncoming: vi.fn(),
    appSocialFriendRequestCancel: vi.fn(),
    appSocialFriendRequestSend: vi.fn(),
    appWatchedUsersAdd: vi.fn(),
    appWatchedUsersRemove: vi.fn(),
    bumpRevision: vi.fn(),
    findIncoming: vi.fn(),
    hideIncoming: vi.fn(),
    notifyMenu: vi.fn(),
    toastError: vi.fn(),
    toastInfo: vi.fn(),
    toastSuccess: vi.fn(),
    toastWarning: vi.fn()
}));

// 默认 setup 的 t 会丢掉插值参数，这里保留 value 以便断言失败兜底文案。
vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, options?: { value?: string }) =>
                options?.value ? `${key}:${options.value}` : key,
            i18n: { language: 'en', changeLanguage: () => Promise.resolve() }
        })
    };
});

vi.mock('@/services/toastService', () => ({
    toast: {
        add: (options: AppToastOptions) => {
            switch (options.type) {
                case 'error':
                    return mocks.toastError(options);
                case 'info':
                    return mocks.toastInfo(options);
                case 'success':
                    return mocks.toastSuccess(options);
                case 'warning':
                    return mocks.toastWarning(options);
                default:
                    throw new Error('Unhandled toast type: ' + options.type);
            }
        }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appSocialFriendRequestCancel: mocks.appSocialFriendRequestCancel,
        appSocialFriendRequestSend: mocks.appSocialFriendRequestSend,
        appWatchedUsersAdd: mocks.appWatchedUsersAdd,
        appWatchedUsersRemove: mocks.appWatchedUsersRemove
    }
}));

vi.mock('@/services/notificationActionService', () => ({
    acceptFriendRequestNotification: mocks.acceptIncoming,
    dismissBoopNotifications: vi.fn(),
    expireNotificationLocally: vi.fn(),
    findIncomingFriendRequestNotification: mocks.findIncoming,
    hideRemoteAndExpireNotification: mocks.hideIncoming
}));

vi.mock('@/services/recentActionService', () => ({
    recordRecentAction: vi.fn()
}));

vi.mock('@/services/friendLogMutationService', () => ({
    signalFriendLogChanged: () => {
        mocks.bumpRevision();
        mocks.notifyMenu('friend-log');
    }
}));

vi.mock('./useUserInviteActions', () => ({
    useUserInviteActions: () => ({
        handleInviteMessageDialogOpenChange: vi.fn(),
        inviteMessageRequest: null,
        selectInviteMessage: vi.fn(),
        sendUserInvite: vi.fn(),
        sendUserInviteRequest: vi.fn()
    })
}));

vi.mock('./useUserModerationActions', () => ({
    useUserModerationActions: () => ({
        setAvatarOverrideModeration: vi.fn(),
        setExtendedUserModeration: vi.fn(),
        setUserModeration: vi.fn()
    })
}));

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useWatchedUsersStore } from '@/state/watchedUsersStore';

import { useUserDialogActions } from './useUserDialogActions';

/** 预置两个已保存账号（多账号 UI 可见），活跃会话为 usr_self。 */
function seedTwoAccounts() {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: ['usr_self', 'usr_other'].map((userId) => ({
            userId,
            displayName: userId,
            username: userId,
            avatarUrl: null,
            session: 'warm' as const,
            friendCount: null,
            feedCount: null,
            unreadNotificationCount: null
        })),
        identities: [],
        order: ['usr_self', 'usr_other']
    });
}

type HookProps = Parameters<typeof useUserDialogActions>[0];
type HookValue = ReturnType<typeof useUserDialogActions>;

function HookHarness({
    onValue,
    props
}: {
    onValue: (value: HookValue) => void;
    props: HookProps;
}) {
    onValue(useUserDialogActions(props));
    return null;
}

let queryClient: QueryClient;

function renderHookHarness(
    props: HookProps,
    onValue: (value: HookValue) => void
) {
    return (
        <QueryClientProvider client={queryClient}>
            <HookHarness props={props} onValue={onValue} />
        </QueryClientProvider>
    );
}

function createProps(): HookProps {
    return {
        actionStatusRef: { current: 'idle' },
        activeUserTargetRef: {
            current: {
                userId: 'usr_target',
                endpoint: 'https://api.vrchat.cloud/api/1'
            }
        },
        avatarOverrideState: { hideAvatar: false, showAvatar: false },
        canInviteFromCurrentLocation: false,
        confirm: vi.fn().mockResolvedValue({ ok: true }),
        currentEndpoint: 'https://api.vrchat.cloud/api/1',
        currentInviteLocation: null,
        currentUserId: 'usr_self',
        friendsById: {},
        isCurrentUser: false,
        isFriend: false,
        normalizedCurrentUserId: 'usr_self',
        normalizedUserId: 'usr_target',
        moderationRevisionRef: { current: 0 },
        moderationState: { block: false, mute: false },
        openNonce: 1,
        profile: { id: 'usr_target', displayName: 'Target' },
        setActionStatus: vi.fn(),
        setAvatarOverrideState: vi.fn(),
        setBaseProfile: vi.fn(),
        setExtendedModerationState: vi.fn(),
        setModerationState: vi.fn()
    };
}

describe('useUserDialogActions friend request mutations', () => {
    let current: HookValue | null;
    let props: HookProps;

    beforeEach(() => {
        vi.clearAllMocks();
        queryClient = new QueryClient();
        current = null;
        props = createProps();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        // 活跃会话在 runtimeStore 里（动作身份靠它判定「聚焦的是不是活跃账号」）。
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_self' });
        mocks.appSocialFriendRequestCancel.mockResolvedValue({
            status: 'applied',
            targetUserId: 'usr_target'
        });
        mocks.appSocialFriendRequestSend.mockResolvedValue({
            status: 'applied',
            targetUserId: 'usr_target'
        });
        mocks.findIncoming.mockResolvedValue(null);
        render(
            renderHookHarness(props, (value) => {
                current = value;
            })
        );
    });

    afterEach(() => {
        cleanup();
        queryClient.clear();
        vi.restoreAllMocks();
    });

    function actions() {
        if (!current) {
            throw new Error('Hook value is unavailable.');
        }
        return current.actions;
    }

    it('sends an outgoing request through the backend command even when the dialog target changes before the response', async () => {
        mocks.appSocialFriendRequestSend.mockImplementation(async () => {
            props.activeUserTargetRef.current = {
                userId: 'usr_other',
                endpoint: props.currentEndpoint
            };
            return { status: 'applied', targetUserId: 'usr_target' };
        });

        await act(() => actions().updateFriendRequest('send'));

        expect(mocks.appSocialFriendRequestSend).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target'
        });
        expect(mocks.bumpRevision).toHaveBeenCalledTimes(1);
    });

    it('cancels an outgoing request through the backend command', async () => {
        await act(() => actions().updateFriendRequest('cancel'));

        expect(mocks.appSocialFriendRequestCancel).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target'
        });
        expect(mocks.bumpRevision).toHaveBeenCalledTimes(1);
    });

    it('accepts and declines an incoming request through its notification instead of the cancel command', async () => {
        const notification = { id: 'frq_incoming' };
        mocks.findIncoming.mockResolvedValue(notification);
        mocks.acceptIncoming.mockResolvedValue({
            status: 'accepted',
            outcome: { status: 'applied', targetUserId: 'usr_target' }
        });

        await act(() => actions().updateFriendRequest('accept'));

        expect(mocks.acceptIncoming).toHaveBeenCalledWith({
            notification,
            targetUser: props.profile
        });

        await act(() => actions().updateFriendRequest('decline'));

        expect(mocks.hideIncoming).toHaveBeenCalledWith({
            currentUserId: 'usr_self',
            notification
        });
        expect(mocks.appSocialFriendRequestCancel).not.toHaveBeenCalled();
    });

    it('does not signal a friend-log change when the remote request fails', async () => {
        mocks.appSocialFriendRequestSend.mockRejectedValue(
            new Error('remote failed')
        );

        await act(() => actions().updateFriendRequest('send'));

        expect(mocks.bumpRevision).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalled();
    });

    it('keeps a successful remote action successful but warns when the local update fails', async () => {
        mocks.appSocialFriendRequestSend.mockResolvedValue({
            status: 'remoteOkLocalFailed',
            targetUserId: 'usr_target',
            localError: 'database failed'
        });

        await act(() => actions().updateFriendRequest('send'));

        expect(mocks.toastWarning).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'warning',
                title: 'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
            })
        );
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
        expect(mocks.toastError).not.toHaveBeenCalled();
    });

    // —— 动作身份（actingUserId）三态：仅「发送好友请求」切身份 ——
    it('omits actingUserId when sending a request in the merged view', async () => {
        seedTwoAccounts();

        await act(() => actions().updateFriendRequest('send'));

        expect(mocks.appSocialFriendRequestSend).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target'
        });
        expect(mocks.bumpRevision).toHaveBeenCalledTimes(1);
    });

    it('omits actingUserId when the focused account is the active one', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_self');

        await act(() => actions().updateFriendRequest('send'));

        expect(mocks.appSocialFriendRequestSend).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target'
        });
        expect(mocks.bumpRevision).toHaveBeenCalledTimes(1);
    });

    it('sends the request as the focused account and skips the main-session friend-log signal', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        await act(() => actions().updateFriendRequest('send'));

        expect(mocks.appSocialFriendRequestSend).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            actingUserId: 'usr_other'
        });
        // 活跃账号的好友日志没变，不发主会话刷新信号。
        expect(mocks.bumpRevision).not.toHaveBeenCalled();
        expect(mocks.toastSuccess).toHaveBeenCalled();
    });

    it('keeps cancel / decline on the main session even while focusing another account', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        await act(() => actions().updateFriendRequest('cancel'));

        expect(mocks.appSocialFriendRequestCancel).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target'
        });
    });
});

describe('useUserDialogActions watch toggling', () => {
    let current: HookValue | null;
    let props: HookProps;
    let rerender: () => void;

    beforeEach(() => {
        vi.clearAllMocks();
        queryClient = new QueryClient();
        current = null;
        props = createProps();
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready',
            userIds: {}
        });
        mocks.appWatchedUsersAdd.mockResolvedValue({
            userId: 'usr_target',
            displayName: 'Target',
            addedAt: '2026-01-01T00:00:00.000Z'
        });
        mocks.appWatchedUsersRemove.mockResolvedValue(true);
        const view = render(
            renderHookHarness(props, (value) => {
                current = value;
            })
        );
        rerender = () =>
            view.rerender(
                renderHookHarness(props, (value) => {
                    current = value;
                })
            );
    });

    afterEach(() => {
        cleanup();
        queryClient.clear();
        useWatchedUsersStore.getState().resetWatchedUsers();
        vi.restoreAllMocks();
    });

    function actions() {
        if (!current) {
            throw new Error('Hook value is unavailable.');
        }
        return current.actions;
    }

    it('adds and removes explicitly based on the current watched state', async () => {
        await act(() => actions().toggleWatch());

        expect(mocks.appWatchedUsersAdd).toHaveBeenCalledWith(
            'usr_target',
            'Target',
            null
        );
        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();
        expect(useWatchedUsersStore.getState().userIds).toEqual({
            usr_target: 'Target'
        });
        expect(mocks.toastError).not.toHaveBeenCalled();

        await act(() => actions().toggleWatch());

        expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
            'usr_target',
            null
        );
        expect(useWatchedUsersStore.getState().userIds).toEqual({});
    });

    it('invalidates the watched-users query after a successful toggle', async () => {
        const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

        await act(() => actions().toggleWatch());

        expect(invalidateSpy).toHaveBeenCalledWith({
            queryKey: ['watched-users']
        });
    });

    it('falls back to the roster user id when the display name is empty', async () => {
        props.profile = { id: 'usr_target', displayName: '' };
        rerender();

        await act(() => actions().toggleWatch());

        expect(mocks.appWatchedUsersAdd).toHaveBeenCalledWith(
            'usr_target',
            'usr_target',
            null
        );
        expect(useWatchedUsersStore.getState().userIds).toEqual({
            usr_target: 'usr_target'
        });
    });

    it('does nothing when the watched list is not ready or the target is a friend', async () => {
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'loading',
            userIds: {}
        });

        await act(() => actions().toggleWatch());
        expect(mocks.appWatchedUsersAdd).not.toHaveBeenCalled();
        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();

        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready',
            userIds: {}
        });
        props.isFriend = true;
        rerender();

        await act(() => actions().toggleWatch());
        expect(mocks.appWatchedUsersAdd).not.toHaveBeenCalled();
        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();
    });

    it('shows an error toast without changing the cache when the command fails', async () => {
        const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
        mocks.appWatchedUsersAdd.mockRejectedValue(new Error('watch failed'));

        await act(() => actions().toggleWatch());

        expect(useWatchedUsersStore.getState().userIds).toEqual({});
        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'watch failed' })
        );
        expect(invalidateSpy).not.toHaveBeenCalled();
    });

    it('uses the pre-action watch label in the fallback error text', async () => {
        // 非 Error 异常走 fallback 文案；未关注时按 watch 键。
        mocks.appWatchedUsersAdd.mockRejectedValue('network down');

        await act(() => actions().toggleWatch());

        expect(mocks.toastError).toHaveBeenLastCalledWith(
            expect.objectContaining({
                title: 'dialog.user.toast.value_failed:dialog.user.actions.watch'
            })
        );

        // 已关注时按 unwatch 键。
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready',
            userIds: { usr_target: 'Target' }
        });
        mocks.appWatchedUsersRemove.mockRejectedValue('network down');

        await act(() => actions().toggleWatch());

        expect(mocks.toastError).toHaveBeenLastCalledWith(
            expect.objectContaining({
                title: 'dialog.user.toast.value_failed:dialog.user.actions.unwatch'
            })
        );
    });
});
