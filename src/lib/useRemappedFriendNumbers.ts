import { useEffect, useMemo } from 'react';

import { createRemappedFriendNumbers } from '@/domain/friends/friendNumberRemap';
import type { FriendRosterById } from '@/domain/friends/types';
import {
    selectFriendNumberRemap,
    useFriendNumberRemapStore
} from '@/state/friendNumberRemapStore';

export type FriendNumberRemapState = {
    /** 该账号的开关值（按账号读库水合，默认关）。 */
    enabled: boolean;
    /**
     * 开启时的重编映射（用户 ID → 1..N，按官方号顺序）；关闭时为 null，
     * 消费方继续显示库里存的原号（带空号）。
     */
    remappedFriendNumbers: ReadonlyMap<string, number> | null;
};

/**
 * 某账号的「重编序号」开关 + 显示映射（纯显示层，绝不写库）。
 *
 * `friendsById` 必须是该账号的**完整**好友名册 —— 不能是已筛选 / 已加载的子集，
 * 否则号码会随筛选或加载进度变化，也和资料页徽标对不上。好友列表页与资料页都
 * 走这一个 hook：同一个账号、同一份完整名册、同一个排序规则，号码必然一致。
 *
 * 开关值按账号持久化（`VRCX_friendNumberRemap_<userId>`），默认关闭。
 */
export function useFriendNumberRemap(
    userId: string | null | undefined,
    friendsById: FriendRosterById
): FriendNumberRemapState {
    const enabled = useFriendNumberRemapStore(selectFriendNumberRemap(userId));
    const loadFriendNumberRemap = useFriendNumberRemapStore(
        (state) => state.loadFriendNumberRemap
    );
    useEffect(() => {
        void loadFriendNumberRemap(userId ?? null);
    }, [loadFriendNumberRemap, userId]);
    const remappedFriendNumbers = useMemo(
        () =>
            enabled
                ? createRemappedFriendNumbers(Object.values(friendsById))
                : null,
        [enabled, friendsById]
    );
    return useMemo(
        () => ({ enabled, remappedFriendNumbers }),
        [enabled, remappedFriendNumbers]
    );
}
