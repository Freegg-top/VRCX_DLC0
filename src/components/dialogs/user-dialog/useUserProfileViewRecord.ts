import { useEffect, useRef } from 'react';

import userProfileViewRepository from '@/repositories/userProfileViewRepository';

import { normalizeUserId } from './userProfileFields';
import { useUserProfileViewStore } from './userProfileViewState';

/**
 * 打开资料页时记一次浏览（本地按玩家计数），结果写进 `useUserProfileViewStore`，
 * 供「VRCX 信息」里的浏览次数行读取。
 *
 * - 每次打开资料页恰好记一次：资料页内容按 `user:<id>:<openNonce>` 全新挂载，
 *   加上 `recordedUserIdRef` 兜底 —— StrictMode 的二次挂载、登录账号迟到都不会重复计数。
 * - 看自己的资料不记：登录账号还没到位时先不记，等它到了再判断，避免把自己算进去。
 * - 记录失败静默：不弹提示，资料页照常可用，那一行不显示。
 */
export function useUserProfileViewRecord(
    userId: string,
    currentUserId: string | null | undefined
) {
    // 本次挂载已经记过谁；只有它还等于目标玩家时才允许写回 store。
    const recordedUserIdRef = useRef('');

    useEffect(() => {
        const { reset, set } = useUserProfileViewStore.getState();
        const targetUserId = normalizeUserId(userId);
        const ownUserId = normalizeUserId(currentUserId);
        if (!targetUserId || !ownUserId || targetUserId === ownUserId) {
            reset();
            return;
        }
        if (recordedUserIdRef.current === targetUserId) {
            return;
        }
        recordedUserIdRef.current = targetUserId;
        // 先读后记：记完以后「最近一次」就是本次打开，要显示「上次什么时候看的」
        // 只能先取记之前的旧记录。读失败不影响计数，只是退回用新记录的时间。
        void userProfileViewRepository
            .getProfileView(targetUserId)
            .catch(() => null)
            .then((previous) =>
                userProfileViewRepository
                    .recordProfileView(targetUserId)
                    .then((record) => ({ previous, record }))
            )
            .then(({ previous, record }) => {
                if (recordedUserIdRef.current === targetUserId) {
                    set({ userId: targetUserId, record, previous });
                }
            })
            .catch((error: unknown) => {
                console.debug(
                    '[user-dialog] record profile view failed:',
                    error
                );
            });
        return () => {
            reset();
        };
    }, [currentUserId, userId]);
}
