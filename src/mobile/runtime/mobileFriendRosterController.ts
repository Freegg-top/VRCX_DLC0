import { rosterSnapshotInput } from '@/services/friendBootstrapModel';
import { flushRealtimeRosterUpdates } from '@/services/realtimeRosterUpdateQueue';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { commands } from '../bindings';

/**
 * 移动端好友名册刷新。
 *
 * 接受好友请求后，新好友不一定马上出现在名册里：
 * 后端正常路径会把好友写进实时名册并推 `realtimeFriendProjection`（手机端已订阅，
 * 会自动补行）；但「通道未连接 / 没有基线 / 写入被忽略」时会走兜底路径，
 * 只把好友写进本地 `{prefix}_friend_log_current` 表、不发任何事件 ——
 * 这时只有重新取一次名册基线才能看到新好友。
 *
 * 刷新口径照抄桌面 `friendRosterBootstrapService.runFriendBootstrap`：
 * `app__social_friend_roster_baseline_get` → 丢弃 `stale` → 先冲刷实时队列
 * 再 `setRosterSnapshot`。与桌面唯一的有意差异：不把列表切到 loading
 * （手机上整页闪一下加载态比多等一会儿更糟），当前名册保持可看。
 *
 * 不做轮询：只在「调用方显式要求」或「本地好友日志里有内存名册没有的人」时各刷一次。
 */

/** 刷过一次之后至少隔这么久才允许再探测（防止落库残留反复触发整表重拉）。 */
const REFRESH_COOLDOWN_MS = 2 * 60 * 1000;

let inFlight: Promise<void> | null = null;
let lastRefreshAt = 0;

function authScope() {
    const auth = useRuntimeStore.getState().auth;
    return {
        userId: String(auth.currentUserId ?? '').trim(),
        endpoint: String(auth.currentUserEndpoint ?? ''),
        websocket: String(auth.currentUserWebsocket ?? ''),
        snapshot: auth.currentUserSnapshot
    };
}

function isSessionReady(): boolean {
    const session = useSessionStore.getState();
    return session.isLoggedIn && session.sessionPhase === 'ready';
}

/**
 * 立刻取一次名册基线并覆盖内存名册（单次，不轮询）。
 *
 * 幂等：并发调用共享同一个 Promise；会话在请求期间切走时丢弃结果；
 * 命令失败 / 返回 `stale` 时保留当前名册，不把好友列表打成错误态。
 */
export function refreshMobileFriendRoster(): Promise<void> {
    if (inFlight) {
        return inFlight;
    }
    const scope = authScope();
    if (!scope.userId || !isSessionReady()) {
        return Promise.resolve();
    }
    lastRefreshAt = Date.now();

    const task = (async () => {
        try {
            const result = await commands.appSocialFriendRosterBaselineGet({
                userId: scope.userId,
                endpoint: scope.endpoint,
                websocket: scope.websocket,
                currentUserSnapshot: scope.snapshot ?? undefined,
                isFirstLoad: false
            });
            const latest = authScope();
            if (
                latest.userId !== scope.userId ||
                latest.endpoint !== scope.endpoint
            ) {
                // 账号 / 接口在请求期间切走了：这份基线已经不属于当前会话。
                return;
            }
            if (result.stale || !result.snapshot) {
                return;
            }
            flushRealtimeRosterUpdates();
            useFriendRosterStore
                .getState()
                .setRosterSnapshot(
                    rosterSnapshotInput(
                        scope.userId,
                        result.snapshot,
                        result.detail
                    )
                );
            useSessionStore.getState().setFriendsLoaded(true);
        } catch (error) {
            console.debug(
                '[mobile-friends] roster baseline refresh failed:',
                error
            );
        }
    })();

    inFlight = task;
    void task.finally(() => {
        if (inFlight === task) {
            inFlight = null;
        }
    });
    return task;
}

/**
 * 名册落后探测（本地读，不发网络请求）。
 *
 * 读当前账号的 `{prefix}_friend_log_current`（`app__friend_log_current_list`），
 * 找出「落库有、内存名册没有」的 userId：有就说明有人只落了库
 * （典型场景：刚接受的好友请求走了兜底路径），刷一次基线对齐。
 *
 * 只做探测、不直接把落库行塞进名册：落库快照可能滞后（已解除的好友），
 * 真正的口径以远端基线为准。
 */
export async function syncMobileFriendRosterIfStale(): Promise<void> {
    if (inFlight || Date.now() - lastRefreshAt < REFRESH_COOLDOWN_MS) {
        return;
    }
    const scope = authScope();
    if (!scope.userId || !isSessionReady()) {
        return;
    }
    const roster = useFriendRosterStore.getState();
    if (roster.loadStatus === 'running') {
        return;
    }

    try {
        const rows = await commands.appFriendLogCurrentList(scope.userId);
        const known = roster.friendsById;
        const missing = (rows ?? []).some((row) => {
            const userId = String(row?.userId ?? '').trim();
            return Boolean(userId) && userId !== scope.userId && !known[userId];
        });
        if (missing) {
            await refreshMobileFriendRoster();
        }
    } catch (error) {
        console.debug('[mobile-friends] roster staleness check failed:', error);
    }
}
