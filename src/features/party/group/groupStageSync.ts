// 群组频道的同步引擎：一起听（listen）与放映厅（watch）各一个实例（约定 §7.3）。
//
// 引擎本体完全复用临时频道的 `createListenStageSync` / `createWatchStageSync`——活动状态
// 的含义、事件的推导规则、VIP 歌曲处理、计时员与上报节奏都不重写一遍；这里只把「端口」
// 接到群组频道上：
//   - 控制事件与上报交给群组频道控制器（`sendControl` / `report`）；
//   - 放映厅播放器从**群组频道自己的登记表**取（`groupCinemaPlayerRegistry.ts`），
//     绝不碰临时频道那一份全局登记表；
//   - 一起听仍然用全局的网易云播放核心（同一个人同一时间只参加一个活动，
//     进入群组频道的活动前控制器会先退出临时频道的活动）。
//
// 播放器没注册时引擎自己记住远端状态（`pendingPlayerApply`），播放器注册后由登记表的
// 订阅回调以 `'player'` 通知引擎补上——与临时频道 2.40.0 的修法一致。

import type {
    ChannelReportBody,
    ChannelStageKind
} from '../channel/channelProtocol';
import {
    createListenStageSync,
    createWatchStageSync,
    type StageChannelSettings,
    type StageSyncEngine
} from '../channel/stageSync';
import {
    createWatchStageAdapter,
    type ListenPlayerLike
} from '../channel/stageSyncPorts';
import {
    getGroupCinemaPlayer,
    subscribeGroupCinemaPlayer
} from './groupCinemaPlayerRegistry';

export type GroupStageEnginesDeps = {
    /** 这组引擎属于哪个群组频道（放映厅播放器登记表按它分开）。 */
    groupId: string;
    /** 发一条控制事件（控制器负责排队 / 合并 / 分配 `clientSeq`）。 */
    sendControl(stage: ChannelStageKind, type: string, payload: unknown): void;
    /** 发同步上报（控制器负责调 `POST /{groupId}/report`）。 */
    sendReport(body: ChannelReportBody): void;
    /** 本机时间（默认 Date.now）。 */
    now?: () => number;
    /** 云端时间（默认同本机时间）。 */
    getServerNowMs?: () => number;
    /** 一起听用的播放器（默认全局 `useNeteasePlayer`）。 */
    player?: ListenPlayerLike;
    /** 频道设置（VIP 歌曲处理方式、仅房主可控制、谁能控制）。每次现场读取。 */
    getChannelSettings?: () => StageChannelSettings | null;
    /** 翻译文案键（提示与播放器里的错误文字用）。 */
    translate?: (key: string, values?: Record<string, unknown>) => string;
    /** 给本机用户弹提示。 */
    toast?: (key: string, values?: Record<string, unknown>) => void;
};

export type GroupStageEngines = {
    listen: StageSyncEngine;
    watch: StageSyncEngine;
};

/**
 * 为一个群组频道建一组同步引擎。控制事件 / 上报的端口由调用方（群组频道控制器）提供，
 * 放映厅播放器绑定到 `groupId` 对应的登记表。
 */
export function createGroupStageEngines(
    deps: GroupStageEnginesDeps
): GroupStageEngines {
    const common = {
        sendReport: (body: ChannelReportBody) => deps.sendReport(body),
        now: deps.now,
        getServerNowMs: deps.getServerNowMs,
        getChannelSettings: deps.getChannelSettings,
        translate: deps.translate,
        toast: deps.toast
    };

    const listen = createListenStageSync({
        ...common,
        sendEvent: (type, payload) => deps.sendControl('listen', type, payload),
        player: deps.player
    });

    const watch = createWatchStageSync({
        ...common,
        sendEvent: (type, payload) => deps.sendControl('watch', type, payload),
        // 放映厅：播放器从群组频道自己的登记表取，不碰临时频道那一份
        adapter: createWatchStageAdapter(
            () => getGroupCinemaPlayer(deps.groupId),
            (listener) => subscribeGroupCinemaPlayer(deps.groupId, listener)
        )
    });

    return { listen, watch };
}
