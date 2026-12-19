// 操作失败的统一提示：把 `store.error` 翻译成一句话弹出来，弹完清空。
//
// 挂在全局宿主 `ChannelHost` 上：任何入口（顶栏胶囊、频道页、网易云页头、聊天室）
// 发起的操作失败，都只在这里弹一次——控制器和聊天界面自己不再弹。
// 「操作太频繁」「内容过大」这两种原因会连续出现，按原因各自节流。

import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { channelErrorTextKey } from '@/features/party/channel/channelSelectors';
import type { ChannelErrorCode } from '@/features/party/channel/channelStore';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { toast } from '@/services/toastService';

/** 同一种原因两次提示之间的最小间隔（毫秒）。 */
const ERROR_TOAST_MIN_INTERVAL_MS: Partial<Record<ChannelErrorCode, number>> = {
    rate_limited: 10_000,
    too_large: 5000
};

export function useChannelErrorToast(): void {
    const { t } = useTranslation();
    const error = useChannelStore((state) => state.error);
    const lastToastAtRef = useRef<Partial<Record<ChannelErrorCode, number>>>(
        {}
    );

    useEffect(() => {
        if (!error) {
            return;
        }
        // 不管弹不弹都清掉，否则下一次同样的失败不会触发提示
        useChannelStore.getState().setError(null);
        const minInterval = ERROR_TOAST_MIN_INTERVAL_MS[error];
        const now = Date.now();
        const lastAt = lastToastAtRef.current[error];
        if (minInterval !== undefined && lastAt !== undefined) {
            if (now - lastAt < minInterval) {
                return;
            }
        }
        lastToastAtRef.current[error] = now;
        toast.add({ type: 'error', title: t(channelErrorTextKey(error)) });
    }, [error, t]);
}
