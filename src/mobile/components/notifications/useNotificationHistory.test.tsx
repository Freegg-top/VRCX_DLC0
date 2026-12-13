// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { NotificationListItemOutput } from '../../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../../state/mobileAccountScopeStore';
import { useMobileNotificationsStore } from '../../state/mobileNotificationsStore';
import {
    MOBILE_NOTIFICATION_HISTORY_ROW_OWNER_MISSING,
    useNotificationHistory
} from './useNotificationHistory';

const listQuery = vi.fn();
const markSeenBatch = vi.fn();
const hideAndExpire = vi.fn();
let hostAvailable = true;

vi.mock('../../bindings', () => ({
    commands: {
        appNotificationListQuery: (...args: unknown[]) => listQuery(...args),
        appNotificationMarkSeenBatch: (...args: unknown[]) =>
            markSeenBatch(...args),
        appNotificationHideAndExpire: (...args: unknown[]) =>
            hideAndExpire(...args)
    }
}));

vi.mock('../../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    currentMobileUserId: () => 'usr_self',
    ensureMobileUserTables: () => Promise.resolve(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '')
}));

vi.mock('../../runtime/mobilePreviewFlag', () => ({
    loadMobileListPreviewMock: () => Promise.resolve(false)
}));

vi.mock('../../runtime/notificationsController', () => ({
    refreshMobileUnreadCount: () => Promise.resolve()
}));

function notification(
    overrides: Partial<NotificationListItemOutput> = {}
): NotificationListItemOutput {
    return {
        id: 'notif_1',
        version: 2,
        createdAt: '2026-12-13T05:00:00.000Z',
        created_at: '2026-12-13T05:00:00.000Z',
        type: 'invite',
        link: '',
        linkText: '',
        message: 'invited you',
        title: 'Alice',
        imageUrl: '',
        seen: false,
        senderUserId: 'usr_a',
        senderUsername: 'alice',
        data: null,
        responses: null,
        details: null,
        expired: false,
        ...overrides
    };
}

function scopeAccount(userId: string): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent: userId === 'usr_self',
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: 0,
        feedCount: 0,
        unreadNotificationCount: 0,
        syncStatus: null,
        syncMode: null
    };
}

/** 两个已保存账号 + 未聚焦 = 聚合态。 */
function seedAggregateScope(): void {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts: [scopeAccount('usr_self'), scopeAccount('usr_b')],
        order: ['usr_self', 'usr_b'],
        identitiesById: {},
        rostersByOwner: {}
    });
}

beforeEach(() => {
    listQuery.mockReset();
    markSeenBatch.mockReset();
    hideAndExpire.mockReset();
    hostAvailable = true;
    useMobileNotificationsStore.getState().reset();
    useMobileAccountScopeStore.getState().reset();
    // 范围（`readMobileQueryScope`）从真实的 runtime store 读会话账号。
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_self' }
    }));
});

// 这个文件里的 hook 订阅账号范围 store：上一条用例的实例必须卸载，否则下一条
// 用例重置 store 时它会跟着重载首屏（拿到被重置掉的 mock）。
afterEach(() => {
    cleanup();
});

describe('useNotificationHistory', () => {
    it('loads the first page newest first without the unseen backfill', async () => {
        listQuery.mockResolvedValue({
            items: [
                notification({
                    id: 'older',
                    createdAt: '2026-12-13T04:00:00.000Z'
                }),
                notification({
                    id: 'newer',
                    createdAt: '2026-12-13T06:00:00.000Z'
                })
            ],
            nextCursor: { createdAt: '2026-12-13T04:00:00.000Z', id: 'older' },
            hasMore: true
        });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });

        expect(listQuery).toHaveBeenCalledWith({
            userId: 'usr_self',
            limit: 100,
            perTableLimit: 200,
            includeUnseen: false,
            cursor: null
        });
        expect(result.current.state.status).toBe('ready');
        expect(result.current.state.rows.map((row) => row.id)).toEqual([
            'newer',
            'older'
        ]);
        expect(result.current.state.hasMore).toBe(true);
    });

    it('appends the next page and keeps paging while the cursor moves older', async () => {
        listQuery
            .mockResolvedValueOnce({
                items: [
                    notification({
                        id: 'a',
                        createdAt: '2026-12-13T05:00:00.000Z'
                    })
                ],
                nextCursor: { createdAt: '2026-12-13T05:00:00.000Z', id: 'a' },
                hasMore: true
            })
            .mockResolvedValueOnce({
                items: [
                    notification({
                        id: 'a',
                        createdAt: '2026-12-13T05:00:00.000Z'
                    }),
                    notification({
                        id: 'b',
                        createdAt: '2026-12-13T04:00:00.000Z'
                    })
                ],
                nextCursor: { createdAt: '2026-12-13T04:00:00.000Z', id: 'b' },
                hasMore: true
            });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });
        await act(async () => {
            await result.current.loadOlder();
        });

        expect(result.current.state.rows.map((row) => row.id)).toEqual([
            'a',
            'b'
        ]);
        expect(result.current.state.hasMore).toBe(true);
        expect(listQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({
                cursor: { createdAt: '2026-12-13T05:00:00.000Z', id: 'a' }
            })
        );
    });

    it('stops paging when the backend cursor does not move older', async () => {
        listQuery
            .mockResolvedValueOnce({
                items: [notification({ id: 'a' })],
                nextCursor: { createdAt: '2026-12-13T05:00:00.000Z', id: 'a' },
                hasMore: true
            })
            .mockResolvedValueOnce({
                items: [notification({ id: 'a' })],
                nextCursor: { createdAt: '2026-12-13T05:00:00.000Z', id: 'a' },
                hasMore: true
            });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });
        await act(async () => {
            await result.current.loadOlder();
        });

        expect(result.current.state.hasMore).toBe(false);
        expect(result.current.state.cursor).toBeNull();
    });

    it('marks a row read and syncs the notifications window', async () => {
        listQuery.mockResolvedValue({
            items: [notification({ id: 'a' })],
            nextCursor: null,
            hasMore: false
        });
        markSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 1,
            failed: 0,
            items: [{ id: 'a', state: 'succeeded', attempts: 1, message: '' }],
            lastError: null
        });
        useMobileNotificationsStore
            .getState()
            .setRows([notification({ id: 'a' })]);

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });
        await act(async () => {
            await result.current.runAction(
                result.current.state.rows[0],
                'mark-read'
            );
        });

        expect(markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'a', version: 2 }]
        });
        expect(result.current.state.rows[0].seen).toBe(true);
        expect(useMobileNotificationsStore.getState().rows[0].seen).toBe(true);
    });

    it('removes a hidden row and keeps it when the command fails', async () => {
        listQuery.mockResolvedValue({
            items: [notification({ id: 'a' })],
            nextCursor: null,
            hasMore: false
        });
        hideAndExpire.mockResolvedValueOnce({
            status: 'applied',
            remoteError: null,
            localError: null
        });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });
        await act(async () => {
            await result.current.runAction(
                result.current.state.rows[0],
                'hide'
            );
        });
        expect(result.current.state.rows).toEqual([]);
        expect(hideAndExpire).toHaveBeenCalledWith({
            ownerUserId: 'usr_self',
            target: {
                id: 'a',
                version: 2,
                type: 'invite',
                senderUserId: 'usr_a'
            }
        });

        // 失败时回到后端真相：行必须还在。
        listQuery.mockResolvedValue({
            items: [notification({ id: 'a' })],
            nextCursor: null,
            hasMore: false
        });
        await act(async () => {
            await result.current.loadFirstPage();
        });
        hideAndExpire.mockResolvedValueOnce({
            status: 'remoteFailed',
            remoteError: 'VRChat request failed',
            localError: null
        });
        await act(async () => {
            await expect(
                result.current.runAction(result.current.state.rows[0], 'hide')
            ).rejects.toThrow('VRChat request failed');
        });
        expect(result.current.state.rows.map((row) => row.id)).toEqual(['a']);
    });

    it('passes the cross-account scope in aggregate mode', async () => {
        seedAggregateScope();
        listQuery.mockResolvedValue({
            items: [notification({ id: 'a' })],
            nextCursor: null,
            hasMore: false
        });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });

        expect(listQuery).toHaveBeenCalledWith({
            userId: 'usr_self',
            ownerUserIds: ['usr_self', 'usr_b'],
            limit: 100,
            perTableLimit: 200,
            includeUnseen: false,
            cursor: null
        });
    });

    it('runs row actions as the row owner and refuses rows without one', async () => {
        seedAggregateScope();
        listQuery.mockResolvedValue({
            items: [
                notification({ id: 'owned', ownerUserId: 'usr_b' }),
                notification({ id: 'orphan' })
            ],
            nextCursor: null,
            hasMore: false
        });
        markSeenBatch.mockResolvedValue({
            total: 1,
            succeeded: 1,
            failed: 0,
            items: [
                { id: 'owned', state: 'succeeded', attempts: 1, message: '' }
            ],
            lastError: null
        });
        hideAndExpire.mockResolvedValue({
            status: 'applied',
            remoteError: null,
            localError: null
        });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });
        const owned = result.current.state.rows.find(
            (row) => row.id === 'owned'
        );
        const orphan = result.current.state.rows.find(
            (row) => row.id === 'orphan'
        );

        await act(async () => {
            await result.current.runAction(owned!, 'mark-read');
        });
        expect(markSeenBatch).toHaveBeenCalledWith({
            items: [{ id: 'owned', version: 2 }],
            actingUserId: 'usr_b'
        });

        await act(async () => {
            await result.current.runAction(owned!, 'hide');
        });
        expect(hideAndExpire).toHaveBeenCalledWith({
            ownerUserId: 'usr_b',
            target: {
                id: 'owned',
                version: 2,
                type: 'invite',
                senderUserId: 'usr_a'
            },
            actingUserId: 'usr_b'
        });

        // 聚合态拿不到行 owner：拒绝，不回退到当前会话账号。
        markSeenBatch.mockClear();
        await act(async () => {
            await expect(
                result.current.runAction(orphan!, 'mark-read')
            ).rejects.toThrow(MOBILE_NOTIFICATION_HISTORY_ROW_OWNER_MISSING);
        });
        expect(markSeenBatch).not.toHaveBeenCalled();
    });

    it('reloads the first page when the account scope changes', async () => {
        seedAggregateScope();
        listQuery.mockResolvedValue({
            items: [notification({ id: 'a' })],
            nextCursor: null,
            hasMore: false
        });

        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });
        expect(listQuery).toHaveBeenCalledTimes(1);

        await act(async () => {
            useMobileAccountScopeStore.getState().setFocusedUserId('usr_b');
        });
        await waitFor(() => expect(listQuery).toHaveBeenCalledTimes(2));
        expect(listQuery.mock.calls[1][0]).toMatchObject({
            userId: 'usr_self',
            ownerUserIds: ['usr_b']
        });
    });

    it('reports a missing host instead of calling the backend', async () => {
        hostAvailable = false;
        const { result } = renderHook(() => useNotificationHistory());
        await act(async () => {
            await result.current.loadFirstPage();
        });

        expect(result.current.state.status).toBe('host-unavailable');
        expect(listQuery).not.toHaveBeenCalled();
    });
});
