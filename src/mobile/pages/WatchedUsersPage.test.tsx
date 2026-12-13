// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountIdentity } from '@/shared/accounts/identity';

import {
    resetMobileWatched,
    resetMobileWatchedProfileCache
} from '../runtime/mobileWatchedController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { WatchedUsersPage } from './WatchedUsersPage';

/**
 * 关注玩家页的落点：首屏成功 / 空态 / 命令失败（本地化文案 + 可展开原始详情）/
 * 未连接宿主，以及多账号口径（聚合跨账号合并 + 行按 owner 取消关注、聚焦副号）。
 *
 * 这里验证「页面渲染什么、点了之后命令怎么发」，后端命令全部 mock。
 */

const mocks = vi.hoisted(() => ({
    appWatchedUsersList: vi.fn(),
    appWatchedUsersAdd: vi.fn(),
    appWatchedUsersRemove: vi.fn(),
    appWatchedUsersToggle: vi.fn(),
    appWatchedUserMutualFriendsGet: vi.fn(),
    appVrchatUserGet: vi.fn(),
    appUserTablesEnsure: vi.fn(),
    runtimeAuth: {
        currentUserId: 'usr_self',
        currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
        currentUserSnapshot: null as unknown
    }
}));

vi.mock('../bindings', () => ({
    commands: {
        appWatchedUsersList: (...args: unknown[]) =>
            mocks.appWatchedUsersList(...args),
        appWatchedUsersAdd: (...args: unknown[]) =>
            mocks.appWatchedUsersAdd(...args),
        appWatchedUsersRemove: (...args: unknown[]) =>
            mocks.appWatchedUsersRemove(...args),
        appWatchedUsersToggle: (...args: unknown[]) =>
            mocks.appWatchedUsersToggle(...args),
        appWatchedUserMutualFriendsGet: (...args: unknown[]) =>
            mocks.appWatchedUserMutualFriendsGet(...args),
        appVrchatUserGet: (...args: unknown[]) =>
            mocks.appVrchatUserGet(...args),
        appUserTablesEnsure: (...args: unknown[]) =>
            mocks.appUserTablesEnsure(...args)
    }
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = (selector: (state: unknown) => unknown) =>
        selector({ auth: mocks.runtimeAuth });
    return {
        useRuntimeStore: Object.assign(useRuntimeStore, {
            getState: () => ({ auth: mocks.runtimeAuth })
        })
    };
});

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId === 'usr_self' ? 'Self' : 'Other',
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

function identity(userId: string, slot: number): AccountIdentity {
    return {
        userId,
        slot: slot as AccountIdentity['slot'],
        abbreviation: userId === 'usr_self' ? 'SE' : 'OT',
        abbreviationKind: 'latin'
    };
}

function hydrateScope(
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
) {
    const identitiesById: Record<string, AccountIdentity> = {};
    accounts.forEach((account, index) => {
        identitiesById[account.userId] = identity(account.userId, index + 1);
    });
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById,
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function setHost(available: boolean) {
    if (available) {
        (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
        return;
    }
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/watched-users']}>
            <Routes>
                <Route path="/watched-users" element={<WatchedUsersPage />} />
                <Route
                    path="/friend/:userId"
                    element={<div>friend page</div>}
                />
            </Routes>
        </MemoryRouter>
    );
}

const SELF_ONLY = [scopeAccount('usr_self', true)];
const TWO_ACCOUNTS = [
    scopeAccount('usr_self', true),
    scopeAccount('usr_other', false)
];

describe('WatchedUsersPage', () => {
    beforeEach(() => {
        mocks.appWatchedUsersList.mockReset().mockResolvedValue([]);
        mocks.appWatchedUsersAdd.mockReset();
        mocks.appWatchedUsersRemove.mockReset().mockResolvedValue(true);
        mocks.appWatchedUsersToggle.mockReset().mockResolvedValue(true);
        mocks.appWatchedUserMutualFriendsGet.mockReset().mockResolvedValue({
            userId: 'usr_a',
            mutualFriendIds: [],
            watchedMutualUserIds: [],
            lastRefreshedAt: ''
        });
        // 行档案默认读不到：行退回关注时的快照名。
        mocks.appVrchatUserGet
            .mockReset()
            .mockRejectedValue(new Error('profile unavailable'));
        mocks.appUserTablesEnsure.mockReset().mockResolvedValue(undefined);
        mocks.runtimeAuth.currentUserId = 'usr_self';
        setHost(true);
        resetMobileWatched();
        resetMobileWatchedProfileCache();
        hydrateScope(SELF_ONLY);
    });

    afterEach(() => {
        cleanup();
    });

    it('renders the watched rows on first load', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'Alice',
                addedAt: '2026-01-01T00:00:00Z'
            },
            {
                userId: 'usr_b',
                displayName: 'Bob',
                addedAt: '2026-05-01T00:00:00Z'
            }
        ]);

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        expect(screen.getByText('Bob')).toBeTruthy();
        expect(screen.getByText('usr_a')).toBeTruthy();
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(null);
        // 行档案按主会话身份补（单账号）。
        await waitFor(() =>
            expect(mocks.appVrchatUserGet).toHaveBeenCalledWith({
                userId: 'usr_a',
                force: false,
                dialog: true,
                isFriend: false
            })
        );
    });

    it('prefers the live profile name over the snapshot name', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'Old name',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);
        mocks.appVrchatUserGet.mockResolvedValue({
            status: 200,
            data: JSON.stringify({ id: 'usr_a', displayName: 'Live name' })
        });

        renderPage();

        expect(await screen.findByText('Live name')).toBeTruthy();
        expect(screen.queryByText('Old name')).toBeNull();
    });

    it('shows the empty state when nobody is watched', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([]);

        renderPage();

        expect(await screen.findByText('watched.empty_title')).toBeTruthy();
        expect(screen.getByText('watched.empty_description')).toBeTruthy();
    });

    it('shows a localized failure with the raw detail behind a toggle', async () => {
        mocks.appWatchedUsersList.mockRejectedValue(
            new Error('Tauri command failed: db locked')
        );

        renderPage();

        expect(await screen.findByText('watched.load_failed')).toBeTruthy();
        // 原始错误串默认不直接出现在界面上。
        expect(
            screen.queryByText('Tauri command failed: db locked')
        ).toBeNull();

        fireEvent.click(screen.getByText('settings.error_detail_show'));

        expect(
            screen.getByText('Tauri command failed: db locked')
        ).toBeTruthy();
    });

    it('falls back to the host-unavailable state without calling commands', async () => {
        setHost(false);

        renderPage();

        expect(
            await screen.findByText('watched.host_unavailable')
        ).toBeTruthy();
        expect(screen.getByText('watched.host_unavailable_hint')).toBeTruthy();
        expect(mocks.appWatchedUsersList).not.toHaveBeenCalled();
    });

    it('merges accounts in the merged view and marks each row with its owners', async () => {
        hydrateScope(TWO_ACCOUNTS);
        mocks.appWatchedUsersList.mockImplementation(
            async (ownerUserIds: string[] | null) =>
                ownerUserIds?.[0] === 'usr_other'
                    ? [
                          {
                              userId: 'usr_other_only',
                              displayName: 'Other watched',
                              addedAt: '2026-02-01T00:00:00Z'
                          }
                      ]
                    : [
                          {
                              userId: 'usr_self_only',
                              displayName: 'Self watched',
                              addedAt: '2026-01-01T00:00:00Z'
                          }
                      ]
        );

        const { container } = renderPage();

        expect(await screen.findByText('Self watched')).toBeTruthy();
        expect(screen.getByText('Other watched')).toBeTruthy();
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(['usr_self']);
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(['usr_other']);
        // 每行挂账号纹章（槽位 1 / 2）。
        expect(container.querySelectorAll('[data-account-slot]')).toHaveLength(
            2
        );
        expect(screen.getByText('watched.aggregate_hint')).toBeTruthy();
        // 行档案按行 owner 的身份取。
        await waitFor(() =>
            expect(mocks.appVrchatUserGet).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_other_only',
                    actingUserId: 'usr_other'
                })
            )
        );
    });

    it('disables adding in the merged view instead of using the session account', async () => {
        hydrateScope(TWO_ACCOUNTS);
        mocks.appWatchedUsersList.mockResolvedValue([]);

        renderPage();

        expect(await screen.findByText('watched.empty_title')).toBeTruthy();
        fireEvent.click(screen.getByText('watched.add.toggle'));

        expect(screen.getByText('watched.add.disabled_aggregate')).toBeTruthy();
        const submit = screen.getByRole('button', {
            name: 'watched.add.submit'
        });
        expect((submit as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(submit);
        expect(mocks.appWatchedUsersAdd).not.toHaveBeenCalled();
    });

    it('unwatches a merged row with that row owner after confirmation', async () => {
        hydrateScope(TWO_ACCOUNTS);
        mocks.appWatchedUsersList.mockImplementation(
            async (ownerUserIds: string[] | null) =>
                ownerUserIds?.[0] === 'usr_other'
                    ? [
                          {
                              userId: 'usr_other_only',
                              displayName: 'Other watched',
                              addedAt: '2026-02-01T00:00:00Z'
                          }
                      ]
                    : []
        );

        renderPage();

        expect(await screen.findByText('Other watched')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.title_for'
            })
        );
        // 共同好友快照固定按活跃会话取 owner：聚合态入口禁用并说明原因。
        const mutualButton = screen.getByRole('button', {
            name: 'watched.row_actions.mutual'
        });
        expect((mutualButton as HTMLButtonElement).disabled).toBe(true);
        expect(
            screen.getByText('watched.row_actions.mutual_unavailable')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'watched.row_actions.unwatch' })
        );
        expect(
            screen.getByText('watched.row_actions.unwatch_confirm_description')
        ).toBeTruthy();
        expect(mocks.appWatchedUsersRemove).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.unwatch_confirm'
            })
        );

        await waitFor(() =>
            expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
                'usr_other_only',
                'usr_other'
            )
        );
    });

    it('keeps the row and shows the failure when unwatching fails', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'Alice',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);
        mocks.appWatchedUsersRemove.mockRejectedValue(new Error('db locked'));

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.title_for'
            })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'watched.row_actions.unwatch' })
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.unwatch_confirm'
            })
        );

        expect(
            await screen.findByText('watched.action_failed.generic')
        ).toBeTruthy();
        expect(screen.getByText('Alice')).toBeTruthy();
    });

    it('adds a watched player with the session account in single-account mode', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([]);
        mocks.appWatchedUsersAdd.mockResolvedValue({
            userId: 'usr_new',
            displayName: 'New',
            addedAt: '2026-05-01T00:00:00Z'
        });

        renderPage();

        expect(await screen.findByText('watched.empty_title')).toBeTruthy();
        fireEvent.click(screen.getByText('watched.add.toggle'));
        fireEvent.change(screen.getByLabelText('watched.add.user_id'), {
            target: { value: 'usr_new' }
        });
        fireEvent.change(screen.getByLabelText('watched.add.display_name'), {
            target: { value: 'New' }
        });
        fireEvent.click(
            screen.getByRole('button', { name: 'watched.add.submit' })
        );

        await waitFor(() =>
            expect(mocks.appWatchedUsersAdd).toHaveBeenCalledWith(
                'usr_new',
                'New',
                null
            )
        );
        expect(await screen.findByText('watched.add.added')).toBeTruthy();
    });

    it('uses the focused account for reads and writes when another account is focused', async () => {
        hydrateScope(TWO_ACCOUNTS, 'usr_other');
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'Alice',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        expect(mocks.appWatchedUsersList).toHaveBeenCalledWith(['usr_other']);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.title_for'
            })
        );
        // 聚焦副号：快照按活跃会话取，入口禁用。
        expect(
            (
                screen.getByRole('button', {
                    name: 'watched.row_actions.mutual'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
        fireEvent.click(
            screen.getByRole('button', { name: 'watched.row_actions.unwatch' })
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.unwatch_confirm'
            })
        );

        await waitFor(() =>
            expect(mocks.appWatchedUsersRemove).toHaveBeenCalledWith(
                'usr_a',
                'usr_other'
            )
        );
    });

    it('lists mutual friends from the snapshot and toggles watching', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            {
                userId: 'usr_a',
                displayName: 'Alice',
                addedAt: '2026-01-01T00:00:00Z'
            }
        ]);
        mocks.appWatchedUserMutualFriendsGet.mockResolvedValue({
            userId: 'usr_a',
            mutualFriendIds: ['usr_f1'],
            watchedMutualUserIds: [],
            lastRefreshedAt: '2026-05-01T00:00:00Z'
        });

        renderPage();

        expect(await screen.findByText('Alice')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', {
                name: 'watched.row_actions.title_for'
            })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'watched.row_actions.mutual' })
        );

        expect(await screen.findByText('usr_f1')).toBeTruthy();
        expect(mocks.appWatchedUserMutualFriendsGet).toHaveBeenCalledWith(
            'usr_a'
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'watched.mutual.watch' })
        );

        await waitFor(() =>
            expect(mocks.appWatchedUsersToggle).toHaveBeenCalledWith(
                'usr_f1',
                'usr_f1',
                null
            )
        );
    });
});
