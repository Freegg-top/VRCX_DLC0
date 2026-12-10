// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppToastOptions } from '@/services/toastService';

import type { NotificationRow } from './notificationPageTypes';

const mocks = vi.hoisted(() => ({
    acceptFriendRequest: vi.fn(),
    confirm: vi.fn(),
    deleteNotification: vi.fn(),
    hideRemote: vi.fn(),
    markSeen: vi.fn(),
    openImagePreview: vi.fn(),
    reload: vi.fn(),
    sendBoopReply: vi.fn(),
    sendButtonResponse: vi.fn(),
    sendInviteResponse: vi.fn(),
    signalFriendLogChanged: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    toastWarning: vi.fn()
}));

vi.mock('@/services/toastService', () => ({
    toast: {
        add: (options: AppToastOptions) => {
            switch (options.type) {
                case 'error':
                    return mocks.toastError(options);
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

vi.mock('@/state/modalStore', () => ({
    useModalStore: (
        selector: (state: {
            confirm: typeof mocks.confirm;
            openImagePreview: typeof mocks.openImagePreview;
        }) => unknown
    ) =>
        selector({
            confirm: mocks.confirm,
            openImagePreview: mocks.openImagePreview
        })
}));

vi.mock('@/services/vrcNotificationService', () => ({
    markVrcNotificationRead: mocks.markSeen
}));

// 动作身份解析要读通知 store（按行的归属账号发动作），
// store 会 import 仓库里的常量 —— 这里保留原模块的具名导出，只替换 default。
vi.mock(
    '@/repositories/notificationPersistenceRepository',
    async (importOriginal) => ({
        ...(await importOriginal<
            typeof import('@/repositories/notificationPersistenceRepository')
        >()),
        default: {
            deleteNotification: mocks.deleteNotification
        }
    })
);

vi.mock('@/services/friendLogMutationService', () => ({
    signalFriendLogChanged: mocks.signalFriendLogChanged
}));

vi.mock('@/services/notificationActionService', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('@/services/notificationActionService')
    >()),
    acceptFriendRequestNotification: mocks.acceptFriendRequest,
    acceptRequestInviteNotification: vi.fn(),
    hideRemoteAndExpireNotification: mocks.hideRemote,
    sendBoopReplyNotification: mocks.sendBoopReply,
    sendInviteResponseNotification: mocks.sendInviteResponse,
    sendNotificationButtonResponse: mocks.sendButtonResponse
}));

vi.mock('@/services/dialogService', () => ({
    openAvatarDialog: vi.fn(),
    openGroupDialog: vi.fn(),
    openUserDialog: vi.fn(),
    openWorldDialog: vi.fn()
}));

vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (value: string) => value,
    openExternalLink: vi.fn()
}));

import { PlatformCommandError } from '@/platform/tauri/errors';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { useNotificationActions } from './useNotificationActions';

const notification: NotificationRow = {
    id: 'not_1',
    type: 'friendRequest',
    senderUsername: 'Friend',
    version: 3
};

const BACKEND_TEXT = '该账号凭据已过期，请重新登录';

/** 平台层包装后的命令错误：message 带命令名前缀，原文在结构化 payload 里。 */
function commandError(command: string, message = BACKEND_TEXT) {
    const rawError = { code: 'custom', message };
    const error = new PlatformCommandError(
        { code: 'custom', message },
        rawError
    );
    error.message = `Tauri command failed: ${command}: ${message}`;
    return error;
}

/** 把通知行登记到 store 的 owner 桶里（行 owner 是动作身份的唯一来源）。 */
function seedNotificationOwner(
    ownerUserId: string,
    row: NotificationRow = notification
) {
    useVrcNotificationStore.setState({
        rowsByOwner: { [ownerUserId]: [row] }
    });
}

function seedMultiAccount({
    focusedUserId = null
}: { focusedUserId?: string | null } = {}) {
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({
        accounts: [{ userId: 'usr_self' }, { userId: 'usr_other' }] as never,
        order: ['usr_self', 'usr_other']
    });
    useAccountScopeStore.setState({ focusedUserId });
}

function renderActions() {
    return renderHook(() =>
        useNotificationActions({
            canInviteFromCurrentLocation: true,
            currentInviteLocation: 'wrld_target:12345',
            currentUserId: 'usr_self',
            notificationTypeLabel: () => 'Friend request',
            reload: mocks.reload,
            setBoopReplyRequest: vi.fn(),
            setInviteResponseRequest: vi.fn()
        })
    );
}

describe('useNotificationActions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // 默认：单账号 + 行归属活跃账号（既有行为）。
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({
            accounts: [],
            order: []
        });
        useAccountScopeStore.setState({ focusedUserId: null });
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_self' });
        seedNotificationOwner('usr_self');
    });

    it('leaves a notification untouched when delete confirmation is cancelled', async () => {
        mocks.confirm.mockResolvedValue({ ok: false, reason: 'cancelled' });
        const { result } = renderActions();

        await act(async () => result.current.deleteNotification(notification));

        expect(mocks.deleteNotification).not.toHaveBeenCalled();
        expect(mocks.reload).not.toHaveBeenCalled();
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('reloads only after a confirmed notification delete succeeds', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.deleteNotification.mockResolvedValue(undefined);
        const { result } = renderActions();

        await act(async () => result.current.deleteNotification(notification));

        expect(mocks.deleteNotification).toHaveBeenCalledWith({
            id: 'not_1',
            userId: 'usr_self'
        });
        expect(
            mocks.deleteNotification.mock.invocationCallOrder[0]
        ).toBeLessThan(mocks.reload.mock.invocationCallOrder[0]);
        expect(mocks.toastSuccess).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'success',
                title: 'view.notification.success.notification_log_entry_deleted'
            })
        );
    });

    it('warns that a read stayed local when VRChat could not be updated', async () => {
        mocks.markSeen.mockResolvedValue({
            remoteFailed: true,
            message: 'HTTP 500'
        });
        const { result } = renderActions();

        await act(async () => result.current.markSeen(notification));

        expect(mocks.markSeen).toHaveBeenCalledWith(notification);
        expect(mocks.toastWarning).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.notifications.toast.marked_read_locally_only',
                description: 'HTTP 500'
            })
        );
    });

    it('stays quiet when a read reaches VRChat', async () => {
        mocks.markSeen.mockResolvedValue({ remoteFailed: false, message: '' });
        const { result } = renderActions();

        await act(async () => result.current.markSeen(notification));

        expect(mocks.toastWarning).not.toHaveBeenCalled();
        expect(mocks.toastError).not.toHaveBeenCalled();
    });

    it('asks to ignore rather than decline when hiding a friend request', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.hideRemote.mockResolvedValue(undefined);
        const { result } = renderActions();

        await act(async () => result.current.hideNotification(notification));

        expect(mocks.confirm).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.notifications.modal.ignore_friend_request',
                confirmText: 'view.notifications.modal.ignore'
            })
        );
        expect(mocks.hideRemote).toHaveBeenCalledOnce();
        expect(mocks.toastSuccess).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.notification.success.friend_request_ignored'
            })
        );
    });

    it('reports partial friend-request success and refreshes friend facts', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.acceptFriendRequest.mockResolvedValue({
            status: 'accepted',
            outcome: { status: 'remoteOkLocalFailed' }
        });
        const { result } = renderActions();

        await act(async () => result.current.acceptFriendRequest(notification));

        expect(mocks.reload).toHaveBeenCalledOnce();
        expect(mocks.signalFriendLogChanged).toHaveBeenCalledOnce();
        expect(mocks.toastWarning).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'warning',
                title: 'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
            })
        );
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('reloads after a failed button response so remote state is reconciled', async () => {
        mocks.sendButtonResponse.mockRejectedValue(new Error('send failed'));
        const { result } = renderActions();

        await act(async () =>
            result.current.sendNotificationResponse(notification, {
                type: 'button',
                label: 'Accept',
                data: 'accept'
            })
        );

        expect(mocks.reload).toHaveBeenCalledOnce();
        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error', title: 'send failed' })
        );
    });

    it('reports a sent invite response as sent when the follow-up refresh fails', async () => {
        mocks.sendInviteResponse.mockResolvedValue({ sentPhoto: false });
        mocks.reload.mockRejectedValue(new Error('sync failed'));
        seedNotificationOwner('usr_self', {
            id: 'not_request',
            type: 'requestInvite'
        } as NotificationRow);
        const { result } = renderActions();

        await act(async () =>
            result.current.sendInviteResponseSlot({
                imageData: '',
                notification: { id: 'not_request', type: 'requestInvite' },
                row: { slot: 2 }
            })
        );

        expect(mocks.sendInviteResponse).toHaveBeenCalledWith(
            expect.objectContaining({ responseSlot: 2 })
        );
        expect(mocks.toastSuccess).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.notifications.toast.invite_response_sent'
            })
        );
    });

    it('ignores repeat actions on a notification while one is still running', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        let finishHide!: () => void;
        mocks.hideRemote.mockReturnValue(
            new Promise<void>((resolve) => {
                finishHide = resolve;
            })
        );
        const { result } = renderActions();

        let first!: Promise<void>;
        await act(async () => {
            first = result.current.hideNotification(notification, {
                skipConfirm: true
            });
            await Promise.resolve();
        });
        expect(result.current.pendingNotificationKeys.has('not_1')).toBe(true);

        await act(async () =>
            result.current.hideNotification(notification, {
                skipConfirm: true
            })
        );
        expect(mocks.hideRemote).toHaveBeenCalledTimes(1);

        await act(async () => {
            finishHide();
            await first;
        });
        expect(result.current.pendingNotificationKeys.has('not_1')).toBe(false);
    });
    it('replies as the notification owner account in aggregate mode', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.hideRemote.mockResolvedValue(undefined);
        seedMultiAccount();
        seedNotificationOwner('usr_other');
        const { result } = renderActions();

        await act(async () => result.current.hideNotification(notification));

        expect(mocks.hideRemote).toHaveBeenCalledWith(
            expect.objectContaining({ currentUserId: 'usr_other' })
        );
    });

    it('accepts a friend request as the notification owner account', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.acceptFriendRequest.mockResolvedValue({
            status: 'accepted',
            outcome: { status: 'applied' }
        });
        seedMultiAccount();
        seedNotificationOwner('usr_other');
        const { result } = renderActions();

        await act(async () => result.current.acceptFriendRequest(notification));

        expect(mocks.acceptFriendRequest).toHaveBeenCalledWith({
            notification,
            ownerUserId: 'usr_other'
        });
    });

    it('refuses to act when the row owner cannot be resolved', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        useVrcNotificationStore.setState({ rowsByOwner: {} });
        const { result } = renderActions();

        await act(async () => result.current.hideNotification(notification));

        expect(mocks.hideRemote).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: expect.stringContaining('owner account')
            })
        );
    });

    it('refuses to mark a row read when the row owner cannot be resolved', async () => {
        useVrcNotificationStore.setState({ rowsByOwner: {} });
        const { result } = renderActions();

        await act(async () => result.current.markSeen(notification));

        expect(mocks.markSeen).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' })
        );
    });

    it('keeps using the row owner when an account is focused', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.hideRemote.mockResolvedValue(undefined);
        seedMultiAccount({ focusedUserId: 'usr_self' });
        seedNotificationOwner('usr_other');
        const { result } = renderActions();

        await act(async () => result.current.hideNotification(notification));

        expect(mocks.hideRemote).toHaveBeenCalledWith(
            expect.objectContaining({ currentUserId: 'usr_other' })
        );
    });

    it('surfaces the backend message when the row belongs to another account', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        mocks.hideRemote.mockRejectedValue(
            commandError('app__notification_hide_and_expire')
        );
        seedMultiAccount();
        seedNotificationOwner('usr_other');
        const { result } = renderActions();

        await act(async () => result.current.hideNotification(notification));

        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error', title: BACKEND_TEXT })
        );
    });

    it('keeps the legacy message for rows owned by the session account', async () => {
        mocks.confirm.mockResolvedValue({ ok: true, value: undefined });
        const error = commandError('app__notification_hide_and_expire');
        mocks.hideRemote.mockRejectedValue(error);
        const { result } = renderActions();

        await act(async () => result.current.hideNotification(notification));

        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error', title: error.message })
        );
    });

    it('hands the backend message to the boop dialog when acting as another account', async () => {
        mocks.sendBoopReply.mockRejectedValue(
            commandError('app__notification_boop_reply')
        );
        seedMultiAccount();
        seedNotificationOwner('usr_other');
        const { result } = renderActions();

        await expect(
            result.current.sendBoopReply(notification, null)
        ).rejects.toThrow(BACKEND_TEXT);
        expect(mocks.reload).not.toHaveBeenCalled();
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('rethrows the original boop error for rows owned by the session account', async () => {
        const error = commandError('app__notification_boop_reply');
        mocks.sendBoopReply.mockRejectedValue(error);
        const { result } = renderActions();

        await expect(
            result.current.sendBoopReply(notification, null)
        ).rejects.toBe(error);
    });
});
