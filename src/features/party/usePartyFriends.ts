// 面板上的「在线好友」数据：好友名册里在线的人 + 云端登记查询结果。

import { useEffect, useMemo } from 'react';

import { useFriendRosterStore } from '@/state/friendRosterStore';

import { safePartyAvatarUrl } from './partyAvatar';
import { partyController } from './partyService';
import { usePartyStore } from './partyStore';

/** 面板打开时每隔这么久重新查一次在线好友。 */
export const PARTY_FRIENDS_REFRESH_MS = 15_000;

export type PartyFriendRow = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
};

/** 好友名册里在线（在线 + 活跃中）的好友 id，去重。 */
export function usePartyFriendIds(): string[] {
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    return useMemo(() => {
        const ids: string[] = [];
        const seen = new Set<string>();
        for (const id of [...onlineIds, ...activeIds]) {
            const userId = String(id ?? '').trim();
            if (!userId || seen.has(userId)) {
                continue;
            }
            seen.add(userId);
            ids.push(userId);
        }
        return ids;
    }, [onlineIds, activeIds]);
}

/** 面板打开且开关已开时，定时向云端批量查询好友的登记状态。 */
export function usePartyOnlineFriendsRefresh(active: boolean): void {
    const ids = usePartyFriendIds();
    const idsKey = ids.join(',');
    const enabled = usePartyStore((state) => state.enabled);

    useEffect(() => {
        if (!active || !enabled) {
            return undefined;
        }
        const refresh = () => {
            void partyController.refreshOnlineFriends(
                idsKey ? idsKey.split(',') : []
            );
        };
        refresh();
        const timer = window.setInterval(refresh, PARTY_FRIENDS_REFRESH_MS);
        return () => {
            window.clearInterval(timer);
        };
    }, [active, enabled, idsKey]);
}

/** 云端登记在线的好友行（名字 / 头像优先用好友名册里的；头像地址都要过校验）。 */
export function usePartyFriendRows(): PartyFriendRow[] {
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineFriends = usePartyStore((state) => state.onlineFriends);
    return useMemo(
        () =>
            onlineFriends.map((presence) => {
                const row = friendsById[presence.user_id];
                return {
                    userId: presence.user_id,
                    displayName:
                        row?.displayName ||
                        presence.display_name ||
                        presence.user_id,
                    avatarUrl:
                        safePartyAvatarUrl(row?.iconUrl) ??
                        safePartyAvatarUrl(presence.avatar_url)
                };
            }),
        [friendsById, onlineFriends]
    );
}
