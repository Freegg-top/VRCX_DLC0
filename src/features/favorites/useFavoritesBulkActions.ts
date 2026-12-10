import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { FavoriteRecord } from '@/domain/favorites/types';
import type { FavoriteKind } from '@/domain/favorites/types';
import type {
    FavoriteBulkRemoveInput,
    FavoriteBulkRemoveResult,
    FavoriteTransferItemResult,
    FavoriteTransferMode,
    FavoriteTransferSelectionInput,
    FavoriteTransferSelectionResult,
    OwnerId
} from '@/platform/tauri/bindings';
import { commands } from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    buildFavoriteBulkRemoveInput,
    favoriteBulkRemoveSuccessfulKeys
} from './favoriteBulkRemove';
import type {
    FavoriteGroupView,
    FavoriteItem,
    FavoriteSource
} from './favoritesTypes';
import {
    buildFavoriteCopyTargets,
    buildFavoriteMoveTargets,
    buildFavoriteTransferFailureDescription,
    buildFavoriteTransferInput,
    buildFavoriteTransferSuccessfulKeys,
    FAVORITE_TRANSFER_RECOVERED_GROUP_NAME,
    groupFavoriteItemsBySourceGroup,
    resolveFavoriteSourceGroup,
    summarizeFavoriteTransferStatuses
} from './favoriteTransfer';

/**
 * 批量写命令的动作身份是**命令级尾参**（第 2 位，`OwnerId | null`），不是 input 字段：
 * `null` / 缺省 = 主会话，聚焦非活跃账号时传该账号 id（本地落它的 owner 分表、
 * 远端走它的隔离客户端）。
 *
 * 当前 `src/platform/tauri/bindings.ts` 里这两个命令仍是单参包装
 * （`(input) => invoke(name, { input })`，多传的实参不会进入 invoke payload），
 * 主会话重新生成 bindings 后本调用才真正生效；断言只是让调用形态先按契约落地
 * 并通过类型检查 —— 重生成后的签名与断言一致，断言依然成立。
 */
const removeSelectionCommand =
    commands.appFavoritesRemoveSelection as unknown as (
        input: FavoriteBulkRemoveInput,
        actingUserId: OwnerId | null
    ) => Promise<FavoriteBulkRemoveResult>;

const transferSelectionCommand =
    commands.appFavoritesTransferSelection as unknown as (
        input: FavoriteTransferSelectionInput,
        actingUserId: OwnerId | null
    ) => Promise<FavoriteTransferSelectionResult>;

export function useFavoritesBulkActions({
    currentEndpoint,
    kind,
    localGroups,
    remoteFavoritesByObjectId,
    remoteGroups,
    selectedContentItems,
    selectedGroupKey,
    selectedSource,
    setSelectedKeys
}: {
    currentEndpoint: string;
    kind: FavoriteKind;
    localGroups: FavoriteGroupView[];
    remoteFavoritesByObjectId: Record<string, FavoriteRecord | undefined>;
    remoteGroups: FavoriteGroupView[];
    selectedContentItems: FavoriteItem[];
    selectedGroupKey: string;
    selectedSource: FavoriteSource;
    setSelectedKeys(value: string[] | ((current: string[]) => string[])): void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const moveTargets = useMemo(
        () =>
            buildFavoriteMoveTargets({
                remoteGroups,
                localGroups,
                selectedSource,
                selectedGroupKey,
                selectedItems: selectedContentItems,
                remoteFavoritesByObjectId
            }),
        [
            localGroups,
            remoteFavoritesByObjectId,
            remoteGroups,
            selectedContentItems,
            selectedGroupKey,
            selectedSource
        ]
    );
    const copyTargets = useMemo(
        () =>
            buildFavoriteCopyTargets({
                remoteGroups,
                localGroups,
                selectedSource,
                selectedGroupKey,
                selectedItems: selectedContentItems,
                remoteFavoritesByObjectId
            }),
        [
            localGroups,
            remoteFavoritesByObjectId,
            remoteGroups,
            selectedContentItems,
            selectedGroupKey,
            selectedSource
        ]
    );

    async function bulkRemoveSelection() {
        if (!currentUserId || !selectedContentItems.length) {
            return;
        }
        const batchOwnerUserId = currentUserId;
        const batchEndpoint = currentEndpoint;
        // 聚焦非活跃账号 → 以该账号身份执行；null = 主会话（零回归）。
        const actingUserId = resolveActingUserId() ?? null;
        const result = await confirm({
            title: t('view.favorites.modal.delete_value_favorites', {
                value: selectedContentItems.length
            }),
            description: t('view.favorites.modal.this_action_cannot_be_undone'),
            destructive: true,
            confirmText: t('common.actions.delete'),
            cancelText: t('common.actions.cancel')
        });
        if (!result.ok) {
            return;
        }
        try {
            throwIfAccountBoundActionLocked();
            const batchResult: FavoriteBulkRemoveResult =
                await removeSelectionCommand(
                    buildFavoriteBulkRemoveInput({
                        items: selectedContentItems,
                        kind
                    }),
                    actingUserId
                );
            const removedKeys = favoriteBulkRemoveSuccessfulKeys(batchResult);
            if (actingUserId) {
                // acting：结果属于**聚焦账号**（owner 是它、端点也是它的隔离客户端
                // 端点），不能再拿会话账号 / 会话端点比对 —— 否则聚焦副号时必然提前
                // return，选中项不清、toast 不弹。只校验后端确实写到了要求的账号。
                if (batchResult.ownerUserId !== actingUserId) {
                    return;
                }
            } else {
                const currentAuth = useRuntimeStore.getState().auth;
                if (
                    currentAuth.currentUserId !== batchResult.ownerUserId ||
                    currentAuth.currentUserEndpoint !== batchEndpoint
                ) {
                    return;
                }
            }
            if (removedKeys.size) {
                setSelectedKeys((current) =>
                    current.filter((key) => !removedKeys.has(key))
                );
            }
            if (batchResult.failed === 0) {
                toast.add({
                    type: 'success',
                    title: t('view.favorite.success.selected_favorites_removed')
                });
                return;
            }
            toast.add({
                type: 'error',
                title: t('view.favorites.dynamic.removed_value_value_failed', {
                    value: batchResult.succeeded,
                    value2: batchResult.failed
                })
            });
        } catch (error) {
            // acting：错误属于聚焦账号（凭据过期等只有后端知道原因），绝不能因为
            // 会话账号在途轮换就吞掉；主会话保持今天的会话漂移判定（零回归）。
            if (!actingUserId) {
                const currentAuth = useRuntimeStore.getState().auth;
                if (
                    currentAuth.currentUserId !== batchOwnerUserId ||
                    currentAuth.currentUserEndpoint !== batchEndpoint
                ) {
                    return;
                }
            }
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('view.favorites.dynamic.removed_value_value_failed', {
                        value: 0,
                        value2: selectedContentItems.length
                    }),
                    actingUserId ?? undefined
                )
            });
        }
    }

    function describeFavoriteTransferNotices(
        summary: ReturnType<typeof summarizeFavoriteTransferStatuses>
    ): string[] {
        const notices: string[] = [];
        if (summary.restoredToSource > 0) {
            notices.push(
                t(
                    'view.favorites.dynamic.restored_value_to_source_after_failed_move',
                    { value: summary.restoredToSource }
                )
            );
        }
        if (summary.savedToLocalFallback > 0) {
            notices.push(
                t(
                    'view.favorites.dynamic.saved_value_to_local_fallback_group',
                    {
                        value: summary.savedToLocalFallback,
                        value2: FAVORITE_TRANSFER_RECOVERED_GROUP_NAME
                    }
                )
            );
        }
        if (summary.targetAddedSourceDeleteFailed > 0) {
            notices.push(
                t(
                    'view.favorites.dynamic.target_added_value_source_delete_failed',
                    { value: summary.targetAddedSourceDeleteFailed }
                )
            );
        }
        if (summary.skippedAlreadyPresent > 0) {
            notices.push(
                t('view.favorites.dynamic.skipped_value_already_present', {
                    value: summary.skippedAlreadyPresent
                })
            );
        }
        return notices;
    }

    async function bulkTransferSelection(
        targetGroup: FavoriteGroupView,
        mode: FavoriteTransferMode
    ) {
        if (!selectedContentItems.length) {
            return;
        }
        // 聚焦非活跃账号 → 以该账号身份执行；null = 主会话（零回归）。
        const actingUserId = resolveActingUserId() ?? null;
        const batches = groupFavoriteItemsBySourceGroup(selectedContentItems);
        const transferBatches = batches.map((batchItems) => {
            const sourceGroup = resolveFavoriteSourceGroup({
                item: batchItems[0],
                remoteGroups,
                localGroups
            });
            return buildFavoriteTransferInput({
                kind,
                mode,
                sourceGroup,
                targetGroup,
                selectedItems: batchItems
            });
        });
        let result: FavoriteTransferSelectionResult;
        try {
            throwIfAccountBoundActionLocked();
            result = await transferSelectionCommand(
                { batches: transferBatches },
                actingUserId
            );
        } catch (error) {
            // acting：原样透出后端文案（凭据过期只有后端知道原因）。
            const lastError = actionErrorTitle(
                error,
                '',
                actingUserId ?? undefined
            );
            result = {
                total: selectedContentItems.length,
                succeeded: 0,
                failed: selectedContentItems.length,
                localChanged: false,
                remoteChanged: false,
                items: [],
                lastError: lastError || null
            };
        }
        const succeeded = result.succeeded;
        const failed = result.failed;
        const allResults: FavoriteTransferItemResult[] = result.items;
        const successfulKeys = buildFavoriteTransferSuccessfulKeys(
            result.items
        );

        if (succeeded > 0) {
            setSelectedKeys((current) =>
                current.filter((key) => !successfulKeys.has(key))
            );
        }

        const summary = summarizeFavoriteTransferStatuses(allResults);
        const notices = describeFavoriteTransferNotices(summary);
        const noticeDescription = notices.join('\n');
        const successMessage =
            mode === 'copy'
                ? t('view.favorites.dynamic.copied_value_favorites', {
                      value: summary.succeeded
                  })
                : t('view.favorites.dynamic.moved_value_favorites', {
                      value: summary.succeeded
                  });

        if (failed === 0 && notices.length === 0) {
            toast.add({ type: 'success', title: successMessage });
            return;
        }

        if (failed === 0) {
            toast.add({
                type: 'warning',
                title: successMessage,
                ...(noticeDescription
                    ? { description: noticeDescription }
                    : undefined)
            });
            return;
        }

        const fallbackMessage =
            result.lastError ||
            t('view.favorites.toast.failed_to_move_selected_favorites');
        const failureDescription = buildFavoriteTransferFailureDescription({
            results: allResults.filter((item) => item.status === 'failed'),
            selectedItems: selectedContentItems,
            fallbackMessage
        });
        const combinedDescription = [noticeDescription, failureDescription]
            .filter(Boolean)
            .join('\n');
        toast.add({
            type: 'error',
            title: t('view.favorites.dynamic.transferred_value_value_failed', {
                value: succeeded,
                value2: failed
            }),
            ...(combinedDescription
                ? { description: combinedDescription }
                : undefined)
        });
    }

    function bulkMoveSelection(targetGroup: FavoriteGroupView) {
        return bulkTransferSelection(targetGroup, 'move');
    }

    function bulkCopySelection(targetGroup: FavoriteGroupView) {
        return bulkTransferSelection(targetGroup, 'copy');
    }

    return {
        bulkCopySelection,
        bulkMoveSelection,
        bulkRemoveSelection,
        copyTargets,
        moveTargets
    };
}
