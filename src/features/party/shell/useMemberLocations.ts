// 成员副行用的位置信息（只读）：
//   - 和我身处同一个 VRChat 实例 → 「和我同一个 VRChat 房间」；
//   - 否则显示对方所在世界的名字；
//   - 拿不到（对方不在线 / 位置是私密的 / 世界名查不到）就不显示。
//
// 数据来源都是现有的选择器：好友名册的在线位置（`friendRosterStore`）、我当前所在的
// 实例（`useCurrentInviteContext`）、世界名（`useLocationMetadataBatch`：缓存 → 本机日志
// → 远端档案，依次回退）。

import { useMemo } from 'react';

import { useLocationMetadataBatch } from '@/components/location/useLocationMetadata';
import { presenceLiveInstanceTag, presenceOf } from '@/domain/friends/presence';
import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import { useCurrentInviteContext } from '@/lib/useCurrentInviteContext';
import { isRealInstance } from '@/shared/utils/location';
import { normalizeString } from '@/shared/utils/string';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

export type MemberLocation = {
    /** 和我身处同一个 VRChat 实例（自己这一行永远是 false）。 */
    sameRoom: boolean;
    /** 所在世界的名字；拿不到为 null。 */
    worldName: string | null;
};

const EMPTY_MEMBERS: readonly ChannelMember[] = [];

export function useMemberLocations(
    members: readonly ChannelMember[] = EMPTY_MEMBERS
): Map<string, MemberLocation> {
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const { currentLocation } = useCurrentInviteContext();
    const myLocation = isRealInstance(currentLocation) ? currentLocation : '';

    const rows = useMemo(
        () =>
            members.map((member) => {
                const presence = presenceOf(friendsById[member.userId]);
                const tag = presence
                    ? presenceLiveInstanceTag(presence, {
                          preferTraveling: false
                      })
                    : '';
                const isSelf = member.userId === myUserId;
                return {
                    userId: member.userId,
                    // 自己这一行没有「在线位置」，用我当前所在的实例去查世界名。
                    tag: tag || (isSelf ? myLocation : ''),
                    sameRoom:
                        !isSelf &&
                        Boolean(tag && myLocation && tag === myLocation)
                };
            }),
        [friendsById, members, myLocation, myUserId]
    );

    const entries = useMemo(
        () =>
            rows
                .filter((row) => row.tag && !row.sameRoom)
                .map((row) => ({
                    key: row.userId,
                    currentLocation: row.tag,
                    hint: normalizeString(friendsById[row.userId]?.worldName)
                })),
        [friendsById, rows]
    );

    const metadataByKey = useLocationMetadataBatch(entries);

    return useMemo(() => {
        const result = new Map<string, MemberLocation>();
        for (const row of rows) {
            const worldName =
                normalizeString(metadataByKey.get(row.userId)?.worldName) ||
                null;
            result.set(row.userId, { sameRoom: row.sameRoom, worldName });
        }
        return result;
    }, [metadataByKey, rows]);
}
