import { commands } from '@/platform/tauri/bindings';

/**
 * 「收藏群组」的四个写命令（服务层）。
 *
 * 用户定案（2026-12-11）：收藏群组是 **VRCX 自己的机器级功能**，不是 VRChat 账号的
 * 功能 —— 单账号还是多账号、聚焦还是聚合，展示与写入都完全一致。
 *
 * 因此这里**不传 actingUserId**（后端输入结构里没有该字段，传了会被静默丢弃），
 * 也**不做聚合态拦截**：聚合态下同样可写。
 *
 * 页面（SavedGroupFavoritesPage）与群组弹窗里的收藏按钮共用这一层。
 */

export async function createSavedGroupCollection(
    name: string
): Promise<number> {
    return commands.appSavedGroupCollectionCreate({ name });
}

export async function deleteSavedGroupCollection(
    collectionId: string
): Promise<number> {
    return commands.appSavedGroupCollectionDelete({ collectionId });
}

export async function addSavedGroupFavorite({
    collectionId,
    groupId
}: {
    collectionId: string;
    groupId: string;
}): Promise<number> {
    return commands.appSavedGroupFavoriteAdd({ collectionId, groupId });
}

export async function removeSavedGroupFavorite(
    groupId: string
): Promise<number> {
    return commands.appSavedGroupFavoriteRemove({ groupId });
}
