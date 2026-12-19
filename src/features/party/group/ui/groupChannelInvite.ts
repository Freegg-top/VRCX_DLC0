// 「邀请好友进群」：和群组对话框里的入口走同一套流程 —— 弹输入框填 VRChat 用户 ID，
// 再调现有的群组邀请接口（`groupProfileRepository.sendGroupInvite`）。
//
// 群组频道页的左栏设置区与右栏成员面板底部共用这一个入口。

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import groupProfileRepository from '@/repositories/groupProfileRepository';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';

export function useGroupChannelInvite(groupId: string): () => void {
    const { t } = useTranslation();
    const prompt = useModalStore((state) => state.prompt);

    return useCallback(() => {
        void (async () => {
            const result = await prompt({
                title: t('dialog.group.modal.invite_to_group'),
                description: t(
                    'dialog.group.modal.enter_the_vrchat_user_id_to_invite'
                ),
                inputValue: '',
                confirmText: t('dialog.invite_to_group.invite'),
                cancelText: t('common.actions.cancel')
            });
            if (!result.ok) {
                return;
            }
            const userId = (result.value ?? '').trim();
            if (!userId) {
                return;
            }
            try {
                await groupProfileRepository.sendGroupInvite({
                    groupId,
                    userId
                });
                toast.add({
                    type: 'success',
                    title: t('dialog.group.success.group_invite_sent')
                });
            } catch (error) {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t(
                                  'dialog.group.toast.failed_to_send_group_invite'
                              )
                });
            }
        })();
    }, [groupId, prompt, t]);
}
