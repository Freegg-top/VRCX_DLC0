import type { QueryKey } from '@tanstack/react-query';

import type {
    GroupProfileRecord,
    GroupRoleRecord
} from '@/domain/entities/group';
import {
    entityQueryPolicies,
    fetchCachedData,
    queryKeys
} from '@/lib/entityQueryCache';
import { commands } from '@/platform/tauri/bindings';
import type { UserGroupsOverviewOutput } from '@/platform/tauri/bindings';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { createDefaultGroupRef } from '@/shared/utils/groupTransforms';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';

import {
    type GroupInstancesResponse,
    type GroupProfileInput,
    type GroupRecord,
    type GroupUserGroupRow,
    type GroupUserInput,
    isRecord,
    normalizeArray,
    normalizeEntityId,
    normalizeString,
    normalizeText,
    parseInteger,
    unwrapVrchatGroupResponse
} from './shared';

/**
 * 切身份时把动作身份并进缓存键。
 *
 * 同一个 `userId` / `groupId` 用不同账号的隔离客户端读到的数据不一样
 * （群组可见性、成员权限都跟账号走），共用一个键会让聚焦切换后读到上一个账号的缓存。
 * 不切身份（单账号 / 聚焦活跃账号）时键逐字节不变 —— 零回归。
 */
function withActingUserId(
    queryKey: QueryKey,
    actingUserId: string | undefined
): QueryKey {
    return actingUserId ? [...queryKey, { actingUserId }] : queryKey;
}

function normalizeGroupRoles(values: unknown): GroupRoleRecord[] {
    if (!Array.isArray(values)) {
        return [];
    }

    return values
        .filter((role): role is GroupRecord =>
            Boolean(role && typeof role === 'object')
        )
        .map((role) => ({
            ...role,
            id: normalizeEntityId(role.id),
            name: normalizeText(role.name),
            description: normalizeText(role.description),
            order:
                typeof role.order === 'number' && Number.isFinite(role.order)
                    ? role.order
                    : undefined,
            isManagementRole: role.isManagementRole === true,
            permissions: normalizeArray(role.permissions)
        }));
}

function normalizeGroupProfile(
    group: GroupRecord | null | undefined
): GroupProfileRecord {
    const base = createDefaultGroupRef(group ?? {});
    const owner = isRecord(base.owner) ? base.owner : {};
    const shortCode = normalizeString(base.shortCode);
    const discriminator = normalizeString(base.discriminator);
    const ownerId =
        normalizeEntityId(base.ownerId) ||
        normalizeEntityId(owner.id) ||
        normalizeEntityId(owner.userId) ||
        normalizeEntityId(owner.user_id);
    const ownerDisplayName =
        normalizeText(base.ownerDisplayName) ||
        normalizeText(base.ownerName) ||
        normalizeText(owner.displayName) ||
        normalizeText(owner.username) ||
        normalizeText(owner.name);
    const groupUrl =
        shortCode && discriminator
            ? `https://vrc.group/${shortCode}.${discriminator}`
            : '';

    return {
        ...base,
        id: normalizeEntityId(base.groupId || base.id),
        name: normalizeText(base.name),
        displayName: normalizeText(base.displayName || base.name),
        description: normalizeText(base.description),
        rules: normalizeText(base.rules),
        shortCode,
        discriminator,
        bannerUrl: normalizeString(base.bannerUrl),
        iconUrl: normalizeString(base.iconUrl),
        createdAt: typeof base.createdAt === 'string' ? base.createdAt : '',
        updatedAt: typeof base.updatedAt === 'string' ? base.updatedAt : '',
        memberCount: parseInteger(base.memberCount),
        onlineMemberCount: parseInteger(base.onlineMemberCount),
        ownerId,
        ownerDisplayName,
        privacy: normalizeString(base.privacy),
        membershipStatus: normalizeString(base.membershipStatus),
        memberCountSyncedAt:
            typeof base.memberCountSyncedAt === 'string'
                ? base.memberCountSyncedAt
                : '',
        languages: normalizeArray(base.languages),
        links: normalizeArray(base.links),
        tags: normalizeArray(base.tags),
        roles: normalizeGroupRoles(base.roles),
        url: groupUrl
    };
}

export function normalize(group: GroupRecord): GroupProfileRecord {
    return normalizeGroupProfile(group);
}

/** 群组资料查询入参：可选的动作身份（缺省 = 主会话，与改造前一致）。 */
type GroupProfileQueryInput = GroupProfileInput & {
    actingUserId?: string | null;
};

export async function getGroupProfile({
    groupId,
    includeRoles = true,
    force = false,
    dialog = false,
    actingUserId
}: GroupProfileQueryInput): Promise<GroupProfileRecord> {
    const normalizedGroupId = normalizeEntityId(groupId);
    if (!normalizedGroupId) {
        throw new Error(
            'GroupProfileRepository.getGroupProfile requires a group id.'
        );
    }

    const scopedActingUserId = actingUserId ?? undefined;
    return fetchCachedData({
        queryKey: withActingUserId(
            queryKeys.group(
                normalizedGroupId,
                includeRoles,
                DEFAULT_VRCHAT_API_ENDPOINT
            ),
            scopedActingUserId
        ),
        policy: dialog
            ? entityQueryPolicies.groupDialog
            : entityQueryPolicies.group,
        force,
        queryFn: () =>
            fetchGroupProfile({
                groupId: normalizedGroupId,
                includeRoles,
                actingUserId: scopedActingUserId
            })
    });
}

export async function fetchGroupProfile({
    groupId,
    includeRoles = true,
    actingUserId
}: GroupProfileQueryInput): Promise<GroupProfileRecord> {
    const normalizedGroupId = normalizeEntityId(groupId);
    if (!normalizedGroupId) {
        throw new Error(
            'GroupProfileRepository.fetchGroupProfile requires a group id.'
        );
    }

    const response = unwrapVrchatGroupResponse<GroupRecord>(
        await commands.appVrchatGroupGet({
            groupId: normalizedGroupId,
            includeRoles,
            ...actingUserIdFields(actingUserId ?? undefined)
        }),
        `groups/${encodeURIComponent(normalizedGroupId)}`
    );
    return normalize(isRecord(response.json) ? response.json : {});
}

export async function getUserGroups({
    userId,
    force = false
}: Pick<GroupUserInput, 'userId'> & { force?: boolean }) {
    const normalizedUserId = normalizeEntityId(userId);
    if (!normalizedUserId) {
        throw new Error(
            'GroupProfileRepository.getUserGroups requires a user id.'
        );
    }

    // 聚焦非活跃账号 → 以该账号的隔离客户端读它的群组；缺省不带字段（零回归）。
    const actingUserId = resolveActingUserId();
    const rows = await fetchCachedData<GroupUserGroupRow[]>({
        queryKey: withActingUserId(
            queryKeys.userGroups(normalizedUserId, DEFAULT_VRCHAT_API_ENDPOINT),
            actingUserId
        ),
        policy: entityQueryPolicies.groupCollection,
        force,
        queryFn: async () => {
            const response = unwrapVrchatGroupResponse<GroupUserGroupRow[]>(
                await commands.appVrchatGroupUserGroupsGet({
                    userId: normalizedUserId,
                    ...actingUserIdFields(actingUserId)
                }),
                `users/${encodeURIComponent(normalizedUserId)}/groups`
            );
            return Array.isArray(response.json) ? response.json : [];
        }
    });
    return rows.map((group) => normalize(isRecord(group) ? group : {}));
}

export async function getUserGroupsOverview({
    userId,
    endpoint = '',
    force = false
}: Pick<GroupUserInput, 'userId'> & {
    endpoint?: string;
    force?: boolean;
}): Promise<UserGroupsOverviewOutput> {
    const normalizedUserId = normalizeEntityId(userId);
    if (!normalizedUserId) {
        throw new Error(
            'GroupProfileRepository.getUserGroupsOverview requires a user id.'
        );
    }

    // 聚焦非活跃账号 → 以该账号的隔离客户端读它的群组权限；缺省不带字段（零回归）。
    const actingUserId = resolveActingUserId();
    return fetchCachedData<UserGroupsOverviewOutput>({
        queryKey: withActingUserId(
            queryKeys.userGroupsOverview(normalizedUserId, endpoint),
            actingUserId
        ),
        policy: entityQueryPolicies.groupCollection,
        force,
        queryFn: () =>
            commands.appUserGroupsOverviewGet({
                currentUserId: normalizedUserId,
                endpoint,
                ...actingUserIdFields(actingUserId)
            })
    });
}

export async function getUsersGroupInstances({
    userId
}: Pick<GroupUserInput, 'userId'>) {
    const normalizedUserId = normalizeEntityId(userId);
    if (!normalizedUserId) {
        throw new Error(
            'GroupProfileRepository.getUsersGroupInstances requires a user id.'
        );
    }

    return unwrapVrchatGroupResponse<GroupInstancesResponse>(
        await commands.appVrchatGroupUserInstancesGet({
            userId: normalizedUserId
        }),
        `users/${encodeURIComponent(normalizedUserId)}/instances/groups`
    );
}
