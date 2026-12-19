// 「群组频道」的界面状态（zustand）。
//
// 只放界面要读的东西和纯 setter；凭证、轮询、发送排队、核实人处理这些会话状态都在
// `groupChannelController.ts`。界面通过 `groupChannelController` 的方法发起操作，
// 通过这里的 store 读取结果。
//
// 不做持久化：已读位置在服务端（`POST /{groupId}/read`），频道列表每次启动重新拉，
// 打开的频道本来就要重新取快照。

import { create } from 'zustand';

import type { ChannelStageSyncView } from '../channel/channelStore';
import {
    GROUP_CHANNEL_MAX_LOADED_MESSAGES,
    normalizeGroupStageKind,
    normalizeGroupStageSnapshot,
    type ChannelStageKind,
    type GroupChannelErrorCode,
    type GroupChannelInfo,
    type GroupChannelListItem,
    type GroupChannelMessage,
    type GroupChannelPresent,
    type GroupChannelSnapshot,
    type LookupEntry,
    type StageSnapshot
} from './groupChannelProtocol';

/** 两个活动的同步情况初始值（没参加任何活动时就是「已同步」）。 */
function initialStageSync(): Record<ChannelStageKind, ChannelStageSyncView> {
    return {
        listen: { status: 'synced', driftMs: null },
        watch: { status: 'synced', driftMs: null }
    };
}

/**
 * 这份活动快照能不能盖掉现有的。
 *
 * 同一个活动里 `rev` 只增不减：迟到的旧响应（进度上报 / 控制事件的返回 / 快照刷新）
 * 不能把已经收到的更新状态拉回去。`rev` 相同的照收（参加者名单变化不一定加 `rev`）。
 */
function acceptsStageSnapshot(
    current: StageSnapshot | null | undefined,
    next: StageSnapshot
): boolean {
    if (!current) {
        return true;
    }
    return next.rev >= current.rev;
}

/** 我在当前频道里的活动状态（`active.me`）。 */
export type GroupChannelActiveMe = {
    /** 我正在参加的活动；没参加为 null。 */
    stage: ChannelStageKind | null;
    /** 服务端按上报算出来的「是否已跟上」。 */
    synced: boolean;
};

/** 当前打开的频道。消息按 seq 存字典，`order` 是升序的 seq 列表。 */
export type GroupChannelActiveState = {
    groupId: string;
    /** 打开频道时一定带着一份快照（`active` 为 null 才表示没打开）。 */
    snapshot: GroupChannelSnapshot;
    messages: Record<number, GroupChannelMessage>;
    order: number[];
    present: GroupChannelPresent[];
    /** 顶部「加载更早的消息」还能不能点。 */
    hasOlder: boolean;
    loadingOlder: boolean;
    unread: number;
    /** 一起听的活动快照（快照里没带时补成空活动）。 */
    listen: StageSnapshot;
    /** 放映厅的活动快照（快照里没带时补成空活动）。 */
    watch: StageSnapshot;
    /** 我在这个频道里的活动状态。 */
    me: GroupChannelActiveMe;
    /**
     * 云端时间 − 本机时间（毫秒）；还没从活动事件里估出来时为 null。
     * 控制器打开频道后一定会写；可选只是为了不挡着按旧形状构造 `active` 的界面测试。
     */
    clockOffsetMs?: number | null;
    /** 两个活动的同步情况（客户端按同步引擎算出来的）。 */
    stageSync?: Record<ChannelStageKind, ChannelStageSyncView>;
};

/** 正在创建 / 加入哪个群组的频道，以及失败原因。 */
export type GroupChannelJoiningState = {
    groupId: string;
    status: 'idle' | 'creating' | 'verifying' | 'joining';
    error: GroupChannelErrorCode | null;
};

/**
 * 会话被服务器终止的原因（被封禁 / 已经不是成员 / 被移出频道）。
 *
 * 这种失败重试也没用：控制器拆掉会话后把原因记在这里，界面显示错误卡 + 「返回频道」，
 * 而不是继续待在一个不会再更新的房间里。
 */
export type GroupChannelSessionError = {
    groupId: string;
    code: GroupChannelErrorCode;
};

/**
 * 某个群的频道查询（`GET /lookup`）进行到哪一步。
 *
 * 以前查询失败只是悄悄返回空对象，界面只能一直显示「正在读取频道信息…」；
 * 现在失败一律落到 `error` 并带上原因，界面才能给出「重试」而不是无限转圈。
 */
export type GroupChannelLookupStatus = 'loading' | 'error';

/**
 * 查询失败的原因：接口错误码，外加两种「根本没发请求」的情况 ——
 * `no_account`（没有聚焦任何账号）与 `unknown`（认不出错误）。
 */
export type GroupChannelLookupFailure =
    | GroupChannelErrorCode
    | 'no_account'
    | 'unknown';

export type GroupChannelStoreState = {
    /** 我已核实加入的群组频道；没拉过为 null。 */
    list: GroupChannelListItem[] | null;
    /** `GET /lookup` 的结果，按群 id 存。 */
    lookup: Record<string, LookupEntry>;
    /** 每个群的查询进行到哪一步（没查过的群不在里面）。 */
    lookupStatus: Record<string, GroupChannelLookupStatus>;
    /** 查询失败的原因（按群 id；成功 / 没查过的不在里面）。 */
    lookupError: Record<string, GroupChannelLookupFailure>;
    active: GroupChannelActiveState | null;
    joining: GroupChannelJoiningState | null;
    /** 上一次会话被服务器终止的原因（没被终止过为 null）。 */
    sessionError: GroupChannelSessionError | null;

    setList: (list: GroupChannelListItem[] | null) => void;
    mergeLookup: (entries: Record<string, LookupEntry>) => void;
    /** 查询开始：这些群进入「查询中」（已有的失败原因先留着，界面不会闪回转圈）。 */
    setLookupLoading: (groupIds: readonly string[]) => void;
    /** 查询失败：记下原因，界面据此给出「重试」而不是一直转圈。 */
    setLookupFailure: (
        groupIds: readonly string[],
        reason: GroupChannelLookupFailure
    ) => void;
    /** 查询成功：清掉这些群的状态与失败原因。 */
    clearLookupStatus: (groupIds: readonly string[]) => void;
    /** 用一份快照打开频道（清掉旧消息）。 */
    openActive: (groupId: string, snapshot: GroupChannelSnapshot) => void;
    closeActive: () => void;
    /** 长轮询 / 心跳带回来的新快照：只更新频道信息、在线名单与未读数。 */
    applySnapshot: (snapshot: GroupChannelSnapshot) => void;
    /** 置顶 / 改设置接口只回频道信息时用。 */
    applyChannelInfo: (channel: GroupChannelInfo) => void;
    upsertMessages: (messages: readonly GroupChannelMessage[]) => void;
    setPresent: (present: GroupChannelPresent[]) => void;
    setUnread: (unread: number) => void;
    setLoadingOlder: (loading: boolean) => void;
    /** 顶部「加载更早的消息」的结果。 */
    prependOlder: (
        messages: readonly GroupChannelMessage[],
        hasOlder: boolean
    ) => void;
    setJoining: (
        groupId: string,
        status: GroupChannelJoiningState['status']
    ) => void;
    setJoiningError: (error: GroupChannelErrorCode | null) => void;
    clearJoining: () => void;
    /** 会话被服务器终止（成员身份没了）：记下原因，界面据此显示错误卡。 */
    setSessionError: (groupId: string, code: GroupChannelErrorCode) => void;
    /** 清掉终止原因（界面手动重试 / 重新打开频道时）。 */
    clearSessionError: (groupId?: string) => void;
    /** 活动事件（`type: 'stage'`）带回来的活动快照。 */
    applyStageSnapshot: (
        stage: ChannelStageKind,
        snapshot: StageSnapshot
    ) => void;
    /** 进入 / 退出活动与进度上报的返回：两个活动的快照 +（可选）我的活动状态。 */
    applyStageSnapshots: (input: {
        listen: StageSnapshot;
        watch: StageSnapshot;
        me?: { stage?: ChannelStageKind | null; synced?: boolean };
    }) => void;
    setMeStage: (stage: ChannelStageKind | null) => void;
    setMeSynced: (synced: boolean) => void;
    /** 云端时间 − 本机时间（毫秒）。 */
    setClockOffsetMs: (offsetMs: number | null) => void;
    /** 某个活动的同步情况（没变化时不重渲染）。 */
    setStageSync: (stage: ChannelStageKind, view: ChannelStageSyncView) => void;
    /** 清掉与当前身份相关的会话状态（账号切换 / 应用卸载）。 */
    resetSession: () => void;
};

function messageSeq(message: GroupChannelMessage | null | undefined): number {
    const seq = Number(message?.seq);
    return Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 0;
}

/**
 * 把一批消息并进现有的消息字典（按 seq 覆盖），返回新的字典与升序 seq 列表。
 * 什么都没变时原样返回，界面不会白白重渲染。
 *
 * 超过 `limit` 条时只留最新的 `limit` 条（最旧的已加载历史被丢掉），
 * `trimmed` 告诉调用方「还有更早的可以再加载」。
 */
export function mergeGroupMessages(
    current: Record<number, GroupChannelMessage>,
    order: readonly number[],
    incoming: readonly GroupChannelMessage[],
    limit: number = GROUP_CHANNEL_MAX_LOADED_MESSAGES
): {
    messages: Record<number, GroupChannelMessage>;
    order: number[];
    trimmed: boolean;
} {
    let messages: Record<number, GroupChannelMessage> | null = null;
    for (const message of incoming) {
        const seq = messageSeq(message);
        if (!seq || !message) {
            continue;
        }
        const next: Record<number, GroupChannelMessage> = messages ?? {
            ...current
        };
        if (next[seq] === message) {
            continue;
        }
        next[seq] = message;
        messages = next;
    }
    if (!messages) {
        return { messages: current, order: order.slice(), trimmed: false };
    }
    let nextOrder = Object.keys(messages)
        .map((key) => Number(key))
        .sort((left, right) => left - right);
    let trimmed = false;
    const max = Math.max(1, Math.trunc(limit));
    if (nextOrder.length > max) {
        // 内存保护：长时间挂着频道时只保留最新的一段，旧历史丢掉
        const dropped = nextOrder.slice(0, nextOrder.length - max);
        for (const seq of dropped) {
            delete messages[seq];
        }
        nextOrder = nextOrder.slice(nextOrder.length - max);
        trimmed = true;
    }
    return { messages, order: nextOrder, trimmed };
}

function activeFromSnapshot(
    groupId: string,
    snapshot: GroupChannelSnapshot
): GroupChannelActiveState {
    const recent = Array.isArray(snapshot.recent) ? snapshot.recent : [];
    const { messages, order, trimmed } = mergeGroupMessages({}, [], recent);
    const oldest = order.length > 0 ? order[0] : 0;
    return {
        groupId,
        snapshot,
        messages,
        order,
        present: Array.isArray(snapshot.present) ? snapshot.present : [],
        // 第一条消息的 seq 是 1 就说明已经到头了
        hasOlder: trimmed || oldest > 1,
        loadingOlder: false,
        unread: Number(snapshot.unread) || 0,
        listen: normalizeGroupStageSnapshot(snapshot.listen),
        watch: normalizeGroupStageSnapshot(snapshot.watch),
        me: {
            stage: normalizeGroupStageKind(snapshot.me?.stage),
            synced: snapshot.me?.synced === true
        },
        clockOffsetMs: null,
        stageSync: initialStageSync()
    };
}

const initialState = {
    list: null as GroupChannelListItem[] | null,
    lookup: {} as Record<string, LookupEntry>,
    lookupStatus: {} as Record<string, GroupChannelLookupStatus>,
    lookupError: {} as Record<string, GroupChannelLookupFailure>,
    active: null as GroupChannelActiveState | null,
    joining: null as GroupChannelJoiningState | null,
    sessionError: null as GroupChannelSessionError | null
};

/** 去掉空格后的群 id 列表（空串丢掉）。 */
function normalizeGroupIds(groupIds: readonly string[]): string[] {
    const ids: string[] = [];
    for (const groupId of groupIds ?? []) {
        const id = String(groupId ?? '').trim();
        if (id && !ids.includes(id)) {
            ids.push(id);
        }
    }
    return ids;
}

export const useGroupChannelStore = create<GroupChannelStoreState>()(
    (set, get) => ({
        ...initialState,

        setList(list) {
            set({ list });
        },
        mergeLookup(entries) {
            const current = get().lookup;
            let changed = false;
            const next = { ...current };
            for (const [groupId, entry] of Object.entries(entries ?? {})) {
                if (!groupId || next[groupId] === entry) {
                    continue;
                }
                next[groupId] = entry;
                changed = true;
            }
            if (changed) {
                set({ lookup: next });
            }
        },
        setLookupLoading(groupIds) {
            const ids = normalizeGroupIds(groupIds);
            if (ids.length === 0) {
                return;
            }
            const current = get().lookupStatus;
            let changed = false;
            const next = { ...current };
            for (const id of ids) {
                if (next[id] === 'loading') {
                    continue;
                }
                next[id] = 'loading';
                changed = true;
            }
            if (changed) {
                set({ lookupStatus: next });
            }
        },
        setLookupFailure(groupIds, reason) {
            const ids = normalizeGroupIds(groupIds);
            if (ids.length === 0) {
                return;
            }
            const { lookupStatus, lookupError } = get();
            let statusChanged = false;
            let errorChanged = false;
            const nextStatus = { ...lookupStatus };
            const nextError = { ...lookupError };
            for (const id of ids) {
                if (nextStatus[id] !== 'error') {
                    nextStatus[id] = 'error';
                    statusChanged = true;
                }
                if (nextError[id] !== reason) {
                    nextError[id] = reason;
                    errorChanged = true;
                }
            }
            if (statusChanged || errorChanged) {
                set({ lookupStatus: nextStatus, lookupError: nextError });
            }
        },
        clearLookupStatus(groupIds) {
            const ids = normalizeGroupIds(groupIds);
            if (ids.length === 0) {
                return;
            }
            const { lookupStatus, lookupError } = get();
            let statusChanged = false;
            let errorChanged = false;
            const nextStatus = { ...lookupStatus };
            const nextError = { ...lookupError };
            for (const id of ids) {
                if (id in nextStatus) {
                    delete nextStatus[id];
                    statusChanged = true;
                }
                if (id in nextError) {
                    delete nextError[id];
                    errorChanged = true;
                }
            }
            if (statusChanged || errorChanged) {
                set({ lookupStatus: nextStatus, lookupError: nextError });
            }
        },
        openActive(groupId, snapshot) {
            // 重新打开成功：上一次「被终止」的原因已经过期
            const previous = get().sessionError;
            set({
                active: activeFromSnapshot(groupId, snapshot),
                sessionError:
                    previous && previous.groupId === groupId ? null : previous
            });
        },
        closeActive() {
            if (get().active) {
                set({ active: null });
            }
        },
        applySnapshot(snapshot) {
            const active = get().active;
            if (!active || !snapshot?.channel) {
                return;
            }
            const listen =
                snapshot.listen === undefined
                    ? active.listen
                    : normalizeGroupStageSnapshot(snapshot.listen);
            const watch =
                snapshot.watch === undefined
                    ? active.watch
                    : normalizeGroupStageSnapshot(snapshot.watch);
            set({
                active: {
                    ...active,
                    snapshot,
                    present: Array.isArray(snapshot.present)
                        ? snapshot.present
                        : active.present,
                    unread: Number(snapshot.unread) || 0,
                    // 活动字段服务器可能没带：没带就沿用现有的；比现有的旧就丢弃
                    listen: acceptsStageSnapshot(active.listen, listen)
                        ? listen
                        : active.listen,
                    watch: acceptsStageSnapshot(active.watch, watch)
                        ? watch
                        : active.watch,
                    me: {
                        stage:
                            snapshot.me?.stage === undefined
                                ? active.me.stage
                                : normalizeGroupStageKind(snapshot.me.stage),
                        synced:
                            snapshot.me?.synced === undefined
                                ? active.me.synced
                                : snapshot.me.synced === true
                    }
                }
            });
        },
        applyChannelInfo(channel) {
            const active = get().active;
            if (!active?.snapshot || !channel) {
                return;
            }
            set({
                active: {
                    ...active,
                    snapshot: { ...active.snapshot, channel }
                }
            });
        },
        upsertMessages(messages) {
            const active = get().active;
            if (!active || messages.length === 0) {
                return;
            }
            const merged = mergeGroupMessages(
                active.messages,
                active.order,
                messages
            );
            if (merged.messages === active.messages) {
                return;
            }
            set({
                active: {
                    ...active,
                    messages: merged.messages,
                    order: merged.order,
                    // 被丢掉过旧历史：顶部「加载更早」仍然可点
                    hasOlder: active.hasOlder || merged.trimmed
                }
            });
        },
        setPresent(present) {
            const active = get().active;
            if (!active) {
                return;
            }
            set({ active: { ...active, present } });
        },
        setUnread(unread) {
            const active = get().active;
            const next = Math.max(0, Math.floor(Number(unread) || 0));
            if (!active || active.unread === next) {
                return;
            }
            set({ active: { ...active, unread: next } });
        },
        setLoadingOlder(loading) {
            const active = get().active;
            if (!active || active.loadingOlder === loading) {
                return;
            }
            set({ active: { ...active, loadingOlder: loading } });
        },
        prependOlder(messages, hasOlder) {
            const active = get().active;
            if (!active) {
                return;
            }
            const merged = mergeGroupMessages(
                active.messages,
                active.order,
                messages
            );
            const oldest = merged.order.length > 0 ? merged.order[0] : 0;
            set({
                active: {
                    ...active,
                    messages: merged.messages,
                    order: merged.order,
                    // 服务端说还有更早的，且没拿到第 1 条；被窗口裁掉过也算还有
                    hasOlder: merged.trimmed || (hasOlder && oldest > 1),
                    loadingOlder: false
                }
            });
        },
        setJoining(groupId, status) {
            const current = get().joining;
            if (
                current &&
                current.groupId === groupId &&
                current.status === status &&
                current.error === null
            ) {
                return;
            }
            set({ joining: { groupId, status, error: null } });
        },
        setJoiningError(error) {
            const current = get().joining;
            if (!current || current.error === error) {
                return;
            }
            set({ joining: { ...current, error } });
        },
        clearJoining() {
            if (get().joining) {
                set({ joining: null });
            }
        },
        setSessionError(groupId, code) {
            const id = String(groupId ?? '').trim();
            if (!id) {
                return;
            }
            const current = get().sessionError;
            if (current && current.groupId === id && current.code === code) {
                return;
            }
            set({ sessionError: { groupId: id, code } });
        },
        clearSessionError(groupId) {
            const current = get().sessionError;
            if (!current) {
                return;
            }
            const id = String(groupId ?? '').trim();
            if (id && current.groupId !== id) {
                return;
            }
            set({ sessionError: null });
        },
        applyStageSnapshot(stage, snapshot) {
            const active = get().active;
            if (!active || (stage !== 'listen' && stage !== 'watch')) {
                return;
            }
            const next = normalizeGroupStageSnapshot(snapshot);
            if (!acceptsStageSnapshot(active[stage], next)) {
                return;
            }
            set({
                active: {
                    ...active,
                    [stage]: next
                }
            });
        },
        applyStageSnapshots(input) {
            const active = get().active;
            if (!active || !input) {
                return;
            }
            const me = input.me;
            const listen = normalizeGroupStageSnapshot(input.listen);
            const watch = normalizeGroupStageSnapshot(input.watch);
            set({
                active: {
                    ...active,
                    listen: acceptsStageSnapshot(active.listen, listen)
                        ? listen
                        : active.listen,
                    watch: acceptsStageSnapshot(active.watch, watch)
                        ? watch
                        : active.watch,
                    me: {
                        stage:
                            me?.stage === undefined
                                ? active.me.stage
                                : normalizeGroupStageKind(me.stage),
                        synced:
                            me?.synced === undefined
                                ? active.me.synced
                                : me.synced === true
                    }
                }
            });
        },
        setMeStage(stage) {
            const active = get().active;
            const next = normalizeGroupStageKind(stage);
            if (!active || active.me.stage === next) {
                return;
            }
            set({ active: { ...active, me: { ...active.me, stage: next } } });
        },
        setMeSynced(synced) {
            const active = get().active;
            const next = synced === true;
            if (!active || active.me.synced === next) {
                return;
            }
            set({ active: { ...active, me: { ...active.me, synced: next } } });
        },
        setClockOffsetMs(offsetMs) {
            const active = get().active;
            const next =
                offsetMs === null || !Number.isFinite(Number(offsetMs))
                    ? null
                    : Math.round(Number(offsetMs));
            if (!active || (active.clockOffsetMs ?? null) === next) {
                return;
            }
            set({ active: { ...active, clockOffsetMs: next } });
        },
        setStageSync(stage, view) {
            const active = get().active;
            if (!active || (stage !== 'listen' && stage !== 'watch') || !view) {
                return;
            }
            const previous = (active.stageSync ?? initialStageSync())[stage];
            const status = view.status ?? 'synced';
            const driftMs =
                typeof view.driftMs === 'number' &&
                Number.isFinite(view.driftMs)
                    ? Math.round(view.driftMs)
                    : null;
            if (
                previous &&
                previous.status === status &&
                previous.driftMs === driftMs
            ) {
                return;
            }
            set({
                active: {
                    ...active,
                    stageSync: {
                        ...(active.stageSync ?? initialStageSync()),
                        [stage]: { status, driftMs }
                    }
                }
            });
        },
        resetSession() {
            set({ ...initialState });
        }
    })
);

// ---------------------------------------------------------------------------
// 纯计算（不进 store，界面按需调用）
// ---------------------------------------------------------------------------

/** 当前频道的消息，按 seq 升序。 */
export function selectActiveMessages(
    state: Pick<GroupChannelStoreState, 'active'>
): GroupChannelMessage[] {
    const active = state.active;
    if (!active) {
        return [];
    }
    const list: GroupChannelMessage[] = [];
    for (const seq of active.order) {
        const message = active.messages[seq];
        if (message) {
            list.push(message);
        }
    }
    return list;
}

/** 当前频道的置顶消息（新的在前）。 */
export function selectPinnedMessages(
    state: Pick<GroupChannelStoreState, 'active'>
): GroupChannelMessage[] {
    const active = state.active;
    const pinned = active?.snapshot?.channel.pinned;
    if (!active || !Array.isArray(pinned) || pinned.length === 0) {
        return [];
    }
    const list: GroupChannelMessage[] = [];
    for (const seq of pinned) {
        const message = active.messages[Number(seq)];
        if (message) {
            list.push(message);
        }
    }
    return list;
}

/** 当前频道的频道信息。 */
export function selectActiveChannel(
    state: Pick<GroupChannelStoreState, 'active'>
): GroupChannelInfo | null {
    return state.active?.snapshot?.channel ?? null;
}

/** 我在当前频道里的身份（没打开频道为 null）。 */
export function selectMyRole(
    state: Pick<GroupChannelStoreState, 'active'>
): GroupChannelSnapshot['me']['role'] | null {
    return state.active?.snapshot?.me.role ?? null;
}

/** 当前频道的在线人数。 */
export function selectPresentCount(
    state: Pick<GroupChannelStoreState, 'active'>
): number {
    return state.active?.present.length ?? 0;
}

/** 当前频道的未读数。 */
export function selectUnread(
    state: Pick<GroupChannelStoreState, 'active'>
): number {
    return state.active?.unread ?? 0;
}

/** 某个活动的快照（没打开频道时为 null）。 */
export function selectStageSnapshot(
    state: Pick<GroupChannelStoreState, 'active'>,
    stage: ChannelStageKind
): StageSnapshot | null {
    const active = state.active;
    if (!active) {
        return null;
    }
    return stage === 'watch' ? active.watch : active.listen;
}

/** 我在当前频道里参加的活动（没打开频道 / 没参加为 null）。 */
export function selectMyStage(
    state: Pick<GroupChannelStoreState, 'active'>
): ChannelStageKind | null {
    return state.active?.me.stage ?? null;
}

/** 服务端算出的「我是否已跟上活动」。 */
export function selectMySynced(
    state: Pick<GroupChannelStoreState, 'active'>
): boolean {
    return state.active?.me.synced ?? false;
}

/** 我是不是正在参加某个活动。 */
export function selectIsInStage(
    state: Pick<GroupChannelStoreState, 'active'>,
    stage: ChannelStageKind
): boolean {
    return selectMyStage(state) === stage;
}

/** 当前频道最新一条消息的 seq（没有消息为 0）。 */
export function selectLastSeq(
    state: Pick<GroupChannelStoreState, 'active'>
): number {
    const active = state.active;
    if (!active) {
        return 0;
    }
    const last = active.order[active.order.length - 1];
    return Number.isFinite(last) ? Number(last) : 0;
}

/** 列表里某个群的频道。 */
export function selectListItem(
    state: Pick<GroupChannelStoreState, 'list'>,
    groupId: string
): GroupChannelListItem | null {
    const id = String(groupId ?? '').trim();
    if (!id) {
        return null;
    }
    return state.list?.find((item) => item.groupId === id) ?? null;
}

/** 某个群有没有频道（以及我有没有加入）。 */
export function selectLookupEntry(
    state: Pick<GroupChannelStoreState, 'lookup'>,
    groupId: string
): LookupEntry | null {
    const id = String(groupId ?? '').trim();
    if (!id) {
        return null;
    }
    return state.lookup[id] ?? null;
}

/** 某个群的频道查询失败原因（没失败 / 没查过为 null）。 */
export function selectLookupFailure(
    state: Pick<GroupChannelStoreState, 'lookupError'>,
    groupId: string
): GroupChannelLookupFailure | null {
    const id = String(groupId ?? '').trim();
    if (!id) {
        return null;
    }
    return state.lookupError?.[id] ?? null;
}

/** 某个群的频道查询状态（没查过为 null）。 */
export function selectLookupStatus(
    state: Pick<GroupChannelStoreState, 'lookupStatus'>,
    groupId: string
): GroupChannelLookupStatus | null {
    const id = String(groupId ?? '').trim();
    if (!id) {
        return null;
    }
    return state.lookupStatus?.[id] ?? null;
}

/** 某个群的会话被服务器终止的原因（没被终止过 / 不是这个群为 null）。 */
export function selectSessionError(
    state: Pick<GroupChannelStoreState, 'sessionError'>,
    groupId: string
): GroupChannelErrorCode | null {
    const error = state.sessionError;
    if (!error || error.groupId !== String(groupId ?? '').trim()) {
        return null;
    }
    return error.code;
}

/** 打开的是不是这个群的频道。 */
export function selectIsActiveGroup(
    state: Pick<GroupChannelStoreState, 'active'>,
    groupId: string
): boolean {
    return Boolean(state.active && state.active.groupId === groupId);
}

/**
 * 这个群的频道是不是「需要重新核实」（我的核实超过 30 天）。
 * 列表项与查询结果里都有这个标记；界面据此显示「重新核实」，点了调 `join(groupId)`。
 */
export function selectReverifyRequired(
    state: Pick<GroupChannelStoreState, 'list' | 'lookup'>,
    groupId: string
): boolean {
    const item = selectListItem(state, groupId);
    if (item?.reverifyRequired === true) {
        return true;
    }
    const entry = selectLookupEntry(state, groupId);
    return entry !== null && entry.exists === true
        ? entry.reverifyRequired === true
        : false;
}

/** 仅测试用：把 store 恢复成初始状态。 */
export function resetGroupChannelStoreForTests(): void {
    useGroupChannelStore.setState({ ...initialState });
}
