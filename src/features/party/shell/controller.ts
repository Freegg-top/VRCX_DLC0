// 界面发起频道操作的唯一出口。
//
// 控制器（`channel/channelController.ts`）属于会话层，由另一位同事并行实现；
// 界面只在用户真正发起操作时才加载它，模块图里不静态依赖它 —— 标题栏、网易云
// 这些常驻界面（以及它们的现有单测）不会因为会话层还没就绪而受影响。
//
// 读取状态一律走 `useChannelStore`（见 `channelStore.ts` 的说明），这里只负责「做」。

import type { ChannelControllerApi } from '@/features/party/channel/channelControllerApi';
import { useChannelStore } from '@/features/party/channel/channelStore';

/**
 * 发起一次频道操作。控制器没加载起来、或动作自己抛了异常时返回 `null`：
 * 失败原因由控制器写进 `store.error`（界面统一弹提示），实在没有就兜底一个 `unknown`。
 */
export async function runChannelAction<T>(
    action: (controller: ChannelControllerApi) => Promise<T> | T
): Promise<T | null> {
    try {
        const { channelController } =
            await import('@/features/party/channel/channelController');
        return await action(channelController);
    } catch (error: unknown) {
        console.error('[channel] action failed:', error);
        const store = useChannelStore.getState();
        if (store.error === null) {
            store.setError('unknown');
        }
        return null;
    }
}
