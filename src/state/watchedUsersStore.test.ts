import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WatchedUser } from '@/platform/tauri/bindings';

const mocks = vi.hoisted(() => ({
    appWatchedUsersList: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWatchedUsersList: mocks.appWatchedUsersList
    }
}));

import { useWatchedUsersStore, selectIsWatched } from './watchedUsersStore';

function watchedUser(overrides: Partial<WatchedUser> = {}): WatchedUser {
    return {
        userId: 'usr_target',
        displayName: 'Target',
        addedAt: '2026-01-01T00:00:00.000Z',
        ...overrides
    };
}

describe('watchedUsersStore', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useWatchedUsersStore.getState().resetWatchedUsers();
    });

    it('loads the watched list for the current owner', async () => {
        mocks.appWatchedUsersList.mockResolvedValue([
            watchedUser(),
            watchedUser({
                userId: '  usr_other  ',
                displayName: 'Other'
            }),
            watchedUser({ userId: '   ', displayName: 'Broken' })
        ]);

        useWatchedUsersStore.getState().ensureLoaded('usr_self');
        await vi.waitFor(() => {
            expect(useWatchedUsersStore.getState().status).toBe('ready');
        });

        const state = useWatchedUsersStore.getState();
        expect(state.ownerId).toBe('usr_self');
        expect(state.userIds).toEqual({
            usr_target: 'Target',
            usr_other: 'Other'
        });
    });

    it('reloads when the owner account changes and keeps results of the latest owner', async () => {
        mocks.appWatchedUsersList
            .mockResolvedValueOnce([watchedUser()])
            .mockImplementationOnce(
                () =>
                    new Promise<WatchedUser[]>((resolve) => {
                        setTimeout(
                            () => resolve([watchedUser({ userId: 'usr_new' })]),
                            10
                        );
                    })
            );

        useWatchedUsersStore.getState().ensureLoaded('usr_self');
        await vi.waitFor(() => {
            expect(useWatchedUsersStore.getState().status).toBe('ready');
        });

        // 切换账号后重新拉取，过期的旧账号结果不能覆盖新账号。
        useWatchedUsersStore.getState().ensureLoaded('usr_next');
        expect(mocks.appWatchedUsersList).toHaveBeenCalledTimes(2);
        await vi.waitFor(() => {
            expect(useWatchedUsersStore.getState().userIds).toEqual({
                usr_new: 'Target'
            });
        });
    });

    it('falls back to idle when loading fails', async () => {
        mocks.appWatchedUsersList.mockRejectedValue(new Error('boom'));

        useWatchedUsersStore.getState().ensureLoaded('usr_self');
        await vi.waitFor(() => {
            expect(useWatchedUsersStore.getState().status).toBe('idle');
        });
        expect(useWatchedUsersStore.getState().userIds).toEqual({});
    });

    it('toggles membership with display names and dedupes no-op updates', () => {
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready'
        });
        const store = useWatchedUsersStore.getState();

        store.setWatched('usr_self', 'usr_target', true, 'Target');
        expect(useWatchedUsersStore.getState().userIds).toEqual({
            usr_target: 'Target'
        });

        store.setWatched('usr_self', 'usr_target', true, 'Target');
        expect(useWatchedUsersStore.getState().userIds).toEqual({
            usr_target: 'Target'
        });

        store.setWatched('usr_self', 'usr_target', false);
        expect(useWatchedUsersStore.getState().userIds).toEqual({});
    });

    it('treats a watched entry with an empty display name as watched', () => {
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready'
        });
        const store = useWatchedUsersStore.getState();

        // 展示名为空字符串时，旧的 truthy 判断会误判为未关注。
        store.setWatched('usr_self', 'usr_target', true, '');
        expect(useWatchedUsersStore.getState().userIds).toEqual({
            usr_target: ''
        });
        expect(
            selectIsWatched(
                useWatchedUsersStore.getState(),
                'usr_target',
                'usr_self'
            )
        ).toBe(true);

        store.setWatched('usr_self', 'usr_target', false, '');
        expect(
            selectIsWatched(
                useWatchedUsersStore.getState(),
                'usr_target',
                'usr_self'
            )
        ).toBe(false);
    });

    it('drops writes and selectors that belong to a different owner account', () => {
        useWatchedUsersStore.setState({
            ownerId: 'usr_self',
            status: 'ready'
        });
        const store = useWatchedUsersStore.getState();

        // 账号已切换时，旧回调的写入不能污染新账号缓存。
        store.setWatched('usr_other', 'usr_target', true, 'Target');
        expect(useWatchedUsersStore.getState().userIds).toEqual({});
        expect(
            selectIsWatched(
                useWatchedUsersStore.getState(),
                'usr_target',
                'usr_self'
            )
        ).toBe(false);

        store.setWatched('usr_self', 'usr_target', true, 'Target');
        // 归属账号不匹配时，selector 也不能把旧缓存当作当前账号的关注状态。
        expect(
            selectIsWatched(
                useWatchedUsersStore.getState(),
                'usr_target',
                'usr_next'
            )
        ).toBe(false);
        expect(
            selectIsWatched(
                useWatchedUsersStore.getState(),
                'usr_target',
                'usr_self'
            )
        ).toBe(true);
    });
});
