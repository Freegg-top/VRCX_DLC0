import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { FavoriteKind } from '@/domain/favorites/types';
import { commands } from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';

import type { FavoriteGroupView, FavoriteItem } from './favoritesTypes';
import {
    buildFavoriteTransferInput,
    favoriteTransferSelectionItemFailureMessage,
    isFavoriteTransferSelectionItemSucceeded,
    resolveFavoriteSourceGroup
} from './favoriteTransfer';

/** 失败明细最多列几条（一条提示里塞太多行读不完）。 */
const MAX_FAILURE_DETAIL_ITEMS = 5;

type BatchFailure = {
    label: string;
    message: string;
};

type FavoriteItemRemover = (
    item: FavoriteItem,
    options?: { silent?: boolean }
) => Promise<boolean>;

/**
 * 批量操作（多选模式）的**逐条**执行器。
 *
 * 底层调用与单条操作完全一致：
 * - 移动：单条「移动到分组」用的 `appFavoritesTransferSelection`（一次命令只带一条）；
 * - 删除：单条删除的 `handleRemoveLocalFavorite` / `handleRemoveRemoteFavorite`
 *   （`silent`：不弹单条确认、不弹单条 toast，失败抛错由这里汇总）。
 *
 * 「尽量完成」：某一条失败（抛错 / 后端判失败）不影响其它条，结束后只用**一条**
 * 提示汇总「成功 N 个，失败 M 个」；成功的条目从选择里摘掉，失败的留在选择里
 * 方便重试。账号守卫沿用单条路径：`throwIfAccountBoundActionLocked` 每条都拦，
 * 动作身份用 `resolveActingUserId`（聚焦非活跃账号时以该账号执行）。
 */
export function useFavoritesBulkItemActions({
    kind,
    localGroups,
    remoteGroups,
    removeLocalFavorite,
    removeRemoteFavorite,
    selectedContentItems,
    setSelectedKeys
}: {
    kind: FavoriteKind;
    localGroups: FavoriteGroupView[];
    remoteGroups: FavoriteGroupView[];
    /** 单条删除的同一入口（本地收藏）。 */
    removeLocalFavorite: FavoriteItemRemover;
    /** 单条删除的同一入口（VRChat 收藏）。 */
    removeRemoteFavorite: FavoriteItemRemover;
    selectedContentItems: FavoriteItem[];
    setSelectedKeys(value: string[] | ((current: string[]) => string[])): void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [bulkItemPending, setBulkItemPending] = useState(false);

    function itemLabel(item: FavoriteItem) {
        return (
            item.title || item.id || t('view.favorites.empty.favorite_fallback')
        );
    }

    function deselectKeys(keys: string[]) {
        if (!keys.length) {
            return;
        }
        const done = new Set(keys);
        setSelectedKeys((current) => current.filter((key) => !done.has(key)));
    }

    function reportBatchResult(succeeded: number, failures: BatchFailure[]) {
        const description = failures
            .slice(0, MAX_FAILURE_DETAIL_ITEMS)
            .map((failure) => `${failure.label}: ${failure.message}`)
            .join('\n');
        toast.add({
            type: failures.length ? 'error' : 'success',
            title: t('view.favorite.bulk.result_summary', {
                succeeded,
                failed: failures.length
            }),
            ...(description ? { description } : {})
        });
    }

    async function bulkMoveSelectionItemByItem(targetGroup: FavoriteGroupView) {
        const items = [...selectedContentItems];
        if (!items.length || bulkItemPending) {
            return;
        }
        // 聚焦非活跃账号 → 以该账号身份执行；null = 主会话（零回归）。
        const actingUserId = resolveActingUserId() ?? null;
        const moveFailedMessage = t(
            'view.favorites.toast.failed_to_move_selected_favorites'
        );
        const succeededKeys: string[] = [];
        const failures: BatchFailure[] = [];
        setBulkItemPending(true);
        try {
            for (const item of items) {
                try {
                    throwIfAccountBoundActionLocked();
                    const result = await commands.appFavoritesTransferSelection(
                        {
                            batches: [
                                buildFavoriteTransferInput({
                                    kind,
                                    mode: 'move',
                                    sourceGroup: resolveFavoriteSourceGroup({
                                        item,
                                        remoteGroups,
                                        localGroups
                                    }),
                                    targetGroup,
                                    selectedItems: [item]
                                })
                            ]
                        },
                        actingUserId
                    );
                    if (
                        isFavoriteTransferSelectionItemSucceeded(
                            result,
                            item.key
                        )
                    ) {
                        succeededKeys.push(item.key);
                    } else {
                        failures.push({
                            label: itemLabel(item),
                            message:
                                favoriteTransferSelectionItemFailureMessage(
                                    result,
                                    item.key,
                                    moveFailedMessage
                                )
                        });
                    }
                } catch (error) {
                    failures.push({
                        label: itemLabel(item),
                        message: actionErrorTitle(
                            error,
                            moveFailedMessage,
                            actingUserId ?? undefined
                        )
                    });
                }
            }
        } finally {
            setBulkItemPending(false);
        }
        deselectKeys(succeededKeys);
        reportBatchResult(succeededKeys.length, failures);
    }

    async function bulkDeleteSelectionItemByItem() {
        const items = [...selectedContentItems];
        if (!items.length || bulkItemPending) {
            return;
        }
        const result = await confirm({
            title: t(`view.favorite.bulk.delete_confirm_title_${kind}`, {
                count: items.length
            }),
            description: t('view.favorites.modal.this_action_cannot_be_undone'),
            destructive: true,
            confirmText: t('common.actions.delete'),
            cancelText: t('common.actions.cancel')
        });
        if (!result.ok) {
            return;
        }
        const succeededKeys: string[] = [];
        const failures: BatchFailure[] = [];
        setBulkItemPending(true);
        try {
            for (const item of items) {
                const remove: FavoriteItemRemover | null =
                    item.source === 'local'
                        ? removeLocalFavorite
                        : item.source === 'remote'
                          ? removeRemoteFavorite
                          : null;
                const removeFailedMessage = t(
                    item.source === 'remote'
                        ? 'view.favorites.toast.failed_to_remove_vrchat_favorite'
                        : 'view.favorites.toast.failed_to_remove_local_favorite'
                );
                try {
                    // silent：单条路径不弹确认、不弹 toast，失败直接抛给这里汇总。
                    const removed = remove
                        ? await remove(item, { silent: true })
                        : false;
                    if (removed) {
                        succeededKeys.push(item.key);
                    } else {
                        failures.push({
                            label: itemLabel(item),
                            message: removeFailedMessage
                        });
                    }
                } catch (error) {
                    failures.push({
                        label: itemLabel(item),
                        message: actionErrorTitle(
                            error,
                            removeFailedMessage,
                            resolveActingUserId()
                        )
                    });
                }
            }
        } finally {
            setBulkItemPending(false);
        }
        deselectKeys(succeededKeys);
        reportBatchResult(succeededKeys.length, failures);
    }

    return {
        bulkDeleteSelectionItemByItem,
        bulkItemPending,
        bulkMoveSelectionItemByItem
    };
}
