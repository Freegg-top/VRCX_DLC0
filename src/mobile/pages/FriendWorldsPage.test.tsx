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

import type { AccountFriendEntry, FriendWorldsOutput } from '../bindings';
import { resetMobileFriendWorlds } from '../runtime/mobileFriendWorldsController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { FriendWorldsPage } from './FriendWorldsPage';

/**
 * 好友的世界页：选好友 → 世界列表（时长 / 次数 / 最近一次）、空态、失败态（本地化文案 +
 * 可展开原始详情）、聚焦账号口径、宿主不可用。
 */
const mocks = vi.hoisted(() => ({
    appFriendWorlds: vi.fn(),
    appWorldSummariesGet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendWorlds: (...args: unknown[]) => mocks.appFriendWorlds(...args),
        appWorldSummariesGet: (...args: unknown[]) =>
            mocks.appWorldSummariesGet(...args)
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
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function worldRow(overrides: Partial<FriendWorldsOutput['rows'][number]>) {
    return {
        worldId: 'wrld_a',
        worldName: 'World A',
        visitCount: 2,
        totalTimeMs: 3_600_000,
        firstSeenAt: '2026-12-01T00:00:00.000Z',
        lastSeenAt: '2026-12-10T00:00:00.000Z',
        ...overrides
    };
}

function output(rows: FriendWorldsOutput['rows']): FriendWorldsOutput {
    return {
        userId: 'usr_friend',
        rows,
        totalTimeMs: rows.reduce((sum, row) => sum + row.totalTimeMs, 0),
        firstSeenAt: '2026-12-01T00:00:00.000Z'
    };
}

function selectFriend(name: string) {
    fireEvent.click(
        screen.getByRole('button', { name: 'friendworlds.select_friend' })
    );
    fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
}

describe('FriendWorldsPage', () => {
    beforeEach(() => {
        mocks.appFriendWorlds.mockReset();
        mocks.appWorldSummariesGet.mockReset().mockResolvedValue({});
        window.__TAURI_INTERNALS__ = {};
        resetMobileFriendWorlds();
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
    });

    it('没有选中好友时只给提示，不发命令', () => {
        render(<FriendWorldsPage />);

        expect(screen.getByText('friendworlds.select_hint')).toBeTruthy();
        expect(mocks.appFriendWorlds).not.toHaveBeenCalled();
    });

    it('选中好友后按当前会话取数并渲染世界行', async () => {
        mocks.appFriendWorlds.mockResolvedValue(
            output([
                worldRow({ worldId: 'wrld_a', worldName: 'World A' }),
                worldRow({
                    worldId: 'wrld_b',
                    worldName: 'World B',
                    visitCount: 5,
                    totalTimeMs: 60_000
                })
            ])
        );

        render(<FriendWorldsPage />);
        selectFriend('Alpha');

        await waitFor(() =>
            expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
                'usr_friend',
                'time',
                null
            )
        );
        expect(await screen.findByText('World A')).toBeTruthy();
        expect(screen.getByText('World B')).toBeTruthy();
        // 合计行 + 分页页脚。
        expect(screen.getByText('friendworlds.summary')).toBeTruthy();
        expect(screen.getByText('friendworlds.all_loaded')).toBeTruthy();
    });

    it('世界名与缩略图来自本地摘要表', async () => {
        mocks.appFriendWorlds.mockResolvedValue(
            output([worldRow({ worldId: 'wrld_a', worldName: '' })])
        );
        mocks.appWorldSummariesGet.mockResolvedValue({
            wrld_a: {
                id: 'wrld_a',
                name: 'Resolved World',
                thumbnailImageUrl: 'https://img.test/a.png',
                imageUrl: ''
            }
        });

        const { container } = render(<FriendWorldsPage />);
        selectFriend('Alpha');

        expect(await screen.findByText('Resolved World')).toBeTruthy();
        await waitFor(() =>
            expect(container.querySelector('img')?.getAttribute('src')).toBe(
                'https://img.test/a.png'
            )
        );
    });

    it('空结果落到空态', async () => {
        mocks.appFriendWorlds.mockResolvedValue(output([]));

        render(<FriendWorldsPage />);
        selectFriend('Alpha');

        expect(await screen.findByText('friendworlds.empty')).toBeTruthy();
    });

    it('命令失败：本地化文案 + 可展开的原始详情 + 重试', async () => {
        mocks.appFriendWorlds.mockRejectedValue(new Error('boom'));

        render(<FriendWorldsPage />);
        selectFriend('Alpha');

        expect(await screen.findByText('friendworlds.error')).toBeTruthy();
        // 原始错误串默认不直接显示。
        expect(screen.queryByText('boom')).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: /friendworlds\.error/ })
        );
        expect(screen.getByText('boom')).toBeTruthy();

        mocks.appFriendWorlds.mockResolvedValue(output([worldRow({})]));
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(await screen.findByText('World A')).toBeTruthy();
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
        mocks.appFriendWorlds.mockResolvedValue(output([]));

        render(<FriendWorldsPage />);
        fireEvent.click(
            screen.getByRole('button', { name: 'friendworlds.select_friend' })
        );
        // 活跃账号的好友不在聚焦账号的视角里。
        expect(screen.queryByText('Alpha')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Other Friend/ }));

        await waitFor(() =>
            expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
                'usr_friend2',
                'time',
                ['usr_other']
            )
        );
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        render(<FriendWorldsPage />);

        expect(
            await screen.findByText('friendworlds.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appFriendWorlds).not.toHaveBeenCalled();
    });
});
