import { toast } from '@/services/toastService';

import i18n from './i18nService';
import { markAllVrcNotificationsSeen } from './vrcNotificationService';

/**
 * 这次「全部已读」的结果：全成功 / 部分行没标上 / 整体失败。
 *
 * toast 行为保持不变（全成功不弹、部分失败弹 warning、整体失败弹 error），
 * 返回值只是给调用方一个「能不能报成功」的依据。
 */
export type MarkAllNotificationsSeenOutcome = 'success' | 'partial' | 'error';

export async function markAllNotificationsSeenWithFeedback(
    errorTitle: string
): Promise<MarkAllNotificationsSeenOutcome> {
    try {
        const { failedCount } = await markAllVrcNotificationsSeen();
        if (failedCount > 0) {
            toast.add({
                type: 'warning',
                title: i18n.t(
                    'host.vrc_notification_center.toast.mark_all_seen_partially_failed'
                )
            });
            return 'partial';
        }
        return 'success';
    } catch (error) {
        toast.add({
            type: 'error',
            title: error instanceof Error ? error.message : errorTitle
        });
        return 'error';
    }
}
