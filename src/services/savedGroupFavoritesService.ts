import { commands } from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';

/**
 * 「收藏群组」的四个写命令（服务层）。
 *
 * 收藏分组是账号维度的数据（每个账号自己的分组与收藏关系），
 * 聚合态下没有「以谁的身份写」的答案，所以四个命令统一在这里拦一道：
 * - 聚合态（多账号 UI 可见且未聚焦）→ 抛「聚焦账号后可用」，UI 入口同时禁用；
 * - 聚焦 / 单账号 → 放行，聚焦非活跃账号时带 `actingUserId` 以该账号执行。
 *
 * 页面（SavedGroupFavoritesPage）与群组弹窗里的收藏按钮共用这一层，
 * 避免两处各写一遍命令调用而漏掉拦截。
 */

export async function createSavedGroupCollection(
    name: string
): Promise<number> {
    throwIfAccountBoundActionLocked();
    return commands.appSavedGroupCollectionCreate({
        name,
        // 聚焦非活跃账号 → 以该账号身份写入；缺省不带字段（零回归）。
        ...actingUserIdFields(resolveActingUserId())
    });
}

export async function deleteSavedGroupCollection(
    collectionId: string
): Promise<number> {
    throwIfAccountBoundActionLocked();
    return commands.appSavedGroupCollectionDelete({
        collectionId,
        ...actingUserIdFields(resolveActingUserId())
    });
}

export async function addSavedGroupFavorite({
    collectionId,
    groupId
}: {
    collectionId: string;
    groupId: string;
}): Promise<number> {
    throwIfAccountBoundActionLocked();
    return commands.appSavedGroupFavoriteAdd({
        collectionId,
        groupId,
        ...actingUserIdFields(resolveActingUserId())
    });
}

export async function removeSavedGroupFavorite(
    groupId: string
): Promise<number> {
    throwIfAccountBoundActionLocked();
    return commands.appSavedGroupFavoriteRemove({
        groupId,
        ...actingUserIdFields(resolveActingUserId())
    });
}
