import { useEffect } from 'react';

import {
    selectIsWatched,
    useWatchedUsersStore
} from '@/state/watchedUsersStore';

/**
 * 上一次主动触发过拉取的归属账号。
 *
 * 关注名单 store 自带「同账号 loading/ready 不重复请求」的保护，但读取失败会回到
 * idle；滚动时每挂载一行就重试一次会把 IPC 打满，所以同一个账号失败后只在别处
 * （用户弹窗 / 关注名单页）重试，账号切换或 store 被重置后这里才再试。
 */
let attemptedOwnerId = '';

function ensureWatchedUsersLoaded(ownerId: string) {
    if (!ownerId) {
        return;
    }
    const state = useWatchedUsersStore.getState();
    if (state.ownerId === ownerId) {
        if (state.status === 'loading' || state.status === 'ready') {
            return;
        }
        if (attemptedOwnerId === ownerId) {
            return;
        }
    }
    attemptedOwnerId = ownerId;
    state.ensureLoaded(ownerId);
}

/**
 * 动态行上的「是否关注」判定（只读 store，订阅返回布尔值，不会整行重渲染）。
 *
 * 关注名单按账号隔离，而 store 只缓存**当前活跃会话**账号的名单
 * （`appWatchedUsersList(null)`）：所以行的归属账号（合流态的 `ownerUserId`）
 * 不是活跃账号时一律判为未关注，绝不拿 A 账号的关注状态去标 B 账号的行。
 *
 * 订阅是「每行一个布尔选择器」：虚拟列表只挂载可见行，选择器返回原始值，
 * 只有布尔翻转才重渲染。
 */
export function useIsWatchedFeedUser({
    currentUserId,
    rowOwnerUserId,
    userId
}: {
    currentUserId: string;
    rowOwnerUserId: string;
    userId: string;
}): boolean {
    const ownerId = rowOwnerUserId || currentUserId;
    const isWatched = useWatchedUsersStore((state) =>
        selectIsWatched(state, userId, ownerId)
    );

    useEffect(() => {
        ensureWatchedUsersLoaded(currentUserId);
    }, [currentUserId]);

    return isWatched;
}
