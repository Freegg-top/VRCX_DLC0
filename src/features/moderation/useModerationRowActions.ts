import type { Dispatch, SetStateAction } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { openUserDialog } from '@/services/dialogService';
import { updateModerationSync } from '@/services/moderationSyncService';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { readModerationViewUserId } from './moderationAccountScope';
import { getModerationRowKey } from './moderationPageState';
import type {
    DeleteModerationOptions,
    ModerationRow,
    ModerationUserTarget
} from './moderationPageTypes';

type ModerationRowActionsOptions = {
    setDetail: Dispatch<SetStateAction<string>>;
    setRows: Dispatch<SetStateAction<ModerationRow[]>>;
    /** 刷新远端快照 + 按范围重读本地列表（删除行之后复用）。 */
    reloadRows: () => Promise<ModerationRow[]>;
};

export function useModerationRowActions({
    setDetail,
    setRows,
    reloadRows
}: ModerationRowActionsOptions) {
    const { t } = useTranslation();
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const confirm = useModalStore((state) => state.confirm);
    const [deletingModerationKey, setDeletingModerationKey] = useState('');

    const handleDeleteModeration = async (
        row: ModerationRow,
        { skipConfirm = false }: DeleteModerationOptions = {}
    ) => {
        // 行归属账号：聚焦 = 聚焦账号、单账号 = 会话账号；
        // 聚合态的合并行没有归属（空串）且写操作锁定 —— 绝不回落活跃账号。
        const ownerUserId = row.sourceUserId;
        if (!ownerUserId || blockAccountBoundAction()) {
            return;
        }
        if (readModerationViewUserId() !== ownerUserId) {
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
            readModerationViewUserId() !== ownerUserId ||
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
                enabled: false,
                // 聚焦非活跃账号 → 以该账号身份解除；缺省不带字段（零回归）。
                ...actingUserIdFields(resolveActingUserId())
            });
            if (
                readModerationViewUserId() !== ownerUserId ||
                useRuntimeStore.getState().auth.currentUserEndpoint !==
                    currentEndpoint
            ) {
                return;
            }
            setRows(await reloadRows());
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
