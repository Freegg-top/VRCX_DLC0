// 把放映厅页面里的 `BiliPlayer` 适配成同步引擎要的 `CinemaPlayerHandle`。
//
// 同步引擎只认 `getCinemaPlayer()` 返回的句柄，所以只要放映厅页面开着、播放器挂上了，
// 远端的视频状态就一定能落到播放器上（旧版「一起看」同步不上，就是因为接收端依赖
// 小B站里恰好打开着的那个播放器）。
//
// 三件事：
//   1. `getState()` / `subscribe()` 直接转发播放器的命令式句柄与状态通知；
//   2. `applyState()` 要求的条目和播放器里加载的不是同一条时，先把状态记为「待应用」，
//      切到那一条，等新播放器读到时长后再应用——进度以频道快照为准（记下之后快照又
//      变了，就用快照里的最新进度），不设过期时间；
//   3. 播放器挂载完成后，频道快照里已有当前项就立刻按快照应用一次。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type {
    BiliPlayerHandle,
    BiliPlayerPlaybackState
} from '@/features/mini-bili/player/playerTypes';
import type {
    CinemaApplyState,
    CinemaPlayerHandle,
    CinemaPlayerState,
    StageSnapshot,
    WatchItem
} from '@/features/party/channel/channelProtocol';
import {
    currentStageItem,
    projectStagePositionMs,
    serverNowMs
} from '@/features/party/channel/channelSelectors';
import { registerCinemaPlayer } from '@/features/party/channel/cinemaPlayerRegistry';

type PendingApply = {
    uid: string;
    positionMs: number;
    playing: boolean;
};

/** 同步引擎抢先要求播放的条目：快照跟上（版本变了）之后就不再生效。 */
type ItemOverride = {
    item: WatchItem;
    rev: number;
    channelId: string | null;
};

export type CinemaPlayerBridge = {
    /** 页面要加载、渲染的那一条：频道快照的当前项，或同步引擎抢先要求的项。 */
    targetItem: WatchItem | null;
    /** 传给 `<BiliPlayer ref>`。 */
    setPlayer: (instance: BiliPlayerHandle | null) => void;
    /** 传给 `<BiliPlayer onPlaybackStateChange>`。 */
    onPlaybackStateChange: (state: BiliPlayerPlaybackState) => void;
};

export function useCinemaPlayerBridge({
    channelId,
    stage,
    clockOffsetMs,
    register = registerCinemaPlayer
}: {
    channelId: string | null;
    stage: StageSnapshot | null;
    clockOffsetMs: number | null;
    /**
     * 把句柄登记给同步引擎（`null` = 注销）。默认是普通频道的登记表；
     * 群组频道传自己的登记表（`registerGroupCinemaPlayer`）。
     */
    register?: (handle: CinemaPlayerHandle | null) => void;
}): CinemaPlayerBridge {
    const snapshotItem = currentStageItem(stage) as WatchItem | null;
    const [override, setOverride] = useState<ItemOverride | null>(null);
    const targetItem =
        override &&
        override.channelId === channelId &&
        override.rev === (stage?.rev ?? -1)
            ? override.item
            : snapshotItem;

    const playerRef = useRef<BiliPlayerHandle | null>(null);
    const [player, setPlayerState] = useState<BiliPlayerHandle | null>(null);
    const listenersRef = useRef(new Set<(state: CinemaPlayerState) => void>());
    const pendingRef = useRef<PendingApply | null>(null);
    // 句柄在挂载时只建一次，读的是最新的一份频道状态。
    const latestRef = useRef({
        channelId,
        stage,
        clockOffsetMs,
        targetItem
    });

    useEffect(() => {
        latestRef.current = { channelId, stage, clockOffsetMs, targetItem };
    });

    const setPlayer = useCallback((instance: BiliPlayerHandle | null) => {
        playerRef.current = instance;
        setPlayerState(instance);
    }, []);

    const applyState = useCallback((state: CinemaApplyState) => {
        const instance = playerRef.current;
        const latest = latestRef.current;
        const item = state.item;
        if (!item) {
            // 清单空了：停掉本机正在播的（页面会按快照卸掉播放器）。
            pendingRef.current = null;
            if (instance) {
                const current = instance.getPlaybackState();
                instance.applyPlaybackState({
                    positionMs: current.positionMs,
                    playing: false
                });
            }
            return;
        }
        const current = instance?.getPlaybackState() ?? null;
        const loadedUid = current?.uid ?? latest.targetItem?.uid ?? null;
        if (
            !instance ||
            loadedUid !== item.uid ||
            (current?.durationMs ?? 0) <= 0
        ) {
            // 不是当前加载的那一条，或者新播放器还没读到时长：
            // 先记为待应用，切到这项视频，等播放器读到时长后再应用。
            pendingRef.current = {
                uid: item.uid,
                positionMs: state.positionMs,
                playing: state.playing
            };
            if (loadedUid !== item.uid) {
                setOverride({
                    item,
                    rev: latest.stage?.rev ?? -1,
                    channelId: latest.channelId
                });
            }
            return;
        }
        pendingRef.current = null;
        instance.applyPlaybackState({
            positionMs: state.positionMs,
            playing: state.playing
        });
    }, []);

    const handle = useMemo<CinemaPlayerHandle>(
        () => ({
            getState: () => playerRef.current?.getPlaybackState() ?? null,
            applyState,
            subscribe: (listener) => {
                listenersRef.current.add(listener);
                return () => {
                    listenersRef.current.delete(listener);
                };
            }
        }),
        [applyState]
    );

    const hasPlayer = player !== null;

    // 播放器挂载期间把句柄注册给同步引擎，卸载时注销。
    useEffect(() => {
        if (!hasPlayer) {
            return;
        }
        register(handle);
        return () => {
            register(null);
        };
    }, [handle, hasPlayer, register]);

    const applySnapshot = useCallback(() => {
        const latest = latestRef.current;
        const item = currentStageItem(latest.stage) as WatchItem | null;
        const pending = pendingRef.current;
        const mountedUid = playerRef.current?.getPlaybackState()?.uid ?? null;
        if (pending) {
            if (pending.uid === mountedUid) {
                // 记的就是这一条：等播放器读到时长后由状态通知应用。
                return;
            }
            // 记的是另一条（已经切走了）：作废，按快照来。
            pendingRef.current = null;
        }
        if (!item) {
            return;
        }
        applyState({
            item,
            positionMs: projectStagePositionMs(
                latest.stage,
                serverNowMs(latest.clockOffsetMs)
            ),
            playing: latest.stage?.state?.playing ?? false
        });
    }, [applyState]);

    // 播放器挂载完成后，频道快照里已有当前项就立刻按快照应用一次。
    useEffect(() => {
        if (!player) {
            return;
        }
        applySnapshot();
    }, [applySnapshot, player]);

    const onPlaybackStateChange = useCallback(
        (state: BiliPlayerPlaybackState) => {
            const pending = pendingRef.current;
            if (pending && pending.uid === state.uid && state.durationMs > 0) {
                // 新播放器读到时长了：把之前记下的状态应用上去。
                // 进度以频道快照为准——记下之后快照又变了，就用快照里的最新进度。
                pendingRef.current = null;
                const latest = latestRef.current;
                const stageState = latest.stage?.state ?? null;
                const fresh =
                    stageState !== null &&
                    stageState.currentUid === pending.uid;
                playerRef.current?.applyPlaybackState({
                    positionMs: fresh
                        ? projectStagePositionMs(
                              latest.stage,
                              serverNowMs(latest.clockOffsetMs)
                          )
                        : pending.positionMs,
                    playing: fresh ? stageState.playing : pending.playing
                });
            }
            for (const listener of listenersRef.current) {
                try {
                    listener(state);
                } catch (error: unknown) {
                    console.error('[cinema] player listener failed:', error);
                }
            }
        },
        []
    );

    return { targetItem, setPlayer, onPlaybackStateChange };
}
