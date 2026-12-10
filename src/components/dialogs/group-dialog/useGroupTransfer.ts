import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';

import { cancelGroupTransfer } from './groupTransferService';

/**
 * 群组对话框里的转让入口状态。
 *
 * - `transferOpen` / `setTransferOpen`：转让对话框（搜索 → 检查 → 二次确认 → 发起）。
 * - `cancelTransfer`：取消进行中的转让（旧版群组对话框菜单项，二次确认后发命令）。
 *
 * 聚合态只读：入口在 UI 上已禁用，这里再拦一道，避免弹窗在聚焦切换前打开后漏网。
 */
export function useGroupTransfer({
    groupId,
    onChanged
}: {
    groupId: string;
    /** 转让 / 取消成功后刷新群组快照。 */
    onChanged: () => void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const { locked: accountActionsLocked } = useAccountBoundActionLock();
    const [transferOpen, setTransferOpen] = useState(false);
    const [cancelling, setCancelling] = useState(false);

    async function cancelTransfer() {
        if (!groupId || cancelling || accountActionsLocked) {
            return;
        }
        const actingUserId = resolveActingUserId();
        const result = await confirm({
            title: t('confirm.title'),
            description: t('confirm.cancel_group_transfer'),
            confirmText: t('dialog.group.actions.cancel_transfer'),
            cancelText: t('common.actions.cancel'),
            destructive: true
        });
        if (!result.ok) {
            return;
        }

        setCancelling(true);
        try {
            await cancelGroupTransfer({ groupId });
            toast.add({
                type: 'success',
                title: t('message.group.transfer_cancelled')
            });
            onChanged();
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('dialog.group.transfer.cancel_failed'),
                    actingUserId
                )
            });
        } finally {
            setCancelling(false);
        }
    }

    return {
        cancelTransfer,
        cancelling,
        setTransferOpen,
        transferOpen
    };
}
