import { presenceOf, presencePlace } from '@/domain/friends/presence';
import type { FriendRosterById } from '@/domain/friends/types';
import { parseLocation, type ParsedLocation } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';

/**
 * 好友网络（移动端）的纯逻辑。
 *
 * 桌面 `src/features/charts/friend-network/` 的三块纯逻辑按手机端口径重写
 * （`src/features/**` 不允许进移动入口，见 `importBoundary.test.ts`）：
 *
 * - `friendNetworkPool.deriveOwnerCandidates`：实例房主信号 —— 好友当前所在
 *   friends / friends+ 实例的房主，从名册现算、不落库；
 * - `friendNetworkPool.mergeMetPool`：桌面还会并入「遇到过的玩家」日志行，
 *   **手机上按用户定规砍掉这一块**（数据来自电脑端游戏日志，手机拿不到），
 *   所以这里只保留房主候选，并且仍然按同一口径排除「已经是好友 / 自己」；
 * - `friendNetworkCloud.markOfficialRows` / `buildCloudPredictionRows`：
 *   官方行在前、云端预测行在后，两类来源各自标注，绝不混成一锅。
 */

/** 候选池里的一位玩家（手机端只有「实例房主」这一种来源）。 */
export type MobileFriendNetworkPoolUser = {
    userId: string;
    /** 房主信号本身没有名字（桌面同口径）：界面用行档案补名，取不到就回退 id。 */
    displayName: string;
    /** 该玩家是好友所在 friends / friends+ 实例的房主。 */
    isOwner: boolean;
};

/** 云端预测依据：同处次数 + 最后一次同处时间。 */
export type MobileFriendNetworkCloudPrediction = {
    count: number;
    lastSeen: string;
};

/** 查询结果行：来源必须是 `official` 或 `cloud` 之一，界面据此挂徽标。 */
export type MobileFriendNetworkResultUser = MobileFriendNetworkPoolUser & {
    source: 'official' | 'cloud';
    cloudPrediction?: MobileFriendNetworkCloudPrediction;
};

/**
 * 反查结论（与桌面 `FriendNetworkAnalysisState` 同口径）：
 * - `some` = 官方有结果（TA 是我某些好友的好友）；
 * - `none` = 官方明确答复「没有」（终态，落库，14 天保鲜）；
 * - `unavailable` = 官方接口不可用（403/404：对方未公开 / 接口不存在），
 *   **不是**「确实没有」，所以不落库，下次仍会重新反查，云端关系也能补回来。
 */
export type MobileFriendNetworkAnalysisState = 'some' | 'none' | 'unavailable';

export type MobileFriendNetworkAnalysisEntry = {
    state: MobileFriendNetworkAnalysisState;
    /** TA 是我哪些好友的好友（state !== 'some' 时为空）。 */
    friendIds: Set<string>;
};

/** 云端同处关系行（已剔除目标自身、重复项与隔离玩家）。 */
export type MobileFriendNetworkCloudRow = {
    id: string;
    displayName: string;
    iconUrl: string;
    coSeenCount: number;
    lastSeen: string;
};

/** 只有 friends / friends+ 实例的房主才是「好友的好友」信号（桌面 `OWNER_ACCESS_TYPES`）。 */
const OWNER_ACCESS_TYPES = new Set(['friends', 'friends+']);

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeId(value: unknown): string {
    return String(value ?? '')
        .trim()
        .toLowerCase();
}

function friendLocation(friend: unknown): ParsedLocation | null {
    if (!isRecord(friend)) {
        return null;
    }
    const presence = presenceOf(friend);
    const place = presence ? presencePlace(presence) : null;
    if (place?.location) {
        return place.location;
    }
    // 兜底：行上只有原始 location 字符串（落库切片 / 第二通道行）。
    const raw = friend.location ?? friend.$location;
    if (typeof raw === 'string' && raw.trim()) {
        return parseLocation(raw.trim());
    }
    return null;
}

/**
 * 实例房主信号：好友当前所在 friends / friends+ 实例的房主。
 *
 * 房间成员列表接口不可用，房主是唯一可稳定获取的「好友的好友」新信号
 * （桌面 `deriveOwnerCandidates` 的语义；不落库，每次从名册重算）。
 *
 * 排除：自己、房主就是这位好友本人、房主已经是我的好友、重复的房主。
 */
export function deriveMobileOwnerCandidates(
    friendsById: FriendRosterById,
    currentUserId: string
): MobileFriendNetworkPoolUser[] {
    const me = text(currentUserId);
    const candidates = new Map<string, MobileFriendNetworkPoolUser>();

    for (const friend of Object.values(friendsById)) {
        const friendId = text(friend?.id);
        if (!friendId) {
            continue;
        }
        const location = friendLocation(friend);
        if (!location || !OWNER_ACCESS_TYPES.has(location.accessType)) {
            continue;
        }
        const ownerId = text(location.userId);
        if (
            !ownerId ||
            ownerId === me ||
            ownerId === friendId ||
            friendsById[ownerId] ||
            candidates.has(ownerId)
        ) {
            continue;
        }
        candidates.set(ownerId, {
            userId: ownerId,
            displayName: '',
            isOwner: true
        });
    }

    return [...candidates.values()];
}

/** 把官方查询结果标成 `official` 来源。 */
export function markMobileOfficialRows(
    rows: readonly MobileFriendNetworkPoolUser[]
): MobileFriendNetworkResultUser[] {
    return rows.map((row) => ({ ...row, source: 'official' }));
}

/**
 * 官方行排序。
 *
 * 桌面按「上次同房时间」倒序（来自游戏日志）；手机端没有日志时间，
 * 改为按展示名（缺失回退 id）排序，保证顺序稳定、可读。
 */
export function sortMobileOfficialRows(
    rows: readonly MobileFriendNetworkResultUser[]
): MobileFriendNetworkResultUser[] {
    return [...rows].sort((left, right) => {
        const leftName = left.displayName || left.userId;
        const rightName = right.displayName || right.userId;
        return (
            leftName.localeCompare(rightName) ||
            left.userId.localeCompare(right.userId)
        );
    });
}

/**
 * 构建云端预测行（桌面 `buildCloudPredictionRows` 同口径）。
 *
 * 排除：已是好友的玩家、官方结果里已经出现的玩家、被选中的好友本人、隔离名单里的玩家。
 * 隔离名单不可知时（调用方传 null / 不传）返回空数组 —— fail-closed，
 * 绝不因为名单读不到就把隔离玩家放出来。
 */
export function buildMobileCloudPredictionRows(
    cloudRows: readonly MobileFriendNetworkCloudRow[] | null | undefined,
    {
        isolatedIds,
        knownFriendIds = new Set<string>(),
        officialRows = [],
        selectedFriendId = ''
    }: {
        isolatedIds: Set<string> | null;
        knownFriendIds?: ReadonlySet<string>;
        officialRows?: readonly MobileFriendNetworkPoolUser[];
        selectedFriendId?: string;
    }
): MobileFriendNetworkResultUser[] {
    if (!cloudRows || !isolatedIds) {
        return [];
    }
    const excludedIds = new Set(
        [...knownFriendIds, ...officialRows.map((row) => row.userId)].map(
            normalizeId
        )
    );
    const selectedId = normalizeId(selectedFriendId);
    if (selectedId) {
        excludedIds.add(selectedId);
    }
    const seenIds = new Set<string>();
    const rows: MobileFriendNetworkResultUser[] = [];
    for (const row of cloudRows) {
        const userId = normalizeId(row?.id);
        if (
            !userId ||
            seenIds.has(userId) ||
            excludedIds.has(userId) ||
            isolatedIds.has(userId) ||
            isolatedIds.has(String(row?.id || ''))
        ) {
            continue;
        }
        seenIds.add(userId);
        const count = Number(row?.coSeenCount);
        rows.push({
            userId,
            displayName: String(row?.displayName || userId),
            isOwner: false,
            source: 'cloud',
            cloudPrediction: {
                count: Number.isFinite(count) ? Math.max(0, count) : 0,
                lastSeen: String(row?.lastSeen || '')
            }
        });
    }
    return rows.sort(
        (left, right) =>
            (right.cloudPrediction?.count ?? 0) -
                (left.cloudPrediction?.count ?? 0) ||
            (right.cloudPrediction?.lastSeen || '').localeCompare(
                left.cloudPrediction?.lastSeen || ''
            )
    );
}

/** 官方行在前、云端预测行在后（两类来源分开，界面各自挂徽标）。 */
export function buildMobileFriendNetworkResults(
    officialRows: readonly MobileFriendNetworkResultUser[],
    cloudRows: readonly MobileFriendNetworkResultUser[]
): MobileFriendNetworkResultUser[] {
    return [...officialRows, ...cloudRows];
}
