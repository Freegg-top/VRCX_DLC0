import { useEffect, useSyncExternalStore } from 'react';

import type { AccountPresence } from '@/platform/tauri/bindings';
import {
    getAccountPresenceSnapshot,
    startAccountPresenceWatch,
    subscribeAccountPresences
} from '@/services/accountPresenceService';

/**
 * 各账号实时在场（B 线契约 `appAccountPresenceList`）。
 *
 * presence 是后端内存快照、没有前端事件，因此这里订阅服务层的
 * 「引用计数单例 + 30 秒轮询」：首个挂载的消费者启动定时器并立即拉一次，
 * 后续消费者复用同一份快照；全部卸载后停表。
 *
 * 组件侧只消费这份 userId → presence 映射，不关心数据怎么来。
 */
export function useAccountPresences(): Record<string, AccountPresence> {
    useEffect(() => startAccountPresenceWatch(), []);

    return useSyncExternalStore(
        subscribeAccountPresences,
        getAccountPresenceSnapshot,
        getAccountPresenceSnapshot
    );
}
