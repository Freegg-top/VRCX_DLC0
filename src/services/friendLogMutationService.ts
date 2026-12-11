import { syncShellNotificationDot } from '@/services/shellNotificationDotService';
import {
    normalizeFriendLogOwnerUserId,
    useFriendLogStore
} from '@/state/friendLogStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

function activeUserId(): string {
    return normalizeFriendLogOwnerUserId(
        useRuntimeStore.getState().auth.currentUserId
    );
}

/**
 * 好友日志变更信号（**带归属账号**）。
 *
 * - `ownerUserId` = 这次变化写进了哪个账号的好友日志：实时主通道 / 副账号通道 /
 *   其它调用方都要显式传；解析不出归属时退回活跃会话账号（旧调用点零改动）。
 * - 待读按账号记在 friendLogStore，红点按「当前视图范围」求值，
 *   所以聚焦 B 时 A 的变化不会点亮、聚合态下 A/B 任一变化都会点亮。
 * - `revision` 始终 +1：已打开页面时的就地刷新机制不变。
 */
export function signalFriendLogChanged(ownerUserId?: string | null) {
    useFriendLogStore.getState().bumpRevision();
    if (!usePreferencesStore.getState().friendLogNotificationDot) {
        return;
    }
    const owner = normalizeFriendLogOwnerUserId(ownerUserId) || activeUserId();
    if (!owner) {
        return;
    }
    useFriendLogStore.getState().markOwnerPending(owner);
    syncShellNotificationDot();
}
