// 「一起听 / 一起看」的界面状态（zustand）。
//
// 只放界面要读的东西；凭证、轮询循环、事件序号这些会话状态在 `partyService` 里。
// 唯一的持久化项是「允许好友找到我」开关，用 `@/lib/browserStorage` 存。

import { create } from 'zustand';

import {
    readStoredText,
    removeStored,
    writeStoredText
} from '@/lib/browserStorage';

import type {
    PartyChatEntry,
    PartyPresence,
    PartyRoom,
    PartySyncStatus
} from './partyTypes';

export const PARTY_STORAGE_KEYS = {
    discoverable: 'vrcx-0:party:discoverable'
} as const;

/** 聊天区最多保留多少行。 */
export const PARTY_CHAT_LIMIT = 200;

/**
 * 登记状态：没开 / 正在登记 / 已在线 / 失败（会退避重试）/
 * conflict（这个 VRChat 身份已绑定到另一个云端凭证，重试无效）。
 */
export type PartyPresenceStatus =
    | 'off'
    | 'connecting'
    | 'online'
    | 'error'
    | 'conflict';

/** 正在进行的房间操作（按钮上显示「进行中」）。 */
export type PartyBusyAction = 'creating' | 'joining' | 'leaving' | null;

export type PartyStoreState = {
    /** 「允许同样使用 VRCX_DLC0 的好友找到我」开关（持久化）。 */
    enabled: boolean;
    panelOpen: boolean;
    presenceStatus: PartyPresenceStatus;
    onlineFriends: PartyPresence[];
    onlineFriendsLoading: boolean;
    /** 最近一次在线好友查询失败（面板显示错误并提供重试，而不是「没有好友」）。 */
    onlineFriendsError: boolean;
    room: PartyRoom | null;
    syncStatus: PartySyncStatus;
    chat: PartyChatEntry[];
    busy: PartyBusyAction;
    /** 正在发邀请的好友 id。 */
    invitingUserId: string | null;

    setEnabled: (enabled: boolean) => void;
    setPanelOpen: (open: boolean) => void;
    setPresenceStatus: (status: PartyPresenceStatus) => void;
    setOnlineFriends: (friends: PartyPresence[]) => void;
    setOnlineFriendsLoading: (loading: boolean) => void;
    setOnlineFriendsError: (failed: boolean) => void;
    setRoom: (room: PartyRoom | null) => void;
    setSyncStatus: (status: PartySyncStatus) => void;
    appendChat: (entry: PartyChatEntry) => void;
    /** 改某一条聊天记录（发送状态）。 */
    updateChat: (id: string, patch: Partial<PartyChatEntry>) => void;
    setBusy: (busy: PartyBusyAction) => void;
    setInvitingUserId: (userId: string | null) => void;
    /** 清掉与当前身份相关的会话状态（账号切换 / 关闭开关 / 下线）。 */
    resetSession: () => void;
};

function readPersistedEnabled(): boolean {
    try {
        return readStoredText(PARTY_STORAGE_KEYS.discoverable) === '1';
    } catch {
        return false;
    }
}

function persistEnabled(enabled: boolean): void {
    try {
        if (enabled) {
            writeStoredText(PARTY_STORAGE_KEYS.discoverable, '1');
        } else {
            removeStored(PARTY_STORAGE_KEYS.discoverable);
        }
    } catch {
        // 本地存储不可用时只影响「下次启动记不住开关」，不影响本次使用
    }
}

export const usePartyStore = create<PartyStoreState>()((set, get) => ({
    enabled: readPersistedEnabled(),
    panelOpen: false,
    presenceStatus: 'off',
    onlineFriends: [],
    onlineFriendsLoading: false,
    onlineFriendsError: false,
    room: null,
    syncStatus: 'synced',
    chat: [],
    busy: null,
    invitingUserId: null,

    setEnabled(enabled) {
        const next = Boolean(enabled);
        if (get().enabled === next) {
            return;
        }
        persistEnabled(next);
        set({ enabled: next });
    },
    setPanelOpen(open) {
        set({ panelOpen: Boolean(open) });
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
    setRoom(room) {
        set({ room });
    },
    setSyncStatus(status) {
        if (get().syncStatus !== status) {
            set({ syncStatus: status });
        }
    },
    appendChat(entry) {
        const chat = [...get().chat, entry];
        set({
            chat:
                chat.length > PARTY_CHAT_LIMIT
                    ? chat.slice(chat.length - PARTY_CHAT_LIMIT)
                    : chat
        });
    },
    updateChat(id, patch) {
        const chat = get().chat;
        const index = chat.findIndex((entry) => entry.id === id);
        if (index < 0) {
            return;
        }
        const next = [...chat];
        next[index] = { ...next[index], ...patch };
        set({ chat: next });
    },
    setBusy(busy) {
        if (get().busy !== busy) {
            set({ busy });
        }
    },
    setInvitingUserId(userId) {
        if (get().invitingUserId !== userId) {
            set({ invitingUserId: userId });
        }
    },
    resetSession() {
        set({
            presenceStatus: 'off',
            onlineFriends: [],
            onlineFriendsLoading: false,
            onlineFriendsError: false,
            room: null,
            syncStatus: 'synced',
            chat: [],
            busy: null,
            invitingUserId: null
        });
    }
}));

export type PartyStoreApi = Pick<
    typeof usePartyStore,
    'getState' | 'setState' | 'subscribe'
>;

/** 仅测试用：把 store 恢复成初始状态（不改本地存储里的开关）。 */
export function resetPartyStoreForTests(): void {
    usePartyStore.setState({
        enabled: false,
        panelOpen: false,
        presenceStatus: 'off',
        onlineFriends: [],
        onlineFriendsLoading: false,
        onlineFriendsError: false,
        room: null,
        syncStatus: 'synced',
        chat: [],
        busy: null,
        invitingUserId: null
    });
}
