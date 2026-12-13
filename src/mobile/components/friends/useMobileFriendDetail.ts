import { useEffect } from 'react';

import { loadMobileFriendDetail } from '../../runtime/mobileFriendDetailController';
import {
    useMobileFriendDetailStore,
    type MobileFriendDetailEntry
} from '../../state/mobileFriendDetailStore';

const EMPTY_ENTRY: MobileFriendDetailEntry = {
    profileStatus: 'idle',
    profile: null,
    profileFetchedAt: 0,
    bio: null
};

/**
 * 资料页的补充数据：进入页面时触发一次（幂等），返回缓存里的条目。
 *
 * `isFriend` 传名册里有没有这个人：名册里没有（搜索结果里的非好友）也照样
 * 按 userId 拉资料，拉不到时由页面显示「找不到该用户」。
 */
export function useMobileFriendDetail(
    userId: string,
    ownerUserId: string,
    isFriend = true
): MobileFriendDetailEntry {
    const entry = useMobileFriendDetailStore((state) =>
        userId ? (state.entriesById[userId] ?? EMPTY_ENTRY) : EMPTY_ENTRY
    );

    useEffect(() => {
        if (userId) {
            loadMobileFriendDetail(userId, ownerUserId, { isFriend });
        }
    }, [userId, ownerUserId, isFriend]);

    return entry;
}
