// 「频道」的界面状态（zustand）。
//
// 只放界面要读的东西和纯 setter；凭证、轮询、发送排队、同步引擎这些会话状态
// 都在 `channelController.ts`。界面通过 `channelController` 的方法发起操作，
// 通过这里的 store 读取结果。
//
// 持久化的只有三样：「允许好友找到我」开关（沿用旧版的存储键，老用户打开过就还是打开）、
// 最近频道列表、每个频道的已读位置。

import { create } from 'zustand';

import {
    readStoredText,
    removeStored,
    writeStoredText
} from '@/lib/browserStorage';

import type {
    ChannelInvite,
    ChannelMessage,
    ChannelPresence,
    ChannelSnapshot,
    ChannelStageKind,
    InboxInvite,
    LegacyRoomInvite,
    StageSnapshot
} from './channelProtocol';

export const CHANNEL_STORAGE_KEYS = {
    /** 「允许同样使用 VRCX_DLC0 的好友找到我」。键名沿用旧版，升级后开关状态不丢。 */
    discoverable: 'vrcx-0:party:discoverable',
    recent: 'vrcx-0:channel:recent',
    /** 每个频道一条：已读到的消息 seq。 */
    lastRead: 'vrcx-0:channel:last-read'
} as const;

/** 频道页与放映厅页的路由。左侧导航只注册频道页；放映厅从频道内进入。 */
export const CHANNEL_ROUTE = '/channel';
export const CINEMA_ROUTE = '/channel/cinema';

export const CHANNEL_MAX_MEMBERS = 20;
/** 频道播放清单 / 待播清单的长度上限（与服务端一致）。 */
export const CHANNEL_MAX_QUEUE = 500;
export const CHANNEL_MAX_MESSAGE_CHARS = 1000;
export const CHANNEL_MAX_PINNED = 5;

export type ChannelPresenceStatus =
    | 'off'
    | 'connecting'
    | 'online'
    | 'error'
    | 'conflict';

/** 与云端的连接情况（长轮询是否正常）。 */
export type ChannelConnection =
    | 'off'
    | 'connecting'
    | 'online'
    | 'reconnecting';

/** 某个活动的同步情况（「已同步 / 同步中 / 连接中断」）。 */
export type ChannelStageSyncView = {
    status: 'synced' | 'syncing' | 'reconnecting';
    /** 本机进度与大家进度相差的毫秒数；没参加或无法判断时为 null。 */
    driftMs: number | null;
};

/** 正在进行的频道操作（按钮上显示「进行中」）。 */
export type ChannelBusy = 'creating' | 'joining' | 'leaving' | null;

/** 操作失败的原因。界面把它翻译成一句话（`view.channel.errors.*`）。 */
export type ChannelErrorCode =
    | 'not_logged_in'
    | 'not_configured'
    | 'network'
    | 'rate_limited'
    | 'too_large'
    | 'image_limit'
    | 'queue_too_long'
    | 'not_found'
    | 'gone'
    | 'forbidden'
    | 'host_only'
    | 'not_in_stage'
    | 'conflict'
    | 'target_offline'
    | 'target_outdated'
    | 'unknown';

export type ChannelResult =
    | { ok: true }
    | { ok: false; code: ChannelErrorCode };

export type ChannelJoinOutcome =
    | { ok: true; channel: ChannelSnapshot }
    | { ok: false; code: ChannelErrorCode };

/**
 * 系统行（居中的灰色小字）：成员进出频道、房主变更、戳一戳、消息被撤回 / 删除。
 * 它们由控制器根据频道事件生成，`fromUserId` 是这件事发生在谁身上。
 */
export type ChannelSystemLineType =
    | 'joined'
    | 'left'
    | 'host_changed'
    | 'nudge'
    | 'recalled'
    | 'deleted';

export type ChannelChatMessage = ChannelMessage & {
    /** 本地先显示的那一条的临时 id；服务器确认后按 seq 合并。 */
    localId?: string;
    pending?: boolean;
    failed?: boolean;
    /** 有这个字段就是系统行，界面按居中灰字渲染（不显示正文）。 */
    system?: {
        type: ChannelSystemLineType;
        /** 戳一戳的对象。 */
        targetUserId?: string;
    };
};

export type RecentChannel = {
    id: string;
    code: string;
    title: string;
    memberCount: number;
    visitedAtMs: number;
};

export type ChannelStoreState = {
    /** 「允许同样使用 VRCX_DLC0 的好友找到我」开关（持久化）。 */
    enabled: boolean;
    presenceStatus: ChannelPresenceStatus;
    onlineFriends: ChannelPresence[];
    onlineFriendsLoading: boolean;
    onlineFriendsError: boolean;
    /** 正在给哪个好友发邀请。 */
    invitingUserId: string | null;
    channel: ChannelSnapshot | null;
    /** 云端时间 − 本机时间（毫秒）；没连上时为 null。 */
    clockOffsetMs: number | null;
    connection: ChannelConnection;
    /** 我正在参加的活动；没参加为 null。 */
    myStage: ChannelStageKind | null;
    stageSync: Record<ChannelStageKind, ChannelStageSyncView>;
    /** 频道消息，按 seq 升序；本地待确认的消息排在末尾。 */
    messages: ChannelChatMessage[];
    typingUserIds: string[];
    /** 已发出、还没被服务器确认的消息数。 */
    pendingSends: number;
    /** 收件箱里的邀请（频道邀请与旧版房间邀请）。 */
    invites: InboxInvite[];
    recentChannels: RecentChannel[];
    /** 在聊天页已经读到的消息 seq。 */
    lastReadSeq: number;
    busy: ChannelBusy;
    /** 最近一次操作失败的原因；成功或界面展示后清空。 */
    error: ChannelErrorCode | null;

    setEnabled: (enabled: boolean) => void;
    setPresenceStatus: (status: ChannelPresenceStatus) => void;
    setOnlineFriends: (friends: ChannelPresence[]) => void;
    setOnlineFriendsLoading: (loading: boolean) => void;
    setOnlineFriendsError: (failed: boolean) => void;
    setInvitingUserId: (userId: string | null) => void;
    setChannel: (channel: ChannelSnapshot | null) => void;
    setClockOffsetMs: (offsetMs: number | null) => void;
    setConnection: (connection: ChannelConnection) => void;
    setMyStage: (stage: ChannelStageKind | null) => void;
    setStageSync: (stage: ChannelStageKind, view: ChannelStageSyncView) => void;
    setMessages: (messages: ChannelChatMessage[]) => void;
    setTypingUserIds: (userIds: string[]) => void;
    setPendingSends: (count: number) => void;
    setInvites: (invites: InboxInvite[]) => void;
    setRecentChannels: (recent: RecentChannel[]) => void;
    setLastReadSeq: (seq: number) => void;
    setBusy: (busy: ChannelBusy) => void;
    setError: (error: ChannelErrorCode | null) => void;
    /** 清掉与当前身份相关的会话状态（账号切换 / 关闭开关 / 下线 / 频道解散）。 */
    resetSession: () => void;
};

function readPersistedEnabled(): boolean {
    try {
        return readStoredText(CHANNEL_STORAGE_KEYS.discoverable) === '1';
    } catch {
        return false;
    }
}

function persistEnabled(enabled: boolean): void {
    try {
        if (enabled) {
            writeStoredText(CHANNEL_STORAGE_KEYS.discoverable, '1');
        } else {
            removeStored(CHANNEL_STORAGE_KEYS.discoverable);
        }
    } catch {
        // 本地存储不可用时只影响「下次启动记不住开关」，不影响本次使用
    }
}

const initialStageSync = (): Record<
    ChannelStageKind,
    ChannelStageSyncView
> => ({
    listen: { status: 'synced', driftMs: null },
    watch: { status: 'synced', driftMs: null }
});

export const useChannelStore = create<ChannelStoreState>()((set, get) => ({
    enabled: readPersistedEnabled(),
    presenceStatus: 'off',
    onlineFriends: [],
    onlineFriendsLoading: false,
    onlineFriendsError: false,
    invitingUserId: null,
    channel: null,
    clockOffsetMs: null,
    connection: 'off',
    myStage: null,
    stageSync: initialStageSync(),
    messages: [],
    typingUserIds: [],
    pendingSends: 0,
    invites: [],
    recentChannels: [],
    lastReadSeq: 0,
    busy: null,
    error: null,

    setEnabled(enabled) {
        const next = Boolean(enabled);
        if (get().enabled === next) {
            return;
        }
        persistEnabled(next);
        set({ enabled: next });
    },
    setPresenceStatus(status) {
        if (get().presenceStatus !== status) {
            set({ presenceStatus: status });
        }
    },
    setOnlineFriends(friends) {
        set({ onlineFriends: friends });
    },
    setOnlineFriendsLoading(loading) {
        if (get().onlineFriendsLoading !== loading) {
            set({ onlineFriendsLoading: loading });
        }
    },
    setOnlineFriendsError(failed) {
        if (get().onlineFriendsError !== failed) {
            set({ onlineFriendsError: failed });
        }
    },
    setInvitingUserId(userId) {
        if (get().invitingUserId !== userId) {
            set({ invitingUserId: userId });
        }
    },
    setChannel(channel) {
        set({ channel });
    },
    setClockOffsetMs(offsetMs) {
        set({ clockOffsetMs: offsetMs });
    },
    setConnection(connection) {
        if (get().connection !== connection) {
            set({ connection });
        }
    },
    setMyStage(stage) {
        if (get().myStage !== stage) {
            set({ myStage: stage });
        }
    },
    setStageSync(stage, view) {
        const current = get().stageSync[stage];
        if (
            current.status === view.status &&
            current.driftMs === view.driftMs
        ) {
            return;
        }
        set({
            stageSync: { ...get().stageSync, [stage]: view }
        });
    },
    setMessages(messages) {
        set({ messages });
    },
    setTypingUserIds(userIds) {
        set({ typingUserIds: userIds });
    },
    setPendingSends(count) {
        if (get().pendingSends !== count) {
            set({ pendingSends: count });
        }
    },
    setInvites(invites) {
        set({ invites });
    },
    setRecentChannels(recent) {
        set({ recentChannels: recent });
    },
    setLastReadSeq(seq) {
        if (get().lastReadSeq !== seq) {
            set({ lastReadSeq: seq });
        }
    },
    setBusy(busy) {
        if (get().busy !== busy) {
            set({ busy });
        }
    },
    setError(error) {
        if (get().error !== error) {
            set({ error });
        }
    },
    resetSession() {
        set({
            channel: null,
            clockOffsetMs: null,
            connection: 'off',
            myStage: null,
            stageSync: initialStageSync(),
            messages: [],
            typingUserIds: [],
            pendingSends: 0,
            invites: [],
            lastReadSeq: 0,
            busy: null
        });
    }
}));

/** 仅测试用：把 store 恢复成初始状态（不改本地存储里的开关）。 */
export function resetChannelStoreForTests(): void {
    useChannelStore.setState({
        enabled: false,
        presenceStatus: 'off',
        onlineFriends: [],
        onlineFriendsLoading: false,
        onlineFriendsError: false,
        invitingUserId: null,
        channel: null,
        clockOffsetMs: null,
        connection: 'off',
        myStage: null,
        stageSync: initialStageSync(),
        messages: [],
        typingUserIds: [],
        pendingSends: 0,
        invites: [],
        recentChannels: [],
        lastReadSeq: 0,
        busy: null,
        error: null
    });
}

export type { ChannelInvite, LegacyRoomInvite, StageSnapshot };
