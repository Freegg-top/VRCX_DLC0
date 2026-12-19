// 聊天界面里操作失败时的提示。
//
// 控制器把最近一次失败的原因写进 store 的 `error`，全局的 `useChannelErrorToast`
// （挂在 `ChannelHost` 上）会把它翻译成一句话弹出来。所以这里**不重复弹**：
// 只有控制器没有记录原因（动作自己抛了异常、store 里是空的）时才兜底弹一句。

import { channelErrorTextKey } from '@/features/party/channel/channelSelectors';
import type {
    ChannelErrorCode,
    ChannelResult
} from '@/features/party/channel/channelStore';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { toast } from '@/services/toastService';

type Translate = (key: string) => string;

function toastIfUnhandled(t: Translate, fallback: ChannelErrorCode): void {
    if (useChannelStore.getState().error !== null) {
        // 已经记录在 store 里，由全局提示负责
        return;
    }
    toast.add({ type: 'error', title: t(channelErrorTextKey(fallback)) });
}

/** 操作抛异常时用。 */
export function toastChannelError(t: Translate): void {
    toastIfUnhandled(t, 'unknown');
}

/** 控制器返回 `ChannelResult` 时用；成功返回 true。 */
export function toastChannelResult(
    t: Translate,
    result: ChannelResult
): boolean {
    if (result.ok) {
        return true;
    }
    toastIfUnhandled(t, result.code);
    return false;
}
