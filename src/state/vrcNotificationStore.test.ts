import { beforeEach, describe, expect, it } from 'vitest';

import {
    selectBackendUnreadCount,
    selectCanMarkAllSeen,
    selectHasUnreadToMark,
    useVrcNotificationStore
} from './vrcNotificationStore';

describe('selectCanMarkAllSeen（后端口径对齐）', () => {
    beforeEach(() => {
        useVrcNotificationStore.getState().reset();
        useVrcNotificationStore.getState().setViewScope({ kind: 'all' });
    });

    it('stays disabled when nothing is loaded and the backend reports no unread rows', () => {
        useVrcNotificationStore.getState().setBackendUnreadCounts({});

        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            false
        );
    });

    it('is enabled when the backend still reports unread rows the loaded list cannot see', () => {
        // 卡片数字来自后端计数（v1 其它类型 / 未加载行都算在内）：
        // 按钮灰着而卡片有数字，就是用户「不知道怎么已读」的根因之一。
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        const state = useVrcNotificationStore.getState();

        expect(state.unseenCount).toBe(0);
        expect(state.unreadInviteCount).toBe(0);
        expect(state.recentDismissibleCount).toBe(0);
        expect(selectCanMarkAllSeen(state)).toBe(true);
    });

    it('is disabled while a mark-all run is in flight', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        useVrcNotificationStore.getState().startMarkAllSeen({
            total: 3,
            done: 0,
            activeId: '',
            queuedIds: []
        });

        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            false
        );
    });

    it('keeps the backend mirror across row resets', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 2 });

        useVrcNotificationStore.getState().clearRows('idle', '');
        expect(useVrcNotificationStore.getState().backendUnreadTotal).toBe(2);

        useVrcNotificationStore.getState().reset();
        expect(useVrcNotificationStore.getState().backendUnreadTotal).toBe(2);
    });

    it('keeps the same mirror object when nothing changed', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 2 });
        const before = useVrcNotificationStore.getState().backendUnreadByOwner;

        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 2 });

        expect(useVrcNotificationStore.getState().backendUnreadByOwner).toBe(
            before
        );
    });
});

describe('selectHasUnreadToMark（按钮可见性：只认真未读）', () => {
    beforeEach(() => {
        useVrcNotificationStore.getState().reset();
        useVrcNotificationStore.getState().setViewScope({ kind: 'all' });
        useVrcNotificationStore.getState().setBackendUnreadCounts({});
    });

    it('is hidden when nothing is loaded and the backend reports no unread rows', () => {
        expect(selectHasUnreadToMark(useVrcNotificationStore.getState())).toBe(
            false
        );
    });

    it('is visible when the backend still reports unread rows', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });

        expect(selectHasUnreadToMark(useVrcNotificationStore.getState())).toBe(
            true
        );
    });

    it('stays hidden for recent dismissible rows that are already read', () => {
        // 按钮常驻的根因：已读的可忽略行也算「可标」，但点了没有任何变化。
        useVrcNotificationStore.getState().setLoadedRowsForOwner(
            'usr_me',
            [
                {
                    id: 'notif_recent_read',
                    type: 'invite',
                    seen: true,
                    createdAt: new Date().toISOString(),
                    responses: [{ type: 'delete', text: 'Decline' }]
                }
            ],
            null,
            500
        );
        const state = useVrcNotificationStore.getState();

        expect(state.recentDismissibleCount).toBe(1);
        expect(selectCanMarkAllSeen(state)).toBe(true);
        expect(selectHasUnreadToMark(state)).toBe(false);
    });

    it('is visible for unread invites and unseen rows', () => {
        useVrcNotificationStore.getState().setLoadedRowsForOwner(
            'usr_me',
            [
                {
                    id: 'notif_invite',
                    type: 'invite',
                    seen: false,
                    createdAt: new Date().toISOString()
                },
                {
                    id: 'notif_friend_request',
                    type: 'friendRequest',
                    seen: false,
                    createdAt: new Date().toISOString()
                }
            ],
            null,
            500
        );
        const state = useVrcNotificationStore.getState();

        expect(state.unreadInviteCount).toBe(1);
        expect(state.unseenCount).toBe(1);
        expect(selectHasUnreadToMark(state)).toBe(true);
    });

    it('follows the focused account for backend unread rows', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 1, usr_other: 0 });
        useVrcNotificationStore
            .getState()
            .setViewScope({ kind: 'owner', ownerUserId: 'usr_other' });

        expect(selectHasUnreadToMark(useVrcNotificationStore.getState())).toBe(
            false
        );
    });

    it('ignores the in-flight progress (the caller keeps the button spinning itself)', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 3 });
        useVrcNotificationStore.getState().startMarkAllSeen({
            total: 3,
            done: 0,
            activeId: '',
            queuedIds: []
        });

        expect(selectHasUnreadToMark(useVrcNotificationStore.getState())).toBe(
            true
        );
    });
});

describe('后端未读数的范围自洽', () => {
    beforeEach(() => {
        useVrcNotificationStore.getState().reset();
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 1, usr_other: 4 });
    });

    it('sums every account in the merged scope', () => {
        useVrcNotificationStore.getState().setViewScope({ kind: 'all' });

        expect(
            selectBackendUnreadCount(useVrcNotificationStore.getState())
        ).toBe(5);
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            true
        );
    });

    it('shows only the focused account in the focused scope', () => {
        // 聚焦态「全部已读」只标聚焦账号：显示的数字必须与该范围一致，
        // 不能让用户看到跨账号合计却只清了一个账号。
        useVrcNotificationStore
            .getState()
            .setViewScope({ kind: 'owner', ownerUserId: 'usr_other' });

        expect(
            selectBackendUnreadCount(useVrcNotificationStore.getState())
        ).toBe(4);
    });

    it('does not enable mark-all for an account without unread rows in the focused scope', () => {
        useVrcNotificationStore
            .getState()
            .setBackendUnreadCounts({ usr_me: 1, usr_other: 0 });
        useVrcNotificationStore
            .getState()
            .setViewScope({ kind: 'owner', ownerUserId: 'usr_other' });

        expect(
            selectBackendUnreadCount(useVrcNotificationStore.getState())
        ).toBe(0);
        expect(selectCanMarkAllSeen(useVrcNotificationStore.getState())).toBe(
            false
        );
    });
});
