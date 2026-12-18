import { useEffect, useMemo, useRef, useState } from 'react';

import {
    commands,
    type RoomMutualCountsEntry
} from '@/platform/tauri/bindings';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { PlayerListRow } from './playerListTypes';

/**
 * 房内玩家共同好友/共同群组角标数据。
 *
 * 迁移自 VRCX_DLC fork 的 mutualCoordinator 语义（限速/TTL/失败不缓存由 Rust 侧承载）：
 * - 目标筛选：只跳过自己，好友照查照显示（老版 mutualCoordinator 只跳过当前用户）；去重后上限 128 人
 * - 逐个玩家查询：每个未解析的玩家单独一次 appRoomMutualCountsGet({ userIds: [id] })，
 *   谁的结果先回来先显示谁；同一玩家同一时刻最多一个在途请求，全局最多 6 个在途
 *   （换房后最多只有 6 个旧请求要排完，新房间的玩家按目标顺序优先补位）。
 *   后端有模块级共享限速器（5 req/s）与 15 分钟缓存，已缓存的玩家会立刻返回
 * - 请求超时：60 秒内没返回按瞬态失败处理并进入退避补试，
 *   避免某个卡住的请求让该玩家永远不再被查询
 * - 结果永不作废：结果按 userId 合并进结果表，房间成员再怎么变都不丢；
 *   只有当前账号变化才清空（换账号后旧账号的共同好友数不能残留）
 * - 瞬态失败（invoke 报错、超时或 friends 为 null）不写数值，保留上一轮角标，
 *   并按 30s → 60s → 120s → 之后每 5 分钟退避补试，直到取到为止；
 *   optedOut（对方关闭共同好友显示）视为已解析，永不补试
 * - 15 分钟 TTL：结果过期后由成员变化或每 60 秒的低频巡检触发重新核对
 * - 开关 showMutualFriendsBadge 关闭、房间为空或没有登录账号时不发请求、不安排补试，恢复后继续
 * - 组件卸载后迟到的结果一律忽略、定时器全部清掉
 */
const ROOM_MUTUAL_BADGES_MAX_IDS = 128;
const MUTUAL_BADGE_TTL_MS = 15 * 60_000;
const MUTUAL_BADGE_RETRY_DELAYS_MS = [30_000, 60_000, 120_000];
const MUTUAL_BADGE_RETRY_STEADY_MS = 300_000;
const MUTUAL_BADGE_SWEEP_INTERVAL_MS = 60_000;
/** 单个请求的总超时：后端按 5 次/秒排队，排队中的请求也可能等十几秒，不能太短 */
const MUTUAL_BADGE_REQUEST_TIMEOUT_MS = 60_000;
/** 全局在途上限：换房后最多只有这么多个旧请求要排完 */
const MUTUAL_BADGE_MAX_CONCURRENT = 6;
/** 历史结果/失败记录上限：频繁换房后淘汰不在当前房间的最旧条目 */
const MUTUAL_BADGE_MAX_HISTORY = 2000;

export type RoomMutualBadge = {
    friends: number;
    groups: number;
    optedOut: boolean;
};

type RoomMutualBadgeRecord = {
    badge: RoomMutualBadge;
    fetchedAt: number;
    /** 写下这条结果的请求令牌：迟到的旧请求不能覆盖更新的请求写下的结果 */
    token: number;
};

type RoomMutualBadgeFailure = {
    attempts: number;
    retryAt: number;
};

type RoomMutualBadgesState = {
    accountId: string | null;
    map: Map<string, RoomMutualBadge>;
};

function isSameBadge(left: RoomMutualBadge, right: RoomMutualBadge) {
    return (
        left.friends === right.friends &&
        left.groups === right.groups &&
        left.optedOut === right.optedOut
    );
}

/**
 * 查询当前房内玩家（不含自己）的共同好友/共同群组计数。
 * 关闭开关（showMutualFriendsBadge=false）、房间为空或没有登录账号时完全不发请求、不返回数据。
 */
export function useRoomMutualBadges(
    location: string,
    rows: readonly PlayerListRow[]
) {
    const showMutualFriendsBadge = usePreferencesStore(
        (state) => state.showMutualFriendsBadge
    );
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const [state, setState] = useState<RoomMutualBadgesState | null>(null);

    // 待查询的房内玩家（去自己、去重），顺序稳定以构成缓存键。
    // 好友也查：老版 mutualCoordinator 只跳过自己，好友同样写入 $mutualCount
    const targetIds = useMemo(() => {
        const seen = new Set<string>();
        const ids: string[] = [];
        for (const row of rows) {
            if (!row.userId || row.isCurrentUser) {
                continue;
            }
            if (seen.has(row.userId)) {
                continue;
            }
            seen.add(row.userId);
            ids.push(row.userId);
        }
        return ids.slice(0, ROOM_MUTUAL_BADGES_MAX_IDS);
    }, [rows]);
    const targetIdsKey = targetIds.join('\n');

    // 结果表（userId → 角标 + 取得时间 + 请求令牌）、在途表（userId → 当前请求令牌）、
    // 失败退避表、补试定时器（按 userId）、请求超时定时器（按令牌）
    const recordsRef = useRef(new Map<string, RoomMutualBadgeRecord>());
    const inFlightRef = useRef(new Map<string, number>());
    const failuresRef = useRef(new Map<string, RoomMutualBadgeFailure>());
    const retryTimersRef = useRef(
        new Map<string, ReturnType<typeof setTimeout>>()
    );
    const requestTimersRef = useRef(
        new Map<number, ReturnType<typeof setTimeout>>()
    );
    const requestSeqRef = useRef(0);
    const targetsRef = useRef<string[]>([]);
    const enabledRef = useRef(false);
    const accountRef = useRef(currentUserId);
    // 卸载/换账号时自增：在途请求回来后据此丢弃迟到结果
    const epochRef = useRef(0);
    const pumpRef = useRef<() => void>(() => {});

    // 生命周期：低频巡检（兜底 TTL 过期重查与退避补试）+ 卸载清理
    useEffect(() => {
        const inFlight = inFlightRef.current;
        const retryTimers = retryTimersRef.current;
        const requestTimers = requestTimersRef.current;
        const sweepTimer = setInterval(() => {
            pumpRef.current();
        }, MUTUAL_BADGE_SWEEP_INTERVAL_MS);
        return () => {
            // 卸载：迟到的结果一律忽略、定时器全部清掉
            epochRef.current += 1;
            inFlight.clear();
            for (const timer of retryTimers.values()) {
                clearTimeout(timer);
            }
            retryTimers.clear();
            for (const timer of requestTimers.values()) {
                clearTimeout(timer);
            }
            requestTimers.clear();
            clearInterval(sweepTimer);
        };
    }, []);

    useEffect(() => {
        const clearRetryTimer = (userId: string) => {
            const timer = retryTimersRef.current.get(userId);
            if (timer) {
                clearTimeout(timer);
                retryTimersRef.current.delete(userId);
            }
        };
        const clearRetryTimers = () => {
            for (const timer of retryTimersRef.current.values()) {
                clearTimeout(timer);
            }
            retryTimersRef.current.clear();
        };
        const clearRequestTimers = () => {
            for (const timer of requestTimersRef.current.values()) {
                clearTimeout(timer);
            }
            requestTimersRef.current.clear();
        };

        // 历史淘汰：超过上限时只淘汰「不在当前目标里、也不在途」的最旧条目，
        // 当前房间与在途玩家不会被淘汰。返回被淘汰的结果条数。
        const pruneHistory = () => {
            const targets = new Set(targetsRef.current);
            const inFlight = inFlightRef.current;
            const evictable = (userId: string) =>
                !targets.has(userId) && !inFlight.has(userId);
            let evicted = 0;
            if (recordsRef.current.size > MUTUAL_BADGE_MAX_HISTORY) {
                const candidates = [...recordsRef.current.entries()]
                    .filter(([userId]) => evictable(userId))
                    .sort(
                        (left, right) => left[1].fetchedAt - right[1].fetchedAt
                    );
                let excess = recordsRef.current.size - MUTUAL_BADGE_MAX_HISTORY;
                for (const [userId] of candidates) {
                    if (excess <= 0) {
                        break;
                    }
                    recordsRef.current.delete(userId);
                    failuresRef.current.delete(userId);
                    excess -= 1;
                    evicted += 1;
                }
            }
            if (failuresRef.current.size > MUTUAL_BADGE_MAX_HISTORY) {
                const candidates = [...failuresRef.current.entries()]
                    .filter(([userId]) => evictable(userId))
                    .sort((left, right) => left[1].retryAt - right[1].retryAt);
                let excess =
                    failuresRef.current.size - MUTUAL_BADGE_MAX_HISTORY;
                for (const [userId] of candidates) {
                    if (excess <= 0) {
                        break;
                    }
                    failuresRef.current.delete(userId);
                    clearRetryTimer(userId);
                    excess -= 1;
                }
            }
            return evicted;
        };

        // 退避补试：只记失败次数与下次可试时间；到点后重新走一遍缺口检查，
        // 因此不会被「恰有别的请求在进行」吞掉
        const scheduleRetry = (userId: string) => {
            const attempts =
                (failuresRef.current.get(userId)?.attempts ?? 0) + 1;
            const delay =
                MUTUAL_BADGE_RETRY_DELAYS_MS[attempts - 1] ??
                MUTUAL_BADGE_RETRY_STEADY_MS;
            failuresRef.current.set(userId, {
                attempts,
                retryAt: Date.now() + delay
            });
            clearRetryTimer(userId);
            retryTimersRef.current.set(
                userId,
                setTimeout(() => {
                    retryTimersRef.current.delete(userId);
                    pumpRef.current();
                }, delay)
            );
        };

        const requestOne = async (userId: string) => {
            const epoch = epochRef.current;
            const token = (requestSeqRef.current += 1);
            inFlightRef.current.set(userId, token);
            // 总超时：超时按瞬态失败处理并释放这一轮的在途标记，
            // 否则卡住的请求会让该玩家永远不再被查询
            const timeoutTimer = setTimeout(() => {
                requestTimersRef.current.delete(token);
                if (
                    epoch !== epochRef.current ||
                    inFlightRef.current.get(userId) !== token
                ) {
                    return;
                }
                inFlightRef.current.delete(userId);
                if (enabledRef.current) {
                    scheduleRetry(userId);
                }
                pumpRef.current();
            }, MUTUAL_BADGE_REQUEST_TIMEOUT_MS);
            requestTimersRef.current.set(token, timeoutTimer);

            let entry: RoomMutualCountsEntry | null = null;
            try {
                const entries = await commands.appRoomMutualCountsGet({
                    userIds: [userId]
                });
                // 一次只查一个玩家：返回项与输入一一对应
                entry =
                    entries.find((item) => item.userId === userId) ??
                    entries[0] ??
                    null;
            } catch {
                // invoke 报错按瞬态失败处理
                entry = null;
            }
            const pendingTimer = requestTimersRef.current.get(token);
            if (pendingTimer) {
                clearTimeout(pendingTimer);
                requestTimersRef.current.delete(token);
            }
            if (epoch !== epochRef.current) {
                // 组件已卸载或账号已切换：迟到的结果一律忽略（在途标记已统一清掉）
                return;
            }
            // 只有令牌匹配的那一次请求能删在途标记（超时后新一轮请求可能已在途）
            const ownsInFlight = inFlightRef.current.get(userId) === token;
            if (ownsInFlight) {
                inFlightRef.current.delete(userId);
            }
            if (
                entry &&
                entry.friends !== null &&
                entry.friends !== undefined
            ) {
                const previous = recordsRef.current.get(userId);
                // 迟到的旧请求可以写入结果表，但不能覆盖更新的请求写下的结果
                if (!previous || previous.token <= token) {
                    const badge: RoomMutualBadge = {
                        friends: entry.friends,
                        groups: entry.groups ?? 0,
                        optedOut: entry.optedOut
                    };
                    recordsRef.current.set(userId, {
                        badge,
                        fetchedAt: Date.now(),
                        token
                    });
                    failuresRef.current.delete(userId);
                    clearRetryTimer(userId);
                    const evicted = pruneHistory();
                    // TTL 复核取回相同数值时不触发重渲染，避免图标列权重无谓抖动
                    if (
                        !previous ||
                        evicted > 0 ||
                        !isSameBadge(previous.badge, badge)
                    ) {
                        const map = new Map<string, RoomMutualBadge>();
                        for (const [id, record] of recordsRef.current) {
                            map.set(id, record.badge);
                        }
                        setState({ accountId: accountRef.current, map });
                    }
                }
            } else if (ownsInFlight && enabledRef.current) {
                // 瞬态失败：不写数值（保留上一轮角标），安排退避补试
                scheduleRetry(userId);
                pruneHistory();
            }
            if (ownsInFlight) {
                // 释放了一个在途名额：继续按目标顺序补位
                pumpRef.current();
            }
        };

        // 缺口检查：按当前目标顺序，对「未解析或已过期、未在查询中、不在退避冷却中」
        // 的玩家逐个查询；达到全局在途上限就停，等有请求结束再继续
        const pump = () => {
            if (!enabledRef.current) {
                return;
            }
            const now = Date.now();
            for (const userId of targetsRef.current) {
                if (inFlightRef.current.size >= MUTUAL_BADGE_MAX_CONCURRENT) {
                    return;
                }
                if (inFlightRef.current.has(userId)) {
                    continue;
                }
                const record = recordsRef.current.get(userId);
                if (
                    record &&
                    (record.badge.optedOut ||
                        now - record.fetchedAt < MUTUAL_BADGE_TTL_MS)
                ) {
                    continue;
                }
                const failure = failuresRef.current.get(userId);
                if (failure && failure.retryAt > now) {
                    continue;
                }
                void requestOne(userId);
            }
        };
        pumpRef.current = pump;

        if (accountRef.current !== currentUserId) {
            // 换账号：旧账号的结果、失败记录、在途请求与全部定时器作废
            epochRef.current += 1;
            inFlightRef.current.clear();
            clearRetryTimers();
            clearRequestTimers();
            recordsRef.current.clear();
            failuresRef.current.clear();
            accountRef.current = currentUserId;
            setState(null);
        }

        enabledRef.current =
            showMutualFriendsBadge &&
            Boolean(location) &&
            Boolean(currentUserId);
        targetsRef.current = targetIdsKey ? targetIdsKey.split('\n') : [];
        pump();
    }, [currentUserId, location, showMutualFriendsBadge, targetIdsKey]);

    return useMemo(
        () =>
            showMutualFriendsBadge && state && state.accountId === currentUserId
                ? state.map
                : null,
        [currentUserId, showMutualFriendsBadge, state]
    );
}
