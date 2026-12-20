// 「群组频道」的云端契约（`/v1/party/group-channels/...`）。
//
// 一个 VRChat 群组对应一个长期存在的频道：聊天记录永久保留，只有「当前在线」的人占内存。
// 成员身份由「已在频道里的已核实成员的软件」代为核实（见证人模型），服务器自己没有
// VRChat 账号，所以客户端要额外做两件事：
//   1. 创建 / 加入前自己用 VRChat 核对「频道创建者就是群主」（防抢注）；
//   2. 收到收件箱里的 `group_verify` 条目时，用自己的 VRChat 登录查完再把结果交回服务器。
//
// 命名规则：线上字段一律 camelCase；只有收件箱（新旧共用的老接口）保持 snake_case。
// 约定文档：`group-channel-contract.md` v1（2026-12-19）。
//
// 一起听 / 放映厅（约定 §7）：活动的含义、事件推导规则与快照形状全部沿用临时频道
// （`../channel/channelProtocol.ts` 的 `StageSnapshot` / `ChannelMemberReport`），这里只多
// 一层「群组频道自己的活动事件」。服务器可能还没带上活动字段（活动从没被用过、或服务端
// 还没上线 §7），所以协议类型里它们是可选的；store 的 `active` 里一定是补齐后的值。

import type {
    ChannelMemberReport,
    ChannelReportBody,
    ChannelStageKind,
    StageSnapshot,
    StageState,
    WatchItem
} from '../channel/channelProtocol';
import type { StageControlEventType } from '../channel/stageSync';

export type {
    ChannelMemberReport,
    ChannelStageKind,
    StageSnapshot,
    StageState,
    WatchItem
};

export type GroupChannelRole = 'owner' | 'manager' | 'member';

export type GroupChannelInfo = {
    groupId: string;
    title: string; // 频道名，默认取群组名
    groupName: string;
    groupIconUrl: string | null;
    createdByUserId: string;
    createdAtMs: number;
    hostOnlyControls: boolean;
    vipSongPolicy: 'skip' | 'trial';
    /**
     * 「加入频道前核实群成员身份」。关闭（默认）时新成员可以直接加入；打开后新成员第一次
     * 进入需要频道里有已核实的成员在线来核实。旧服务器不返回这个字段，所以是可选的。
     */
    verifyRequired?: boolean;
    pinned: number[]; // 置顶消息的 seq，最多 5 个，新的在前
    memberCount: number; // 已核实的成员总数
    lastSeq: number; // 最新消息 seq（0 = 还没有消息）
};

export type GroupChannelMember = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    role: GroupChannelRole;
    joinedAtMs: number;
};

/** 当前在线的成员（不含 joinedAtMs）。上限 1000。 */
export type GroupChannelPresent = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    role: GroupChannelRole;
};

export type GroupChannelSender = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    role: GroupChannelRole; // 发消息当时的角色
};

export type GroupCardType = 'announcement' | 'instance' | 'event';

export type GroupCard = {
    type: GroupCardType;
    key: string; // 去重键：公告 = 公告 id；开房 = location + 开房时间；活动 = 活动 id
    title: string; // ≤ 120 字
    text: string; // ≤ 1000 字
    location: string | null; // 开房卡片：实例 location（wrld_…:12345），有它才显示「加入」
    worldId: string | null;
    worldName: string | null;
    atMs: number; // 事件发生时间
};

export type GroupImageRef = {
    imageId: string;
    mime: string;
    width: number;
    height: number;
    expired: boolean; // 因总量上限被清理
};

export type GroupChannelMessage = {
    seq: number; // 频道内递增，从 1 开始
    atMs: number;
    from: GroupChannelSender;
    kind: 'text' | 'image' | 'card' | 'system';
    text: string; // 文字消息 / 卡片的 text；图片为空字符串；系统行为说明文字
    image: GroupImageRef | null;
    card: GroupCard | null;
    replyTo: number | null; // 被回复消息的 seq
    mentions: string[]; // 被 @ 的 userId
    reactions: Record<string, string[]>; // 表情 -> userId 列表
    removed: 'recalled' | 'deleted' | null;
};

export type GroupChannelEvent =
    | {
          seq: number;
          atMs: number;
          type: 'message';
          message: GroupChannelMessage;
      }
    | {
          seq: number;
          atMs: number;
          type: 'message_update';
          message: GroupChannelMessage;
      }
    | { seq: number; atMs: number; type: 'channel_updated' }
    | { seq: number; atMs: number; type: 'presence' } // 在线名单变了，客户端用响应里的 present
    | GroupChannelStageEvent;

// ---------------------------------------------------------------------------
// 一起听 / 放映厅（约定 §7）
// ---------------------------------------------------------------------------

/**
 * 活动状态变化的事件。每一次变化（进入 / 退出活动、整单替换、点播、切歌、播放暂停、
 * 跳进度）都写一条持久化事件，`snapshot` 是变化之后的完整活动快照，所以断线重连或后来
 * 的人按 `since` 补拉就能拿到最新状态；`tick` 上报不写事件。
 */
export type GroupChannelStageEvent = {
    seq: number;
    atMs: number;
    type: 'stage';
    stage: ChannelStageKind;
    fromUserId: string;
    /** 发送方给的序号（同一个人在频道内单调递增）；服务端生成的事件为 null。 */
    clientSeq: number | null;
    /** 触发这次变化的控制类型（`queue_replace` / `queue_add` / `track` / `play` / `pause` / `seek` …）。 */
    control: string;
    snapshot: StageSnapshot;
};

/** 群组频道里可以发的控制事件：临时频道的几种，加上放映厅点播用的 `queue_add`。 */
export type GroupChannelControlType = StageControlEventType | 'queue_add';

/** `POST /{groupId}/events` 的请求体。 */
export type GroupChannelControlInput = {
    stage: ChannelStageKind;
    /** 发送方给的序号：同一个人在频道内单调递增（由控制器分配）。 */
    clientSeq: number;
    type: GroupChannelControlType;
    payload: unknown;
};

/** 控制器对外的 `sendControl` 入参：`clientSeq` 由控制器按人单调递增地分配。 */
export type GroupChannelControlDraft = Omit<
    GroupChannelControlInput,
    'clientSeq'
>;

/** `POST /{groupId}/report` 的请求体（与临时频道的上报体完全相同）。 */
export type GroupChannelReportInput = ChannelReportBody;

export type GroupChannelMe = {
    userId: string;
    role: GroupChannelRole;
    mutedUntilMs: number | null;
    lastReadSeq: number;
    /** 我正在参加的活动；没参加为 null（服务器没带这个字段时按 null 处理）。 */
    stage?: ChannelStageKind | null;
    /** 最近一次同步上报（没上报过为 null）。 */
    report?: ChannelMemberReport | null;
    /** 服务端按上报算出来的「是否已跟上」（同步判定沿用临时频道的 2500ms 容差）。 */
    synced?: boolean;
};

export type GroupChannelSnapshot = {
    channel: GroupChannelInfo;
    me: GroupChannelMe;
    present: GroupChannelPresent[];
    recent: GroupChannelMessage[]; // 最新的 50 条，按 seq 升序
    unread: number; // max(0, lastSeq - lastReadSeq)
    eventSeq: number;
    /** 一起听的活动快照（服务器没带时按「空活动」处理）。 */
    listen?: StageSnapshot;
    /** 放映厅的活动快照（服务器没带时按「空活动」处理）。 */
    watch?: StageSnapshot;
};

/** 活动快照缺失 / 字段不合法时补成的「空活动」。 */
export const EMPTY_GROUP_STAGE_SNAPSHOT: StageSnapshot = {
    state: null,
    rev: 0,
    anchorServerMs: 0,
    participants: []
};

/** 把服务器给的活动快照整理成一定能用的形状（缺的字段按空活动补）。 */
export function normalizeGroupStageSnapshot(value: unknown): StageSnapshot {
    if (value === null || typeof value !== 'object') {
        return { ...EMPTY_GROUP_STAGE_SNAPSHOT, participants: [] };
    }
    const raw = value as Partial<StageSnapshot>;
    const participants = Array.isArray(raw.participants)
        ? raw.participants.map((userId) => String(userId))
        : [];
    const rev = Number(raw.rev);
    const anchorServerMs = Number(raw.anchorServerMs);
    const state =
        raw.state !== null && typeof raw.state === 'object'
            ? (raw.state as StageState)
            : null;
    return {
        state,
        rev: Number.isFinite(rev) && rev > 0 ? Math.floor(rev) : 0,
        anchorServerMs: Number.isFinite(anchorServerMs) ? anchorServerMs : 0,
        participants
    };
}

/** 这个活动名是不是合法（其余一律按「没参加」处理）。 */
export function normalizeGroupStageKind(
    value: unknown
): ChannelStageKind | null {
    return value === 'listen' || value === 'watch' ? value : null;
}

/** 这条事件是不是活动事件（`type: 'stage'`）。 */
export function isGroupChannelStageEvent(
    event: unknown
): event is GroupChannelStageEvent {
    if (event === null || typeof event !== 'object') {
        return false;
    }
    const candidate = event as Partial<GroupChannelStageEvent>;
    return (
        candidate.type === 'stage' &&
        normalizeGroupStageKind(candidate.stage) !== null &&
        candidate.snapshot !== null &&
        typeof candidate.snapshot === 'object'
    );
}

export type GroupChannelListItem = {
    groupId: string;
    title: string;
    groupName: string;
    groupIconUrl: string | null;
    role: GroupChannelRole;
    memberCount: number;
    presentCount: number;
    lastSeq: number;
    lastReadSeq: number;
    unread: number;
    muted: boolean;
    lastMessage: {
        text: string;
        atMs: number;
        from: GroupChannelSender;
    } | null;
    /**
     * 我的核实过期了（超过 30 天）：这一项不带 `lastMessage`、`unread` 为 0，
     * 界面显示「需要重新核实」，点了调 `join(groupId)`。
     */
    reverifyRequired?: boolean;
    /** 可选：服务端按上报算出的「我是否已跟上活动」（约定 §7.1）。 */
    synced?: boolean;
};

/** 核实请求下发给核实人时用的收件箱条目（走现有 GET /v1/party/inbox 长轮询）。 */
export type GroupVerifyInboxItem = {
    id: string;
    kind: 'group_verify';
    group_id: string; // 收件箱是新旧共用的接口，保持 snake_case
    group_name: string;
    request_id: string;
    target_user_id: string;
    target_display_name: string;
    created_at: number;
    expires_at: number; // 创建后 30 秒
};

// ---------------------------------------------------------------------------
// 邀请进入频道（约定 §9）
// ---------------------------------------------------------------------------

/** `POST /{groupId}/invites` 发出去的那条邀请（线上形状，camelCase）。 */
export type GroupChannelInvite = {
    id: string; // "gci_" + 16 位十六进制
    groupId: string;
    groupName: string;
    groupIconUrl: string | null;
    channelTitle: string;
    fromUserId: string;
    fromDisplayName: string;
    fromAvatarUrl: string | null;
    toUserId: string;
    createdAtMs: number;
    expiresAtMs: number;
};

/** 「邀请进入频道」下发到收件箱的条目（约定 §9；收件箱保持 snake_case）。 */
export type GroupChannelInviteInboxItem = {
    id: string;
    kind: 'group_channel_invite';
    group_id: string;
    group_name: string;
    group_icon_url: string | null;
    channel_title: string;
    from_user_id: string;
    from_display_name: string;
    from_avatar_url: string | null;
    to_user_id: string;
    created_at: number; // 秒（和频道邀请条目一致）
    expires_at: number; // 秒；默认 300 秒后过期
};

// ---------------------------------------------------------------------------
// 错误码
// ---------------------------------------------------------------------------

/**
 * 操作失败的原因。界面把它翻译成一句话（`view.channel_group.errors.<原因>`）。
 *
 * 线上通用错误码（`unauthorized` / `rate_limited` / `not_found` / `forbidden` /
 * `too_large` / `busy` / `verify_unavailable` / `verify_timeout` / `already_exists` /
 * `not_a_member` / `banned` / `muted` / `reverify_required`）
 * + 活动相关的两个（`host_only` = 开了「仅房主可控制」而我不是群主 / 管理员；
 * `not_in_stage` = 我不在这个活动里）
 * + 邀请进入频道的三个（约定 §9：`target_offline` = 对方没有在线的频道登记 /
 * `target_outdated` = 对方客户端协议太旧 / `target_banned` = 对方已被这个频道封禁）
 * + 只在客户端用的 `creator_not_owner` / `presence_disabled`（拿不到频道的
 * `party_token`：一张卡密可能绑定多个 VRChat 账号，服务器分不出是哪个账号，所以必须带
 * `party_token`；「允许好友找到我」没打开时就是这个错）
 * + 客户端自己加的四种（没登录 / 没配卡密 / 网络 / 未知）。
 */
export type GroupChannelErrorCode =
    | 'not_logged_in'
    | 'not_configured'
    | 'network'
    | 'unknown'
    | 'unauthorized'
    | 'rate_limited'
    | 'not_found'
    | 'forbidden'
    | 'host_only'
    | 'not_in_stage'
    | 'too_large'
    | 'busy'
    | 'verify_unavailable'
    | 'verify_timeout'
    | 'already_exists'
    | 'not_a_member'
    | 'banned'
    | 'muted'
    | 'reverify_required'
    | 'target_offline'
    | 'target_outdated'
    | 'target_banned'
    | 'creator_not_owner'
    | 'presence_disabled'
    | 'export_truncated';

/** 核实结果提交失败（请求已过期）时接口层用的错误种类，不进界面错误码。 */
export type GroupChannelApiErrorKind = GroupChannelErrorCode | 'expired';

// ---------------------------------------------------------------------------
// 查询频道是否存在
// ---------------------------------------------------------------------------

/** `GET /lookup` 的单条结果：频道存在（附带创建者等）或不存在的群。 */
export type LookupEntry =
    | {
          exists: true;
          title: string;
          groupName: string;
          groupIconUrl: string | null;
          createdByUserId: string;
          memberCount: number;
          joined: boolean;
          /** 我的核实过期了：这时 `joined` 为 false，界面显示「需要重新核实」。 */
          reverifyRequired?: boolean;
      }
    | { exists: false };

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 云端根路径下的接口前缀。 */
export const GROUP_CHANNEL_API_PREFIX = '/v1/party/group-channels';

/**
 * 长轮询的 `wait_seconds`。
 *
 * 与频道一致：出网通道只设了 `connect_timeout(10s)` 与 `read_timeout(30s)`，长轮询挂起
 * 期间服务端一个字节都不发，所以必须远小于 30 秒。取 12 秒。
 */
export const GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS = 12;

/** 单页历史消息条数（服务端 limit 1–100）。 */
export const GROUP_CHANNEL_HISTORY_PAGE = 50;

/** 「我已核实加入的群组频道」列表的单页条数（`GET /?offset=&limit=`）。 */
export const GROUP_CHANNEL_LIST_PAGE = 200;

/** 列表最多翻多少页（防止服务端一直返回 hasMore 时死循环）。 */
export const GROUP_CHANNEL_LIST_MAX_PAGES = 50;

/** 导出（备份）时单页条数（服务端 limit ≤ 500）。 */
export const GROUP_CHANNEL_EXPORT_PAGE = 500;

/** 导出时最多翻多少页（防止服务端一直返回 hasMore 时死循环）。 */
export const GROUP_CHANNEL_EXPORT_MAX_PAGES = 400;

/** 批量查询频道是否存在时单次请求的群 id 上限（服务端限制）。 */
export const GROUP_CHANNEL_LOOKUP_BATCH_SIZE = 100;

/** 加入时等待核实人答复的秒数（服务端 0–25，默认 20）。 */
export const GROUP_CHANNEL_JOIN_WAIT_SECONDS = 20;

/** 参加活动时每隔这么久上报一次进度（约定 §7.2：参加者每 5 秒一次）。 */
export const GROUP_CHANNEL_REPORT_INTERVAL_MS = 5000;

/** 参加活动时引擎每秒被驱动一次（进度对齐、计时员）。 */
export const GROUP_CHANNEL_STAGE_TICK_INTERVAL_MS = 1000;

/** 置顶消息条数上限。 */
export const GROUP_CHANNEL_MAX_PINNED = 5;

/** 文字消息字数上限。 */
export const GROUP_CHANNEL_MAX_MESSAGE_CHARS = 1000;

/** 频道名长度上限。 */
export const GROUP_CHANNEL_MAX_TITLE_CHARS = 40;

/** 单张聊天图片的字节上限（服务端 256KB；比临时频道的 300KB 严）。 */
export const GROUP_CHANNEL_IMAGE_MAX_BYTES = 256 * 1024;

/** 本机最多保留多少条已加载的消息（超出的旧历史丢掉，需要时再「加载更早」）。 */
export const GROUP_CHANNEL_MAX_LOADED_MESSAGES = 2000;

/** 群组频道页的路由前缀。 */
export const GROUP_CHANNEL_ROUTE_PREFIX = '/channel/group';

/** 某个群组的频道页路由。 */
export function buildGroupChannelRoute(groupId: string): string {
    return `${GROUP_CHANNEL_ROUTE_PREFIX}/${encodeURIComponent(String(groupId ?? '').trim())}`;
}

/** 我的 VRChat 身份：用户 ID、昵称、头像（创建 / 加入时上报给云端）。 */
export type GroupChannelIdentity = {
    userId: string;
    displayName: string;
    avatarUrl: string;
};

/** 创建 / 加入时界面带过来的资料；缺省字段由控制器用当前身份与 VRChat 群组资料补齐。 */
export type GroupChannelProfile = {
    displayName?: string;
    avatarUrl?: string | null;
    groupName?: string;
    groupIconUrl?: string | null;
};

/** 核实人提交给服务器的结果（`POST /verify`）。 */
export type GroupVerifySubmission = {
    requestId: string;
    groupId: string;
    targetUserId: string;
    isMember: boolean;
    isOwner: boolean;
    isManager: boolean;
    roleIds: string[];
};

/** 收件箱条目里属于本模块的那一种（其余交给频道控制器）。 */
export function isGroupVerifyInboxItem(
    value: unknown
): value is GroupVerifyInboxItem {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const item = value as Partial<GroupVerifyInboxItem>;
    return item.kind === 'group_verify';
}

/** 收件箱条目里「邀请进入频道」的那一种（约定 §9）。 */
export function isGroupChannelInviteInboxItem(
    value: unknown
): value is GroupChannelInviteInboxItem {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const item = value as Partial<GroupChannelInviteInboxItem>;
    return item.kind === 'group_channel_invite';
}
