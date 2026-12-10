import { useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { useStableCommands } from '@/lib/useStableCommands';
import friendLogHistoryRepository from '@/repositories/friendLogHistoryRepository';
import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    getFriendLogRowKey,
    normalizeUserId,
    type FriendLogRow
} from './friendLogRows';

type DeleteFriendLogRowOptions = {
    skipConfirm?: boolean;
};

export function useFriendLogRowActions({
    activeUserId = '',
    currentUserId,
    loadStatus,
    rowsOwnerUserId,
    rowsOwnerUserIdRef,
    setDetail,
    removeRow
}: {
    /** 活跃会话账号；聚焦态下 owner 是另一个账号，删除目标显式传 owner。 */
    activeUserId?: string;
    currentUserId: string;
    loadStatus: string;
    rowsOwnerUserId: string;
    rowsOwnerUserIdRef: MutableRefObject<string>;
    setDetail(value: string): void;
    removeRow(row: FriendLogRow): void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [deletingRowKey, setDeletingRowKey] = useState('');
    // 聚焦态：owner 显式指向聚焦账号，活跃会话是谁不影响删除目标；
    // 非聚焦态（单账号 / 旧路径）：仍要求活跃会话没换人（零回归）。
    const ownerIsActive =
        normalizeUserId(currentUserId) === normalizeUserId(activeUserId);

    async function handleDeleteRow(
        row: FriendLogRow,
        { skipConfirm = false }: DeleteFriendLogRowOptions = {}
    ) {
        const ownerUserId = normalizeUserId(currentUserId);
        if (
            !ownerUserId ||
            !row ||
            rowsOwnerUserId !== ownerUserId ||
            loadStatus === 'running'
        ) {
            return;
        }
        // 聚合态只读：删除的是某个账号的好友日志（UI 已禁用按钮）。
        if (blockAccountBoundAction()) {
            return;
        }
        const rowKey = getFriendLogRowKey(row, ownerUserId);

        const result = skipConfirm
            ? { ok: true }
            : await confirm({
                  title: t('common.actions.confirm'),
                  description: t('confirm.delete_log'),
                  confirmText: t('common.actions.delete'),
                  cancelText: t('common.actions.cancel'),
                  destructive: true
              });

        if (!result.ok) {
            return;
        }

        if (
            (ownerIsActive &&
                normalizeUserId(
                    useRuntimeStore.getState().auth.currentUserId
                ) !== ownerUserId) ||
            rowsOwnerUserIdRef.current !== ownerUserId
        ) {
            setDetail(
                'Friend history owner changed before delete; refresh and try again.'
            );
            return;
        }

        setDeletingRowKey(rowKey);
        try {
            const affectedRows = Number(
                await friendLogHistoryRepository.deleteFriendLogHistory(
                    ownerUserId,
                    row
                )
            );
            if (
                (ownerIsActive &&
                    normalizeUserId(
                        useRuntimeStore.getState().auth.currentUserId
                    ) !== ownerUserId) ||
                rowsOwnerUserIdRef.current !== ownerUserId
            ) {
                return;
            }
            if (!Number.isFinite(affectedRows) || affectedRows <= 0) {
                setDetail(
                    'No matching friend history row was deleted; refresh and try again.'
                );
                return;
            }
            removeRow(row);
            setDetail('Deleted one friend history row.');
        } catch (error) {
            setDetail(
                error instanceof Error
                    ? error.message
                    : 'Failed to delete the friend history row.'
            );
        } finally {
            setDeletingRowKey('');
        }
    }

    const stableCommands = useStableCommands({ handleDeleteRow });

    return {
        deletingRowKey,
        handleDeleteRow: stableCommands.handleDeleteRow
    };
}
