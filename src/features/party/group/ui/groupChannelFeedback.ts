// 群组频道界面的失败提示：把控制器抛出来的错误码翻译成一句话弹出去。

import { toast } from '@/services/toastService';

import {
    groupChannelErrorCodeOf,
    groupChannelErrorKey
} from './groupChannelUiUtils';

/** 动作失败时弹一条提示；`error` 里认得出错误码就按错误码说，认不出就说「出错了」。 */
export function toastGroupChannelError(
    t: (key: string) => string,
    error?: unknown
): void {
    toast.add({
        type: 'error',
        title: t(groupChannelErrorKey(groupChannelErrorCodeOf(error)))
    });
}
