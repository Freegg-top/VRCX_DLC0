// 频道 → VRChat 聊天框：要显示的文字都在这里拼（多语言在前端做，程序底层只负责替换）。
//
// 三个显示项：
//   {channel}        频道名
//   {together}       和谁在一起，例如「和 青柠、夜航 一起听（3 人）」
//   {channelstatus}  完整状态行，例如「♪ 正在听《Supermarket Flowers - Ed Sheeran》· 和 青柠、夜航 一起听（3 人）」
// 不在频道里时三项都是空串，聊天框里用到它们的行会被整行跳过。

import type { TFunction } from 'i18next';

import type { NeteaseTrack } from '@/features/netease-music/client/types';
import {
    trackArtistsText,
    trackTitle
} from '@/features/netease-music/player/TrackSummary';

import type {
    ChannelSnapshot,
    ChannelStageKind,
    StageSnapshot,
    WatchItem
} from '../channel/channelProtocol';
import {
    currentStageItem,
    pickNames,
    togetherMembers
} from '../channel/channelSelectors';

export type ChannelChatboxStrings = {
    channel: string;
    together: string;
    status: string;
};

const EMPTY: ChannelChatboxStrings = { channel: '', together: '', status: '' };

/** 名字最多列几个，其余的写成「等 N 人」。 */
export const CHATBOX_NAME_LIMIT = 3;

function joinNames(t: TFunction, names: readonly string[]): string {
    if (names.length === 0) {
        return '';
    }
    const picked = pickNames(names, CHATBOX_NAME_LIMIT);
    const separator = t('view.channel.chatbox.name_sep');
    const shown = picked.shown.join(separator);
    if (picked.more === 0) {
        return shown;
    }
    return t('view.channel.common.names_more', {
        names: shown,
        count: names.length
    });
}

function togetherText(
    t: TFunction,
    stage: ChannelStageKind,
    names: readonly string[],
    count: number
): string {
    if (names.length === 0) {
        return '';
    }
    return t(
        stage === 'listen'
            ? 'view.channel.common.with_listen'
            : 'view.channel.common.with_watch',
        { names: joinNames(t, names), count }
    );
}

/** 活动状态行的前缀：一起听用一个音符，放映厅用一个播放三角。 */
const STAGE_PREFIX: Record<ChannelStageKind, string> = {
    listen: '♪ ',
    watch: '▶ '
};

function itemTitle(
    stage: ChannelStageKind,
    item: { uid: string } | null
): string {
    if (!item) {
        return '';
    }
    if (stage === 'listen') {
        const track = item as unknown as NeteaseTrack;
        const artists = trackArtistsText(track);
        const title = trackTitle(track);
        return artists ? `${title} - ${artists}` : title;
    }
    return (item as WatchItem).title;
}

/** 我正在参加某个活动时的三段文字。 */
function stageStrings(params: {
    t: TFunction;
    name: string;
    stage: ChannelStageKind;
    snapshot: StageSnapshot | null;
    /** 同一个活动里的其他人的显示名。 */
    otherNames: readonly string[];
}): ChannelChatboxStrings {
    const { t, name, stage, snapshot, otherNames } = params;
    const together = togetherText(
        t,
        stage,
        otherNames,
        snapshot?.participants.length ?? 0
    );
    const title = itemTitle(stage, currentStageItem(snapshot));
    const base = title
        ? `${STAGE_PREFIX[stage]}${t('view.channel.common.now_playing', { title })}`
        : t('view.channel.common.nothing_playing');
    return {
        channel: name,
        together,
        status: together ? `${base} · ${together}` : base
    };
}

/** 我在频道里、没参加任何活动时的三段文字。 */
function idleStrings(params: {
    t: TFunction;
    name: string;
    /** 频道里其他人的显示名。 */
    otherNames: readonly string[];
    memberCount: number;
}): ChannelChatboxStrings {
    const { t, name, otherNames, memberCount } = params;
    const status =
        otherNames.length > 0
            ? t('view.channel.common.at_channel', {
                  title: name,
                  names: joinNames(t, otherNames),
                  count: memberCount
              })
            : name;
    return { channel: name, together: '', status };
}

/** 算出当前应该写进聊天框的三段文字。 */
export function buildChannelChatboxStrings(params: {
    channel: ChannelSnapshot | null;
    myUserId: string | null;
    myStage: ChannelStageKind | null;
    t: TFunction;
}): ChannelChatboxStrings {
    const { channel, myUserId, myStage, t } = params;
    if (!channel) {
        return EMPTY;
    }

    if (myStage) {
        return stageStrings({
            t,
            name: channel.title,
            stage: myStage,
            snapshot: channel[myStage],
            otherNames: togetherMembers(channel, myUserId, myStage).map(
                (member) => member.displayName
            )
        });
    }

    return idleStrings({
        t,
        name: channel.title,
        otherNames: togetherMembers(channel, myUserId, null).map(
            (member) => member.displayName
        ),
        memberCount: channel.members.length
    });
}

/**
 * 群组频道的三段文字（普通频道不在时用）：活动状态行的格式与普通频道完全一样，
 * 只是名字从在线名单里取。
 */
export function buildGroupChannelChatboxStrings(params: {
    /** 频道名（没有就退到群组名）。 */
    title: string;
    myUserId: string | null;
    myStage: ChannelStageKind | null;
    /** 我参加的那个活动的快照；没参加为 null。 */
    stage: StageSnapshot | null;
    /** 频道里在线成员的 user_id。 */
    memberIds: readonly string[];
    /** user_id → 显示名。 */
    nameOf: (userId: string) => string;
    t: TFunction;
}): ChannelChatboxStrings {
    const { title, myUserId, myStage, stage, memberIds, nameOf, t } = params;
    const name = title.trim();
    if (!name) {
        return EMPTY;
    }

    if (myStage) {
        const participants = stage?.participants ?? [];
        return stageStrings({
            t,
            name,
            stage: myStage,
            snapshot: stage,
            otherNames: participants
                .filter((userId) => userId !== myUserId)
                .map(nameOf)
        });
    }

    const otherNames = memberIds
        .filter((userId) => userId !== myUserId)
        .map(nameOf);
    return idleStrings({
        t,
        name,
        otherNames,
        memberCount: memberIds.length
    });
}

// ---------------------------------------------------------------------------
// 互动提醒（一次发一条文字）
// ---------------------------------------------------------------------------

/** 聊天框一行最多放多少字（超出会折行，提醒只留一行）。 */
export const CHATBOX_LINE_MAX_CHARS = 60;

function clampLine(text: string): string {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > CHATBOX_LINE_MAX_CHARS
        ? `${flat.slice(0, CHATBOX_LINE_MAX_CHARS - 1)}…`
        : flat;
}

export function inviteLine(t: TFunction, name: string, title: string): string {
    return clampLine(t('view.channel.chatbox.invite_line', { name, title }));
}

export function mentionLine(t: TFunction, name: string, text: string): string {
    return clampLine(t('view.channel.chatbox.mention_line', { name, text }));
}

export function cinemaLine(t: TFunction, name: string, title: string): string {
    return clampLine(t('view.channel.chatbox.cinema_line', { name, title }));
}
