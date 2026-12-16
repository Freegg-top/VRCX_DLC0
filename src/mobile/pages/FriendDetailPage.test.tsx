// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import type { AccountFriendEntry } from '../bindings';
import {
    resetProfileTabCache,
    resetProfileTabCountsCache
} from '../components/profile/useProfileTabData';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFriendDetailStore } from '../state/mobileFriendDetailStore';
import { FriendDetailPage } from './FriendDetailPage';

/**
 * 资料页的落点：好友（名册行）、非好友（只有远端档案）、找不到该用户，
 * 以及多账号下的聚合只读 / 拿不到行归属账号。
 *
 * 这里只验证「页面渲染什么」，不碰后端：资料控制器换成空实现，
 * 资料 / 名册 / 账号范围直接写进 store。
 */
vi.mock('../runtime/mobileFriendDetailController', () => ({
    loadMobileFriendDetail: vi.fn()
}));

const tabCountsGet = vi.fn();
const userGet = vi.fn();
const bioList = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appUserDialogTabCountsGet: (...args: unknown[]) =>
            tabCountsGet(...args),
        appVrchatUserGet: (...args: unknown[]) => userGet(...args),
        appFriendProfileBioList: (...args: unknown[]) => bioList(...args)
    }
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        normalize: (json: unknown) => json
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: (selector: (state: unknown) => unknown) =>
        selector({ auth: { currentUserId: 'usr_self' } })
}));

function renderPage(userId: string) {
    return render(
        <MemoryRouter initialEntries={[`/friend/${userId}`]}>
            <Routes>
                <Route path="/friend/:userId" element={<FriendDetailPage />} />
            </Routes>
        </MemoryRouter>
    );
}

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

function hydrateScope(
    accounts: MobileScopeAccount[],
    rostersByOwner: Record<
        string,
        { rowsById: Record<string, AccountFriendEntry> }
    > = {}
) {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner
    });
}

const REMOTE_PROFILE = {
    id: 'usr_stranger',
    displayName: 'Stranger',
    username: 'stranger',
    iconUrl: 'https://example.invalid/avatar.png',
    status: 'join me',
    statusDescription: '来玩',
    bio: 'hello',
    bioLinks: ['https://example.invalid'],
    date_joined: '2023-01-01T00:00:00Z',
    $trustLevel: 'Known User',
    $platform: 'android',
    ageVerified: true
};

describe('FriendDetailPage', () => {
    beforeEach(() => {
        useFriendRosterStore.getState().resetRoster();
        useMobileFriendDetailStore.getState().reset();
        useMobileAccountScopeStore.getState().reset();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        resetProfileTabCache();
        resetProfileTabCountsCache();
        tabCountsGet.mockReset().mockResolvedValue({});
        userGet.mockReset().mockResolvedValue({
            status: 200,
            data: JSON.stringify({ id: 'usr_friend', displayName: 'Friend' })
        });
        bioList.mockReset().mockResolvedValue([]);
        // 默认单账号（只有当前会话账号）。
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    afterEach(() => {
        cleanup();
    });

    it('shows a read-only card for a non-friend with a remote profile', () => {
        useMobileFriendDetailStore
            .getState()
            .setProfile('usr_stranger', REMOTE_PROFILE);

        renderPage('usr_stranger');

        expect(screen.getByText('Stranger')).toBeTruthy();
        expect(screen.getByText('@stranger')).toBeTruthy();
        // 明确标出「非好友」，且不列任何操作入口。
        expect(screen.getByText('friends.detail_not_friend')).toBeTruthy();
        expect(screen.queryByText('friends.detail_future_title')).toBeNull();
        expect(screen.getByText('friends.detail_not_friend_note')).toBeTruthy();
        // 档案字段照常展示（状态 / 简介 / 信任等级）。
        expect(screen.getByText('friends.status_join_me')).toBeTruthy();
        expect(screen.getByText('hello')).toBeTruthy();
        expect(screen.getByText('friends.trust_known_user')).toBeTruthy();
        expect(screen.getByText('friends.detail_yes')).toBeTruthy();
        // 非好友没有好友编号 / 好友时长 / 所在位置。
        expect(screen.queryByText('friends.detail_friend_number')).toBeNull();
        expect(screen.queryByText('friends.detail_friend_duration')).toBeNull();
        expect(screen.queryByText('friends.detail_location')).toBeNull();
    });

    it('says the user was not found when the profile cannot be loaded', () => {
        useMobileFriendDetailStore.getState().setProfileError('usr_missing');

        renderPage('usr_missing');

        expect(screen.getByText('friends.detail_not_found')).toBeTruthy();
        expect(screen.getByText('friends.detail_not_found_hint')).toBeTruthy();
        // 不是「没有匹配的好友」这种误导文案。
        expect(screen.queryByText('friends.empty_filtered')).toBeNull();
    });

    it('keeps the friend card when the roster has a row for the user', () => {
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: 'Friend',
                    username: 'friend',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: '',
                    tags: ['system_trust_basic']
                }
            },
            presenceById: {},
            generation: 1
        });
        useMobileFriendDetailStore.getState().setProfile('usr_friend', {
            id: 'usr_friend',
            displayName: 'Friend'
        });

        renderPage('usr_friend');

        expect(screen.getByText('Friend')).toBeTruthy();
        expect(screen.queryByText('friends.detail_not_friend')).toBeNull();
        expect(screen.getByText('friends.detail_future_title')).toBeTruthy();
        // 单账号：页签计数按主会话身份取。
        expect(tabCountsGet).toHaveBeenCalledWith(
            { userId: 'usr_friend', includeMutualFriends: true },
            null
        );
        // 远端档案走主会话原路径（控制器），不带动作身份。
        expect(userGet).not.toHaveBeenCalled();
    });

    it('is read-only in the merged view and drops the write action list', () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: 'Friend',
                    username: 'friend',
                    status: 'active',
                    statusDescription: '',
                    iconUrl: '',
                    tags: ['system_trust_basic']
                }
            },
            presenceById: {},
            generation: 1
        });
        useMobileFriendDetailStore.getState().setProfile('usr_friend', {
            id: 'usr_friend',
            displayName: 'Friend'
        });

        renderPage('usr_friend');

        expect(screen.getByText('friends.detail_readonly')).toBeTruthy();
        expect(screen.getByText('friends.detail_readonly_note')).toBeTruthy();
        // 聚合态不列任何写操作入口。
        expect(screen.queryByText('friends.detail_future_title')).toBeNull();
        expect(screen.queryByText('friends.detail_future_invite')).toBeNull();
        // 备注按会话账号存：聚合视图里不显示这个页签。
        expect(
            screen.queryByRole('tab', { name: 'friends.tab_memo' })
        ).toBeNull();
    });

    it('loads a secondary account row with that account identity', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            {
                usr_other: {
                    rowsById: {
                        usr_friend: {
                            userId: 'usr_friend',
                            displayName: 'Other Friend',
                            avatarUrl: '',
                            friendNumber: 0
                        }
                    }
                }
            }
        );
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {},
            presenceById: {},
            generation: 1
        });

        renderPage('usr_friend');

        // 合流行来自副账号名册：资料页照样把它当好友行渲染。
        expect(screen.getByText('Other Friend')).toBeTruthy();
        await waitFor(() =>
            expect(tabCountsGet).toHaveBeenCalledWith(
                { userId: 'usr_friend', includeMutualFriends: true },
                'usr_other'
            )
        );
        // 远端档案按行归属账号取（动作身份 = 那个副账号）。
        await waitFor(() =>
            expect(userGet).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_friend',
                    dialog: true,
                    isFriend: true,
                    actingUserId: 'usr_other'
                })
            )
        );
        expect(bioList).toHaveBeenCalledWith('usr_other');
    });

    it('refuses to guess when the row owner cannot be resolved', () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);
        useMobileFriendDetailStore
            .getState()
            .setProfile('usr_stranger', REMOTE_PROFILE);

        renderPage('usr_stranger');

        expect(screen.getByText('friends.detail_owner_missing')).toBeTruthy();
        expect(
            screen.getByText('friends.detail_owner_missing_hint')
        ).toBeTruthy();
        // 绝不回退到当前会话账号去猜：一个取数命令都不发。
        expect(tabCountsGet).not.toHaveBeenCalled();
    });
});
