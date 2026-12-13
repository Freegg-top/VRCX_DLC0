import { presenceOf, presencePlace } from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';

/**
 * 好友行的位置信息（已按手机端口径收敛）。
 *
 * 原始位置 `wrld_xxx:12345~region(us)` 在一行里太吵：手机端只保留三类信息 ——
 * 私人世界 / 传送中（本地化文案）与世界名（由本地 world 摘要表解析）。
 * 解析不到世界名时行内不显示位置，绝不回退到原始 tag。
 */
export type FriendLocationInfo =
    | { kind: 'none' }
    | { kind: 'private' }
    | { kind: 'traveling'; worldId: string; tag: string }
    | { kind: 'world'; worldId: string; tag: string };

export function resolveFriendLocationInfo(
    friend: FriendRecord
): FriendLocationInfo {
    const presence = presenceOf(friend);
    const place = presence ? presencePlace(presence) : null;
    if (!place) {
        return { kind: 'none' };
    }
    const { location, travelingTo } = place;
    if (location.isPrivate) {
        return { kind: 'private' };
    }
    if (location.isTraveling) {
        // 传送中固定给本地化文案；目的地世界名有就补上，没有也不回退到原始 tag。
        const target = travelingTo?.isRealInstance ? travelingTo : null;
        return {
            kind: 'traveling',
            worldId: String(target?.worldId ?? '').trim(),
            tag: String(target?.tag ?? '').trim()
        };
    }
    if (!location.isRealInstance) {
        return { kind: 'none' };
    }
    return {
        kind: 'world',
        worldId: String(location.worldId ?? '').trim(),
        tag: String(location.tag ?? '').trim()
    };
}

/** 行内位置文案需要的 worldId（没有就不需要解析世界名）。 */
export function friendLocationWorldId(info: FriendLocationInfo): string {
    return info.kind === 'world' || info.kind === 'traveling'
        ? info.worldId
        : '';
}
