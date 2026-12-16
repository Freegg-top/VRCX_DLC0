// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import { resetMobileFriendAvatars } from '../runtime/mobileFriendAvatarsController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { FriendAvatarsPage } from './FriendAvatarsPage';

/**
 * 好友模型页：选好友 → 观察记录 / 公开模型两个分段、分类筛选与计数、
 * 详情抽屉（完整快照 + 本地备注）、失败保留行、宿主不可用、聚焦账号口径。
 */
const mocks = vi.hoisted(() => ({
    appFriendAvatarUsage: vi.fn(),
    appVrchatAvatarListByUserGet: vi.fn(),
    appFriendAvatarDeleted: vi.fn(),
    appFriendAvatarProbeDeletion: vi.fn(),
    appAvatarGet: vi.fn(),
    appMemoGetAvatar: vi.fn(),
    appMemoSaveAvatar: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendAvatarUsage: (...args: unknown[]) =>
            mocks.appFriendAvatarUsage(...args),
        appVrchatAvatarListByUserGet: (...args: unknown[]) =>
            mocks.appVrchatAvatarListByUserGet(...args),
        appFriendAvatarDeleted: (...args: unknown[]) =>
            mocks.appFriendAvatarDeleted(...args),
        appFriendAvatarProbeDeletion: (...args: unknown[]) =>
            mocks.appFriendAvatarProbeDeletion(...args),
        appAvatarGet: (...args: unknown[]) => mocks.appAvatarGet(...args),
        appMemoGetAvatar: (...args: unknown[]) =>
            mocks.appMemoGetAvatar(...args),
        appMemoSaveAvatar: (...args: unknown[]) =>
            mocks.appMemoSaveAvatar(...args)
    }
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

function hydrateScope(
    accounts: MobileScopeAccount[],
    focusedUserId = '',
    rostersByOwner: Record<
        string,
        {
            rowsById: Record<
                string,
                {
                    userId: string;
                    displayName: string;
                    avatarUrl: string;
                    friendNumber: number;
                }
            >;
        }
    > = {}
) {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function usageRow(overrides: Record<string, unknown> = {}) {
    return {
        userId: 'usr_friend',
        displayName: 'Alpha',
        ownerId: 'usr_owner',
        avatarName: 'Worn Avatar',
        thumbnailUrl: 'https://api.test/image/file_aaa-1/4/256',
        imageUrl: '',
        firstSeenAt: '2026-12-01T00:00:00.000Z',
        lastSeenAt: '2026-12-05T00:00:00.000Z',
        useCount: 3,
        ...overrides
    };
}

function selectFriend(name: string) {
    fireEvent.click(
        screen.getByRole('button', { name: 'avatars.friend_select' })
    );
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
}

describe('FriendAvatarsPage', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appFriendAvatarDeleted.mockResolvedValue([]);
        mocks.appFriendAvatarProbeDeletion.mockResolvedValue({
            probeKey: 'file_aaa-1',
            probeKind: 'file',
            deleted: false,
            probedAt: ''
        });
        mocks.appMemoGetAvatar.mockResolvedValue(null);
        mocks.appMemoSaveAvatar.mockResolvedValue({
            entityId: 'avtr_pub',
            editedAt: '',
            memo: ''
        });
        window.__TAURI_INTERNALS__ = {};
        resetMobileFriendAvatars();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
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
                }
            },
            presenceById: {},
            generation: 1
        });
    });

    afterEach(() => {
        cleanup();
        resetMobileFriendAvatars();
    });

    it('没有选中好友时只给提示，不发命令', () => {
        render(<FriendAvatarsPage />);

        expect(screen.getByText('avatars.friend_select_hint')).toBeTruthy();
        expect(mocks.appFriendAvatarUsage).not.toHaveBeenCalled();
    });

    it('选中好友后按当前会话取数并渲染观察记录行', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([
            usageRow(),
            usageRow({ ownerId: 'usr_friend', avatarName: 'Own Avatar' })
        ]);

        render(<FriendAvatarsPage />);
        selectFriend('Alpha');

        await waitFor(() =>
            expect(mocks.appFriendAvatarUsage).toHaveBeenCalledWith(
                'usr_friend',
                null
            )
        );
        expect(await screen.findByText('Worn Avatar')).toBeTruthy();
        expect(screen.getByText('Own Avatar')).toBeTruthy();
        expect(screen.getByText('avatars.friend_summary')).toBeTruthy();
        expect(screen.getByText('avatars.friend_public_count')).toBeTruthy();
        expect(screen.getByText('avatars.friend_private_count')).toBeTruthy();
    });

    it('分类筛选只保留公开的模型', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([
            usageRow({ ownerId: 'usr_owner', avatarName: 'Public One' }),
            usageRow({ ownerId: 'usr_friend', avatarName: 'Private One' })
        ]);

        render(<FriendAvatarsPage />);
        selectFriend('Alpha');
        await screen.findByText('Public One');

        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.visibility_public' })
        );

        await waitFor(() =>
            expect(screen.queryByText('Private One')).toBeNull()
        );
        expect(screen.getByText('Public One')).toBeTruthy();
    });

    it('切到「公开模型」分段：按好友拉公开模型', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([]);
        mocks.appVrchatAvatarListByUserGet.mockResolvedValue({
            status: 200,
            data: JSON.stringify([
                {
                    id: 'avtr_pub',
                    name: 'Public Avatar',
                    authorName: 'Alpha',
                    releaseStatus: 'public',
                    updated_at: '2026-12-01T00:00:00.000Z'
                }
            ])
        });

        render(<FriendAvatarsPage />);
        selectFriend('Alpha');
        await waitFor(() =>
            expect(mocks.appFriendAvatarUsage).toHaveBeenCalled()
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.segment_public' })
        );

        await waitFor(() =>
            expect(mocks.appVrchatAvatarListByUserGet).toHaveBeenCalledWith({
                userId: 'usr_friend',
                n: 100,
                offset: 0,
                sort: 'updated',
                order: 'descending',
                releaseStatus: 'public'
            })
        );
        expect(await screen.findByText('Public Avatar')).toBeTruthy();
    });

    it('点公开模型行打开详情抽屉：补完整快照与本地备注', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([]);
        mocks.appVrchatAvatarListByUserGet.mockResolvedValue({
            status: 200,
            data: JSON.stringify([
                {
                    id: 'avtr_pub',
                    name: 'Public Avatar',
                    authorName: 'Alpha',
                    releaseStatus: 'public',
                    updated_at: '2026-12-01T00:00:00.000Z'
                }
            ])
        });
        mocks.appAvatarGet.mockResolvedValue({
            id: 'avtr_pub',
            name: 'Public Avatar',
            authorName: 'Alpha',
            releaseStatus: 'public',
            description: 'full description'
        });
        mocks.appMemoGetAvatar.mockResolvedValue({
            avatarId: 'avtr_pub',
            editedAt: '2026-12-01T00:00:00.000Z',
            memo: 'local note'
        });

        render(<FriendAvatarsPage />);
        selectFriend('Alpha');
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.segment_public' })
        );
        fireEvent.click(await screen.findByText('Public Avatar'));

        await waitFor(() =>
            expect(mocks.appAvatarGet).toHaveBeenCalledWith({
                avatarId: 'avtr_pub',
                full: true,
                fresh: false
            })
        );
        expect(await screen.findByText('full description')).toBeTruthy();
        await waitFor(() =>
            expect(
                (
                    screen.getByLabelText(
                        'avatars.memo_title'
                    ) as HTMLTextAreaElement
                ).value
            ).toBe('local note')
        );
    });

    it('失败：保留已加载的行并在页面上方给一行失败提示', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([usageRow()]);
        render(<FriendAvatarsPage />);
        selectFriend('Alpha');
        await screen.findByText('Worn Avatar');

        mocks.appFriendAvatarUsage.mockRejectedValue(new Error('boom'));
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.refresh' })
        );

        expect(await screen.findByText('avatars.load_failed')).toBeTruthy();
        expect(screen.getByText('Worn Avatar')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        render(<FriendAvatarsPage />);

        expect(
            await screen.findByText('avatars.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appFriendAvatarUsage).not.toHaveBeenCalled();
    });

    it('聚焦副号：按聚焦账号取数，选择器只列它的好友', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other',
            {
                usr_other: {
                    rowsById: {
                        usr_friend2: {
                            userId: 'usr_friend2',
                            displayName: 'Other Friend',
                            avatarUrl: '',
                            friendNumber: 0
                        }
                    }
                }
            }
        );
        mocks.appFriendAvatarUsage.mockResolvedValue([]);

        render(<FriendAvatarsPage />);
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.friend_select' })
        );
        // 活跃账号的好友不在聚焦账号的视角里。
        expect(screen.queryByText('Alpha')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Other Friend/ }));

        await waitFor(() =>
            expect(mocks.appFriendAvatarUsage).toHaveBeenCalledWith(
                'usr_friend2',
                ['usr_other']
            )
        );
    });
});
