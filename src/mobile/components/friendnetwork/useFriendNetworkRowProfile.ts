import { useEffect } from 'react';

import { loadMobileFriendNetworkProfile } from '../../runtime/mobileFriendNetworkController';
import {
    useMobileFriendNetworkStore,
    type MobileFriendNetworkProfile
} from '../../state/mobileFriendNetworkStore';

const NO_PROFILE: MobileFriendNetworkProfile | null = null;

/**
 * 结果行的实时档案（头像 / 展示名）。
 *
 * 只在行**被渲染**时取（虚拟滚动只挂载视口附近的行），控制器里有 TTL + 并发去重；
 * 取不到就返回 null，行退回池子里的名字（房主信号没有名字 → 回退 id）——
 * 档案只是锦上添花，不影响列表可用。
 */
export function useFriendNetworkRowProfile(
    userId: string
): MobileFriendNetworkProfile | null {
    const profile = useMobileFriendNetworkStore(
        (state) => state.profilesById[userId] ?? NO_PROFILE
    );

    useEffect(() => {
        if (userId) {
            void loadMobileFriendNetworkProfile(userId);
        }
    }, [userId]);

    return profile;
}
