import { create } from 'zustand';

import type { UserProfileViewRecord } from '@/platform/tauri/bindings';

/**
 * 当前打开的资料页的浏览记录。
 *
 * 只存「正在看的这一个玩家」：资料页每次打开都是全新挂载（DialogHost 用
 * `user:<id>:<openNonce>` 做 key），所以不需要按玩家建表，关闭时清空即可。
 */
export type UserProfileViewEntry = {
    userId: string;
    record: UserProfileViewRecord | null;
    /** 本次打开之前的旧记录（没有就是 null）：「上次查看」的时间取自这里。 */
    previous?: UserProfileViewRecord | null;
};

type UserProfileViewStore = {
    current: UserProfileViewEntry | null;
    set(entry: UserProfileViewEntry | null): void;
    reset(): void;
};

export const useUserProfileViewStore = create<UserProfileViewStore>((set) => ({
    current: null,
    set(entry) {
        set({ current: entry });
    },
    reset() {
        set({ current: null });
    }
}));
