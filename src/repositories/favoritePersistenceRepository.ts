import {
    commands,
    type FavoriteEntityKind,
    type FavoriteRow,
    type LocalFavoriteGroup
} from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { callWithOptionalOwnerScope } from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope } from '@/state/ownerDataScope';

type LocalFavoriteKind = FavoriteEntityKind;

interface WorldFavoriteRow {
    created_at: string;
    worldId: string;
    groupName: string;
}

interface LocalFavoriteInput {
    kind: LocalFavoriteKind;
    entityId?: string;
    groupId: number;
}

interface RenameLocalFavoriteGroupInput {
    kind: LocalFavoriteKind;
    groupId: number;
    name?: string;
}

function normalizeWorldFavoriteRow(row: FavoriteRow): WorldFavoriteRow {
    return {
        created_at: normalizeText(row.createdAt),
        worldId: normalizeText(row.worldId),
        groupName: normalizeText(row.groupName)
    };
}

function normalizeText(value?: string | null) {
    return value?.trim() ?? '';
}

async function createLocalFavoriteGroup({
    kind,
    name
}: {
    kind: LocalFavoriteKind;
    name?: string;
}): Promise<LocalFavoriteGroup> {
    throwIfAccountBoundActionLocked();
    const normalizedName = normalizeText(name);
    if (!normalizedName) {
        throw new Error(
            'LocalFavoritesRepository.createLocalFavoriteGroup requires kind and name.'
        );
    }
    return commands.appLocalFavoriteGroupCreate({
        kind,
        name: normalizedName,
        ...actingUserIdFields(resolveActingUserId())
    });
}

async function getWorldFavorites() {
    // 多账号（第二波）：聚焦 = 该账号的收藏、聚合 = 各账号合并；
    // 单账号 / 总开关关时不追加参数（零回归）。bindings 重生成后自动生效。
    return (
        await callWithOptionalOwnerScope(
            commands.appFavoriteList,
            getOwnerDataScope(),
            'world'
        )
    ).map(normalizeWorldFavoriteRow);
}

async function addLocalFavorite({
    kind,
    entityId,
    groupId
}: LocalFavoriteInput) {
    throwIfAccountBoundActionLocked();
    const normalizedEntityId = normalizeText(entityId);
    if (!normalizedEntityId) {
        throw new Error(
            'LocalFavoritesRepository.addLocalFavorite requires kind, entityId, and groupId.'
        );
    }
    return commands.appLocalFavoriteAdd(
        {
            kind,
            entityId: normalizedEntityId,
            groupId
        },
        // 聚焦非活跃账号 → 写该账号的本地收藏表；缺省 null = 活跃会话（零回归）。
        resolveActingUserId() ?? null
    );
}

async function removeLocalFavorite({
    kind,
    entityId,
    groupId
}: LocalFavoriteInput) {
    throwIfAccountBoundActionLocked();
    const normalizedEntityId = normalizeText(entityId);
    if (!normalizedEntityId) {
        throw new Error(
            'LocalFavoritesRepository.removeLocalFavorite requires kind, entityId, and groupId.'
        );
    }
    return commands.appLocalFavoriteRemove(
        {
            kind,
            entityId: normalizedEntityId,
            groupId
        },
        resolveActingUserId() ?? null
    );
}

async function renameLocalFavoriteGroup({
    kind,
    groupId,
    name
}: RenameLocalFavoriteGroupInput) {
    throwIfAccountBoundActionLocked();
    const normalizedName = normalizeText(name);
    if (!normalizedName) {
        throw new Error(
            'LocalFavoritesRepository.renameLocalFavoriteGroup requires kind, groupId, and name.'
        );
    }
    return commands.appLocalFavoriteGroupRename({
        kind,
        groupId,
        name: normalizedName,
        ...actingUserIdFields(resolveActingUserId())
    });
}

const favoritePersistenceRepository = Object.freeze({
    createLocalFavoriteGroup,
    getWorldFavorites,
    addLocalFavorite,
    removeLocalFavorite,
    renameLocalFavoriteGroup
});

export default favoritePersistenceRepository;
