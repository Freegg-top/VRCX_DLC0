// 「一起听 / 一起看」模块共用的数据类型。
//
// 云端契约（`/v1/party/...`）里的对象一律按服务端下发的 snake_case 原样保留，
// 只有播放状态用 camelCase（与网易云 / 小B站播放器自己的字段一致）。

import type { NeteaseTrack } from '@/features/netease-music/client/types';

/** 房间种类：一起听（网易云）/ 一起看（小B站）。 */
export type PartyKind = 'listen' | 'watch';

/** 房间成员（服务端下发）。 */
export type PartyMember = {
    user_id: string;
    display_name: string;
    avatar_url: string;
    joined_at: string;
};

/** 一起听的共享状态（房主维护）。 */
export type ListenSharedState = {
    queue: NeteaseTrack[];
    index: number;
    positionMs: number;
    playing: boolean;
};

/** 一起看的共享状态（房主维护）。 */
export type WatchSharedState = {
    bvid: string;
    cid: number | null;
    title: string;
    cover: string;
    durationMs: number;
    positionMs: number;
    playing: boolean;
};

export type PartySharedState = ListenSharedState | WatchSharedState;

/** 房间摘要（`GET /rooms/{id}`、长轮询都会带回）。 */
export type PartyRoom = {
    id: string;
    kind: PartyKind;
    title: string;
    host_user_id: string;
    members: PartyMember[];
    state: PartySharedState | null;
    state_rev: number;
    event_seq: number;
    created_at: string;
};

/** 收到的邀请（收件箱）。 */
export type PartyInvite = {
    id: string;
    room_id: string;
    kind: PartyKind;
    title: string;
    from_user_id: string;
    from_display_name: string;
    from_avatar_url: string;
    created_at: string;
    expires_at: string;
};

/** 在线登记（`POST /presence/lookup`）。 */
export type PartyPresence = {
    user_id: string;
    display_name: string;
    avatar_url: string;
};

/** 房间事件类型。前十个是播放 / 互动，`state` 是房主推送共享状态时服务端广播的。 */
export type PartyEventType =
    | 'play'
    | 'pause'
    | 'seek'
    | 'track'
    | 'video'
    | 'queue_add'
    | 'queue_remove'
    | 'queue_reorder'
    | 'chat'
    | 'reaction'
    | 'state';

/** 房间事件（服务端下发）。 */
export type PartyEvent = {
    seq: number;
    from_user_id: string;
    type: string;
    payload: unknown;
    at: string;
};

export type PlayPayload = { positionMs: number };
export type PausePayload = { positionMs: number };
export type SeekPayload = { positionMs: number };
export type TrackPayload = {
    track: NeteaseTrack;
    index: number;
    positionMs: number;
};
export type VideoPayload = {
    bvid: string;
    cid: number | null;
    title: string;
    cover: string;
    durationMs: number;
    positionMs: number;
};
export type QueueAddPayload = {
    tracks: NeteaseTrack[];
    position: 'next' | 'end';
};
export type QueueRemovePayload = { entryId: string };
export type QueueReorderPayload = { order: string[] };
export type ChatPayload = { text: string };
export type ReactionPayload = { kind: PartyReactionKind };
/**
 * 房主推送共享状态时服务端广播的 `state` 事件。
 *
 * payload 只带版本号；完整状态以同一次长轮询返回的 `room.state` 为准。
 */
export type StatePayload = {
    state_rev: number;
};

/** 快捷表情（界面用 lucide 线性图标渲染，不使用 emoji 字符）。 */
export type PartyReactionKind = 'smile' | 'thumb' | 'heart' | 'hand' | 'party';

export const PARTY_REACTION_KINDS: readonly PartyReactionKind[] = [
    'smile',
    'thumb',
    'heart',
    'hand',
    'party'
];

/**
 * 一起看播放器的适配器形状。
 *
 * 小B站把播放状态收在 `useMiniBili` 里，party 模块不改它，只认这个接口：
 * 读当前状态、把远端状态写回播放器、订阅本机变化。
 */
export type WatchState = {
    bvid: string;
    cid: number | null;
    title: string;
    cover: string;
    durationMs: number;
    positionMs: number;
    playing: boolean;
};

export type WatchPlayerAdapter = {
    getState(): WatchState | null;
    applyState(state: WatchState): void;
    subscribe(listener: (state: WatchState) => void): () => void;
};

/** 同步状态（入口胶囊与面板上显示）。 */
export type PartySyncStatus = 'synced' | 'syncing' | 'reconnecting';

/** 聊天区里的一行。 */
export type PartyChatEntry = {
    id: string;
    kind: 'text' | 'reaction';
    userId: string;
    displayName: string;
    /** 文字消息正文；表情行是表情种类。 */
    text: string;
    reaction: PartyReactionKind | null;
    /** 本地时间戳（毫秒）。 */
    at: number;
    self: boolean;
    /** 发送状态：自己发的消息先「发送中」，服务端确认后「已送达」，失败「未送达」。 */
    status: 'pending' | 'sent' | 'failed';
};

/** 我的 VRChat 身份（登记在线时上报）。 */
export type PartyIdentity = {
    userId: string;
    displayName: string;
    avatarUrl: string;
};

/** 房间会话凭证（服务端在加入 / 创建时下发）。 */
export type PartyRoomSession = {
    roomId: string;
    memberToken: string;
};

/** 房间里已知的成员名字（事件只带 user_id，聊天要显示昵称）。 */
export function memberDisplayName(
    room: PartyRoom | null,
    userId: string
): string {
    const member = room?.members.find((entry) => entry.user_id === userId);
    return member?.display_name || userId;
}
