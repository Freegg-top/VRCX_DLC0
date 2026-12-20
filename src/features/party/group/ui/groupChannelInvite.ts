// 「按用户 ID 邀请进频道」：弹输入框填 VRChat 用户 ID，然后发「进入频道」的邀请
// （约定 §9 的 `inviteToChannel`）—— 和「邀请好友」浮层里的列表是同一套行为。
//
// 邀请绑定发起时的操作账号：输入框打开期间如果切了账号（聚焦 / 活跃账号变了），
// 确认时不再发请求 —— 不能拿新账号的身份去发旧频道的邀请。
//
// 群组频道页的左栏设置区与右栏成员面板底部共用这一个入口（给不是好友的人用）。

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { resolveActingUserId } from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { runGroupChannelAction } from './core';
import {
    groupChannelErrorCodeOf,
    groupChannelInviteErrorKey
} from './groupChannelUiUtils';

/** 这一刻的操作账号：聚焦副号时是副号，否则是当前账号。 */
function currentActingUserId(): string {
    return (
        resolveActingUserId() ??
        String(useRuntimeStore.getState().auth.currentUserId ?? '').trim()
    );
}

export function useGroupChannelInvite(groupId: string): () => void {
    const { t } = useTranslation();
    const prompt = useModalStore((state) => state.prompt);

    return useCallback(() => {
        void (async () => {
            // 发起时绑定的操作账号（输入框开着的时候可能切账号）。
            const actingUserId = currentActingUserId();
            const result = await prompt({
                title: t('view.channel_group.invite_by_user_id_title'),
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
            if (currentActingUserId() !== actingUserId) {
                // 期间切了账号：邀请作废，提示后结束。
                toast.add({
                    type: 'info',
                    title: t('view.channel_group.invite_account_changed')
                });
                return;
            }
            // 只发「进入频道」的邀请：成功提示「已邀请进频道」，失败给原因。
            const outcome = await runGroupChannelAction((controller) =>
                controller.inviteToChannel(groupId, userId)
            );
            if (outcome?.ok) {
                toast.add({
                    type: 'success',
                    title: t('view.channel_group.invite_channel_invited')
                });
                return;
            }
            toast.add({
                type: 'error',
                title: t(
                    groupChannelInviteErrorKey(
                        groupChannelErrorCodeOf(outcome?.error ?? null)
                    )
                )
            });
        })();
    }, [groupId, prompt, t]);
}
