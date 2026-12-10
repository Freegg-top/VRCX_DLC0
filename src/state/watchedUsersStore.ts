import { create } from 'zustand';

import { commands } from '@/platform/tauri/bindings';

/**
 * 关注玩家列表的前端缓存。
 *
 * 后端列表按账号隔离，所以这里记录 ownerId；切换账号（或列表首次读取）时
 * 会重新拉取，避免把上一个账号的关注状态展示给当前账号。
 * userIds 的 value 是加入关注时记录的展示名，仅用于本地展示，动态流里的
 * 名字仍以实时档案为准。展示名可能为空字符串，判断是否关注必须用
 * Object.hasOwn，不能依赖 value 是否为真。
 */
export type WatchedUsersStoreState = {
    ownerId: string;
    status: 'idle' | 'loading' | 'ready';
    userIds: Record<string, string>;
    ensureLoaded: (ownerId: string) => void;
    /**
     * 写入关注状态。expectedOwnerId 用于校验调用方看到的账号；
     * 与当前缓存 ownerId 不一致（账号已切换）时直接丢弃写入。
     */
    setWatched: (
        expectedOwnerId: string,
        userId: string,
        watched: boolean,
        displayName?: string
    ) => void;
    resetWatchedUsers: () => void;
};

const initialState: Pick<
    WatchedUsersStoreState,
    'ownerId' | 'status' | 'userIds'
> = {
    ownerId: '',
    status: 'idle',
    userIds: {}
};

function normalizeUserId(value: string | undefined) {
    return value?.trim() ?? '';
}

/**
 * 判断某个用户是否在当前账号的关注列表中。
 * 归属账号不匹配（例如登出后残留的旧缓存）时一律视为未关注。
 */
export function selectIsWatched(
    state: Pick<WatchedUsersStoreState, 'ownerId' | 'userIds'>,
    userId: string,
    ownerId: string
): boolean {
    const normalizedOwnerId = normalizeUserId(ownerId);
    const normalizedId = normalizeUserId(userId);
    if (!normalizedOwnerId || !normalizedId) {
        return false;
    }
    if (normalizeUserId(state.ownerId) !== normalizedOwnerId) {
        return false;
    }
    // 展示名可能为空字符串，这里只能判断键是否存在。
    return Object.hasOwn(state.userIds, normalizedId);
}

export const useWatchedUsersStore = create<WatchedUsersStoreState>(
    (set, get) => ({
        ...initialState,
        ensureLoaded(ownerId) {
            const normalizedOwnerId = normalizeUserId(ownerId);
            if (!normalizedOwnerId) {
                return;
            }
            const state = get();
            // 同一个账号已经加载中或加载完成时不再重复请求。
            if (
                state.ownerId === normalizedOwnerId &&
                (state.status === 'loading' || state.status === 'ready')
            ) {
                return;
            }
            set({
                ownerId: normalizedOwnerId,
                status: 'loading',
                userIds: {}
            });
            void commands
                // null = 当前活跃会话：关注徽标链路保持单账号语义（见 ownerDataScope 设计注记）。
                .appWatchedUsersList(null)
                .then((users) => {
                    // 请求返回前账号可能已经切换，丢弃过期结果。
                    if (get().ownerId !== normalizedOwnerId) {
                        return;
                    }
                    const userIds: Record<string, string> = {};
                    for (const user of users) {
                        const userId = normalizeUserId(user.userId);
                        if (userId) {
                            userIds[userId] = user.displayName ?? '';
                        }
                    }
                    set({ status: 'ready', userIds });
                })
                .catch(() => {
                    if (get().ownerId !== normalizedOwnerId) {
                        return;
                    }
                    // 读取失败时回到 idle，下次打开对话框还会重试。
                    set({ status: 'idle', userIds: {} });
                });
        },
        setWatched(expectedOwnerId, userId, watched, displayName) {
            const normalizedOwnerId = normalizeUserId(expectedOwnerId);
            const normalizedId = normalizeUserId(userId);
            if (!normalizedOwnerId || !normalizedId) {
                return;
            }
            set((state) => {
                // 账号已切换时丢弃写入，避免污染新账号的缓存。
                if (normalizeUserId(state.ownerId) !== normalizedOwnerId) {
                    return state;
                }
                const isWatched = Object.hasOwn(state.userIds, normalizedId);
                if (watched === isWatched) {
                    return state;
                }
                const userIds = { ...state.userIds };
                if (watched) {
                    userIds[normalizedId] = displayName?.trim() ?? '';
                } else {
                    delete userIds[normalizedId];
                }
                return { ...state, userIds };
            });
        },
        resetWatchedUsers() {
            set(initialState);
        }
    })
);
