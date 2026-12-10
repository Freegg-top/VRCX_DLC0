import type { Dispatch, SetStateAction } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import { openUserDialog } from '@/services/dialogService';
import {
    refreshModerationSync,
    updateModerationSync
} from '@/services/moderationSyncService';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { getModerationRowKey } from './moderationPageState';
import type {
    DeleteModerationOptions,
    ModerationRow,
    ModerationUserTarget
} from './moderationPageTypes';

type ModerationRowActionsOptions = {
    setDetail: Dispatch<SetStateAction<string>>;
    setRows: Dispatch<SetStateAction<ModerationRow[]>>;
};

export function useModerationRowActions({
    setDetail,
    setRows
}: ModerationRowActionsOptions) {
    const { t } = useTranslation();
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const confirm = useModalStore((state) => state.confirm);
    const [deletingModerationKey, setDeletingModerationKey] = useState('');

    const handleDeleteModeration = async (
        row: ModerationRow,
        { skipConfirm = false }: DeleteModerationOptions = {}
    ) => {
        const ownerUserId = currentUserId;
        // 聚合态只读：服务层兜底，UI 已禁用删除按钮。
        if (
            !ownerUserId ||
            row.sourceUserId !== ownerUserId ||
            blockAccountBoundAction()
        ) {
            return;
        }
        const result = skipConfirm
            ? {
                  ok: true
              }
            : await confirm({
                  title: t('common.actions.confirm'),
                  description: `Continue? Moderation ${row.type || ''}`.trim(),
                  destructive: true,
                  confirmText: t('common.actions.delete'),
                  cancelText: t('common.actions.cancel')
              });
        if (
            !result.ok ||
            useRuntimeStore.getState().auth.currentUserId !== ownerUserId ||
            useRuntimeStore.getState().auth.currentUserEndpoint !==
                currentEndpoint
        ) {
            return;
        }
        const { targetUserId, type } = row;
        if (!targetUserId || !type) {
            return;
        }
        const rowKey = getModerationRowKey(row);
        setDeletingModerationKey(rowKey);
        try {
            await updateModerationSync({
                targetUserId,
                targetDisplayName: row.targetDisplayName || targetUserId,
                type,
                enabled: false
            });
            if (
                useRuntimeStore.getState().auth.currentUserId !== ownerUserId ||
                useRuntimeStore.getState().auth.currentUserEndpoint !==
                    currentEndpoint
            ) {
                return;
            }
            const response = await refreshModerationSync({
                userId: ownerUserId,
                endpoint: currentEndpoint
            });
            setRows(response.rows);
            setDetail(
                t('view.moderation.dynamic.deleted_value_for_value', {
                    value: row.type || 'moderation',
                    value2: row.targetDisplayName || row.targetUserId
                })
            );
        } catch (error) {
            setDetail(
                error instanceof Error
                    ? error.message
                    : 'Failed to delete moderation.'
            );
        } finally {
            setDeletingModerationKey((currentKey) =>
                currentKey === rowKey ? '' : currentKey
            );
        }
    };

    function openModerationUser({ userId, title }: ModerationUserTarget) {
        if (!userId) {
            return;
        }
        openUserDialog({
            userId,
            title
        });
    }

    return {
        deletingModerationKey,
        handleDeleteModeration,
        openModerationUser
    };
}
