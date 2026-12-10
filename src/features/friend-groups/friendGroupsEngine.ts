/**
 * 「群组中的好友」状态与后台任务（模块级单例，跨页面导航存活 —— 与旧版
 * friendGroupsCoordinator 一致）。
 *
 * 数据通路：
 * 1. 读快照（Rust 命令，owner 分表）→ 重建 groupId → {name, friends[]}；
 * 2. 快照里没有的好友 → 后台 1 人/秒调 `users/{id}/groups` 补拉并写回快照；
 * 3. 可见群组的总成员数 → 后台 1 群/秒补拉（429 熔断，20 分钟等待上限）。
 *
 * 持久化命令缺失/失败时降级为「仅本次会话」（内存里仍然可用），读失败不崩页面。
 */
import { create } from 'zustand';

import friendGroupsRepository from '@/repositories/friendGroupsRepository';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    applyFriendSnapshot,
    buildFriendGroups,
    type FriendGroupEntry
} from './friendGroupsModel';
import {
    friendGroupsPacing,
    isGroupApiCoolingDown,
    isRateLimitedError,
    markGroupApi429,
    markGroupApiSuccess,
    resetFriendGroupsPacing,
    sleep,
    waitForApiSlot
} from './friendGroupsRateLimit';

export type FriendGroupsStoreState = {
    /** 群组列表每次变化自增，供界面订阅。 */
    version: number;
    /** 成员数每次变化自增。 */
    memberCountsVersion: number;
    /** 已读过一次快照。 */
    loaded: boolean;
    /** 正在读快照。 */
    loading: boolean;
    /** 读快照失败（命令缺失等）；空串表示正常。 */
    snapshotError: string;
    /** 后台补拉好友群组快照进行中。 */
    fetchRunning: boolean;
    fetchDone: number;
    fetchTotal: number;
};

const initialState: FriendGroupsStoreState = {
    version: 0,
    memberCountsVersion: 0,
    loaded: false,
    loading: false,
    snapshotError: '',
    fetchRunning: false,
    fetchDone: 0,
    fetchTotal: 0
};

export const useFriendGroupsStore = create<FriendGroupsStoreState>(() => ({
    ...initialState
}));

let groupsById = new Map<string, FriendGroupEntry>();
const memberCounts = new Map<string, number>();
const memberCountQueued = new Set<string>();
/** 已知群组情况的好友（快照里读到，或本会话已尝试拉取过）。 */
const resolvedUserIds = new Set<string>();
let ownerUserId = '';
/** 每次重置都换新令牌：旧任务醒来后立即退出，不再写入新账号的状态。 */
let epoch = 0;
let fetchToken = 0;
let fetchLoopRunning = false;
let persistenceUnavailable = false;

function setState(patch: Partial<FriendGroupsStoreState>) {
    useFriendGroupsStore.setState(patch);
}

function bumpGroups() {
    useFriendGroupsStore.setState((state) => ({
        version: state.version + 1
    }));
}

function bumpMemberCounts() {
    useFriendGroupsStore.setState((state) => ({
        memberCountsVersion: state.memberCountsVersion + 1
    }));
}

function currentUserId(): string {
    return useRuntimeStore.getState().auth.currentUserId?.trim() || '';
}

function isSessionActive(): boolean {
    return Boolean(ownerUserId) && currentUserId() === ownerUserId;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

/** 当前好友名册：userId → 展示名。 */
function readFriendNames(): Map<string, string> {
    const friendsById = useFriendRosterStore.getState().friendsById;
    const names = new Map<string, string>();
    for (const friend of Object.values(friendsById)) {
        const id = typeof friend?.id === 'string' ? friend.id.trim() : '';
        if (id) {
            names.set(id, friend.displayName?.trim() || id);
        }
    }
    return names;
}

/**
 * 本轮使用的名册名称表。
 *
 * 页面是账号绑定页面：聚焦非活跃账号时成员展开与好友计数要用**该账号**的名册，
 * 由调用方传入（合并名册的聚焦路径）；缺省回退活跃账号的内存名册。
 */
function resolveFriendNames(
    names: ReadonlyMap<string, string> | null | undefined
): ReadonlyMap<string, string> {
    return names ?? readFriendNames();
}

function collectTargets(
    force: boolean,
    names: ReadonlyMap<string, string>
): string[] {
    const ids: string[] = [];
    for (const id of names.keys()) {
        if (!force && resolvedUserIds.has(id)) {
            continue;
        }
        ids.push(id);
    }
    return ids.sort((left, right) => left.localeCompare(right));
}

/** 冷却中则原地等待；超过上限/账号已切换则放弃本轮。 */
async function waitOutCooldown(epochAtStart: number): Promise<boolean> {
    const deadline = Date.now() + friendGroupsPacing.waitDeadlineMs;
    while (isGroupApiCoolingDown()) {
        if (
            Date.now() >= deadline ||
            epochAtStart !== epoch ||
            !isSessionActive()
        ) {
            return false;
        }
        await sleep(friendGroupsPacing.cooldownPollMs);
    }
    return true;
}

async function persistSnapshot(
    userId: string,
    groups: { id: string; name: string }[]
): Promise<void> {
    if (persistenceUnavailable) {
        return;
    }
    try {
        await friendGroupsRepository.saveSnapshot({ userId, groups });
    } catch (error) {
        // 持久化命令缺失/失败：降级为「仅本次会话」，不打断补拉本身。
        persistenceUnavailable = true;
        console.error(
            '[friend-groups] failed to persist snapshot:',
            userId,
            error
        );
    }
}

async function runSnapshotFetch(
    targets: readonly string[],
    names: ReadonlyMap<string, string>
): Promise<void> {
    if (fetchLoopRunning || !targets.length) {
        return;
    }
    const token = ++fetchToken;
    const epochAtStart = epoch;
    fetchLoopRunning = true;
    setState({
        fetchRunning: true,
        fetchDone: 0,
        fetchTotal: targets.length
    });

    let done = 0;
    for (const userId of targets) {
        if (token !== fetchToken || epochAtStart !== epoch) {
            return;
        }
        if (!isSessionActive()) {
            break;
        }
        if (!(await waitOutCooldown(epochAtStart))) {
            break;
        }
        await waitForApiSlot();
        if (token !== fetchToken || epochAtStart !== epoch) {
            return;
        }
        if (!isSessionActive() || isGroupApiCoolingDown()) {
            break;
        }

        try {
            const groups = await groupProfileRepository.getUserGroups({
                userId,
                force: true
            });
            if (token !== fetchToken || epochAtStart !== epoch) {
                return;
            }
            const refs = groups
                .map((group) => ({ id: group.id, name: group.name }))
                .filter((group) => Boolean(group.id));
            applyFriendSnapshot(groupsById, {
                userId,
                displayName: names.get(userId) || userId,
                groups: refs
            });
            // users/{id}/groups 已带 memberCount：顺手种进内存，省掉后面 1 群/秒的补拉。
            let memberCountChanged = false;
            for (const group of groups) {
                if (group.id && group.memberCount > 0) {
                    memberCounts.set(group.id, group.memberCount);
                    memberCountChanged = true;
                }
            }
            bumpGroups();
            if (memberCountChanged) {
                bumpMemberCounts();
            }
            resolvedUserIds.add(userId);
            markGroupApiSuccess();
            await persistSnapshot(userId, refs);
        } catch (error) {
            if (token !== fetchToken || epochAtStart !== epoch) {
                return;
            }
            if (isRateLimitedError(error)) {
                // 429：熔断并结束本轮，未覆盖的好友留给下一次加载/刷新。
                markGroupApi429();
                console.warn(
                    '[friend-groups] group api rate limited, pausing background fetch'
                );
                break;
            }
            // 隐藏群组 / 已删号等取不到：静默跳过，不反复重试。
            resolvedUserIds.add(userId);
            console.error(
                '[friend-groups] failed to fetch groups:',
                userId,
                error
            );
        }

        done += 1;
        setState({ fetchDone: done });
    }

    if (token !== fetchToken || epochAtStart !== epoch) {
        return;
    }
    fetchLoopRunning = false;
    setState({ fetchRunning: false });
}

/** 快照里没有的好友：后台补拉一轮（已跑着就不重复起）。 */
function startMissingSnapshotFetch(names: ReadonlyMap<string, string>): void {
    if (fetchLoopRunning || !isSessionActive()) {
        return;
    }
    const targets = collectTargets(false, names);
    if (!targets.length) {
        return;
    }
    void runSnapshotFetch(targets, names);
}

/** 读取快照并重建群组列表；缺快照的好友在后台补拉。 */
export async function loadFriendGroups(
    names?: ReadonlyMap<string, string> | null
): Promise<void> {
    const nextOwner = currentUserId();
    if (!nextOwner) {
        return;
    }
    if (ownerUserId && ownerUserId !== nextOwner) {
        resetFriendGroups();
    }
    ownerUserId = nextOwner;
    const epochAtStart = epoch;
    const friendNames = resolveFriendNames(names);
    setState({ loading: true, snapshotError: '' });

    try {
        const rows = await friendGroupsRepository.getSnapshots();
        if (epochAtStart !== epoch || !isSessionActive()) {
            return;
        }
        resolvedUserIds.clear();
        for (const row of rows) {
            resolvedUserIds.add(row.userId);
        }
        groupsById = buildFriendGroups({
            snapshots: rows,
            friendNames
        });
        bumpGroups();
        setState({ loaded: true, loading: false });
    } catch (error) {
        if (epochAtStart !== epoch || !isSessionActive()) {
            return;
        }
        // 读失败不崩页面：保留本次会话已有的内存数据，界面提示空态/降级。
        console.error('[friend-groups] failed to read snapshots:', error);
        setState({
            loaded: true,
            loading: false,
            snapshotError: errorMessage(error)
        });
    }

    startMissingSnapshotFetch(friendNames);
}

/**
 * 强制刷新：清空缓存并重新拉取全部好友的群组（后台 1 人/秒）。
 *
 * 不等待完成 —— 确认框已经提示过预计耗时，界面用 fetchRunning/fetchDone 展示进度。
 */
export function refreshFriendGroups(
    names?: ReadonlyMap<string, string> | null
): void {
    const nextOwner = currentUserId();
    if (!nextOwner) {
        return;
    }
    if (ownerUserId && ownerUserId !== nextOwner) {
        resetFriendGroups();
    }
    ownerUserId = nextOwner;
    const friendNames = resolveFriendNames(names);
    // 打断正在跑的旧轮（旧循环醒来后按 token 退出）。
    fetchToken += 1;
    fetchLoopRunning = false;
    groupsById = new Map();
    memberCounts.clear();
    memberCountQueued.clear();
    resolvedUserIds.clear();
    bumpGroups();
    bumpMemberCounts();
    void runSnapshotFetch(collectTargets(true, friendNames), friendNames);
}

/**
 * 后台补齐可见群组的总成员数（1 群/秒，已有/已排队的跳过）。
 *
 * 冷却命中时原地等待冷却结束再继续（设上限避免被其它流程反复续期导致死等）；
 * 超时放弃本轮，群组未入 memberCounts，下次渲染时会重新入队。
 */
export function ensureMemberCounts(groups: readonly { id: string }[]): void {
    for (const group of groups) {
        const groupId = group.id?.trim();
        if (
            !groupId ||
            memberCounts.has(groupId) ||
            memberCountQueued.has(groupId)
        ) {
            continue;
        }
        memberCountQueued.add(groupId);
        const epochAtStart = epoch;
        void (async () => {
            try {
                while (true) {
                    if (!(await waitOutCooldown(epochAtStart))) {
                        return;
                    }
                    await waitForApiSlot();
                    if (epochAtStart !== epoch || !isSessionActive()) {
                        return;
                    }
                    if (!isGroupApiCoolingDown()) {
                        break;
                    }
                }
                const profile = await groupProfileRepository.getGroupProfile({
                    groupId,
                    includeRoles: false
                });
                if (epochAtStart !== epoch) {
                    return;
                }
                if (profile.memberCount > 0) {
                    memberCounts.set(groupId, profile.memberCount);
                    bumpMemberCounts();
                }
                markGroupApiSuccess();
            } catch (error) {
                // 隐藏群组等取不到人数：静默跳过；429 时暂停全部群组后台任务。
                if (isRateLimitedError(error)) {
                    markGroupApi429();
                }
            } finally {
                memberCountQueued.delete(groupId);
            }
        })();
    }
}

/** 当前内存里的群组列表（只读视图；配合 store.version 订阅）。 */
export function getFriendGroups(): ReadonlyMap<string, FriendGroupEntry> {
    return groupsById;
}

/** 当前内存里的群组总成员数（只读视图；配合 store.memberCountsVersion 订阅）。 */
export function getFriendGroupMemberCounts(): ReadonlyMap<string, number> {
    return memberCounts;
}

/** 登出 / 切换账号时清空，防止旧账号数据污染新账号。 */
export function resetFriendGroups(): void {
    epoch += 1;
    fetchToken += 1;
    fetchLoopRunning = false;
    groupsById = new Map();
    memberCounts.clear();
    memberCountQueued.clear();
    resolvedUserIds.clear();
    persistenceUnavailable = false;
    ownerUserId = '';
    resetFriendGroupsPacing();
    useFriendGroupsStore.setState({ ...initialState });
}
