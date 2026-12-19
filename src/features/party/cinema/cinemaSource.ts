// 放映厅页面的「频道来源」：状态从哪读、操作发给谁、播放器登记到哪。
//
// 普通频道与群组频道共用同一套放映厅界面（`CinemaPage.tsx` 里的 `CinemaView`），
// 差别只有这三样：
//   - `useChannelCinemaView()` 读普通频道的 store；
//   - `channelCinemaActions` 把操作转给 `channelController`，播放器登记进
//     `cinemaPlayerRegistry`；
//   - 群组频道的对应物在 `src/features/party/group/ui/groupCinemaSource.ts`。
//
// 页面本身不直接碰任何 store / 控制器，方便用假的来源做单测。

import { channelController } from '@/features/party/channel/channelController';
import type {
    ChannelStageKind,
    CinemaPlayerHandle,
    StageSnapshot,
    WatchItem
} from '@/features/party/channel/channelProtocol';
import {
    channelErrorTextKey,
    isChannelHost,
    memberDisplayName,
    membersInStage,
    syncedParticipantsCount
} from '@/features/party/channel/channelSelectors';
import {
    CHANNEL_ROUTE,
    useChannelStore,
    type ChannelResult
} from '@/features/party/channel/channelStore';
import { registerCinemaPlayer } from '@/features/party/channel/cinemaPlayerRegistry';
import { useRuntimeStore } from '@/state/runtimeStore';

/** 同步状态圆点 / 文案用的三种状态（与频道 store 的 `stageSync` 一致）。 */
export type CinemaSyncStatus = 'synced' | 'syncing' | 'reconnecting';

/** 正在放映厅里的一个人。 */
export type CinemaParticipant = {
    userId: string;
    displayName: string;
    avatarUrl: string;
    /** 服务端按上报算出的「是否已跟上」；群组频道只知道自己的。 */
    synced: boolean;
};

/** 放映厅页面要显示的频道状态（由来源的 Hook 订阅出来）。 */
export type CinemaChannelView = {
    /** 已经在频道里；没进频道时页面只显示引导。 */
    open: boolean;
    /** 频道标识（普通频道 id / 群组频道 groupId）：播放器登记与「换频道」判断用。 */
    id: string | null;
    title: string;
    /** 邀请码；群组频道没有邀请码（null 时不显示「复制邀请码」）。 */
    code: string | null;
    /** 放映厅的活动快照。 */
    watch: StageSnapshot | null;
    /** 云端时间 − 本机时间（毫秒）；没连上时为 null。 */
    clockOffsetMs: number | null;
    /** 正在放映厅里的成员，按加入顺序。 */
    participants: CinemaParticipant[];
    /** 其中「已跟上」的人数。 */
    syncedCount: number;
    /** 「仅房主可控制」打开了。 */
    hostOnlyControls: boolean;
    /** 我能不能控制（普通频道 = 房主；群组频道 = 群主 / 管理员）。 */
    isHost: boolean;
    syncStatus: CinemaSyncStatus;
    /** 显示名；不认识的人回退到 user_id。 */
    nameOf: (userId: string) => string;
};

/** 一次操作的结果；失败时带文案键（页面弹提示）。 */
export type CinemaActionResult = { ok: true } | { ok: false; errorKey: string };

/** 放映厅页面发起的操作。 */
export type CinemaActions = {
    /** 进入 / 退出放映厅。 */
    setStage(stage: 'watch' | null): Promise<CinemaActionResult>;
    /** 点播：`playNow` = 加进去并立刻播放。 */
    enqueue(items: WatchItem[], playNow: boolean): Promise<CinemaActionResult>;
    remove(uid: string): Promise<CinemaActionResult>;
    move(uid: string, overUid: string): Promise<CinemaActionResult>;
    play(uid: string): Promise<CinemaActionResult>;
    /** 把放映厅播放器登记给同步引擎（null = 注销）。 */
    registerPlayer(handle: CinemaPlayerHandle | null): void;
    /** 我现在参加的是哪个活动（卸载时判断要不要退出放映厅）。 */
    myStage(): ChannelStageKind | null;
    /** 离开放映厅后回到哪个页面。 */
    backTo: string;
};

function toCinemaResult(result: ChannelResult): CinemaActionResult {
    return result.ok
        ? { ok: true }
        : { ok: false, errorKey: channelErrorTextKey(result.code) };
}

/** 控制器抛异常时不让页面崩：按「出错了」提示。 */
async function safely(
    run: () => Promise<CinemaActionResult>
): Promise<CinemaActionResult> {
    try {
        return await run();
    } catch (error: unknown) {
        console.error('[cinema] action failed:', error);
        return { ok: false, errorKey: channelErrorTextKey('unknown') };
    }
}

/** 普通频道的放映厅状态。 */
export function useChannelCinemaView(): CinemaChannelView {
    const channel = useChannelStore((state) => state.channel);
    const clockOffsetMs = useChannelStore((state) => state.clockOffsetMs);
    const syncStatus = useChannelStore((state) => state.stageSync.watch.status);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const members = membersInStage(channel, 'watch');

    return {
        open: channel !== null,
        id: channel?.id ?? null,
        title: channel?.title ?? '',
        code: channel?.code ?? null,
        watch: channel?.watch ?? null,
        clockOffsetMs,
        participants: members.map((member) => ({
            userId: member.userId,
            displayName: member.displayName,
            avatarUrl: member.avatarUrl,
            synced: member.synced
        })),
        syncedCount: channel ? syncedParticipantsCount(channel, 'watch') : 0,
        hostOnlyControls: channel?.hostOnlyControls ?? false,
        isHost: isChannelHost(channel, myUserId),
        syncStatus,
        nameOf: (userId: string) => memberDisplayName(channel, userId)
    };
}

/** 普通频道的放映厅操作。 */
export const channelCinemaActions: CinemaActions = {
    setStage: (stage) =>
        safely(async () =>
            toCinemaResult(await channelController.setStage(stage))
        ),
    enqueue: (items, playNow) =>
        safely(async () =>
            toCinemaResult(
                await channelController.enqueueWatchItems(items, playNow)
            )
        ),
    remove: (uid) =>
        safely(async () =>
            toCinemaResult(await channelController.removeWatchItem(uid))
        ),
    move: (uid, overUid) =>
        safely(async () =>
            toCinemaResult(await channelController.moveWatchItem(uid, overUid))
        ),
    play: (uid) =>
        safely(async () =>
            toCinemaResult(await channelController.playWatchItem(uid))
        ),
    registerPlayer: (handle) => {
        registerCinemaPlayer(handle);
    },
    myStage: () => useChannelStore.getState().myStage,
    backTo: CHANNEL_ROUTE
};
