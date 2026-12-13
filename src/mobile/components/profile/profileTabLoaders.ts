/**
 * 资料页各页签的数据加载（命令 + 归一化）。
 *
 * 口径：
 * - 每种页签只走**移动命令面**里确实存在的命令（`src/mobile/bindings`）；
 *   桌面资料卡里靠桌面专属服务（外部模型搜索、云端共同好友回退等）撑起来的
 *   页签在手机上没有对应命令，这里不画；
 * - 动作身份：聚焦其他账号时传 `actingUserId` / `ownerUserIds`，
 *   缺省（null）= 当前活跃会话，与桌面单账号路径一致；
 * - 任何一个页签失败都只影响它自己：抛出后由 `useProfileTabData` 落到该页签的
 *   内联错误态，不会把整个资料页打成错误页。
 */

import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';

import { commands, type FriendWorldsSort, type OwnerId } from '../../bindings';
import {
    isMobileHostAvailable,
    describeMobileCommandError
} from '../../runtime/mobileHost';
import {
    emptyProfileMemoData,
    normalizeFavoriteWorldRow,
    normalizeProfileAvatarRow,
    normalizeProfileAvatarUsageRow,
    normalizeProfileGroupRow,
    normalizeProfileUserRow,
    normalizeVisitedWorldRow,
    type ProfileAvatarRow,
    type ProfileAvatarUsageRow,
    type ProfileGroupRow,
    type ProfileMemoData,
    type ProfileUserRow,
    type ProfileWorldRow
} from './profileRows';

/** 收藏世界每个收藏分组只取第一页（手机端不做全量翻页）。 */
const FAVORITE_WORLDS_PAGE_SIZE = 100;
const FAVORITE_GROUPS_PAGE_SIZE = 50;
const AVATARS_PAGE_SIZE = 100;

export type ProfileTabLoadContext = {
    userId: string;
    /** 动作身份：聚焦其他已保存账号时给出；null = 主会话。 */
    actingUserId: OwnerId | null;
    /** 本机观察数据的账号范围（去过的世界 / 穿过的模型 / 好友分组）；null = 当前会话。 */
    ownerUserIds: OwnerId[] | null;
    endpoint: string;
};

/** 宿主不可用（浏览器预览 / 没有 Tauri）时抛出，界面据此显示「未连接宿主」。 */
export class ProfileTabHostUnavailableError extends Error {
    constructor() {
        super('host-unavailable');
        this.name = 'ProfileTabHostUnavailableError';
    }
}

export function isProfileTabHostUnavailableError(error: unknown): boolean {
    return error instanceof ProfileTabHostUnavailableError;
}

function requireHost(): void {
    if (!isMobileHostAvailable()) {
        throw new ProfileTabHostUnavailableError();
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function recordArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

/** 共同好友（远端；对方关闭展示时后端直接报错，页签内联提示）。 */
export async function loadProfileMutualFriends(
    context: ProfileTabLoadContext
): Promise<ProfileUserRow[]> {
    requireHost();
    const result = await commands.appUserMutualFriendsListGet(
        { userId: context.userId },
        context.actingUserId
    );
    return recordArray(result.rows)
        .map(normalizeProfileUserRow)
        .filter((row): row is ProfileUserRow => row !== null);
}

/** 群组（远端；后端已折算成强类型行）。 */
export async function loadProfileGroups(
    context: ProfileTabLoadContext
): Promise<ProfileGroupRow[]> {
    requireHost();
    const result = await commands.appUserGroupsOverviewGet({
        currentUserId: context.userId,
        endpoint: context.endpoint,
        ...(context.actingUserId ? { actingUserId: context.actingUserId } : {})
    });
    return recordArray(result.groups)
        .map(normalizeProfileGroupRow)
        .filter((row): row is ProfileGroupRow => row !== null);
}

/** 去过的世界（本机观察：feed_gps / 上线下线聚合）。 */
export async function loadProfileVisitedWorlds(
    context: ProfileTabLoadContext,
    sort: FriendWorldsSort = 'time'
): Promise<ProfileWorldRow[]> {
    requireHost();
    const result = await commands.appFriendWorlds(
        context.userId,
        sort,
        context.ownerUserIds
    );
    return recordArray(result.rows)
        .map(normalizeVisitedWorldRow)
        .filter((row): row is ProfileWorldRow => row !== null);
}

/**
 * 收藏的世界（远端）。
 *
 * 先读这个人的收藏分组，再按分组各取一页世界；单个分组失败不影响其他分组
 * （桌面同一口径：`Promise.allSettled`）。
 */
export async function loadProfileFavoriteWorlds(
    context: ProfileTabLoadContext
): Promise<ProfileWorldRow[]> {
    requireHost();
    const groupsResponse = await commands.appVrchatFavoriteGroupsGet(
        {
            n: FAVORITE_GROUPS_PAGE_SIZE,
            offset: 0,
            ownerId: context.userId
        },
        context.actingUserId
    );
    const groups = recordArray(
        unwrapVrchatResponse(groupsResponse, 'favorite/groups').json
    ).filter(
        (group): group is Record<string, unknown> =>
            isRecord(group) && String(group.type ?? '') === 'world'
    );

    const settled = await Promise.allSettled(
        groups.map(async (group) => {
            const tag = String(group.name ?? '').trim();
            const label = String(group.displayName ?? '').trim() || tag;
            const response = await commands.appVrchatFavoriteWorldsGet(
                {
                    n: FAVORITE_WORLDS_PAGE_SIZE,
                    offset: 0,
                    ownerId: context.userId,
                    userId: context.userId,
                    tag
                },
                context.actingUserId
            );
            const json = unwrapVrchatResponse(
                response,
                'worlds/favorites'
            ).json;
            return recordArray(json)
                .map((row) => normalizeFavoriteWorldRow(row, label))
                .filter((row): row is ProfileWorldRow => row !== null);
        })
    );

    const rows: ProfileWorldRow[] = [];
    const seen = new Set<string>();
    for (const result of settled) {
        if (result.status !== 'fulfilled') {
            continue;
        }
        for (const row of result.value) {
            // 同一个世界可能同时在多个收藏分组里：按世界 id 去重，保留第一个分组名。
            const key = `${row.worldId}::${row.favoriteGroup}`;
            if (seen.has(key)) {
                continue;
            }
            seen.add(key);
            rows.push(row);
        }
    }
    return rows;
}

/** 公开模型（远端 `GET /avatars?userId=…&releaseStatus=public`）。 */
export async function loadProfileAvatars(
    context: ProfileTabLoadContext
): Promise<ProfileAvatarRow[]> {
    requireHost();
    const response = await commands.appVrchatAvatarListByUserGet({
        userId: context.userId,
        n: AVATARS_PAGE_SIZE,
        offset: 0,
        sort: 'updated',
        order: 'descending',
        releaseStatus: 'public'
    });
    return recordArray(unwrapVrchatResponse(response, 'avatars').json)
        .map(normalizeProfileAvatarRow)
        .filter((row): row is ProfileAvatarRow => row !== null);
}

/** 观察到穿过的模型（本机换模动态聚合；没观察到就是空）。 */
export async function loadProfileAvatarUsage(
    context: ProfileTabLoadContext
): Promise<ProfileAvatarUsageRow[]> {
    requireHost();
    const rows = await commands.appFriendAvatarUsage(
        context.userId,
        context.ownerUserIds
    );
    return recordArray(rows)
        .map(normalizeProfileAvatarUsageRow)
        .filter((row): row is ProfileAvatarUsageRow => row !== null);
}

/**
 * 备注与好友分组（都是本地数据）。
 *
 * 两路都允许失败：备注读不到就当没有备注，分组快照读不到就不显示分组 ——
 * 这个页签是只读展示，不值得为它弹错误。
 */
export async function loadProfileMemo(
    context: ProfileTabLoadContext
): Promise<ProfileMemoData> {
    requireHost();
    const [memo, snapshots] = await Promise.all([
        commands.appMemoGetUser(context.userId).catch((error: unknown) => {
            console.debug('[mobile-profile] memo load failed:', error);
            return null;
        }),
        commands
            .appFriendGroupsSnapshotGet(context.ownerUserIds)
            .catch((error: unknown) => {
                console.debug(
                    '[mobile-profile] friend groups snapshot failed:',
                    error
                );
                return [];
            })
    ]);

    const data = emptyProfileMemoData();
    if (memo) {
        data.memo = String(memo.memo ?? '').trim();
        data.editedAt = String(memo.editedAt ?? '').trim();
    }
    const snapshot = recordArray(snapshots).find(
        (entry): entry is Record<string, unknown> =>
            isRecord(entry) &&
            String(entry.userId ?? '').trim() === context.userId
    );
    if (snapshot) {
        data.friendGroups = recordArray(snapshot.groups)
            .map((group) =>
                isRecord(group) ? String(group.name ?? '').trim() : ''
            )
            .filter(Boolean);
    }
    return data;
}

/** 页签错误 → 一行可读文案（不泄露堆栈）。 */
export function describeProfileTabError(error: unknown): string {
    if (isProfileTabHostUnavailableError(error)) {
        return '';
    }
    return describeMobileCommandError(error);
}
