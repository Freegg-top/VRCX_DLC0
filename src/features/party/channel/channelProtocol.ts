// 「频道」的云端契约（`/v1/party/channels/...`）。
//
// 命名规则：
//   - 频道自己的接口（快照、事件、消息、上报）在线上一律用 camelCase，和这里的类型一致；
//   - 与旧版「房间」共用的接口（在线登记、收件箱、接受邀请）保持旧版的 snake_case，
//     因为 2.40.0 的老客户端还在用它们；
//   - 播放状态（队列、进度）沿用播放器自己的 camelCase 字段，服务端把它当作不透明数据。
//
// 与旧版「房间」的根本区别（2026-12-18 两个 bug 的修法）：
//   1. 活动状态由服务端按控制事件自己推导并保存（`StageSnapshot.state`），
//      任何人在任何时候加入、重连，都直接拿到这一份「当前真相」；
//   2. 换列表一律发整份 `queue_replace`，不再拆成「加几首 / 删几首 / 跳到第几首」；
//   3. 客户端对同一个频道的事件排队串行发送（见 `channelController.ts`）。

import type { NeteaseTrack } from '@/features/netease-music/client/types';
import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';

/** 频道里的活动：一起听（网易云）/ 放映厅（一起看）。 */
export type ChannelStageKind = 'listen' | 'watch';

/** 放映厅「待播清单」里的一项。 */
export type WatchItem = {
    /** 清单内的唯一标识（与网易云队列记录的 `uid` 同一做法）。 */
    uid: string;
    bvid: string;
    cid: number | null;
    title: string;
    cover: string;
    durationMs: number;
    /** 直播间：没有时长、不能拖进度。第一期客户端不会产生这种条目，字段先留好。 */
    live: boolean;
    /** 点播人的 VRChat 用户 ID。 */
    addedBy: string;
};

/** 一个活动的共享状态（服务端保存并推导）。 */
export type StageState = {
    kind: ChannelStageKind;
    /** 一起听是 `NeteaseQueueItem[]`，放映厅是 `WatchItem[]`。 */
    queue: NeteaseQueueItem[] | WatchItem[];
    /** 当前这一条记录的 `uid`；清单为空时为 null。 */
    currentUid: string | null;
    positionMs: number;
    playing: boolean;
};

/** 一个活动的快照。 */
export type StageSnapshot = {
    state: StageState | null;
    /** 每次用户可见的变化（换清单 / 换当前曲目 / 播放暂停 / 跳进度）加一；`tick` 不加。 */
    rev: number;
    /** 服务端写入 `positionMs` 的时刻（Unix 毫秒）。进度外推：`positionMs + (now - anchor) * playing`。 */
    anchorServerMs: number;
    /** 正在参加这个活动的成员 user_id，按加入顺序。 */
    participants: string[];
};

export type ChannelMemberReport = {
    rev: number;
    positionMs: number;
    playing: boolean;
    /** 服务端收到这次上报的时刻（Unix 毫秒）。 */
    atServerMs: number;
};

export type ChannelMember = {
    userId: string;
    displayName: string;
    avatarUrl: string;
    /** 加入时刻（Unix 毫秒）。 */
    joinedAtMs: number;
    /** 房主 / 普通成员。 */
    role: 'host' | 'member';
    /** 正在参加的活动；没参加为 null。一个人同一时间最多参加一个。 */
    stage: ChannelStageKind | null;
    /** 最近一次同步上报（没上报过为 null）。 */
    report: ChannelMemberReport | null;
    /** 服务端按上报算出来的「是否已跟上」（上报超过 20 秒视为没跟上）。 */
    synced: boolean;
};

/**
 * 频道里同时有 VIP 和非 VIP 用户时，遇到 VIP 专属歌曲怎么处理：
 * `skip` = 自动跳过这一首（所有人一起跳到下一首，默认）；
 * `trial` = VIP 用户正常播放，非 VIP 用户只听试听片段，听完暂停等下一首。
 */
export type ChannelVipSongPolicy = 'skip' | 'trial';

/** 频道快照：长轮询每次都会带回完整的一份。 */
export type ChannelSnapshot = {
    id: string;
    /** 6 位邀请码（字母数字，去掉易混字符）。 */
    code: string;
    title: string;
    hostUserId: string;
    createdAtMs: number;
    /** 打开后只有房主能发控制事件（播放 / 暂停 / 跳进度 / 换清单 / 点播）。 */
    hostOnlyControls: boolean;
    /** VIP 专属歌曲的处理方式（房主可改，默认 `skip`）。 */
    vipSongPolicy: ChannelVipSongPolicy;
    /** 置顶消息的 seq（最多 5 条，新的在前）。 */
    pinned: number[];
    /** 频道事件流当前最大的 seq。 */
    eventSeq: number;
    /** 按加入顺序。 */
    members: ChannelMember[];
    listen: StageSnapshot;
    watch: StageSnapshot;
};

// ---------------------------------------------------------------------------
// 事件
// ---------------------------------------------------------------------------

export type QueueReplacePayload = {
    queue: NeteaseQueueItem[] | WatchItem[];
    currentUid: string | null;
    positionMs: number;
    playing: boolean;
};
/**
 * 点播：把视频加到待播清单末尾。频道里的任何成员都可以发（不需要正在放映厅里），
 * 「仅房主可控制」打开时只有房主可以。`playNow` 为 true 时加完立刻播放第一条新加的。
 * 服务端把它折算成一条完整的 `queue_replace` 事件下发给所有人。
 */
export type QueueAddPayload = { items: WatchItem[]; playNow: boolean };
export type TrackPayload = { uid: string; positionMs: number };
export type PositionPayload = { positionMs: number };
export type TypingPayload = { on: boolean };
export type NudgePayload = { toUserId: string };
export type MemberJoinedPayload = { member: ChannelMember };
export type UserIdPayload = { userId: string };
export type StagePayload = { userId: string; stage: ChannelStageKind };
export type ChannelUpdatedPayload = {
    title?: string;
    hostOnlyControls?: boolean;
    vipSongPolicy?: ChannelVipSongPolicy;
    pinned?: number[];
};

/**
 * 事件类型。
 * - 控制（带 `stage`）：`queue_replace` / `track` / `play` / `pause` / `seek` / `tick`。
 *   `tick` 是「计时员」定期刷新进度锚点用的，不改变 `rev`。
 * - 聊天（`stage` 为 null）：`message` / `message_update` / `typing` / `nudge`。
 * - 成员与频道（服务端生成）：`member_joined` / `member_left` / `stage_joined` /
 *   `stage_left` / `host_changed` / `channel_updated` / `dissolved`。
 */
export type ChannelEventType =
    | 'queue_replace'
    | 'queue_add'
    | 'track'
    | 'play'
    | 'pause'
    | 'seek'
    | 'tick'
    | 'message'
    | 'message_update'
    | 'typing'
    | 'nudge'
    | 'member_joined'
    | 'member_left'
    | 'stage_joined'
    | 'stage_left'
    | 'host_changed'
    | 'channel_updated'
    | 'dissolved';

export type ChannelEvent = {
    /** 频道内单调递增；客户端用它做长轮询的 `since`。 */
    seq: number;
    /** 服务端时间（Unix 毫秒）。 */
    atMs: number;
    fromUserId: string;
    /** 控制事件带活动名；其余为 null。 */
    stage: ChannelStageKind | null;
    /** 发送方给的序号（同一个人在频道内单调递增）；服务端生成的事件为 null。 */
    clientSeq: number | null;
    type: ChannelEventType;
    payload: unknown;
};

// ---------------------------------------------------------------------------
// 聊天
// ---------------------------------------------------------------------------

/** 快捷表情的种类（界面用 lucide 线性图标渲染，不用 emoji 字符）。 */
export type ChannelReactionKind =
    | 'smile'
    | 'thumb'
    | 'heart'
    | 'hand'
    | 'party';

export const CHANNEL_REACTION_KINDS: readonly ChannelReactionKind[] = [
    'smile',
    'thumb',
    'heart',
    'hand',
    'party'
];

export type ChannelReaction = {
    kind: ChannelReactionKind;
    count: number;
    /** 点了这个回应的成员 user_id（界面据此判断「我点过」）。 */
    userIds: string[];
};

export type ChannelImageRef = {
    id: string;
    width: number;
    height: number;
};

/**
 * 一条消息。`activity` 是服务端生成的活动卡片（某人在放映厅播放了某个视频）。
 * `removed`：`recalled` = 发送者自己撤回；`deleted` = 房主删除。被移除的消息正文不再下发。
 */
export type ChannelMessage = {
    /** 与事件的 seq 相同。 */
    seq: number;
    fromUserId: string;
    kind: 'text' | 'image' | 'activity';
    atMs: number;
    text: string | null;
    image: ChannelImageRef | null;
    /** 活动卡片里的视频。 */
    item: WatchItem | null;
    replyTo: number | null;
    /** 被 @ 的成员 user_id。 */
    mentions: string[];
    reactions: ChannelReaction[];
    removed: 'recalled' | 'deleted' | null;
};

export type MessagePayload = { message: ChannelMessage };

export type ChannelChatItem = WatchItem | NeteaseTrack;

// ---------------------------------------------------------------------------
// 邀请与在线登记
// ---------------------------------------------------------------------------

/**
 * 收到的频道邀请。收件箱（`GET /inbox`）与旧版房间共用，所以字段沿用 snake_case、
 * 时间是 Unix 秒；用 `kind` 区分两种邀请。
 */
export type ChannelInvite = {
    id: string;
    kind: 'channel';
    channel_id: string;
    title: string;
    from_user_id: string;
    from_display_name: string;
    from_avatar_url: string;
    created_at: number;
    expires_at: number;
};

/** 旧版（2.40.0）发来的房间邀请：新版只能提示对方升级，不能加入。 */
export type LegacyRoomInvite = {
    id: string;
    kind: 'listen' | 'watch';
    room_id: string;
    title: string;
    from_user_id: string;
    from_display_name: string;
    from_avatar_url: string;
    created_at: number;
    expires_at: number;
};

export type InboxInvite = ChannelInvite | LegacyRoomInvite;

export function isChannelInvite(invite: InboxInvite): invite is ChannelInvite {
    return invite.kind === 'channel';
}

/** 在线登记（`POST /presence/lookup`）。 */
export type ChannelPresence = {
    user_id: string;
    display_name: string;
    avatar_url: string;
};

/** 我的 VRChat 身份（登记在线时上报）。 */
export type ChannelIdentity = {
    userId: string;
    displayName: string;
    avatarUrl: string;
};

// ---------------------------------------------------------------------------
// 接口的请求 / 响应
// ---------------------------------------------------------------------------

/** 建频道 / 加入频道 / 接受邀请的返回。 */
export type ChannelJoinResult = {
    channel: ChannelSnapshot;
    /** 频道内的接口用它做 `Authorization: Bearer`。 */
    memberToken: string;
    serverNowMs: number;
};

export type ChannelEventsResponse = {
    events: ChannelEvent[];
    channel: ChannelSnapshot;
    serverNowMs: number;
    /**
     * 客户端的 `since` 比事件日志的起点还早（掉线太久）时为 true：
     * 这时 `events` 是整份保留下来的日志，客户端应当清空本地状态重建。
     */
    reset: boolean;
};

/** 上报「我已经应用到哪一版、播到哪里」。 */
export type ChannelReportBody = {
    stage: ChannelStageKind;
    rev: number;
    positionMs: number;
    playing: boolean;
};

/** 放映厅播放器要提供给同步引擎的状态。 */
export type CinemaPlayerState = {
    /** 正在播放的那一条记录的 `uid`；没有加载任何视频时为 null。 */
    uid: string | null;
    bvid: string;
    cid: number | null;
    positionMs: number;
    durationMs: number;
    playing: boolean;
    /** `loading` = 正在取地址或缓冲；`blocked` = 浏览器拦住了自动播放，需要用户点一下。 */
    status: 'idle' | 'loading' | 'ready' | 'blocked' | 'error';
};

/** 同步引擎要求放映厅播放器做到的状态。 */
export type CinemaApplyState = {
    item: WatchItem | null;
    positionMs: number;
    playing: boolean;
};

/**
 * 放映厅播放器的适配器。放映厅页面在挂载播放器时注册、卸载时注销；
 * 「一起看」的同步引擎只认这个接口，不再借用小B站视频页的播放器。
 */
export type CinemaPlayerHandle = {
    getState(): CinemaPlayerState | null;
    applyState(state: CinemaApplyState): void;
    /** 本机播放状态变化时回调（已在播放器内部节流），返回注销函数。 */
    subscribe(listener: (state: CinemaPlayerState) => void): () => void;
};
