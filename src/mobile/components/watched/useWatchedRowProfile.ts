import { useEffect } from 'react';

import { loadMobileWatchedProfile } from '../../runtime/mobileWatchedController';
import {
    useMobileWatchedStore,
    type MobileWatchedProfile
} from '../../state/mobileWatchedStore';

const NO_PROFILE: MobileWatchedProfile | null = null;

/**
 * 行上的实时档案（头像 / 展示名）。
 *
 * 只在行**被渲染**时取（虚拟滚动只挂载视口附近的行），控制器里有 TTL + 并发去重；
 * 取不到就返回 null，行退回关注时的快照名 —— 档案只是锦上添花，不影响列表可用。
 */
export function useWatchedRowProfile({
    userId,
    actingUserId,
    enabled = true
}: {
    userId: string;
    /** 动作身份：行 owner / 聚焦账号；null = 主会话。 */
    actingUserId: string | null;
    enabled?: boolean;
}): MobileWatchedProfile | null {
    const profile = useMobileWatchedStore(
        (state) => state.profilesById[userId] ?? NO_PROFILE
    );

    useEffect(() => {
        if (!enabled || !userId) {
            return;
        }
        void loadMobileWatchedProfile(userId, actingUserId);
    }, [actingUserId, enabled, userId]);

    return profile;
}
