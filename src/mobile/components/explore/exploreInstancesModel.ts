import { parseLocation } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';

/**
 * 「探索实例」的纯逻辑（无 React / 无 IPC）。
 *
 * 桌面原版在 `src/features/explore-instances/exploreInstancesModel.ts`（桌面特性模块，
 * 移动端不得 import），这里按同一口径重写移动端需要的部分：
 *
 * - 货架表：桌面是**本地静态货架**（新版后端没有 `infoPush` 货架命令），
 *   四个货架（实例 ×2 + 活动 ×2）与顺序照抄；
 * - 实例行归一化：拿不到真实实例位置的行直接丢弃（点不进实例 / 世界页）；
 * - 好友名按位置归组、头像栈截断、隐藏头像数；
 * - 活动按 `startsAt` 归组排序、关注态判定、关注态回写按 id 合并；
 * - 活动 id / 群组 id 取法照桌面 `groupEventFormat`（桌面组件树，移动端重写）。
 *
 * 文案键全部落在 `mobile` 命名空间的 `explore.*` 下。
 */

/** 卡片上最多铺开的用户头像数（桌面 ExploreInstanceCard 的 MAX_USER_ICONS）。 */
export const MAX_USER_ICONS = 8;

/** 客户端分页：每次「加载更多」多渲染一屏。 */
export const MOBILE_EXPLORE_PAGE_STEP = 12;

/** 实例货架的数据来源：`instances/discover` 与 `instances/active`。 */
export type MobileExploreInstanceShelfSource = 'discover' | 'active';
/** 活动货架的数据来源：`calendar/discover` 的两个 scope。 */
export type MobileExploreEventShelfScope = 'live' | 'upcoming';

type MobileExploreShelfDefinitionBase = {
    id: string;
    titleKey: string;
    subtitleKey: string;
};

export type MobileExploreInstanceShelfDefinition =
    MobileExploreShelfDefinitionBase & {
        kind: 'instance';
        source: MobileExploreInstanceShelfSource;
    };

export type MobileExploreEventShelfDefinition =
    MobileExploreShelfDefinitionBase & {
        kind: 'event';
        scope: MobileExploreEventShelfScope;
    };

export type MobileExploreShelfDefinition =
    | MobileExploreInstanceShelfDefinition
    | MobileExploreEventShelfDefinition;

/**
 * 本地静态货架表（与桌面 `EXPLORE_SHELVES` 一一对应）。
 *
 * 顺序即页签顺序：实例货架在前、活动货架（带日历图标）在后。
 */
export const MOBILE_EXPLORE_SHELVES: readonly MobileExploreShelfDefinition[] =
    Object.freeze([
        {
            id: 'discover',
            kind: 'instance',
            source: 'discover',
            titleKey: 'explore.shelf.discover',
            subtitleKey: 'explore.shelf.discover_subtitle'
        },
        {
            id: 'active',
            kind: 'instance',
            source: 'active',
            titleKey: 'explore.shelf.active',
            subtitleKey: 'explore.shelf.active_subtitle'
        },
        {
            id: 'events-live',
            kind: 'event',
            scope: 'live',
            titleKey: 'explore.shelf.live_events',
            subtitleKey: 'explore.shelf.live_events_subtitle'
        },
        {
            id: 'events-upcoming',
            kind: 'event',
            scope: 'upcoming',
            titleKey: 'explore.shelf.upcoming_events',
            subtitleKey: 'explore.shelf.upcoming_events_subtitle'
        }
    ]);

/** 默认选中的货架（第一个）。 */
export const MOBILE_EXPLORE_DEFAULT_SHELF_ID =
    MOBILE_EXPLORE_SHELVES[0]?.id ?? '';

export function isInstanceShelf(
    shelf: MobileExploreShelfDefinition
): shelf is MobileExploreInstanceShelfDefinition {
    return shelf.kind === 'instance';
}

export function isEventShelf(
    shelf: MobileExploreShelfDefinition
): shelf is MobileExploreEventShelfDefinition {
    return shelf.kind === 'event';
}

/** 群组活动行（`calendar/discover` 的一行，字段照 VRChat 原始命名）。 */
export type MobileExploreEventRecord = Record<string, unknown> & {
    accessType?: string;
    category?: string;
    description?: string;
    durationInMs?: number;
    endsAt?: string;
    eventId?: string;
    featured?: boolean;
    group?: {
        id?: string;
        name?: string;
        iconUrl?: string;
        bannerUrl?: string;
    };
    groupId?: string;
    id?: string;
    imageUrl?: string;
    interestedUserCount?: number;
    ownerId?: string;
    ownerIconUrl?: string;
    ownerName?: string;
    startsAt?: string;
    thumbnailImageUrl?: string;
    title?: string;
    userInterest?: Record<string, unknown>;
};

/** 归一化后的实例行（原始字段保留，卡片直接吃）。 */
export type MobileExploreInstanceRecord = Record<string, unknown> & {
    id: string;
    location: string;
    worldId: string;
    worldName: string;
    worldThumbnailUrl: string;
    userCount: number;
    capacity: number;
    ownerId: string;
    ownerName: string;
    ownerIconUrl: string;
    displayName: string;
    categoryId: string;
    vibeIds: string[];
    dominantLanguage: string;
    userIcons: string[];
    friendOccupants: string[];
};

/** 货架里的条目：实例货架放实例行，活动货架放群组活动行。 */
export type MobileExploreShelfItem =
    | MobileExploreInstanceRecord
    | MobileExploreEventRecord;

/** 实例分类 / 氛围选项（`app__vrchat_instance_create_options_get`）。 */
export type MobileExploreOption = {
    id: string;
    name: string;
};

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function finiteNumber(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.map((item) => text(item)).filter(Boolean)
        : [];
}

/** 真实实例位置串（与桌面 `location.startsWith('wrld_')` 的判定一致）。 */
function isInstanceLocationTag(value: string): boolean {
    return value.startsWith('wrld_');
}

function resolveInstanceLocation(
    source: Record<string, unknown>,
    worldId: string
): string {
    const candidates = [
        text(source.location),
        text(source.tag),
        text(source.id),
        text(source.instanceLocation)
    ];
    for (const candidate of candidates) {
        if (isInstanceLocationTag(candidate)) {
            return candidate;
        }
    }
    const instanceId = text(source.instanceId);
    if (worldId && instanceId && !instanceId.includes(':')) {
        return `${worldId}:${instanceId}`;
    }
    return '';
}

function resolveWorldId(source: Record<string, unknown>): string {
    const world = isRecord(source.world) ? source.world : null;
    return (
        text(world?.id) || text(source.worldId) || text(source.world_id) || ''
    );
}

/**
 * `instances/discover` / `instances/active` 的一行 → 卡片可用的形状。
 *
 * 返回 null 的行会被丢弃：拿不到任何真实实例位置（既没有 `location` / `id`
 * 也没有 worldId + instanceId）的行无法点进实例 / 世界页。
 */
export function normalizeExploreInstance(
    raw: unknown
): MobileExploreInstanceRecord | null {
    if (!isRecord(raw)) {
        return null;
    }
    const world = isRecord(raw.world) ? raw.world : null;
    const worldId = resolveWorldId(raw);
    const location = resolveInstanceLocation(raw, worldId);
    if (!location) {
        return null;
    }
    const parsed = parseLocation(location);
    const id = text(raw.id) || location;
    const userIcons = stringList(raw.userIcons);

    return {
        ...raw,
        id,
        location,
        worldId: parsed.worldId || worldId,
        worldName: text(world?.name) || text(raw.worldName) || '',
        worldThumbnailUrl:
            text(world?.thumbnailImageUrl) || text(raw.thumbnailImageUrl) || '',
        userCount: finiteNumber(raw.userCount ?? raw.n_users),
        capacity: finiteNumber(raw.capacity ?? world?.capacity),
        ownerId: text(raw.ownerId),
        ownerName: text(raw.ownerName),
        ownerIconUrl: text(raw.ownerIconUrl),
        displayName: text(raw.displayName),
        categoryId: text(raw.categoryId),
        vibeIds: stringList(raw.vibeIds),
        dominantLanguage: text(raw.dominantLanguage),
        userIcons,
        friendOccupants: stringList(raw.friendOccupants)
    };
}

/**
 * 卡片上的好友数：取「名册里在该位置的好友数」与 `instance.friendOccupants.length`
 * 的较大值（桌面同口径）。
 */
export function exploreInstanceFriendCount(
    instance: MobileExploreInstanceRecord,
    friendNames: readonly string[]
): number {
    return Math.max(friendNames.length, instance.friendOccupants.length);
}

/** 卡片上「+N」隐藏头像数（`userCount - 实际铺开的头像数`）。 */
export function hiddenUserIconCount(
    instance: MobileExploreInstanceRecord
): number {
    return Math.max(0, instance.userCount - visibleUserIcons(instance).length);
}

/** 卡片上实际铺开的头像（最多 MAX_USER_ICONS 个）。 */
export function visibleUserIcons(
    instance: MobileExploreInstanceRecord
): string[] {
    return instance.userIcons.slice(0, MAX_USER_ICONS);
}

/** 位置 → 在该位置的好友显示名。 */
export function buildFriendNamesByLocation(
    friends: readonly unknown[],
    resolveLocation: (friend: unknown) => string,
    resolveName: (friend: unknown) => string
): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const friend of friends) {
        const location = resolveLocation(friend);
        if (!isInstanceLocationTag(location)) {
            continue;
        }
        const names = map.get(location);
        if (names) {
            names.push(resolveName(friend));
        } else {
            map.set(location, [resolveName(friend)]);
        }
    }
    return map;
}

export type MobileExploreEventTimeGroup = {
    key: string;
    startsAt: string;
    events: MobileExploreEventRecord[];
};

/**
 * 活动按 `startsAt` 归组并按开始时间升序（桌面 ExploreEvents 的 timeGroups）。
 */
export function groupExploreEventsByStart(
    events: readonly MobileExploreEventRecord[]
): MobileExploreEventTimeGroup[] {
    const groups = new Map<string, MobileExploreEventTimeGroup>();
    for (const event of events) {
        const key = typeof event.startsAt === 'string' ? event.startsAt : '';
        if (!key) {
            continue;
        }
        const group = groups.get(key);
        if (group) {
            group.events.push(event);
        } else {
            groups.set(key, { key, startsAt: key, events: [event] });
        }
    }
    return [...groups.values()].sort(
        (left, right) => Date.parse(left.key) - Date.parse(right.key)
    );
}

/** 活动所属群组 id（桌面 `getEventGroupId`）。 */
export function getExploreEventGroupId(
    event: MobileExploreEventRecord | null | undefined
): string {
    return (
        text(event?.ownerId) || text(event?.groupId) || text(event?.group?.id)
    );
}

/** 活动 id（桌面 `getEventId`）。 */
export function getExploreEventId(
    event: MobileExploreEventRecord | null | undefined
): string {
    return text(event?.id) || text(event?.eventId);
}

/** 活动是否已被当前账号关注（`userInterest.isFollowing`）。 */
export function isFollowedExploreEvent(
    event: MobileExploreEventRecord
): boolean {
    return (
        isRecord(event.userInterest) && event.userInterest.isFollowing === true
    );
}

/** 关注态回写后按 id 合并到货架条目里（桌面 `updateEvent`）。 */
export function mergeExploreEvent(
    items: readonly MobileExploreShelfItem[],
    event: MobileExploreEventRecord,
    eventId: string
): MobileExploreShelfItem[] {
    return items.map((item) => {
        const current = item as MobileExploreEventRecord;
        const currentId = getExploreEventId(current);
        return currentId && currentId === eventId
            ? { ...current, ...event }
            : item;
    });
}

export type MobileExploreEventStatus = 'live' | 'upcoming' | 'ended';

/** 活动状态（桌面 `groupEventFormat.eventStatus` 同口径）。 */
export function exploreEventStatus(
    event: MobileExploreEventRecord,
    nowMs: number
): MobileExploreEventStatus | null {
    const startMs = new Date(text(event.startsAt)).getTime();
    if (Number.isNaN(startMs)) {
        return null;
    }
    const endMs = new Date(text(event.endsAt)).getTime();
    const finishMs = Number.isNaN(endMs) ? startMs : endMs;
    if (nowMs >= finishMs) {
        return 'ended';
    }
    return nowMs >= startMs ? 'live' : 'upcoming';
}

/** 活动标题是否带「已取消」前缀（桌面 `isCancelledEvent`）。 */
export function isCancelledExploreEvent(
    event: MobileExploreEventRecord
): boolean {
    return /^\s*[([]?\s*cancell?ed\b/i.test(text(event.title));
}

/**
 * 访问类型 → `mobile` 命名空间文案键（桌面 `accessTypeLocaleKeyMap` 的移动端版本）。
 *
 * 键名保持桌面语义（`public` / `group` / `friends+` / `invite+` / `groupPublic` …），
 * 交给共享的 `translateAccessType` 做群组子类型的拼接。
 */
export const exploreAccessTypeLocaleKeyMap: Record<string, string> = {
    public: 'explore.access_type.public',
    group: 'explore.access_type.group',
    'friends+': 'explore.access_type.friend_plus',
    friends: 'explore.access_type.friend',
    'invite+': 'explore.access_type.invite_plus',
    invite: 'explore.access_type.invite',
    groupPublic: 'explore.access_type.group_public',
    groupPlus: 'explore.access_type.group_plus',
    groupMembers: 'explore.access_type.group_members'
};

/** 区域码 → 徽标文案（桌面 `RegionCodeBadge` 的取值表）。 */
export const EXPLORE_REGION_LABELS: Record<string, string> = {
    us: 'US',
    use: 'USE',
    usw: 'USW',
    eu: 'EU',
    jp: 'JP'
};

export function exploreRegionLabel(region: string): string {
    return EXPLORE_REGION_LABELS[region.trim().toLowerCase()] ?? '';
}
