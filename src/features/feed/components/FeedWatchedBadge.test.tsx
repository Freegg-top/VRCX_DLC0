// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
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
import { useWatchedUsersStore } from '@/state/watchedUsersStore';

import { FeedUserLink } from './FeedTableParts';

const WATCHED_BADGE = 'view.feed.watched_badge';

function createActions(): FeedFriendActions {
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
        openFeedNewInstance: () => {}
    };
}

function watchedRow(overrides: Partial<FeedRow> = {}): FeedRow {
    return {
        created_at: '2026-08-11T00:00:00Z',
        type: 'GPS',
        userId: 'usr_watched',
        displayName: 'Watched One',
        location: 'wrld_1:1234',
        ...overrides
    };
}

function renderRow(row: FeedRow) {
    return render(<FeedUserLink actions={createActions()} row={row} />);
}

function badge() {
    return document.querySelector('[data-feed-watched-badge]');
}

describe('watched badge on feed rows', () => {
    beforeEach(() => {
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_me' });
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useFriendRosterStore.getState().resetRoster();
        // 名单已就绪：行组件不会再去拉取（单测里没有 IPC）。
        useWatchedUsersStore.setState({
            ownerId: 'usr_me',
            status: 'ready',
            userIds: { usr_watched: 'Watched One' }
        });
    });

    afterEach(() => {
        cleanup();
        useWatchedUsersStore.getState().resetWatchedUsers();
    });

    it('marks a watched player who is not a friend', () => {
        renderRow(watchedRow());

        expect(badge()).not.toBeNull();
        expect(screen.getByText(WATCHED_BADGE)).not.toBeNull();
        // 徽标紧跟名字：同一个按钮里，名字在前。
        const button = screen.getByRole('button');
        expect(button.textContent).toBe(`Watched One${WATCHED_BADGE}`);
    });

    it('does not mark a watched player who is a friend', () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_me',
            friendsById: {
                usr_watched: {
                    id: 'usr_watched',
                    displayName: 'Watched One',
                    username: 'watched'
                }
            }
        });

        renderRow(watchedRow());

        expect(badge()).toBeNull();
        expect(screen.queryByText(WATCHED_BADGE)).toBeNull();
    });

    it('does not mark a player who is not watched', () => {
        renderRow(watchedRow({ userId: 'usr_other', displayName: 'Other' }));

        expect(badge()).toBeNull();
    });

    it('does not mark rows owned by another account', () => {
        // 关注名单按账号隔离：活跃账号的关注状态不能标到别的账号的行上。
        renderRow(watchedRow({ ownerUserId: 'usr_other' }));

        expect(badge()).toBeNull();
    });

    it('marks rows owned by the active account', () => {
        renderRow(watchedRow({ ownerUserId: 'usr_me' }));

        expect(badge()).not.toBeNull();
    });

    it('marks watched mutual friend rows too', () => {
        renderRow(
            watchedRow({
                type: 'MutualFriend',
                friendId: 'usr_friend',
                friendDisplayName: 'Friend'
            })
        );

        expect(badge()).not.toBeNull();
    });
});
