import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    type Dispatch,
    type SetStateAction
} from 'react';
import { useTranslation } from 'react-i18next';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { openUserDialog } from '@/services/dialogService';
import {
    openFriendProfileLoadDialog,
    startFriendProfileLoad
} from '@/services/friendProfileLoadService';
import friendRelationshipService from '@/services/friendRelationshipService';
import { loadFriendMutualStats } from '@/services/friendStatsService';
import { startMutualGraphFetch } from '@/services/mutualGraphFetchService';
import { toast } from '@/services/toastService';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useFriendStatsStore } from '@/state/friendStatsStore';
import { useModalStore } from '@/state/modalStore';
import { useMutualGraphRevisionStore } from '@/state/mutualGraphRevisionStore';
import { useRoomMutualScanStore } from '@/state/roomMutualScanStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    type FriendListRow,
    normalizeFriendListId as normalizeId
} from './friendListRows';

type MutualProgress = {
    current: number;
    total: number;
};

type MutualGraphSnapshotScope = {
    endpoint: string;
    ownerUserId: string;
    runId?: number;
};

/**
 * 当前列表的归属账号（批量命令只能以一个账号的身份跑）。
 *
 * 解析顺序：
 * 1. 聚焦账号 —— 页面是账号绑定页，屏幕上的行就是这个账号的名册；
 * 2. 聚合态（多账号且未聚焦）：行的显式 owner（合并名册给出的归属）唯一时用它，
 *    跨了多个账号就解析不出来；
 * 3. 单账号 / 总开关关：会话账号。
 *
 * 返回空串 = 解析不出归属账号 —— 只有这种情况才禁用批量拉取。
 */
function useListOwnerUserId(rosterRows: readonly FriendListRow[]): string {
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const sessionUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const roster = useMergedFriendRoster({
        activeUserId: useFriendRosterStore((state) => state.currentUserId),
        friendsById: useFriendRosterStore((state) => state.friendsById),
        onlineIds: useFriendRosterStore((state) => state.onlineIds),
        activeIds: useFriendRosterStore((state) => state.activeIds),
        offlineIds: useFriendRosterStore((state) => state.offlineIds),
        orderedFriendIds: useFriendRosterStore(
            (state) => state.orderedFriendIds
        )
    });
    // 聚合态：逐行取显式 owner，全部同属一个账号才认为「解析得出来」。
    const explicitOwnerUserId = useMemo(() => {
        const ownersByFriendId = roster.ownersByFriendId;
        if (!ownersByFriendId) {
            return '';
        }
        const distinct = new Set<string>();
        for (const row of rosterRows) {
            const friendId = normalizeId(row?.id);
            const owners = friendId ? ownersByFriendId[friendId] : null;
            for (const owner of owners ?? []) {
                const ownerUserId = normalizeId(owner);
                if (ownerUserId) {
                    distinct.add(ownerUserId);
                }
            }
        }
        return distinct.size === 1 ? [...distinct][0] : '';
    }, [roster.ownersByFriendId, rosterRows]);

    if (!multiAccountUi) {
        return normalizeId(sessionUserId);
    }
    const focused = normalizeId(focusedUserId);
    if (focused) {
        return focused;
    }
    return explicitOwnerUserId;
}

export function useFriendListRowActions({
    filteredRows,
    resetTableLayout,
    rosterRows,
    selectedFriendIds,
    setDeletingFriendIds,
    setIsBulkDeleting,
    setMutualProgress,
    setSelectedFriendIds
}: {
    filteredRows: FriendListRow[];
    resetTableLayout(): void;
    rosterRows: FriendListRow[];
    selectedFriendIds: Set<string>;
    setDeletingFriendIds: Dispatch<SetStateAction<Set<string>>>;
    setIsBulkDeleting(value: boolean): void;
    setMutualProgress(value: MutualProgress): void;
    setSelectedFriendIds: Dispatch<SetStateAction<Set<string>>>;
}) {
    const { t } = useTranslation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const currentUserSnapshot = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot
    );
    const confirm = useModalStore((state) => state.confirm);
    const mutualGraphRunId = useRuntimeStore(
        (state) => state.mutualGraph.runId
    );
    const mutualGraphStatus = useRuntimeStore(
        (state) => state.mutualGraph.status
    );
    const mutualGraphOwnerUserId = useRuntimeStore(
        (state) => state.mutualGraph.ownerUserId
    );
    const mutualGraphProcessedFriends = useRuntimeStore(
        (state) => state.mutualGraph.processedFriends
    );
    const mutualGraphTotalFriends = useRuntimeStore(
        (state) => state.mutualGraph.totalFriends
    );
    const friendProfileLoadStatus = useRuntimeStore(
        (state) => state.friendProfileLoad.status
    );
    const backfillRevision = useMutualGraphRevisionStore((state) =>
        state.ownerUserId === currentUserId ? state.revision : 0
    );
    const handledMutualGraphRunRef = useRef('');
    const bulkUnfriendRunRef = useRef(0);
    /**
     * 批量命令的归属账号（解析规则见 useListOwnerUserId）：
     * 聚合态用行的显式 owner，聚焦态用聚焦账号，单账号用会话账号。
     * 解析不出来（聚合态下名册跨了多个账号）时为空串 —— 只有这种情况才禁用
     * 「加载共同好友」「拉取缺失的字段」；聚焦副号不再是禁用理由
     * （`appMutualGraphFetchStart` / `appFriendProfileLoadStart` 都已支持非活跃账号）。
     */
    const listOwnerUserId = useListOwnerUserId(rosterRows);
    const isMutualFetching =
        mutualGraphOwnerUserId === listOwnerUserId &&
        (mutualGraphStatus === 'running' || mutualGraphStatus === 'cancelling');
    const isLoadingUserDetails =
        friendProfileLoadStatus === 'running' ||
        friendProfileLoadStatus === 'cancelling';

    const applyCachedMutualFriendStats = useCallback(
        async ({ endpoint, ownerUserId, runId }: MutualGraphSnapshotScope) => {
            const friendIds = Object.keys(
                useFriendRosterStore.getState().friendsById
            );
            const mutualById = await loadFriendMutualStats(
                ownerUserId,
                friendIds
            );
            const runtimeState = useRuntimeStore.getState();
            if (
                runtimeState.auth.currentUserId !== ownerUserId ||
                runtimeState.auth.currentUserEndpoint !== endpoint
            ) {
                return;
            }
            if (
                runId !== undefined &&
                (runtimeState.mutualGraph.ownerUserId !== ownerUserId ||
                    runtimeState.mutualGraph.runId !== runId ||
                    runtimeState.mutualGraph.status !== 'completed')
            ) {
                return;
            }
            useFriendStatsStore
                .getState()
                .applyMutualStats(ownerUserId, mutualById);
        },
        []
    );

    useEffect(() => {
        if (!currentUserId || !backfillRevision) {
            return;
        }
        applyCachedMutualFriendStats({
            endpoint: currentEndpoint,
            ownerUserId: currentUserId
        }).catch((error) => {
            console.warn(
                '[FriendListPage] Failed to apply mutual graph backfill',
                error
            );
        });
    }, [
        applyCachedMutualFriendStats,
        backfillRevision,
        currentEndpoint,
        currentUserId
    ]);

    useEffect(() => {
        if (!isMutualFetching) {
            return;
        }
        setMutualProgress({
            current: mutualGraphProcessedFriends,
            total: mutualGraphTotalFriends
        });
    }, [
        isMutualFetching,
        mutualGraphProcessedFriends,
        mutualGraphTotalFriends,
        setMutualProgress
    ]);

    useEffect(() => {
        const runSignature = `${currentEndpoint}\u0000${currentUserId}\u0000${mutualGraphRunId}`;
        if (
            !currentUserId ||
            !mutualGraphRunId ||
            mutualGraphOwnerUserId !== currentUserId ||
            handledMutualGraphRunRef.current === runSignature
        ) {
            return;
        }

        if (mutualGraphStatus === 'completed') {
            handledMutualGraphRunRef.current = runSignature;
            applyCachedMutualFriendStats({
                endpoint: currentEndpoint,
                ownerUserId: currentUserId,
                runId: mutualGraphRunId
            }).catch((error) => {
                console.warn(
                    '[FriendListPage] Failed to apply mutual graph cache',
                    error
                );
            });
            return;
        }

        if (mutualGraphStatus === 'error') {
            handledMutualGraphRunRef.current = runSignature;
        }
    }, [
        applyCachedMutualFriendStats,
        currentEndpoint,
        currentUserId,
        mutualGraphOwnerUserId,
        mutualGraphRunId,
        mutualGraphStatus
    ]);

    const setFriendDeleting = useCallback(
        (userId: string, isDeleting: boolean) => {
            const normalizedUserId = normalizeId(userId);
            if (!normalizedUserId) {
                return;
            }
            setDeletingFriendIds((current) => {
                const next = new Set(current);
                if (isDeleting) {
                    next.add(normalizedUserId);
                } else {
                    next.delete(normalizedUserId);
                }
                return next;
            });
        },
        [setDeletingFriendIds]
    );

    const toggleSelectedFriend = useCallback(
        (userId: string) => {
            const normalizedUserId = normalizeId(userId);
            if (!normalizedUserId) {
                return;
            }
            setSelectedFriendIds((current) => {
                const next = new Set(current);
                if (next.has(normalizedUserId)) {
                    next.delete(normalizedUserId);
                } else {
                    next.add(normalizedUserId);
                }
                return next;
            });
        },
        [setSelectedFriendIds]
    );

    const deleteFriendById = useCallback(
        async (userId: string) => {
            const normalizedUserId = normalizeId(userId);
            // 行数据源是当前视角账号的名册（聚焦副号时不在活跃账号的内存名册里），
            // 先按行找，找不到再回退活跃账号名册。
            const friend =
                rosterRows.find(
                    (row) => normalizeId(row?.id) === normalizedUserId
                ) ??
                useFriendRosterStore.getState().friendsById[normalizedUserId];
            if (!normalizedUserId || !friend || !currentUserId) {
                return {
                    stale: false,
                    deleted: false
                };
            }
            setFriendDeleting(normalizedUserId, true);
            try {
                const result = await friendRelationshipService.deleteFriend({
                    friend,
                    userId: normalizedUserId,
                    endpoint: currentEndpoint,
                    currentUserId
                });
                if (!result.stale) {
                    setSelectedFriendIds((current) => {
                        const next = new Set(current);
                        next.delete(normalizedUserId);
                        return next;
                    });
                    if (result.localError) {
                        toast.add({
                            type: 'warning',
                            title: t(
                                'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
                            )
                        });
                    } else {
                        toast.add({
                            type: 'success',
                            title: t('view.friends.dynamic.unfriended_value', {
                                value: friend.displayName || normalizedUserId
                            })
                        });
                    }
                }
                return {
                    ...result,
                    deleted: !result.stale
                };
            } catch (error) {
                const auth = useRuntimeStore.getState().auth;
                if (
                    normalizeId(auth.currentUserId) !==
                        normalizeId(currentUserId) ||
                    normalizeId(auth.currentUserEndpoint) !==
                        normalizeId(currentEndpoint)
                ) {
                    return {
                        stale: true,
                        deleted: false
                    };
                }
                toast.add({
                    type: 'error',
                    title: actionErrorTitle(
                        error,
                        t('view.friends.toast.failed_to_unfriend_value', {
                            value: friend.displayName || normalizedUserId
                        }),
                        // 聚焦副号删好友：透出后端文案（凭据过期等）。
                        resolveActingUserId()
                    )
                });
                return {
                    stale: false,
                    deleted: false
                };
            } finally {
                setFriendDeleting(normalizedUserId, false);
            }
        },
        [
            currentEndpoint,
            currentUserId,
            rosterRows,
            setFriendDeleting,
            setSelectedFriendIds,
            t
        ]
    );

    const confirmDeleteFriend = useCallback(
        async (friend: FriendListRow) => {
            const normalizedUserId = normalizeId(friend?.id);
            if (!normalizedUserId) {
                return;
            }
            // 聚合态只读：删好友必须绑定账号身份（页面已被门挡住，这里是兜底）。
            if (blockAccountBoundAction()) {
                return;
            }
            const result = await confirm({
                title: t('view.friends.modal.unfriend_user'),
                description: friend?.displayName || normalizedUserId,
                confirmText: t('view.friends.modal.unfriend'),
                cancelText: t('common.actions.cancel'),
                destructive: true
            });
            if (!result.ok) {
                return;
            }
            await deleteFriendById(normalizedUserId);
        },
        [confirm, deleteFriendById, t]
    );

    async function bulkUnfriendSelected() {
        if (!currentUserId || !currentEndpoint) {
            return;
        }
        // 聚合态只读：批量删好友同样必须绑定账号身份（页面已被门挡住，这里是兜底）。
        if (blockAccountBoundAction()) {
            return;
        }
        // 批量命令（appSocialUnfriendSelection）没有 actingUserId，只能走主会话：
        // 聚焦非活跃账号时行是该账号的，删的却会是活跃账号的好友 —— 直接拦下。
        if (resolveActingUserId()) {
            toast.add({
                type: 'warning',
                title: t('accounts.only_active_actions')
            });
            return;
        }
        const selectedRows = filteredRows.filter((friend) =>
            selectedFriendIds.has(normalizeId(friend?.id))
        );
        if (!selectedRows.length) {
            return;
        }
        const result = await confirm({
            title: t('view.friends.dynamic.unfriend_value_friends', {
                value: selectedRows.length
            }),
            description: selectedRows
                .map((friend) => friend.displayName || normalizeId(friend.id))
                .slice(0, 30)
                .join('\n'),
            confirmText: t('view.friends.modal.unfriend'),
            cancelText: t('common.actions.cancel'),
            destructive: true
        });
        if (!result.ok) {
            return;
        }
        const runId = bulkUnfriendRunRef.current + 1;
        bulkUnfriendRunRef.current = runId;
        setIsBulkDeleting(true);
        const targetIds = selectedRows.map((friend) => normalizeId(friend.id));
        setDeletingFriendIds((current) => {
            const next = new Set(current);
            for (const userId of targetIds) {
                next.add(userId);
            }
            return next;
        });
        try {
            const batchResult = await friendRelationshipService.deleteFriends({
                expectedEndpoint: currentEndpoint,
                expectedOwnerUserId: currentUserId,
                friends: selectedRows
            });
            if (
                batchResult.stale ||
                bulkUnfriendRunRef.current !== runId ||
                normalizeId(useRuntimeStore.getState().auth.currentUserId) !==
                    batchResult.ownerUserId ||
                normalizeId(
                    useRuntimeStore.getState().auth.currentUserEndpoint
                ) !== normalizeId(currentEndpoint)
            ) {
                return;
            }
            const rowsById = new Map(
                selectedRows.map((friend) => [normalizeId(friend.id), friend])
            );
            const removedIds = new Set<string>();
            for (const item of batchResult.items) {
                if (
                    item.state === 'applied' ||
                    item.state === 'remoteOkLocalFailed'
                ) {
                    removedIds.add(item.userId);
                    if (item.state === 'remoteOkLocalFailed') {
                        toast.add({
                            type: 'warning',
                            title: t(
                                'dialog.user.toast.applied_on_vrchat_but_local_update_failed'
                            )
                        });
                    }
                    continue;
                }
                const friend = rowsById.get(item.userId);
                toast.add({
                    type: 'error',
                    title:
                        item.message ||
                        t('view.friends.toast.failed_to_unfriend_value', {
                            value: friend?.displayName || item.userId
                        })
                });
            }
            if (removedIds.size) {
                setSelectedFriendIds((current) => {
                    const next = new Set(current);
                    for (const userId of removedIds) {
                        next.delete(userId);
                    }
                    return next;
                });
                toast.add({
                    type: 'success',
                    title: t('view.friends.dynamic.unfriended_value_friends', {
                        value: removedIds.size
                    })
                });
            }
        } catch (error) {
            const auth = useRuntimeStore.getState().auth;
            if (
                bulkUnfriendRunRef.current !== runId ||
                normalizeId(auth.currentUserId) !==
                    normalizeId(currentUserId) ||
                normalizeId(auth.currentUserEndpoint) !==
                    normalizeId(currentEndpoint)
            ) {
                return;
            }
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t('view.friends.toast.failed_to_unfriend_value', {
                              value: selectedRows.length
                          })
            });
        } finally {
            if (bulkUnfriendRunRef.current === runId) {
                setDeletingFriendIds((current) => {
                    const next = new Set(current);
                    for (const userId of targetIds) {
                        next.delete(userId);
                    }
                    return next;
                });
                setIsBulkDeleting(false);
            }
        }
    }

    function loadFriendUserDetails() {
        // 只有解析不出归属账号才拦（聚合态跨账号）；聚焦副号不再是理由 ——
        // startFriendProfileLoad 自己会带上 actingUserId（后端早已支持非活跃账号）。
        if (!listOwnerUserId) {
            toast.add({
                type: 'warning',
                title: t('accounts.aggregate.actions_locked')
            });
            return;
        }
        if (isLoadingUserDetails) {
            openFriendProfileLoadDialog();
            return;
        }
        startFriendProfileLoad().catch((error: unknown) => {
            console.warn(
                '[FriendListPage] Failed to start friend profile loading',
                error
            );
            toast.add({
                type: 'error',
                title: t('view.friend_list.error.failed_to_load_friend_details')
            });
        });
    }

    async function loadMutualFriends() {
        if (
            !listOwnerUserId ||
            isMutualFetching ||
            useRoomMutualScanStore.getState().running
        ) {
            return;
        }
        // 任何账号的共同好友抓取都在跑时不再起新的（后端单通道）。
        const mutualGraphState = useRuntimeStore.getState().mutualGraph;
        if (
            mutualGraphState.status === 'running' ||
            mutualGraphState.status === 'cancelling'
        ) {
            return;
        }
        // 「已关闭共同好友显示」是活跃会话账号的快照：只有归属就是活跃账号时
        // 才拦，聚焦副号时不能拿另一个账号的开关挡住它。
        if (
            currentUserSnapshot?.hasSharedConnectionsOptOut &&
            listOwnerUserId === normalizeId(currentUserId)
        ) {
            toast.add({
                type: 'warning',
                title: t(
                    'view.friend_list.label.shared_connections_are_opted_out_for_the_current_account'
                )
            });
            return;
        }
        const friendSnapshot = rosterRows.filter((friend) =>
            normalizeId(friend?.id)
        );
        if (!friendSnapshot.length) {
            toast.add({
                type: 'info',
                title: t(
                    'view.friend_list.empty.no_friends_are_available_for_mutual_friends_loading'
                )
            });
            return;
        }
        setMutualProgress({
            current: 0,
            total: friendSnapshot.length
        });
        try {
            await startMutualGraphFetch({
                // 图谱归属账号 = 列表归属账号（聚焦副号时就是副号，不是活跃账号）。
                ownerUserId: listOwnerUserId,
                endpoint:
                    listOwnerUserId === normalizeId(currentUserId)
                        ? currentEndpoint
                        : '',
                friendIds: friendSnapshot.map((friend) =>
                    normalizeId(friend?.id)
                )
            });
            toast.add({
                type: 'info',
                title: t('view.charts.mutual_friend.prompt.message')
            });
        } catch (error) {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t(
                              'view.charts.toast.failed_to_fetch_mutual_friends_graph'
                          )
            });
        }
    }

    const openFriendDetails = useCallback((friend: FriendListRow) => {
        openUserDialog({
            userId: normalizeId(friend?.id),
            title:
                normalizeId(friend?.displayName) ||
                normalizeId(friend?.username) ||
                undefined
        });
    }, []);

    return {
        confirmDeleteFriend,
        isMutualFetching,
        isLoadingUserDetails,
        bulkUnfriendSelected,
        loadFriendUserDetails,
        loadMutualFriends,
        openFriendDetails,
        resetFriendListTableLayout: resetTableLayout,
        toggleSelectedFriend
    };
}
