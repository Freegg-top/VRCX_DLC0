// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    instanceInviteSend: vi.fn(),
    requestInviteSend: vi.fn(),
    requestInvitePhotoSend: vi.fn(),
    boopSend: vi.fn(),
    boopDismiss: vi.fn(),
    instanceJoin: vi.fn(),
    inviteBatch: vi.fn(),
    toastAdd: vi.fn(),
    confirm: vi.fn(),
    boopPrompt: vi.fn(),
    presence: {} as Record<string, { location?: string }>
}));

// 只替换命令边界：friendActionService / inviteDeliveryService / launchService /
// useFeedFriendActions 全部跑真实实现，断言直接落在命令入参上。
vi.mock('@/platform/tauri/bindings', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/platform/tauri/bindings')>();
    return {
        ...actual,
        commands: {
            ...actual.commands,
            appNotificationInstanceInviteSend: mocks.instanceInviteSend,
            appNotificationBoopDismiss: mocks.boopDismiss,
            appInstanceInviteBatch: mocks.inviteBatch,
            appVrchatInstanceJoin: mocks.instanceJoin
        }
    };
});

vi.mock(
    '@/repositories/notificationPersistenceRepository',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@/repositories/notificationPersistenceRepository')
            >();
        return {
            ...actual,
            default: {
                ...actual.default,
                sendRequestInvite: mocks.requestInviteSend,
                sendRequestInvitePhoto: mocks.requestInvitePhotoSend,
                sendBoop: mocks.boopSend
            }
        };
    }
);

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/services/accountPresenceService', async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import('@/services/accountPresenceService')
        >();
    return {
        ...actual,
        getAccountPresenceSnapshot: () => mocks.presence,
        refreshAccountPresences: async () => {}
    };
});

import {
    boopFriend,
    deliverFriendBoop,
    requestInviteFromFriend
} from '@/services/friendActionService';
import {
    sendBoopToUser,
    sendInviteToLocation,
    sendInvitesToLocation,
    sendRequestInviteToUser
} from '@/services/inviteDeliveryService';
import { selfInviteToInstance } from '@/services/launchService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    FEED_ROW_OWNER_UNRESOLVED_MESSAGE,
    resolveFeedRowOwnerUserId
} from './feedRowActionIdentity';
import { useFeedFriendActions } from './useFeedFriendActions';

/** 活跃会话（usr_me）当前所在的实例。 */
const ACTIVE_LOCATION = 'wrld_active:12345~region(jp)';
/** 行 owner（usr_other）自己所在的实例 —— 聚合态邀请必须用它，而不是活跃会话的。 */
const OWNER_LOCATION = 'wrld_owner:99999~region(us)';

function seedAccounts(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map((userId) => ({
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
        order: userIds
    });
}

/** feed 投影行（聚合态查询的行带 ownerUserId）。 */
function rowTarget(ownerUserId?: string | null) {
    return {
        userId: 'usr_friend',
        displayName: 'Alice',
        ...(ownerUserId === undefined ? {} : { ownerUserId })
    };
}

describe('feed 行动作：严格按该行所属账号执行', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.presence = {};
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_me' });
        useRuntimeStore.getState().setGameState({
            isGameRunning: true,
            currentLocation: ACTIVE_LOCATION
        });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useFriendRosterStore.getState().resetRoster();
        useModalStore.setState({
            confirm: mocks.confirm,
            boopPrompt: mocks.boopPrompt
        });
        mocks.confirm.mockResolvedValue({ ok: true });
        mocks.boopPrompt.mockResolvedValue({ ok: true, value: null });
        mocks.instanceInviteSend.mockResolvedValue({ status: 'applied' });
        mocks.requestInviteSend.mockResolvedValue({});
        mocks.boopSend.mockResolvedValue({});
        mocks.boopDismiss.mockResolvedValue({ status: 'applied' });
        mocks.instanceJoin.mockResolvedValue({ status: 'selfInvited' });
        mocks.inviteBatch.mockResolvedValue({});
    });

    it('sends every row action as the row owner in the aggregate view', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        mocks.presence = { usr_other: { location: OWNER_LOCATION } };
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.requestFeedFriendInvite(
                rowTarget('usr_other')
            );
            await result.current.sendFeedFriendBoop(rowTarget('usr_other'));
            await result.current.sendFeedFriendInvite(rowTarget('usr_other'));
        });

        expect(mocks.requestInviteSend).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            params: {},
            actingUserId: 'usr_other'
        });
        expect(mocks.boopSend).toHaveBeenCalledWith({
            userId: 'usr_friend',
            emojiId: '',
            inventoryItemId: '',
            actingUserId: 'usr_other'
        });
        // 销的是行 owner 账号自己的 Boop 通知，不是活跃会话的（带 acting 身份）。
        expect(mocks.boopDismiss).toHaveBeenCalledWith({
            ownerUserId: 'usr_other',
            senderUserId: 'usr_friend',
            actingUserId: 'usr_other'
        });
        // 邀请从行 owner 自己的实例发出（不是活跃会话的实例）。
        expect(mocks.instanceInviteSend).toHaveBeenCalledWith(
            expect.objectContaining({
                receiverUserId: 'usr_friend',
                instanceId: OWNER_LOCATION,
                worldId: 'wrld_owner',
                actingUserId: 'usr_other'
            })
        );

        // 红线：身份既不是活跃账号，也不是 undefined。
        const identities = [
            mocks.requestInviteSend.mock.calls[0]?.[0]?.actingUserId,
            mocks.boopSend.mock.calls[0]?.[0]?.actingUserId,
            mocks.instanceInviteSend.mock.calls[0]?.[0]?.actingUserId
        ];
        expect(identities).toEqual(['usr_other', 'usr_other', 'usr_other']);
        expect(identities).not.toContain('usr_me');
        expect(identities).not.toContain(undefined);
    });

    it('refuses row actions when the row owner is missing', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.requestFeedFriendInvite(rowTarget(null));
            await result.current.sendFeedFriendBoop(rowTarget('   '));
            await result.current.sendFeedFriendInvite(rowTarget(undefined));
        });

        expect(mocks.requestInviteSend).not.toHaveBeenCalled();
        expect(mocks.boopSend).not.toHaveBeenCalled();
        expect(mocks.boopDismiss).not.toHaveBeenCalled();
        expect(mocks.instanceInviteSend).not.toHaveBeenCalled();
        // 连确认框都不弹：拒绝发生在发命令之前。
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(mocks.boopPrompt).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: FEED_ROW_OWNER_UNRESOLVED_MESSAGE
        });
    });

    it('uses the session context for rows owned by the session account', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.sendFeedFriendInvite(rowTarget('usr_me'));
        });

        expect(mocks.instanceInviteSend).toHaveBeenCalledWith(
            expect.objectContaining({
                actingUserId: 'usr_me',
                worldId: 'wrld_active'
            })
        );
    });

    it('refuses to invite from another account whose own instance is unknown', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        mocks.presence = {};
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.sendFeedFriendInvite(rowTarget('usr_other'));
        });

        expect(mocks.instanceInviteSend).not.toHaveBeenCalled();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.feed.error.cannot_invite_no_current_vrchat_location_is_available'
        });
    });

    it('keeps the focused-account behaviour unchanged', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        mocks.presence = { usr_other: { location: OWNER_LOCATION } };
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.requestFeedFriendInvite(
                rowTarget('usr_other')
            );
            await result.current.sendFeedFriendBoop(rowTarget('usr_other'));
            // 聚焦态的行即使没有 owner 也照旧执行（身份 = 聚焦账号）。
            await result.current.requestFeedFriendInvite(rowTarget(undefined));
        });

        expect(mocks.requestInviteSend).toHaveBeenNthCalledWith(1, {
            receiverUserId: 'usr_friend',
            params: {},
            actingUserId: 'usr_other'
        });
        expect(mocks.boopSend).toHaveBeenCalledWith({
            userId: 'usr_friend',
            emojiId: '',
            inventoryItemId: '',
            actingUserId: 'usr_other'
        });
        expect(mocks.requestInviteSend).toHaveBeenNthCalledWith(2, {
            receiverUserId: 'usr_friend',
            params: {},
            actingUserId: 'usr_other'
        });
    });

    // —— 聚焦非活跃账号：邀请位置按 acting 账号走（与聚合态行 owner 同款）——
    it("invites from the focused account's own instance", async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        mocks.presence = { usr_other: { location: OWNER_LOCATION } };
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.sendFeedFriendInvite(rowTarget('usr_other'));
        });

        expect(mocks.instanceInviteSend).toHaveBeenCalledWith(
            expect.objectContaining({
                receiverUserId: 'usr_friend',
                // 位置来自聚焦账号的 presence，而不是活跃会话的当前实例。
                instanceId: OWNER_LOCATION,
                worldId: 'wrld_owner',
                actingUserId: 'usr_other'
            })
        );
    });

    it('refuses to invite when the focused account has no known instance', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        mocks.presence = {};
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.sendFeedFriendInvite(rowTarget('usr_other'));
        });

        expect(mocks.instanceInviteSend).not.toHaveBeenCalled();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.feed.error.cannot_invite_no_current_vrchat_location_is_available'
        });
    });

    it('keeps the session instance when focusing the active account', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.sendFeedFriendInvite(rowTarget('usr_me'));
        });

        expect(mocks.instanceInviteSend).toHaveBeenCalledWith(
            expect.objectContaining({
                instanceId: ACTIVE_LOCATION,
                worldId: 'wrld_active'
            })
        );
        expect(mocks.instanceInviteSend.mock.calls[0]?.[0]).not.toHaveProperty(
            'actingUserId'
        );
    });

    it('treats the focused account as "self" for row invites', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        mocks.presence = { usr_other: { location: OWNER_LOCATION } };
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.sendFeedFriendInvite({
                userId: 'usr_other',
                displayName: 'Other'
            });
        });

        expect(mocks.instanceInviteSend).not.toHaveBeenCalled();
        expect(mocks.confirm).not.toHaveBeenCalled();
    });

    it('changes nothing for a single-account user', async () => {
        seedAccounts(['usr_me']);
        const { result } = renderHook(() => useFeedFriendActions());

        await act(async () => {
            await result.current.requestFeedFriendInvite(rowTarget(undefined));
            await result.current.sendFeedFriendBoop(rowTarget(undefined));
            await result.current.sendFeedFriendInvite(rowTarget(undefined));
        });

        expect(mocks.requestInviteSend).toHaveBeenCalledWith({
            receiverUserId: 'usr_friend',
            params: {}
        });
        expect(mocks.boopSend).toHaveBeenCalledWith({
            userId: 'usr_friend',
            emojiId: '',
            inventoryItemId: ''
        });
        expect(mocks.instanceInviteSend).toHaveBeenCalledWith(
            expect.objectContaining({ worldId: 'wrld_active' })
        );
        expect(mocks.instanceInviteSend.mock.calls[0]?.[0]).not.toHaveProperty(
            'actingUserId'
        );
    });

    // —— 回归：既有调用方（好友行菜单 / 玩家资料卡 / 收藏）聚合态不传身份 → 仍然锁定 ——
    it('still locks callers that pass no identity in the aggregate view', async () => {
        seedAccounts(['usr_me', 'usr_other']);

        await requestInviteFromFriend({ id: 'usr_friend', label: 'Alice' });
        await boopFriend({ id: 'usr_friend', label: 'Alice' });
        await deliverFriendBoop('usr_friend', null);
        await sendInviteToLocation({
            receiverUserId: 'usr_friend',
            instanceId: ACTIVE_LOCATION,
            worldId: 'wrld_active',
            rsvp: true
        });
        await sendRequestInviteToUser({ receiverUserId: 'usr_friend' });
        await sendBoopToUser({ userId: 'usr_friend' });
        await selfInviteToInstance(ACTIVE_LOCATION);
        await expect(
            sendInvitesToLocation({
                receiverUserIds: ['usr_friend'],
                location: ACTIVE_LOCATION
            })
        ).rejects.toThrow();

        expect(mocks.requestInviteSend).not.toHaveBeenCalled();
        expect(mocks.boopSend).not.toHaveBeenCalled();
        expect(mocks.boopDismiss).not.toHaveBeenCalled();
        expect(mocks.instanceInviteSend).not.toHaveBeenCalled();
        expect(mocks.inviteBatch).not.toHaveBeenCalled();
        expect(mocks.instanceJoin).not.toHaveBeenCalled();
        expect(mocks.confirm).not.toHaveBeenCalled();
        expect(mocks.boopPrompt).not.toHaveBeenCalled();
    });

    it('treats a blank explicit identity as missing', async () => {
        seedAccounts(['usr_me', 'usr_other']);

        await requestInviteFromFriend({
            id: 'usr_friend',
            label: 'Alice',
            actingUserId: '   '
        });
        await boopFriend({
            id: 'usr_friend',
            label: 'Alice',
            actingUserId: ''
        });

        expect(mocks.requestInviteSend).not.toHaveBeenCalled();
        expect(mocks.boopSend).not.toHaveBeenCalled();
    });

    it('treats the row owner as "self" when an explicit identity is given', async () => {
        seedAccounts(['usr_me', 'usr_other']);

        await boopFriend({
            id: 'usr_other',
            label: 'Other',
            actingUserId: 'usr_other'
        });

        expect(mocks.boopPrompt).not.toHaveBeenCalled();
        expect(mocks.boopSend).not.toHaveBeenCalled();
    });

    it('refuses a self-invite that cannot be sent as the row owner', async () => {
        seedAccounts(['usr_me', 'usr_other']);

        await expect(
            selfInviteToInstance(ACTIVE_LOCATION, '', 'usr_other')
        ).rejects.toThrow();
        expect(mocks.instanceJoin).not.toHaveBeenCalled();

        // 行 owner 就是提供会话的账号：主会话执行等价于以该账号执行。
        await selfInviteToInstance(ACTIVE_LOCATION, '', 'usr_me');
        expect(mocks.instanceJoin).toHaveBeenCalledWith({
            location: ACTIVE_LOCATION,
            shortName: '',
            mode: 'selfInviteOnly'
        });
    });
});

describe('resolveFeedRowOwnerUserId', () => {
    it('normalizes missing and blank owners to an empty string', () => {
        expect(resolveFeedRowOwnerUserId({ ownerUserId: ' usr_other ' })).toBe(
            'usr_other'
        );
        expect(resolveFeedRowOwnerUserId({ ownerUserId: '   ' })).toBe('');
        expect(resolveFeedRowOwnerUserId({ ownerUserId: null })).toBe('');
        expect(resolveFeedRowOwnerUserId({})).toBe('');
        expect(resolveFeedRowOwnerUserId(null)).toBe('');
    });
});
