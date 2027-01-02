import { useEffect, useRef } from 'react';

import {
    resumeNeteasePlayerFromGame,
    suspendNeteasePlayerForGame
} from '@/features/netease-music/player/neteasePlayerStore';
import { useListeningTogether } from '@/features/party/group/ui/useGroupListenState';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useMediaAutoPauseStore } from './mediaAutoPauseStore';

/**
 * 网易云播放核心挂在应用层，不会因为网易云页面卸载而停止；
 * 这里按同一个条件显式停掉它的音频、在途取地址与歌词请求、预取和定时同步。
 * 「一起听」共用同一个播放核心：正在一起听时不自动暂停网易云，避免破坏频道同步。
 */
export function MediaAutoPauseHost() {
    const hydrate = useMediaAutoPauseStore((state) => state.hydrate);
    const loaded = useMediaAutoPauseStore((state) => state.loaded);
    const autoPauseEnabled = useMediaAutoPauseStore(
        (state) => state.autoPauseEnabled
    );
    const backgroundPlayback = useMediaAutoPauseStore(
        (state) => state.backgroundPlayback
    );
    const sessionResumed = useMediaAutoPauseStore(
        (state) => state.sessionResumed.netease
    );
    const clearSessionResumed = useMediaAutoPauseStore(
        (state) => state.clearSessionResumed
    );
    const isGameRunning = useRuntimeStore(
        (state) => state.gameState.isGameRunning === true
    );
    const listeningTogether = useListeningTogether();
    const suspendedRef = useRef(false);

    useEffect(() => {
        void hydrate();
    }, [hydrate]);

    // 退出 VRChat（或本次游戏会话结束）后清掉「立即恢复」标记，下次启动游戏重新自动暂停。
    useEffect(() => {
        if (!isGameRunning) {
            clearSessionResumed();
        }
    }, [clearSessionResumed, isGameRunning]);

    const suspended =
        loaded &&
        isGameRunning &&
        autoPauseEnabled &&
        !backgroundPlayback &&
        !sessionResumed &&
        !listeningTogether;

    useEffect(() => {
        if (suspended) {
            if (!suspendedRef.current) {
                suspendedRef.current = true;
                const wasActive = suspendNeteasePlayerForGame();
                useMediaAutoPauseStore
                    .getState()
                    .setNeteaseResumeNotice(wasActive);
            }
            return;
        }
        if (suspendedRef.current) {
            suspendedRef.current = false;
            resumeNeteasePlayerFromGame();
        }
    }, [suspended]);

    // 宿主卸载（应用退出）时解除暂停，避免测试或热更新留下全局暂停状态。
    useEffect(() => {
        return () => {
            if (suspendedRef.current) {
                suspendedRef.current = false;
                resumeNeteasePlayerFromGame();
            }
        };
    }, []);

    return null;
}
