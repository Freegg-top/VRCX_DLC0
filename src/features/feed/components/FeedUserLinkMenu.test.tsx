// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/launch/LaunchModeContextMenuGroup', () => ({
    LaunchModeContextMenuGroup: () => null
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: { getUserProfile: vi.fn().mockResolvedValue(null) }
}));

import type { FeedFriendActions, FeedRow } from '@/components/feed/feedTypes';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { FeedUserLink } from './FeedTableParts';

const INVITE = 'dialog.user.actions.invite';
const REQUEST_INVITE = 'dialog.user.actions.request_invite';
const SEND_BOOP = 'dialog.user.actions.send_boop';
const SELF_INVITE = 'dialog.launch.self_invite';

function createActions(
    overrides: Partial<FeedFriendActions> = {}
): FeedFriendActions {
    return {
        canSendInviteFromFeed: false,
        canBoopFromFeed: false,
        isFeedUserHidden: () => false,
        addFeedHiddenUser: async () => {},
        removeFeedHiddenUser: async () => {},
        canUseFeedFriendLocation: () => true,
        selfInviteFeedFriendLocation: async () => {},
        sendFeedFriendInvite: async () => {},
        requestFeedFriendInvite: async () => {},
        sendFeedFriendBoop: async () => {},
        openFeedNewInstance: () => {},
        ...overrides
    };
}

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
        identities: userIds.map((userId, index) => ({
            userId,
            slot: ((index % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6,
            abbreviation: userId.slice(-2).toUpperCase(),
            abbreviationKind: 'latin' as const
        })),
        order: userIds
    });
}

async function openMenu(row: FeedRow, actions: FeedFriendActions) {
    render(<FeedUserLink actions={actions} row={row} />);
    fireEvent.contextMenu(screen.getByRole('button'));
    await screen.findByText(INVITE);
}

function menuItem(label: string): HTMLElement {
    const item = Array.from(
        document.querySelectorAll('[data-slot="context-menu-item"]')
    ).find((element) => element.textContent?.trim() === label);
    if (!item) {
        throw new Error(`menu item not found: ${label}`);
    }
    return item as HTMLElement;
}

function isDisabled(item: HTMLElement): boolean {
    return (
        item.hasAttribute('data-disabled') ||
        item.getAttribute('aria-disabled') === 'true'
    );
}

describe('FeedUserLink 行菜单（聚合态）', () => {
    beforeEach(() => {
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_me' });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useFriendRosterStore.getState().resetRoster();
    });

    afterEach(() => {
        cleanup();
    });

    it('enables the row actions and names the acting account', async () => {
        seedAccounts(['usr_me', 'usr_other']);

        await openMenu(
            {
                userId: 'usr_friend',
                displayName: 'Alice',
                ownerUserId: 'usr_other'
            },
            createActions()
        );

        expect(isDisabled(menuItem(INVITE))).toBe(false);
        expect(isDisabled(menuItem(REQUEST_INVITE))).toBe(false);
        expect(isDisabled(menuItem(SEND_BOOP))).toBe(false);
        // 菜单里点名「这条动作用哪个账号执行」。
        expect(
            document
                .querySelector('[data-feed-action-account]')
                ?.getAttribute('data-feed-action-account')
        ).toBe('usr_other');
        expect(document.querySelector('[data-feed-row-owner-hint]')).toBeNull();
        // 自我邀请的命令没有身份字段：聚合态仍然锁定并给出提示。
        expect(isDisabled(menuItem(SELF_INVITE))).toBe(true);
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
    });

    it('disables the row actions when the row owner is missing', async () => {
        seedAccounts(['usr_me', 'usr_other']);

        await openMenu(
            { userId: 'usr_friend', displayName: 'Alice' },
            createActions()
        );

        expect(isDisabled(menuItem(INVITE))).toBe(true);
        expect(isDisabled(menuItem(REQUEST_INVITE))).toBe(true);
        expect(isDisabled(menuItem(SEND_BOOP))).toBe(true);
        expect(
            document.querySelector('[data-feed-row-owner-hint]')
        ).not.toBeNull();
        expect(document.querySelector('[data-feed-action-account]')).toBeNull();
    });

    it('keeps the row owner on the action target when a roster friend exists', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_me',
            friendsById: {
                usr_friend: { id: 'usr_friend', displayName: 'Alice' }
            }
        });
        const sendFeedFriendInvite = vi.fn(async () => {});
        const sendFeedFriendBoop = vi.fn(async () => {});
        const row = {
            userId: 'usr_friend',
            displayName: 'Alice',
            ownerUserId: 'usr_other'
        };

        // 每次只点一项：点击后菜单会关闭，第二个菜单项已卸载。
        await openMenu(
            row,
            createActions({ sendFeedFriendInvite, sendFeedFriendBoop })
        );
        fireEvent.click(menuItem(INVITE));
        expect(sendFeedFriendInvite).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'usr_friend',
                displayName: 'Alice',
                ownerUserId: 'usr_other'
            })
        );

        cleanup();
        await openMenu(
            row,
            createActions({ sendFeedFriendInvite, sendFeedFriendBoop })
        );
        fireEvent.click(menuItem(SEND_BOOP));
        expect(sendFeedFriendBoop).toHaveBeenCalledWith(
            expect.objectContaining({ ownerUserId: 'usr_other' })
        );
    });

    it('renders no aggregate-only DOM in the focused view', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        await openMenu(
            {
                userId: 'usr_friend',
                displayName: 'Alice',
                ownerUserId: 'usr_other'
            },
            createActions({
                canSendInviteFromFeed: true,
                canBoopFromFeed: true
            })
        );

        expect(isDisabled(menuItem(INVITE))).toBe(false);
        expect(isDisabled(menuItem(SEND_BOOP))).toBe(false);
        expect(document.querySelector('[data-feed-action-account]')).toBeNull();
        expect(document.querySelector('[data-feed-row-owner-hint]')).toBeNull();
        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
    });

    it('drops the session invite gate when focusing another account', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        // 活跃会话不在可邀请的实例里：聚焦账号的邀请位置由 hook 按 presence 解析，
        // 所以菜单项不能被活跃会话的门禁掉。
        await openMenu(
            {
                userId: 'usr_friend',
                displayName: 'Alice',
                ownerUserId: 'usr_other'
            },
            createActions({ canSendInviteFromFeed: false })
        );

        expect(isDisabled(menuItem(INVITE))).toBe(false);
        // Boop 的门保持既有语义（仍看活跃会话）。
        expect(isDisabled(menuItem(SEND_BOOP))).toBe(true);
    });

    it('keeps the session invite gate when focusing the active account', async () => {
        seedAccounts(['usr_me', 'usr_other']);
        useAccountScopeStore.getState().setFocusedUserId('usr_me');

        await openMenu(
            {
                userId: 'usr_friend',
                displayName: 'Alice',
                ownerUserId: 'usr_me'
            },
            createActions({ canSendInviteFromFeed: false })
        );

        expect(isDisabled(menuItem(INVITE))).toBe(true);
    });
});
