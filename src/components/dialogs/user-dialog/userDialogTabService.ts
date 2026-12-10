import type { EntityRecord } from '@/domain/entities/shared';
import type { RemoteTabStatus } from '@/domain/shared/types';
import {
    entityQueryPolicies,
    fetchCachedData,
    queryKeys
} from '@/lib/entityQueryCache';
import {
    commands,
    type OwnerId,
    type QueryOrder,
    type ReleaseStatusFilter,
    type UserDialogTabCountsInput,
    type UserDialogTabCountsOutput,
    type WorldSearchSort
} from '@/platform/tauri/bindings';
import type { AvatarProfileRecord } from '@/repositories/avatarProfileRepository';
import { isRecord } from '@/shared/utils/record';

import type {
    UserDialogWorldOrder,
    UserDialogWorldSort
} from './userDialogListOptions';

export type UserDialogDataTab =
    | 'mutual'
    | 'groups'
    | 'worlds'
    | 'favorite-worlds'
    | 'avatars';

export type UserDialogLoadStatus = RemoteTabStatus;
export type UserDialogRemoteStatus = Partial<
    Record<UserDialogDataTab, UserDialogLoadStatus>
>;

type UserDialogAvatarSearchRow = EntityRecord &
    Pick<AvatarProfileRecord, 'authorId'>;

export type UserDialogRepositories = {
    avatarSearchProviderRepository: {
        getConfig(): Promise<{ enabled: boolean; selectedProvider: string }>;
        search(input: {
            provider: string;
            query: string;
        }): Promise<{ avatars: UserDialogAvatarSearchRow[] }>;
    };
    myAvatarRepository: {
        getMyAvatars(input: {
            endpoint?: string;
            currentUserId?: string;
            currentAvatarId?: string;
            previousAvatarSwapTime?: number;
        }): Promise<unknown[]>;
    };
    vrchatEconomyRepository: {
        getLicensedAvatars(input: {
            userId: string;
            force?: boolean;
        }): Promise<unknown[]>;
    };
    groupProfileRepository: {
        getUserGroups(input: {
            userId?: string;
            endpoint?: string;
        }): Promise<unknown[]>;
    };
    userProfileRepository: {
        getAllMutualFriends(input: {
            userId?: string;
            endpoint?: string;
            actingUserId?: string;
        }): Promise<{
            rows: unknown[];
            persisted: boolean;
        }>;
    };
    vrchatFavoriteRepository: {
        getAllFavoriteGroups(input: {
            endpoint?: string;
            ownerId?: string;
        }): Promise<unknown[]>;
        getAllFavoriteWorlds(input: {
            endpoint?: string;
            ownerId?: string;
            userId?: string;
            tag?: string;
        }): Promise<unknown[]>;
    };
    worldProfileRepository: {
        getAllWorldsByUser(input: {
            userId?: string;
            endpoint?: string;
            sort?: WorldSearchSort;
            order?: QueryOrder;
            releaseStatus?: ReleaseStatusFilter;
        }): Promise<unknown[]>;
    };
};

export type UserDialogTabCounts = {
    mutual?: number;
    groups?: number;
    worlds?: number;
    'favorite-worlds'?: number;
    avatars?: number;
};

/**
 * `app__user_dialog_tab_counts_get` 的最终签名：命令级尾参 `actingUserId`
 * （`OwnerId | null`；`null` = 主会话，后端按活跃会话处理，逐字节零回归）。
 *
 * `bindings.ts` 将在整合时由主会话重生成；在那之前这里做一次受控断言，
 * 重生成后实际签名与该类型一致，断言退化为恒等、依然成立。
 */
type AppUserDialogTabCountsGet = (
    input: UserDialogTabCountsInput,
    actingUserId: OwnerId | null
) => Promise<UserDialogTabCountsOutput>;

function appUserDialogTabCountsGet(
    input: UserDialogTabCountsInput,
    actingUserId: OwnerId | null
) {
    const command =
        commands.appUserDialogTabCountsGet as AppUserDialogTabCountsGet;
    return command(input, actingUserId);
}

function recordRows(value: unknown): EntityRecord[] {
    return Array.isArray(value) ? value.filter(isRecord) : [];
}

const userDialogDataTabs = [
    'mutual',
    'groups',
    'worlds',
    'favorite-worlds',
    'avatars'
] as const satisfies readonly UserDialogDataTab[];

export function isUserDialogDataTab(tab: string): tab is UserDialogDataTab {
    return userDialogDataTabs.some((candidate) => candidate === tab);
}

export function userDialogDataKeyForTab(tab: UserDialogDataTab) {
    return tab === 'favorite-worlds' ? 'favoriteWorlds' : tab;
}

export async function loadUserDialogTabCounts({
    userId,
    endpoint,
    currentUserId,
    effectiveAvatarReleaseStatus,
    includeMutualFriends,
    actingUserId = null,
    force = false
}: {
    userId: string;
    endpoint: string;
    currentUserId: string;
    effectiveAvatarReleaseStatus: ReleaseStatusFilter;
    includeMutualFriends: boolean;
    /**
     * 动作身份：聚焦非活跃账号时给出，必须与详情请求同一身份；
     * `null` / `''` / 缺省 = 主会话（后端按活跃会话处理）。
     */
    actingUserId?: string | null;
    force?: boolean;
}): Promise<UserDialogTabCounts> {
    if (!userId) {
        return {};
    }
    const resolvedActingUserId = actingUserId || null;
    return fetchCachedData({
        queryKey: queryKeys.userDialogTabCounts(
            {
                userId,
                currentUserId,
                avatarReleaseStatus: effectiveAvatarReleaseStatus,
                includeMutualFriends,
                // 身份必须并入缓存键：否则切聚焦会读到上一个账号的计数。
                actingUserId: resolvedActingUserId
            },
            endpoint
        ),
        policy: entityQueryPolicies.userDialogTabCounts,
        force,
        queryFn: async () => {
            const counts = await appUserDialogTabCountsGet(
                {
                    userId,
                    avatarReleaseStatus: effectiveAvatarReleaseStatus,
                    includeMutualFriends,
                    force
                },
                resolvedActingUserId
            );

            return {
                mutual: counts.mutualFriends ?? undefined,
                groups: counts.groups ?? undefined,
                worlds: counts.worlds ?? undefined,
                'favorite-worlds': counts.favoriteWorlds ?? undefined,
                avatars: counts.avatars ?? undefined
            };
        }
    });
}

export async function loadUserDialogTabData({
    tab,
    userId,
    endpoint,
    currentUserId,
    actingUserId,
    currentAvatarId = '',
    previousAvatarSwapTime = 0,
    worldSort,
    worldOrder,
    licensedAvatars = false,
    refetch = false,
    repositories
}: {
    tab: string;
    userId: string;
    endpoint?: string;
    currentUserId?: string;
    /**
     * 动作身份：仅聚焦非活跃账号时给出（`resolveActingUserId()` 的结果）。
     * 缺省 = 主会话路径，必须让 `actingUserId` 字段整个缺席（后端按活跃会话处理）。
     */
    actingUserId?: string;
    currentAvatarId?: string;
    previousAvatarSwapTime?: number;
    worldSort?: UserDialogWorldSort;
    worldOrder?: UserDialogWorldOrder;
    licensedAvatars?: boolean;
    refetch?: boolean;
    repositories: UserDialogRepositories;
}): Promise<{
    rows: EntityRecord[];
    favoriteWorldGroups: EntityRecord[];
    mutualGraphUpdated?: boolean;
}> {
    if (!isUserDialogDataTab(tab)) {
        return { rows: [], favoriteWorldGroups: [] };
    }

    if (tab === 'mutual') {
        const { rows, persisted } =
            await repositories.userProfileRepository.getAllMutualFriends({
                userId,
                endpoint,
                // 共同好友是「以某个账号身份」的结果：聚焦非活跃账号时必须带身份，
                // 否则拿到的是会话账号的共同好友；主会话路径不带字段。
                ...(actingUserId ? { actingUserId } : {})
            });
        return {
            rows: recordRows(rows),
            favoriteWorldGroups: [],
            mutualGraphUpdated: persisted
        };
    }

    if (tab === 'groups') {
        const rows = await repositories.groupProfileRepository.getUserGroups({
            userId,
            endpoint
        });
        return { rows: recordRows(rows), favoriteWorldGroups: [] };
    }

    if (tab === 'worlds') {
        const rows =
            await repositories.worldProfileRepository.getAllWorldsByUser({
                userId,
                endpoint,
                sort: worldSort,
                order: worldOrder,
                releaseStatus: userId === currentUserId ? 'all' : 'public'
            });
        return { rows: recordRows(rows), favoriteWorldGroups: [] };
    }

    if (tab === 'avatars') {
        if (userId === currentUserId && licensedAvatars) {
            const rows =
                await repositories.vrchatEconomyRepository.getLicensedAvatars({
                    userId,
                    force: refetch
                });
            return { rows: recordRows(rows), favoriteWorldGroups: [] };
        }
        if (userId === currentUserId) {
            const rows = await repositories.myAvatarRepository.getMyAvatars({
                endpoint,
                currentUserId,
                currentAvatarId,
                previousAvatarSwapTime
            });
            return { rows: recordRows(rows), favoriteWorldGroups: [] };
        }

        const providerConfig =
            await repositories.avatarSearchProviderRepository.getConfig();
        if (!providerConfig.enabled || !providerConfig.selectedProvider) {
            return { rows: [], favoriteWorldGroups: [] };
        }

        const response =
            await repositories.avatarSearchProviderRepository.search({
                provider: providerConfig.selectedProvider,
                query: userId
            });
        return {
            rows: response.avatars.filter(
                (avatar) => avatar.authorId === userId
            ),
            favoriteWorldGroups: []
        };
    }

    const favoriteGroups =
        await repositories.vrchatFavoriteRepository.getAllFavoriteGroups({
            endpoint,
            ownerId: userId
        });
    const worldGroups = favoriteGroups.filter(
        (group): group is EntityRecord & { name: string } =>
            isRecord(group) &&
            group.type === 'world' &&
            typeof group.name === 'string'
    );
    const worldListResults = await Promise.allSettled(
        worldGroups.map(async (group) => {
            const worlds =
                await repositories.vrchatFavoriteRepository.getAllFavoriteWorlds(
                    {
                        endpoint,
                        ownerId: userId,
                        userId,
                        tag: group.name
                    }
                );
            return recordRows(worlds).map((world) => ({
                ...world,
                $favoriteGroup: group.displayName || group.name,
                $favoriteGroupKey: group.name
            }));
        })
    );
    return {
        rows: worldListResults.flatMap((result) =>
            result.status === 'fulfilled' ? result.value : []
        ),
        favoriteWorldGroups: recordRows(worldGroups)
    };
}
