/**
 * 「探索实例」的数据模型（纯函数，不依赖 React / Tauri）。
 *
 * 旧版 `views/ExploreInstances` 的货架（content shelf）来自 VRChat 的
 * `infoPush` / `infoPush/{entryId}/content` 两个接口。新版后端没有这两个命令
 * （crates / bindings 都不能改），所以这里把「货架」改成**本地静态货架**：
 * - 实例货架 → `instances/discover`、`instances/active`（新版已有命令）；
 * - 活动货架 → `calendar/discover`（新版已有命令，旧版活动货架的内容就是这个）。
 *
 * 其余机制（按货架分栏、懒加载、游标分页、活动关注回写、好友名按位置归组）
 * 与旧版一一对应，详见 ExploreInstancesPage / useExploreInstances。
 */

import type { GroupCalendarEventRecord } from '@/repositories/vrchatToolsRepository';
import { parseLocation } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';

/** 卡片上最多铺开的用户头像数（旧版 ExploreInstanceCard 的 MAX_USER_ICONS）。 */
export const MAX_USER_ICONS = 8;

/** 实例货架的数据来源：新版 `instances/discover` 与 `instances/active`。 */
export type ExploreInstanceShelfSource = 'discover' | 'active';
/** 活动货架的数据来源：新版 `calendar/discover` 的两个 scope。 */
export type ExploreEventShelfScope = 'live' | 'upcoming';

type ExploreShelfDefinitionBase = {
    id: string;
    titleKey: string;
    subtitleKey: string;
};

export type ExploreInstanceShelfDefinition = ExploreShelfDefinitionBase & {
    kind: 'instance';
    source: ExploreInstanceShelfSource;
};

export type ExploreEventShelfDefinition = ExploreShelfDefinitionBase & {
    kind: 'event';
    scope: ExploreEventShelfScope;
};

export type ExploreShelfDefinition =
    | ExploreInstanceShelfDefinition
    | ExploreEventShelfDefinition;

/**
 * 本地静态货架表（替代旧版服务端下发的 ContentShelf 列表）。
 *
 * 顺序即页签顺序：实例货架在前（进可横向滚动的页签条），活动货架在后
 * （带日历图标的独立药丸）—— 与旧版 `instanceShelves` / `eventShelves` 的
 * 排布一致。
 */
export const EXPLORE_SHELVES: readonly ExploreShelfDefinition[] = Object.freeze(
    [
        {
            id: 'discover',
            kind: 'instance',
            source: 'discover',
            titleKey: 'view.explore_instances.shelf.discover',
            subtitleKey: 'view.explore_instances.shelf.discover_subtitle'
        },
        {
            id: 'active',
            kind: 'instance',
            source: 'active',
            titleKey: 'view.explore_instances.shelf.active',
            subtitleKey: 'view.explore_instances.shelf.active_subtitle'
        },
        {
            id: 'events-live',
            kind: 'event',
            scope: 'live',
            titleKey: 'view.explore_instances.shelf.live_events',
            subtitleKey: 'view.explore_instances.shelf.live_events_subtitle'
        },
        {
            id: 'events-upcoming',
            kind: 'event',
            scope: 'upcoming',
            titleKey: 'view.explore_instances.shelf.upcoming_events',
            subtitleKey: 'view.explore_instances.shelf.upcoming_events_subtitle'
        }
    ]
);

export function isInstanceShelf(
    shelf: ExploreShelfDefinition
): shelf is ExploreInstanceShelfDefinition {
    return shelf.kind === 'instance';
}

export function isEventShelf(
    shelf: ExploreShelfDefinition
): shelf is ExploreEventShelfDefinition {
    return shelf.kind === 'event';
}

export function getInstanceShelves(): ExploreInstanceShelfDefinition[] {
    return EXPLORE_SHELVES.filter(isInstanceShelf);
}

export function getEventShelves(): ExploreEventShelfDefinition[] {
    return EXPLORE_SHELVES.filter(isEventShelf);
}

/** 货架里的条目：实例货架放实例行，活动货架放群组活动行。 */
export type ExploreShelfItem = ExploreInstanceRecord | GroupCalendarEventRecord;

/** 归一化后的实例行（原始字段保留，卡片与 InstanceActionBar 直接吃）。 */
export type ExploreInstanceRecord = Record<string, unknown> & {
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

/** 真实实例位置串（与旧版 `location.startsWith('wrld_')` 的判定一致）。 */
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
 * 也没有 worldId + instanceId）的行无法点进世界对话框、也无法加入实例。
 */
export function normalizeExploreInstance(
    raw: unknown
): ExploreInstanceRecord | null {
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
 * 卡片上的好友数：旧版取「名册里在该位置的好友数」与
 * `instance.friendOccupants.length` 的较大值。
 */
export function exploreInstanceFriendCount(
    instance: ExploreInstanceRecord,
    friendNames: readonly string[]
): number {
    return Math.max(friendNames.length, instance.friendOccupants.length);
}

/** 卡片上「+N」隐藏头像数（旧版 `instance.userCount - userIcons.length`，userIcons 已截断）。 */
export function hiddenUserIconCount(instance: ExploreInstanceRecord): number {
    return Math.max(0, instance.userCount - visibleUserIcons(instance).length);
}

/** 卡片上实际铺开的头像（最多 MAX_USER_ICONS 个，旧版同）。 */
export function visibleUserIcons(instance: ExploreInstanceRecord): string[] {
    return instance.userIcons.slice(0, MAX_USER_ICONS);
}

/** 位置 → 在该位置的好友显示名（旧版 `friendNamesByLocation`）。 */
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

export type ExploreEventTimeGroup = {
    key: string;
    startsAt: string;
    events: GroupCalendarEventRecord[];
};

/**
 * 活动按 `startsAt` 归组并按开始时间排序（旧版 ExploreEvents 的 timeGroups）。
 *
 * 旧版 `key = event.startsAt`（同一条开始时间的活动归一组），这里保持一致；
 * 组标题由组件按本地化格式渲染。
 */
export function groupExploreEventsByStart(
    events: readonly GroupCalendarEventRecord[]
): ExploreEventTimeGroup[] {
    const groups = new Map<string, ExploreEventTimeGroup>();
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

/** 活动是否已被当前账号关注（`userInterest.isFollowing`）。 */
export function isFollowedExploreEvent(
    event: GroupCalendarEventRecord
): boolean {
    return (
        isRecord(event.userInterest) && event.userInterest.isFollowing === true
    );
}

/** 关注态回写后按 id 合并到货架条目里（旧版 `updateEvent`）。 */
export function mergeExploreEvent(
    items: readonly ExploreShelfItem[],
    event: GroupCalendarEventRecord,
    eventId: string
): ExploreShelfItem[] {
    return items.map((item) => {
        const current = item as GroupCalendarEventRecord;
        const currentId =
            (typeof current.id === 'string' && current.id) ||
            (typeof current.eventId === 'string' && current.eventId) ||
            '';
        return currentId && currentId === eventId
            ? { ...current, ...event }
            : item;
    });
}
