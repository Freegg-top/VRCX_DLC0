import type { EntityRecord } from '@/domain/entities/shared';
import type { WorldProfileRecord } from '@/domain/entities/world';
import { hasGroupIdPrefix, isUserId } from '@/shared/constants/vrchatIds';
import { vrchatWorldUrl } from '@/shared/constants/vrchatWebUrls';
import { getLaunchURL } from '@/shared/utils/instance';
import { parseLocation, resolveRegion } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';
import { normalizeString, replaceBioSymbols } from '@/shared/utils/string';

/**
 * 世界详情 / 房间详情页的纯模型（不依赖 React / Tauri）。
 *
 * 口径来源（桌面只读，不 import）：
 * - `components/dialogs/world-dialog/WorldDialogViewParts.tsx` 的
 *   `worldInstanceEntries` / `resolveInstanceRows` / `resolveLaunchLocation`；
 * - `components/dialogs/world-dialog/worldDialogInstanceRows.ts` 的
 *   `instanceRowCreatorUserId` / `customInstanceDescription` / 排序；
 * - `components/dialogs/world-dialog/useWorldDialogInstanceData.ts` 的详情补全；
 * - `features/explore-instances/exploreInstancesModel.ts` 的 `normalizeExploreInstance`
 *   （`instances/active` 一行的字段口径）；
 * - `components/hosts/LaunchDialogHost.tsx`（房间的 location / 短名 / 启动链接）。
 *
 * 与桌面的有意差异（都写在这里，报告里也会列）：
 * - 不并入好友名册：桌面会把「好友所在房间」补成行并按好友数排序，手机端这一波
 *   没有接账号绑定名册（好友相关由别的页面负责），所以好友行与好友数排序键去掉；
 * - 不按「我的语言匹配度」排序：语言展示不在这一波范围；
 * - 其余排序键（当前所在 → 已关闭 / 已满 / 年龄门槛 → 房内人数 → 原始顺序）保留。
 */

function record(value: unknown): EntityRecord {
    return isRecord(value) ? value : {};
}

function text(value: unknown): string {
    return normalizeString(value);
}

function finiteNumber(value: unknown): number | undefined {
    if (value === null || typeof value === 'undefined' || value === '') {
        return undefined;
    }
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : undefined;
}

/** 桌面 `firstKnownValue`：取第一个「已知」的值（null / undefined / '' 跳过）。 */
function firstKnown<T>(...values: Array<T | null | undefined>): T | undefined {
    for (const value of values) {
        if (value !== null && typeof value !== 'undefined' && value !== '') {
            return value;
        }
    }
    return undefined;
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.map((item) => text(item)).filter(Boolean)
        : [];
}

/* ------------------------------------------------------------------ */
/* 房间详情视图模型                                                      */
/* ------------------------------------------------------------------ */

export type MobileInstanceDetail = {
    /** 原始位置串（含 `~region(us)` 之类的标记）。 */
    tag: string;
    /** 启动位置：`worldId:instanceId`（不含标记），与桌面 `resolveLaunchLocation` 同口径。 */
    location: string;
    worldId: string;
    instanceId: string;
    instanceName: string;
    displayName: string;
    description: string;
    accessType: string;
    accessTypeName: string;
    region: string;
    occupants: number | null;
    capacity: number | null;
    isClosed: boolean;
    closedAt: string;
    ageGate: boolean;
    queueEnabled: boolean;
    queueSize: number | null;
    shortName: string;
    secureName: string;
    creatorUserId: string;
    creatorUserName: string;
    creatorUserIconUrl: string;
    creatorGroupId: string;
    creatorGroupName: string;
    creatorGroupIconUrl: string;
    worldName: string;
    worldThumbnailUrl: string;
    worldCapacity: number | null;
    tags: string[];
    languages: string[];
    platforms: string[];
    gameServerVersion: string;
    raw: EntityRecord;
};

export type MobileInstanceDetailInput = {
    location: string;
    json: unknown;
    /** 世界资料里的容量兜底（世界详情页传 `world.capacity`）。 */
    worldCapacity?: number | null;
    /** 世界名兜底（世界详情页传 `world.name`）。 */
    worldName?: string;
};

/** 位置的「启动形态」：`worldId:instanceId`，没有实例时退回 worldId / 原串。 */
export function resolveLaunchLocation(location: string): string {
    const parsed = parseLocation(location);
    if (!parsed.worldId) {
        return text(location);
    }
    return parsed.instanceId
        ? `${parsed.worldId}:${parsed.instanceId}`
        : parsed.worldId;
}

/**
 * 房间详情 → 视图模型。
 *
 * 字段口径照桌面：占用取 `n_users` / `userCount` / `occupants` / `users.length`，
 * 容量取实例自己的 `capacity` 再退到 `world.capacity`，创建者按「群组 id 前缀」
 * 区分群组房间与个人房间（`hasGroupIdPrefix`）。
 */
export function normalizeMobileInstanceDetail({
    location,
    json,
    worldCapacity = null,
    worldName = ''
}: MobileInstanceDetailInput): MobileInstanceDetail {
    const source = record(json);
    const parsed = parseLocation(location);
    const world = record(source.world);
    const group = record(source.group);
    const ownerGroup = record(source.ownerGroup);
    const owner = record(source.owner);
    const creatorUser = record(source.creatorUser);
    const user = record(source.user);

    const ownerId = text(
        firstKnown(
            source.ownerId,
            source.owner_id,
            owner.id,
            owner.userId,
            creatorUser.id,
            creatorUser.userId,
            user.id,
            user.userId,
            source.creatorUserId,
            source.creator_user_id,
            source.groupId,
            source.group_id,
            group.id,
            group.groupId,
            parsed.userId,
            parsed.groupId
        )
    );
    const ownerIsGroup = hasGroupIdPrefix(ownerId);

    const occupants = finiteNumber(
        firstKnown(
            source.n_users as number | undefined,
            source.userCount as number | undefined,
            source.occupants as number | undefined,
            Array.isArray(source.users) ? source.users.length : undefined
        )
    );
    const capacity = finiteNumber(
        firstKnown(
            source.capacity as number | undefined,
            world.capacity as number | undefined,
            worldCapacity ?? undefined
        )
    );

    const creatorUserRecord = ownerIsGroup
        ? {}
        : record(
              firstKnown(
                  source.ownerUser,
                  source.creatorUser,
                  source.owner,
                  source.user
              )
          );

    return {
        tag: text(location),
        location: resolveLaunchLocation(location),
        worldId: parsed.worldId || text(source.worldId),
        instanceId: parsed.instanceId || text(source.instanceId),
        instanceName: parsed.instanceName || text(source.name),
        displayName: text(source.displayName),
        description: replaceBioSymbols(source.description),
        accessType: parsed.accessType || text(source.type),
        accessTypeName: parsed.accessTypeName || text(source.accessType),
        region: resolveRegion(parsed) || text(source.region),
        occupants: occupants ?? null,
        capacity: capacity ?? null,
        isClosed: Boolean(source.closedAt) || text(source.active) === 'false',
        closedAt: text(source.closedAt),
        ageGate: Boolean(source.ageGate) || parsed.ageGate,
        queueEnabled: source.queueEnabled === true,
        queueSize: finiteNumber(source.queueSize) ?? null,
        shortName: text(source.shortName) || parsed.shortName,
        secureName: text(source.secureName),
        creatorUserId: ownerIsGroup ? '' : ownerId,
        creatorUserName: ownerIsGroup
            ? ''
            : text(
                  firstKnown(
                      creatorUserRecord.displayName,
                      creatorUserRecord.display_name,
                      creatorUserRecord.name,
                      creatorUserRecord.username,
                      creatorUser.id
                  )
              ),
        creatorUserIconUrl: ownerIsGroup
            ? ''
            : text(
                  firstKnown(
                      creatorUserRecord.iconUrl,
                      creatorUserRecord.icon_url,
                      creatorUserRecord.profilePicOverride
                  )
              ),
        creatorGroupId: ownerIsGroup
            ? ownerId
            : text(firstKnown(group.id, group.groupId, parsed.groupId)),
        creatorGroupName: text(
            firstKnown(
                group.name,
                group.displayName,
                group.display_name,
                ownerGroup.name,
                ownerGroup.displayName,
                source.groupName,
                source.group_name
            )
        ),
        creatorGroupIconUrl: text(
            firstKnown(
                group.iconUrl,
                group.icon_url,
                ownerGroup.iconUrl,
                ownerGroup.icon_url
            )
        ),
        worldName: text(firstKnown(world.name, source.worldName, worldName)),
        worldThumbnailUrl: text(
            firstKnown(
                world.thumbnailImageUrl,
                world.thumbnail_image_url,
                world.imageUrl,
                source.thumbnailImageUrl
            )
        ),
        worldCapacity: finiteNumber(world.capacity) ?? worldCapacity ?? null,
        tags: stringList(source.tags),
        languages: stringList(source.languages),
        platforms: isRecord(source.platforms)
            ? Object.keys(source.platforms).filter(Boolean)
            : stringList(source.platforms),
        gameServerVersion:
            source.gameServerVersion === null ||
            typeof source.gameServerVersion === 'undefined'
                ? ''
                : String(source.gameServerVersion),
        raw: source
    };
}

/* ------------------------------------------------------------------ */
/* 世界里的房间行                                                        */
/* ------------------------------------------------------------------ */

export type MobileInstanceRow = {
    key: string;
    location: string;
    worldId: string;
    instanceId: string;
    instanceName: string;
    displayName: string;
    description: string;
    accessType: string;
    accessTypeName: string;
    region: string;
    occupants: number | null;
    capacity: number | null;
    isClosed: boolean;
    ageGate: boolean;
    creatorUserId: string;
    creatorUserName: string;
    creatorGroupId: string;
    creatorGroupName: string;
    shortName: string;
    secureName: string;
    isCurrent: boolean;
};

const NO_INSTANCE_ENTRIES: readonly unknown[] = [];

/** 桌面 `worldInstanceEntries`：优先 `slimInstances`，否则 `instances`。 */
export function worldInstanceEntries(
    world: Pick<WorldProfileRecord, 'instances' | 'slimInstances'>
): readonly unknown[] {
    if (Array.isArray(world.slimInstances) && world.slimInstances.length) {
        return world.slimInstances;
    }
    return Array.isArray(world.instances)
        ? world.instances
        : NO_INSTANCE_ENTRIES;
}

function instanceLocationForId(worldId: string, instanceId: unknown): string {
    const normalizedId = text(instanceId);
    if (!normalizedId) {
        return '';
    }
    if (normalizedId.includes(':')) {
        return normalizedId;
    }
    return worldId ? `${worldId}:${normalizedId}` : normalizedId;
}

/** 世界资料里的一条实例条目 → 行。字段口径照桌面 `resolveInstanceRows`。 */
function resolveInstanceRowEntry(
    worldId: string,
    entry: unknown
): EntityRecord | null {
    if (Array.isArray(entry)) {
        const id = text(entry[0]);
        if (!id) {
            return null;
        }
        return {
            id,
            location: instanceLocationForId(worldId, id),
            occupants: finiteNumber(entry[1]),
            n_users: finiteNumber(entry[1])
        };
    }
    if (isRecord(entry)) {
        const locationData = record(entry.$location);
        const id = text(entry.id || entry.instanceId);
        const location = text(
            firstKnown(
                entry.location,
                entry.tag,
                instanceLocationForId(worldId, id)
            )
        );
        if (!id && !location) {
            return null;
        }
        return {
            ...entry,
            id: id || location,
            location,
            occupants: finiteNumber(firstKnown(entry.occupants, entry.n_users)),
            creatorUserId: text(
                firstKnown(
                    locationData.userId,
                    locationData.ownerUserId,
                    entry.ownerUserId,
                    entry.userId,
                    entry.ownerId,
                    entry.creatorUserId,
                    entry.creatorId
                )
            ),
            creatorGroupId: text(
                firstKnown(
                    locationData.groupId,
                    locationData.group_id,
                    entry.groupId,
                    entry.group_id,
                    record(entry.group).id
                )
            )
        };
    }
    const id = text(entry);
    if (!id) {
        return null;
    }
    return { id, location: instanceLocationForId(worldId, id) };
}

export type BuildMobileInstanceRowsInput = {
    worldId: string;
    worldCapacity?: number | null;
    worldName?: string;
    worldDescription?: string;
    entries: readonly unknown[];
    /** location → `app__vrchat_instance_get` 的原始 JSON（详情补全）。 */
    detailsByLocation?: Record<string, unknown>;
    /** 本机游戏当前所在位置（`runtimeStore.gameState.currentLocation`）。 */
    currentLocation?: string;
};

/**
 * 世界资料里的实例条目 + 已补全的详情 → 可渲染的行。
 *
 * 详情补全与桌面 `useWorldDialogInstanceData` + `hydratedInstanceRows` 同口径：
 * 详情里的 `n_users` / `capacity` / 创建者覆盖条目上的旧值。
 */
export function buildMobileInstanceRows({
    worldId,
    worldCapacity = null,
    worldName = '',
    worldDescription = '',
    entries,
    detailsByLocation = {},
    currentLocation = ''
}: BuildMobileInstanceRowsInput): MobileInstanceRow[] {
    const rows: MobileInstanceRow[] = [];
    const seen = new Set<string>();

    for (const entry of entries) {
        const base = resolveInstanceRowEntry(worldId, entry);
        if (!base) {
            continue;
        }
        const tag = text(base.location);
        const detailJson = detailsByLocation[tag];
        const detail = detailJson
            ? normalizeMobileInstanceDetail({
                  location: tag,
                  json: detailJson,
                  worldCapacity,
                  worldName
              })
            : null;
        const parsed = parseLocation(tag);
        const location = detail?.location || resolveLaunchLocation(tag);
        if (!location || seen.has(location)) {
            continue;
        }
        seen.add(location);

        const baseOccupants = finiteNumber(
            firstKnown(base.occupants, base.n_users, base.userCount)
        );
        const occupants = detail?.occupants ?? baseOccupants ?? null;
        const capacity =
            detail?.capacity ??
            finiteNumber(base.capacity) ??
            worldCapacity ??
            null;
        const creatorUserId = text(
            firstKnown(
                base.creatorUserId,
                detail?.creatorUserId,
                parsed.userId ?? ''
            )
        );
        const creatorGroupId = text(
            firstKnown(
                base.creatorGroupId,
                detail?.creatorGroupId,
                parsed.groupId ?? ''
            )
        );

        rows.push({
            key: location,
            location,
            worldId: parsed.worldId || worldId,
            instanceId: parsed.instanceId || text(base.id),
            instanceName: parsed.instanceName,
            displayName: text(
                firstKnown(detail?.displayName, base.displayName)
            ),
            description: customInstanceDescription(
                detail?.description ?? base.description,
                worldDescription
            ),
            accessType: parsed.accessType,
            accessTypeName: parsed.accessTypeName,
            region: resolveRegion(parsed),
            occupants,
            capacity,
            isClosed: Boolean(detail?.isClosed),
            ageGate: Boolean(detail?.ageGate) || parsed.ageGate,
            creatorUserId: hasGroupIdPrefix(creatorUserId) ? '' : creatorUserId,
            creatorUserName: detail?.creatorUserName ?? '',
            creatorGroupId: hasGroupIdPrefix(creatorUserId)
                ? creatorUserId
                : creatorGroupId,
            creatorGroupName: detail?.creatorGroupName ?? '',
            shortName: text(firstKnown(detail?.shortName, parsed.shortName)),
            secureName: detail?.secureName ?? '',
            isCurrent: sameLocationTag(location, currentLocation)
        });
    }

    return sortMobileInstanceRows(rows);
}

/**
 * 桌面 `customInstanceDescription`：实例自己的描述如果是世界描述的前缀就不重复显示。
 */
export function customInstanceDescription(
    instanceDescription: unknown,
    worldDescription: unknown
): string {
    const own = replaceBioSymbols(instanceDescription).trim();
    if (!own) {
        return '';
    }
    const base = replaceBioSymbols(worldDescription).trim();
    return base.startsWith(own) ? '' : own;
}

/** 桌面 `sameLocationTag`：同 worldId + instanceId 即同一个房间。 */
export function sameLocationTag(left: unknown, right: unknown): boolean {
    const leftLocation = text(left);
    const rightLocation = text(right);
    if (!leftLocation || !rightLocation) {
        return false;
    }
    if (leftLocation === rightLocation) {
        return true;
    }
    const leftParsed = parseLocation(leftLocation);
    const rightParsed = parseLocation(rightLocation);
    return Boolean(
        leftParsed.worldId &&
        rightParsed.worldId &&
        leftParsed.worldId === rightParsed.worldId &&
        leftParsed.instanceId &&
        rightParsed.instanceId &&
        leftParsed.instanceId === rightParsed.instanceId
    );
}

/**
 * 排序（桌面 `buildWorldDialogDisplayInstanceRows` 里手机端能复现的那部分）：
 * 当前所在 → 可进入（未关闭 / 未满 / 无年龄门槛）→ 房内人数多的在前 → 原始顺序。
 */
export function sortMobileInstanceRows(
    rows: readonly MobileInstanceRow[]
): MobileInstanceRow[] {
    return rows
        .map((row, index) => ({ row, index }))
        .sort((left, right) => {
            const currentDelta =
                Number(Boolean(right.row.isCurrent)) -
                Number(Boolean(left.row.isCurrent));
            if (currentDelta) {
                return currentDelta;
            }
            const blockedDelta =
                Number(isBlockedInstanceRow(left.row)) -
                Number(isBlockedInstanceRow(right.row));
            if (blockedDelta) {
                return blockedDelta;
            }
            const occupantsDelta =
                (right.row.occupants ?? 0) - (left.row.occupants ?? 0);
            if (occupantsDelta) {
                return occupantsDelta;
            }
            return left.index - right.index;
        })
        .map(({ row }) => row);
}

/** 已关闭 / 已满 / 年龄门槛：桌面把这三类排在后面。 */
export function isBlockedInstanceRow(row: MobileInstanceRow): boolean {
    if (row.isClosed) {
        return true;
    }
    if (row.ageGate) {
        return true;
    }
    return Boolean(
        row.capacity && row.occupants !== null && row.occupants >= row.capacity
    );
}

export type MobileInstanceDetailTarget = {
    location: string;
    worldId: string;
    instanceId: string;
};

/**
 * 需要补全详情的房间（桌面 `instanceDetailTargets` 同口径）：
 * 只有「真实房间位置」（worldId + instanceId）才发请求。
 */
export function instanceDetailTargets(
    rows: readonly MobileInstanceRow[]
): MobileInstanceDetailTarget[] {
    const targets = new Map<string, MobileInstanceDetailTarget>();
    for (const row of rows) {
        const parsed = parseLocation(row.location);
        if (!parsed.isRealInstance || !parsed.worldId || !parsed.instanceId) {
            continue;
        }
        targets.set(row.location, {
            location: row.location,
            worldId: parsed.worldId,
            instanceId: parsed.instanceId
        });
    }
    return [...targets.values()];
}

/* ------------------------------------------------------------------ */
/* `instances/active` 的行                                               */
/* ------------------------------------------------------------------ */

export type MobileActiveInstanceRow = {
    location: string;
    worldId: string;
    worldName: string;
    occupants: number | null;
    capacity: number | null;
    displayName: string;
    ownerId: string;
    ownerName: string;
    shortName: string;
};

/**
 * `app__vrchat_instances_active_get` 的一行 → 行模型
 * （字段口径照桌面 `normalizeExploreInstance`，拿不到真实房间位置的行丢弃）。
 */
export function normalizeMobileActiveInstance(
    raw: unknown
): MobileActiveInstanceRow | null {
    if (!isRecord(raw)) {
        return null;
    }
    const world = isRecord(raw.world) ? raw.world : null;
    const worldId = text(firstKnown(world?.id, raw.worldId, raw.world_id));
    const candidates = [
        text(raw.location),
        text(raw.tag),
        text(raw.id),
        text(raw.instanceLocation)
    ];
    let location = '';
    for (const candidate of candidates) {
        if (candidate.startsWith('wrld_')) {
            location = candidate;
            break;
        }
    }
    if (!location) {
        const instanceId = text(raw.instanceId);
        if (worldId && instanceId && !instanceId.includes(':')) {
            location = `${worldId}:${instanceId}`;
        }
    }
    if (!location) {
        return null;
    }
    const parsed = parseLocation(location);
    return {
        location,
        worldId: parsed.worldId || worldId,
        worldName: text(firstKnown(world?.name, raw.worldName)),
        occupants: finiteNumber(firstKnown(raw.userCount, raw.n_users)) ?? null,
        capacity:
            finiteNumber(firstKnown(raw.capacity, world?.capacity)) ?? null,
        displayName: text(raw.displayName),
        ownerId: text(raw.ownerId),
        ownerName: text(raw.ownerName),
        shortName: parsed.shortName
    };
}

/** 活跃实例 → 行（只保留该世界的）。 */
export function buildMobileActiveInstanceRows({
    rawRows,
    worldId,
    worldCapacity = null,
    currentLocation = ''
}: {
    rawRows: readonly unknown[];
    worldId: string;
    worldCapacity?: number | null;
    currentLocation?: string;
}): MobileInstanceRow[] {
    const normalizedWorldId = text(worldId);
    const rows: MobileInstanceRow[] = [];
    const seen = new Set<string>();
    for (const raw of rawRows) {
        const active = normalizeMobileActiveInstance(raw);
        if (!active || active.worldId !== normalizedWorldId) {
            continue;
        }
        const parsed = parseLocation(active.location);
        const location = resolveLaunchLocation(active.location);
        if (!location || seen.has(location)) {
            continue;
        }
        seen.add(location);
        const ownerIsGroup = hasGroupIdPrefix(active.ownerId);
        rows.push({
            key: location,
            location,
            worldId: active.worldId,
            instanceId: parsed.instanceId,
            instanceName: parsed.instanceName,
            displayName: active.displayName,
            description: '',
            accessType: parsed.accessType,
            accessTypeName: parsed.accessTypeName,
            region: resolveRegion(parsed),
            occupants: active.occupants,
            capacity: active.capacity ?? worldCapacity ?? null,
            isClosed: false,
            ageGate: parsed.ageGate,
            creatorUserId: ownerIsGroup ? '' : active.ownerId,
            creatorUserName: ownerIsGroup ? '' : active.ownerName,
            creatorGroupId: ownerIsGroup
                ? active.ownerId
                : text(parsed.groupId),
            creatorGroupName: ownerIsGroup ? active.ownerName : '',
            shortName: active.shortName,
            secureName: '',
            isCurrent: sameLocationTag(location, currentLocation)
        });
    }
    return sortMobileInstanceRows(rows);
}

/* ------------------------------------------------------------------ */
/* 展示用小工具                                                          */
/* ------------------------------------------------------------------ */

/** 访问类型 → `worlddetail.access_*` 文案键（桌面 `translateAccessType` 的分组口径）。 */
export function mobileAccessTypeLabelKey(accessTypeName: string): string {
    switch (text(accessTypeName)) {
        case 'public':
            return 'worlddetail.access_public';
        case 'friends':
            return 'worlddetail.access_friends';
        case 'friends+':
            return 'worlddetail.access_friends_plus';
        case 'invite':
            return 'worlddetail.access_invite';
        case 'invite+':
            return 'worlddetail.access_invite_plus';
        case 'group':
            return 'worlddetail.access_group';
        case 'groupPublic':
            return 'worlddetail.access_group_public';
        case 'groupPlus':
            return 'worlddetail.access_group_plus';
        case 'groupMembers':
            return 'worlddetail.access_group_members';
        default:
            return '';
    }
}

/** 区域码 → `worlddetail.instance_region_*` 文案键。 */
export function mobileRegionLabelKey(region: string): string {
    switch (text(region)) {
        case 'us':
            return 'worlddetail.instance_region_us';
        case 'use':
            return 'worlddetail.instance_region_use';
        case 'eu':
            return 'worlddetail.instance_region_eu';
        case 'jp':
            return 'worlddetail.instance_region_jp';
        default:
            return '';
    }
}

/** VRChat 启动链接（`https://vrchat.com/home/launch?...`）。 */
export function mobileInstanceLaunchUrl(
    location: string,
    shortName: string
): string {
    const parsed = parseLocation(location);
    if (!parsed.worldId || !parsed.instanceId) {
        return '';
    }
    return getLaunchURL({
        worldId: parsed.worldId,
        instanceId: parsed.instanceId,
        shortName: text(shortName) || parsed.shortName
    });
}

/** 短名短链接（桌面启动弹窗的 `shortUrl`）。 */
export function mobileInstanceShortUrl(shortName: string): string {
    const normalized = text(shortName);
    return normalized ? `https://vrch.at/${normalized}` : '';
}

/** 世界的网页链接。 */
export function mobileWorldUrl(worldId: string): string {
    const normalized = text(worldId);
    return normalized ? vrchatWorldUrl(normalized) : '';
}

/** 世界详情路由（主会话接线：`/worlds/:worldId`）。 */
export function mobileWorldRoutePath(worldId: string): string {
    const normalized = text(worldId).split(':')[0] ?? '';
    return normalized ? `/worlds/${encodeURIComponent(normalized)}` : '';
}

/** 房间详情路由（主会话接线：`/instance?location=<encodeURIComponent(location)>`）。 */
export function mobileInstanceRoutePath(location: string): string {
    const normalized = text(location);
    return normalized
        ? `/instance?location=${encodeURIComponent(normalized)}`
        : '';
}

/** 位置里带的短名 / 位置本身的短名候选（自我邀请与复制都用它）。 */
export function resolveInstanceShortName(
    detail: Pick<MobileInstanceDetail, 'shortName' | 'secureName' | 'tag'>
): string {
    if (detail.shortName) {
        return detail.shortName;
    }
    if (detail.secureName) {
        return detail.secureName;
    }
    return parseLocation(detail.tag).shortName;
}

/** 自我邀请 / 复制位置用的「世界:房间」形态。 */
export function resolveInstanceInviteLocation(location: string): string {
    const parsed = parseLocation(location);
    return parsed.worldId && parsed.instanceId
        ? `${parsed.worldId}:${parsed.instanceId}`
        : text(location);
}

/** 位置是否是一个具体房间（自我邀请 / 详情页都要求这一点）。 */
export function isConcreteInstanceLocation(location: string): boolean {
    const parsed = parseLocation(location);
    return Boolean(
        parsed.isRealInstance && parsed.worldId && parsed.instanceId
    );
}

/** 创建者展示名：群组房间给群组名，个人房间给用户名，都没有就回退到 id。 */
export function instanceCreatorLabel(row: MobileInstanceRow): string {
    if (row.creatorGroupId) {
        return row.creatorGroupName || row.creatorGroupId;
    }
    if (row.creatorUserId) {
        return row.creatorUserName || row.creatorUserId;
    }
    return isUserId(row.creatorUserId) ? row.creatorUserId : '';
}

/**
 * 桌面 `isWorldNotFoundMessage`：后端回 `World <id> not found.` 时页面给「找不到世界」
 * 而不是通用的「读取失败」。
 */
export function isWorldNotFoundError(error: unknown, worldId: string): boolean {
    const message = normalizeString(
        error instanceof Error ? error.message : error
    );
    const normalizedWorldId = normalizeString(worldId);
    const match = /^World\s+(.+?)\s+not found\.?$/i.exec(message);
    return (
        Boolean(normalizedWorldId) &&
        normalizeString(match?.[1]) === normalizedWorldId
    );
}

/* ------------------------------------------------------------------ */
/* 世界标签                                                             */
/* ------------------------------------------------------------------ */

export type MobileWorldTagChip = {
    key: string;
    /** `worlddetail.*` 文案键；没有对应文案时为空，组件回退到 `fallbackLabel`。 */
    labelKey: string;
    fallbackLabel: string;
};

/** 桌面 `visibleWorldFeatureTags`：功能限制（tag → 文案键 + 兜底英文）。 */
const WORLD_RESTRICTION_TAGS: ReadonlyArray<
    [tag: string, labelKey: string, fallbackLabel: string]
> = [
    [
        'feature_avatar_scaling_disabled',
        'worlddetail.tag_avatar_scaling_disabled',
        'Avatar scaling disabled'
    ],
    [
        'feature_focus_view_disabled',
        'worlddetail.tag_focus_view_disabled',
        'Focus view disabled'
    ],
    [
        'feature_emoji_disabled',
        'worlddetail.tag_emoji_disabled',
        'Emoji disabled'
    ],
    [
        'feature_stickers_disabled',
        'worlddetail.tag_stickers_disabled',
        'Stickers disabled'
    ],
    [
        'feature_pedestals_disabled',
        'worlddetail.tag_pedestals_disabled',
        'Pedestals disabled'
    ],
    [
        'feature_prints_disabled',
        'worlddetail.tag_prints_disabled',
        'Prints disabled'
    ],
    [
        'feature_drones_disabled',
        'worlddetail.tag_drones_disabled',
        'Drones disabled'
    ],
    [
        'feature_props_disabled',
        'worlddetail.tag_props_disabled',
        'Items disabled'
    ],
    [
        'feature_third_person_view_disabled',
        'worlddetail.tag_third_person_view_disabled',
        'Third person disabled'
    ]
];

/** 桌面有文案的 `content_*` 内容警告（其余回退到去掉前缀的 tag）。 */
const WORLD_CONTENT_WARNING_TAGS: Record<string, string> = {
    content_horror: 'worlddetail.tag_content_horror',
    content_gore: 'worlddetail.tag_content_gore',
    content_violence: 'worlddetail.tag_content_violence',
    content_adult: 'worlddetail.tag_content_adult',
    content_sex: 'worlddetail.tag_content_sex'
};

export type MobileWorldTagGroups = {
    /** 内容警告（`content_*`）。 */
    warnings: MobileWorldTagChip[];
    /** 功能限制（`feature_*_disabled`）。 */
    restrictions: MobileWorldTagChip[];
    /** 其他属性（允许调试 / 未来兼容）。 */
    attributes: MobileWorldTagChip[];
    /** 作者自己加的标签（`author_tag_*`）。 */
    authorTags: string[];
    /** 允许的视频播放器域名。 */
    domains: string[];
};

/**
 * 世界标签分组（桌面 `visibleWorldTags` + `authorWorldTags` 同口径）。
 *
 * 文案键在 `mobile` 命名空间；桌面那套 `dialog.world.tags.*` 在默认命名空间，
 * 手机端 `t()` 取不到，所以这里给出自己的键与兜底文案。
 */
export function mobileWorldTagGroups(
    world: WorldProfileRecord
): MobileWorldTagGroups {
    const tags = Array.isArray(world.tags)
        ? world.tags.map((tag) => text(tag))
        : [];
    const warnings: MobileWorldTagChip[] = [];
    const restrictions: MobileWorldTagChip[] = [];
    const attributes: MobileWorldTagChip[] = [];
    const seen = new Set<string>();

    for (const [tag, labelKey, fallbackLabel] of WORLD_RESTRICTION_TAGS) {
        if (!tags.includes(tag) || seen.has(tag)) {
            continue;
        }
        seen.add(tag);
        restrictions.push({ key: tag, labelKey, fallbackLabel });
    }

    if (tags.includes('debug_allowed')) {
        attributes.push({
            key: 'debug_allowed',
            labelKey: 'worlddetail.tag_debug_allowed',
            fallbackLabel: 'Debugging allowed'
        });
    }
    const unityPackage = isRecord(world.unityPackage)
        ? world.unityPackage
        : null;
    if (text(world.unityPackageUrl) || text(unityPackage?.url)) {
        attributes.push({
            key: 'future_proofing',
            labelKey: 'worlddetail.tag_future_proofing',
            fallbackLabel: 'Future proofing'
        });
    }

    for (const tag of tags) {
        if (!tag.startsWith('content_') || seen.has(tag)) {
            continue;
        }
        seen.add(tag);
        warnings.push({
            key: tag,
            labelKey: WORLD_CONTENT_WARNING_TAGS[tag] ?? '',
            fallbackLabel: tag.replace(/^content_/, '')
        });
    }

    return {
        warnings,
        restrictions,
        attributes,
        authorTags: tags
            .filter((tag) => tag.startsWith('author_tag_'))
            .map((tag) => tag.replace(/^author_tag_/, ''))
            .filter(Boolean),
        domains: Array.isArray(world.urlList)
            ? world.urlList.map((url) => text(url)).filter(Boolean)
            : []
    };
}

/** 桌面 `platformDisplayName`：Quest 在界面上叫 Android。 */
export function mobilePlatformDisplayName(platform: string): string {
    return platform === 'Quest' ? 'Android' : platform;
}
