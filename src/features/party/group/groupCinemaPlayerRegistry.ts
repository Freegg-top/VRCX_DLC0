// 群组频道放映厅播放器的注册表（按群 id 分开存）。
//
// 临时频道的登记表（`../channel/cinemaPlayerRegistry.ts`）是全局唯一的一份，群组频道
// **不能**共用：同一个人同一时间只参加其中一个活动，两份登记表混在一起会让一个活动的
// 同步引擎去驱动另一个活动的播放器。所以这里按 `groupId` 各存一份，
// 「一起看」的群组引擎只认 `getGroupCinemaPlayer(groupId)`。
//
// 群组频道的放映厅页面在挂载播放器时调用 `registerGroupCinemaPlayer(groupId, handle)`，
// 卸载时传 `null`。播放器没注册时引擎自己记住远端状态，注册后由
// `subscribeGroupCinemaPlayer` 通知引擎补上。

import type { CinemaPlayerHandle } from '../channel/channelProtocol';

const players = new Map<string, CinemaPlayerHandle>();
const listeners = new Map<string, Set<() => void>>();

function normalizeGroupId(groupId: unknown): string {
    return String(groupId ?? '').trim();
}

function notify(groupId: string): void {
    const group = listeners.get(groupId);
    if (!group) {
        return;
    }
    for (const listener of Array.from(group)) {
        try {
            listener();
        } catch (error: unknown) {
            console.error(
                '[group-channel] cinema player listener failed:',
                error
            );
        }
    }
}

/** 注册（或用 `null` 注销）某个群组频道的放映厅播放器。 */
export function registerGroupCinemaPlayer(
    groupId: string,
    handle: CinemaPlayerHandle | null
): void {
    const id = normalizeGroupId(groupId);
    if (!id) {
        return;
    }
    const current = players.get(id) ?? null;
    if (current === handle) {
        return;
    }
    if (handle) {
        players.set(id, handle);
    } else {
        players.delete(id);
    }
    notify(id);
}

/** 某个群组频道当前注册的播放器；放映厅页面没打开时为 null。 */
export function getGroupCinemaPlayer(
    groupId: string
): CinemaPlayerHandle | null {
    const id = normalizeGroupId(groupId);
    if (!id) {
        return null;
    }
    return players.get(id) ?? null;
}

/** 某个群组频道的播放器注册 / 注销时回调。返回注销函数。 */
export function subscribeGroupCinemaPlayer(
    groupId: string,
    listener: () => void
): () => void {
    const id = normalizeGroupId(groupId);
    if (!id) {
        return () => undefined;
    }
    let group = listeners.get(id);
    if (!group) {
        group = new Set();
        listeners.set(id, group);
    }
    const target = group;
    target.add(listener);
    return () => {
        target.delete(listener);
        if (target.size === 0) {
            listeners.delete(id);
        }
    };
}

/** 清空所有群组频道的播放器（账号切换 / 应用卸载 / 仅测试用）。 */
export function clearGroupCinemaPlayers(): void {
    const ids = Array.from(players.keys());
    players.clear();
    for (const id of ids) {
        notify(id);
    }
}
