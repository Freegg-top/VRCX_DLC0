// 「频道」界面会用到的纯计算：进度外推、成员分组、未读计数等。
// 全部是无副作用的函数，方便单独测试。

import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';

import type {
    ChannelChatItem,
    ChannelMember,
    ChannelMessage,
    ChannelSnapshot,
    ChannelStageKind,
    StageSnapshot,
    WatchItem
} from './channelProtocol';
import type { ChannelChatMessage, ChannelErrorCode } from './channelStore';

/** 操作失败原因对应的文案键（`view.channel.errors.<原因>`）。 */
export function channelErrorTextKey(code: ChannelErrorCode): string {
    return `view.channel.errors.${code}`;
}

/** 「已同步」的进度容差：本机进度与大家进度相差不超过这个值算跟上。 */
export const CHANNEL_SYNC_TOLERANCE_MS = 2500;
/** 超过这个差值时，本机悄悄对齐一次进度（不通知别人）。 */
export const CHANNEL_DRIFT_CORRECT_MS = 2500;

type HasUid = { uid: string };

/** 大家当前应该播到的位置（毫秒）。 */
export function projectStagePositionMs(
    stage: StageSnapshot | null | undefined,
    nowServerMs: number
): number {
    const state = stage?.state;
    if (!state) {
        return 0;
    }
    const elapsed = state.playing
        ? Math.max(0, nowServerMs - stage.anchorServerMs)
        : 0;
    return Math.max(0, state.positionMs + elapsed);
}

/** 活动里的整份清单。 */
export function stageItems<T extends HasUid>(
    stage: StageSnapshot | null | undefined
): T[] {
    return (stage?.state?.queue ?? []) as unknown as T[];
}

/** 活动里当前这一条记录。 */
export function currentStageItem(
    stage: StageSnapshot | null | undefined
): NeteaseQueueItem | WatchItem | null {
    const state = stage?.state;
    if (!state?.currentUid) {
        return null;
    }
    const queue = state.queue as HasUid[];
    return (queue.find((item) => item.uid === state.currentUid) ?? null) as
        | NeteaseQueueItem
        | WatchItem
        | null;
}

/** 某条记录在清单里的位置；找不到返回 -1。 */
export function stageItemIndex(
    stage: StageSnapshot | null | undefined,
    uid: string | null
): number {
    if (!uid) {
        return -1;
    }
    const queue = stage?.state?.queue as HasUid[] | undefined;
    return queue ? queue.findIndex((item) => item.uid === uid) : -1;
}

export function isChannelHost(
    channel: ChannelSnapshot | null | undefined,
    userId: string | null | undefined
): boolean {
    return Boolean(channel && userId && channel.hostUserId === userId);
}

export function channelMember(
    channel: ChannelSnapshot | null | undefined,
    userId: string | null | undefined
): ChannelMember | undefined {
    if (!channel || !userId) {
        return undefined;
    }
    return channel.members.find((member) => member.userId === userId);
}

/** 成员显示名；不认识的人显示 user_id。 */
export function memberDisplayName(
    channel: ChannelSnapshot | null | undefined,
    userId: string
): string {
    return channelMember(channel, userId)?.displayName || userId;
}

/** 正在参加某个活动的成员，按频道成员顺序。 */
export function membersInStage(
    channel: ChannelSnapshot | null | undefined,
    stage: ChannelStageKind
): ChannelMember[] {
    if (!channel) {
        return [];
    }
    return channel.members.filter((member) => member.stage === stage);
}

/** 某个活动里「已跟上」的人数。 */
export function syncedParticipantsCount(
    channel: ChannelSnapshot | null | undefined,
    stage: ChannelStageKind
): number {
    return membersInStage(channel, stage).filter((member) => member.synced)
        .length;
}

/**
 * 「和我在一起」的人：`stage` 给了就是同一个活动里的其他人，否则是频道里所有其他人。
 * 返回按频道成员顺序，不含自己。
 */
export function togetherMembers(
    channel: ChannelSnapshot | null | undefined,
    myUserId: string | null | undefined,
    stage: ChannelStageKind | null
): ChannelMember[] {
    // 还不知道自己是谁（账号未就绪）时，不把任何人算作「和我在一起」
    if (!channel || !myUserId) {
        return [];
    }
    return channel.members.filter(
        (member) =>
            member.userId !== myUserId &&
            (stage === null || member.stage === stage)
    );
}

/** 最多列出 `limit` 个名字，其余的只给个数。 */
export function pickNames(
    names: readonly string[],
    limit: number
): { shown: string[]; more: number } {
    const shown = names.slice(0, Math.max(0, limit));
    return { shown, more: Math.max(0, names.length - shown.length) };
}

/** 云端的当前时间（毫秒）；没连上时按本机时间。 */
export function serverNowMs(
    clockOffsetMs: number | null,
    nowMs: number = Date.now()
): number {
    return nowMs + (clockOffsetMs ?? 0);
}

function countsAsUnread(message: ChannelChatMessage): boolean {
    return message.pending !== true && message.removed === null;
}

/** 还没读的消息数。 */
export function unreadMessageCount(
    messages: readonly ChannelChatMessage[],
    lastReadSeq: number
): number {
    let count = 0;
    for (const message of messages) {
        if (message.seq > lastReadSeq && countsAsUnread(message)) {
            count += 1;
        }
    }
    return count;
}

/** 还没读的消息里 @ 我 的条数。 */
export function unreadMentionCount(
    messages: readonly ChannelChatMessage[],
    lastReadSeq: number,
    myUserId: string | null | undefined
): number {
    if (!myUserId) {
        return 0;
    }
    let count = 0;
    for (const message of messages) {
        if (
            message.seq > lastReadSeq &&
            countsAsUnread(message) &&
            message.mentions.includes(myUserId)
        ) {
            count += 1;
        }
    }
    return count;
}

/** 我是否已经读到底（最后一条已确认的消息）。 */
export function latestConfirmedSeq(
    messages: readonly ChannelChatMessage[]
): number {
    let latest = 0;
    for (const message of messages) {
        if (message.pending !== true && message.seq > latest) {
            latest = message.seq;
        }
    }
    return latest;
}

/** 消息里第一行文字（引用预览、通知用），图片 / 活动卡片返回空串。 */
export function messagePreviewText(message: ChannelMessage): string {
    return message.kind === 'text' ? (message.text ?? '') : '';
}

export type { ChannelChatItem };
