import { useEffect, useSyncExternalStore } from 'react';

import {
    getAccountPresenceSnapshot,
    startAccountPresenceWatch,
    subscribeAccountPresences,
    type AccountPresenceMap
} from '@/services/accountPresenceService';

/**
 * 各账号实时在场（B 线契约 `appAccountPresenceList`）。
 *
 * presence 是后端内存快照、没有前端事件，因此这里订阅服务层的
 * 「引用计数单例 + 30 秒轮询」：首个挂载的消费者启动定时器并立即拉一次，
 * 后续消费者复用同一份快照；全部卸载后停表。
 *
 * 组件侧只消费这份 userId → presence 映射，不关心数据怎么来。
 * 映射值是服务层的 `AccountPresenceRecord`（在场字段 + 该账号的档案装扮字段），
 * 聚焦态自卡据此渲染该账号自己的头像框 / 铭牌。
 */
export function useAccountPresences(): AccountPresenceMap {
    useEffect(() => startAccountPresenceWatch(), []);

    return useSyncExternalStore(
        subscribeAccountPresences,
        getAccountPresenceSnapshot,
        getAccountPresenceSnapshot
    );
}
