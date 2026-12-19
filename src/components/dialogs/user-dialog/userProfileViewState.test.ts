import { beforeEach, describe, expect, it } from 'vitest';

import { useUserProfileViewStore } from './userProfileViewState';

describe('useUserProfileViewStore', () => {
    beforeEach(() => {
        useUserProfileViewStore.getState().reset();
    });

    it('starts empty and keeps only the currently open profile', () => {
        expect(useUserProfileViewStore.getState().current).toBeNull();

        const record = {
            userId: 'usr_other',
            viewCount: 2,
            firstViewedAt: '2026-12-01T10:00:00Z',
            lastViewedAt: '2026-12-19T10:00:00Z'
        };
        useUserProfileViewStore.getState().set({ userId: 'usr_other', record });
        expect(useUserProfileViewStore.getState().current).toEqual({
            userId: 'usr_other',
            record
        });

        // 读取中 / 记录失败：玩家还在，record 为 null。
        useUserProfileViewStore
            .getState()
            .set({ userId: 'usr_third', record: null });
        expect(useUserProfileViewStore.getState().current).toEqual({
            userId: 'usr_third',
            record: null
        });
    });

    it('clears the entry on reset', () => {
        useUserProfileViewStore
            .getState()
            .set({ userId: 'usr_other', record: null });
        useUserProfileViewStore.getState().reset();

        expect(useUserProfileViewStore.getState().current).toBeNull();
    });
});
