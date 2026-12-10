// DLCX 数据上报协调器: 只做接线。
// - 初始化 dlcxIngest 服务 (设置 / 登录态订阅在服务内部)
// - 把 runtimeStore 的「当前实例 location 变化」翻译成 notifyIngestLocation
//   (等价于旧版游戏日志协调器在 entry 落库后调用 notifyIngestGameLog)
//
// 房内名单变化不需要额外通知: 下一次 60s 轮询自然发现快照差异。

import {
    initDLCXIngest,
    notifyIngestLocation,
    resetDLCXIngestForTests
} from '@/services/dlcxIngest';
import { useRuntimeStore } from '@/state/runtimeStore';

let initialized = false;
let unsubscribe: (() => void) | null = null;

/**
 * 初始化协调器 (AppBootstrap 调用一次, 幂等)。
 * 开关默认关闭, 因此初始化本身不会产生任何网络请求。
 */
export function initDLCXIngestCoordinator(): void {
    if (initialized) {
        return;
    }
    initialized = true;

    initDLCXIngest();

    unsubscribe = useRuntimeStore.subscribe((state, previous) => {
        const location = String(state.gameState?.currentLocation || '').trim();
        const previousLocation = String(
            previous.gameState?.currentLocation || ''
        ).trim();
        if (location === previousLocation) {
            return;
        }
        notifyIngestLocation(location);
    });
}

/** 重置模块级单例状态 (仅测试用)。 */
export function resetDLCXIngestCoordinatorForTests(): void {
    unsubscribe?.();
    unsubscribe = null;
    resetDLCXIngestForTests();
    initialized = false;
}
