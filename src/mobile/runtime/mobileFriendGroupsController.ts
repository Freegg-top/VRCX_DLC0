import { commands, type HttpApiExecuteResponse } from '../bindings';
import {
    applyFriendSnapshot,
    buildFriendGroups,
    normalizeFriendGroupRefs,
    normalizeFriendGroupSnapshotRows,
    type FriendGroupEntry,
    type FriendGroupRef
} from '../components/friendgroups/friendGroupsModel';
import {
    isGroupApiCoolingDown,
    isRateLimitedError,
    markGroupApi429,
    markGroupApiSuccess,
    mobileFriendGroupsPacing,
    resetFriendGroupsPacing,
    sleep,
    waitForApiSlot
} from '../components/friendgroups/friendGroupsPacing';
import { useMobileFriendGroupsStore } from '../state/mobileFriendGroupsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import { readMobileQueryScope } from './mobileQueryScope';

/**
 * 好友分组页控制器：命令 + 后台任务，事实仍然在后端。
 *
 * 数据通路（与桌面 `friendGroupsEngine` 同一口径）：
 * 1. 读快照 `app__friend_groups_snapshot_get`（按**聚焦账号**读：`ownerUserIds`
 *    照桌面 —— 单账号 / 聚焦活跃账号不传，聚焦副号传 `[focused]`）；
 * 2. 快照里没有的好友 → 后台 1 人/秒 `app__vrchat_group_user_groups_get`
 *    （`actingUserId` = 聚焦账号）补拉并写回快照
 *    `app__friend_groups_snapshot_save`（`ownerUserId` = 聚焦账号）；
 * 3. 可见群组的总成员数 → 后台 1 群/秒 `app__vrchat_group_get` 补拉
 *    （429 熔断，20 分钟等待上限）。
 *
 * 页面是**账号绑定页面**：外壳在聚合态整页锁定，这里只按聚焦账号取数与保存，
 * 聚焦的账号可能不是当前会话账号。
 */

/** 模块级可变状态（跨页面导航存活；与桌面引擎一致）。 */
let groupsById = new Map<string, FriendGroupEntry>();
const memberCounts = new Map<string, number>();
const memberCountQueued = new Set<string>();
/** 已知群组情况的好友（快照里读到，或本会话已尝试拉取过）。 */
const resolvedUserIds = new Set<string>();
let ownerUserId = '';
/** 聚焦账号 ≠ 当前会话账号时，VRChat 接口要带的动作身份。 */
let actingUserId: string | undefined;
/** 每次重置都换新令牌：旧任务醒来后立即退出，不再写入新账号的状态。 */
let epoch = 0;
let fetchToken = 0;
let fetchLoopRunning = false;
let persistenceUnavailable = false;

function setState(
    patch: Parameters<
        ReturnType<
            typeof useMobileFriendGroupsStore.getState
        >['setSnapshotState']
    >[0]
): void {
    useMobileFriendGroupsStore.getState().setSnapshotState(patch);
}

function bumpGroups(): void {
    useMobileFriendGroupsStore.getState().bumpGroups();
}

function bumpMemberCounts(): void {
    useMobileFriendGroupsStore.getState().bumpMemberCounts();
}

function setFetch(patch: {
    fetchRunning?: boolean;
    fetchDone?: number;
    fetchTotal?: number;
}): void {
    useMobileFriendGroupsStore.getState().setFetch(patch);
}

/** 当前视角账号（聚焦账号）与查询 / 保存要带的范围。 */
function currentScope(): {
    ownerUserId: string;
    ownerUserIds: string[] | null;
    actingUserId: string | undefined;
} {
    const scope = readMobileQueryScope();
    const owner =
        scope.ownerUserIds && scope.ownerUserIds.length === 1
            ? scope.ownerUserIds[0]
            : scope.activeUserId;
    return {
        ownerUserId: owner,
        ownerUserIds: scope.ownerUserIds,
        actingUserId: owner && owner !== scope.activeUserId ? owner : undefined
    };
}

function isScopeActive(): boolean {
    return Boolean(ownerUserId) && currentScope().ownerUserId === ownerUserId;
}

// ── VRChat 群组接口解包 ────────────────────────────────────────────────────

type VrchatRequestError = Error & {
    status: number;
    endpoint: string;
    payload: unknown;
};

function createRequestError(
    message: string,
    status: number,
    endpoint: string,
    payload: unknown
): VrchatRequestError {
    return Object.assign(new Error(message), { status, endpoint, payload });
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function parseIntValue(value: unknown): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) ? parsed : 0;
}

function hasApiError(json: unknown): boolean {
    if (!isRecordValue(json)) {
        return false;
    }
    return (
        isRecordValue(json.error) ||
        (typeof json.error === 'string' && Boolean(json.error.trim()))
    );
}

function apiErrorStatus(json: unknown, fallbackStatus: number): number {
    const record = isRecordValue(json) ? json : null;
    const nested = isRecordValue(record?.error) ? record.error : null;
    const value = nested?.status_code ?? record?.status_code;
    const status = Number(value);
    return Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : fallbackStatus;
}

function errorMessage(json: unknown, status: number): string {
    if (typeof json === 'string' && json.trim()) {
        return json.replace(/^"+|"+$/g, '');
    }
    const record = isRecordValue(json) ? json : null;
    const rawError = record?.error;
    if (typeof rawError === 'string' && rawError.trim()) {
        return rawError.replace(/^"+|"+$/g, '');
    }
    const error = isRecordValue(rawError) ? rawError : null;
    const message = error?.message ?? record?.message;
    if (typeof message === 'string' && message.trim()) {
        return message.replace(/^"+|"+$/g, '');
    }
    return `VRChat group request failed (${status})`;
}

/**
 * `HttpApiExecuteResponse` → JSON（与桌面 `unwrapVrchatResponse` 同口径）。
 *
 * 失败时抛带 `status` 的错误 —— 429 熔断靠它识别。
 */
function unwrapGroupResponse(
    response: HttpApiExecuteResponse,
    endpoint: string
): unknown {
    const requestFailed = response.status < 200 || response.status >= 300;
    let json: unknown = '';
    try {
        const data = String(response.data ?? '');
        json = data.trim() ? JSON.parse(data) : '';
    } catch {
        throw createRequestError(
            `VRChat group request failed: invalid JSON response (${response.status})`,
            response.status,
            endpoint,
            response.data
        );
    }
    const apiError = hasApiError(json);
    if (requestFailed || apiError) {
        const status = apiError
            ? apiErrorStatus(json, requestFailed ? response.status : 0)
            : response.status;
        throw createRequestError(
            errorMessage(json, status),
            status,
            endpoint,
            json
        );
    }
    return json;
}

/** `users/{id}/groups` 的行 → 群组引用 + 顺手种下的成员数。 */
function normalizeUserGroupRecords(
    json: unknown
): Array<{ id: string; name: string; memberCount: number }> {
    if (!Array.isArray(json)) {
        return [];
    }
    const rows: Array<{ id: string; name: string; memberCount: number }> = [];
    for (const entry of json) {
        if (!isRecordValue(entry)) {
            continue;
        }
        const id = readText(entry.groupId) || readText(entry.id);
        if (!id) {
            continue;
        }
        rows.push({
            id,
            name: readText(entry.name),
            memberCount: parseIntValue(entry.memberCount)
        });
    }
    return rows;
}

/** `groups/{id}` 的资料 → 总成员数（取不到返回 0）。 */
function normalizeGroupMemberCount(json: unknown): number {
    if (!isRecordValue(json)) {
        return 0;
    }
    return parseIntValue(json.memberCount);
}

// ── 后台任务 ───────────────────────────────────────────────────────────────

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

/** 冷却中则原地等待；超过上限 / 范围已切换则放弃本轮。 */
async function waitOutCooldown(epochAtStart: number): Promise<boolean> {
    const deadline = Date.now() + mobileFriendGroupsPacing.waitDeadlineMs;
    while (isGroupApiCoolingDown()) {
        if (
            Date.now() >= deadline ||
            epochAtStart !== epoch ||
            !isScopeActive()
        ) {
            return false;
        }
        await sleep(mobileFriendGroupsPacing.cooldownPollMs);
    }
    return true;
}

/** 写回快照（聚焦账号的分表）；命令失败降级为「仅本次会话」。 */
async function persistSnapshot(
    userId: string,
    groups: readonly FriendGroupRef[]
): Promise<void> {
    if (persistenceUnavailable || !ownerUserId) {
        return;
    }
    try {
        await commands.appFriendGroupsSnapshotSave(
            { userId, groups: normalizeFriendGroupRefs(groups) },
            ownerUserId
        );
    } catch (error) {
        // 持久化失败：降级为「仅本次会话」，不打断补拉本身。
        persistenceUnavailable = true;
        console.debug('[mobile-friend-groups] persist snapshot failed:', error);
    }
}

function noteRateLimited(): void {
    markGroupApi429();
    useMobileFriendGroupsStore.getState().setRateLimited(true);
}

function noteSuccess(): void {
    markGroupApiSuccess();
    useMobileFriendGroupsStore.getState().setRateLimited(false);
}

async function runSnapshotFetch(
    targets: readonly string[],
    names: ReadonlyMap<string, string>
): Promise<void> {
    if (fetchLoopRunning || !targets.length || !isMobileHostAvailable()) {
        return;
    }
    const token = ++fetchToken;
    const epochAtStart = epoch;
    fetchLoopRunning = true;
    setFetch({ fetchRunning: true, fetchDone: 0, fetchTotal: targets.length });

    let done = 0;
    for (const userId of targets) {
        if (token !== fetchToken || epochAtStart !== epoch) {
            return;
        }
        if (!isScopeActive()) {
            break;
        }
        if (!(await waitOutCooldown(epochAtStart))) {
            break;
        }
        await waitForApiSlot();
        if (token !== fetchToken || epochAtStart !== epoch) {
            return;
        }
        if (!isScopeActive() || isGroupApiCoolingDown()) {
            break;
        }

        try {
            const response = await commands.appVrchatGroupUserGroupsGet({
                userId,
                ...(actingUserId ? { actingUserId } : {})
            });
            if (token !== fetchToken || epochAtStart !== epoch) {
                return;
            }
            const groups = normalizeUserGroupRecords(
                unwrapGroupResponse(response, `users/${userId}/groups`)
            );
            const refs: FriendGroupRef[] = groups.map((group) => ({
                id: group.id,
                name: group.name
            }));
            applyFriendSnapshot(groupsById, {
                userId,
                displayName: names.get(userId) || userId,
                groups: refs
            });
            // `users/{id}/groups` 已带 memberCount：顺手种进内存，省掉后面 1 群/秒的补拉。
            let memberCountChanged = false;
            for (const group of groups) {
                if (group.memberCount > 0) {
                    memberCounts.set(group.id, group.memberCount);
                    memberCountChanged = true;
                }
            }
            bumpGroups();
            if (memberCountChanged) {
                bumpMemberCounts();
            }
            resolvedUserIds.add(userId);
            noteSuccess();
            await persistSnapshot(userId, refs);
        } catch (error) {
            if (token !== fetchToken || epochAtStart !== epoch) {
                return;
            }
            if (isRateLimitedError(error)) {
                // 429：熔断并结束本轮，未覆盖的好友留给下一次加载 / 刷新。
                noteRateLimited();
                console.warn(
                    '[mobile-friend-groups] group api rate limited, pausing background fetch'
                );
                break;
            }
            // 隐藏群组 / 已删号等取不到：静默跳过，不反复重试。
            resolvedUserIds.add(userId);
            console.debug(
                '[mobile-friend-groups] failed to fetch groups:',
                userId,
                error
            );
        }

        done += 1;
        setFetch({ fetchDone: done });
    }

    if (token !== fetchToken || epochAtStart !== epoch) {
        return;
    }
    fetchLoopRunning = false;
    setFetch({ fetchRunning: false });
}

/** 快照里没有的好友：后台补拉一轮（已跑着就不重复起）。 */
function startMissingSnapshotFetch(names: ReadonlyMap<string, string>): void {
    if (fetchLoopRunning || !isScopeActive()) {
        return;
    }
    const targets = collectTargets(false, names);
    if (!targets.length) {
        return;
    }
    void runSnapshotFetch(targets, names);
}

// ── 对外 ───────────────────────────────────────────────────────────────────

/** 当前内存里的群组列表（只读视图；配合 store.version 订阅）。 */
export function getMobileFriendGroups(): ReadonlyMap<string, FriendGroupEntry> {
    return groupsById;
}

/** 当前内存里的群组总成员数（只读视图；配合 store.memberCountsVersion 订阅）。 */
export function getMobileFriendGroupMemberCounts(): ReadonlyMap<
    string,
    number
> {
    return memberCounts;
}

/**
 * 读取快照并重建群组列表；缺快照的好友在后台补拉。
 *
 * `names` 是**当前视角账号**的名册名称表（页面用合并名册的聚焦路径算出来）：
 * 快照里有、但已不在名册里的用户直接跳过（桌面同口径）。
 */
export async function loadMobileFriendGroups(
    names?: ReadonlyMap<string, string> | null
): Promise<void> {
    const store = useMobileFriendGroupsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const scope = currentScope();
    if (!scope.ownerUserId) {
        store.setStatus('idle');
        return;
    }
    if (ownerUserId && ownerUserId !== scope.ownerUserId) {
        resetMobileFriendGroups();
    }
    ownerUserId = scope.ownerUserId;
    actingUserId = scope.actingUserId;
    useMobileFriendGroupsStore.getState().setOwnerUserId(ownerUserId);

    const epochAtStart = epoch;
    const friendNames = names ?? new Map<string, string>();
    setState({ loading: true, snapshotError: '' });
    useMobileFriendGroupsStore
        .getState()
        .setStatus(
            useMobileFriendGroupsStore.getState().loaded ? 'ready' : 'loading'
        );

    try {
        const rows = normalizeFriendGroupSnapshotRows(
            await commands.appFriendGroupsSnapshotGet(scope.ownerUserIds)
        );
        if (epochAtStart !== epoch || !isScopeActive()) {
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
        useMobileFriendGroupsStore.getState().setStatus('ready');
    } catch (error) {
        if (epochAtStart !== epoch || !isScopeActive()) {
            return;
        }
        // 读失败不崩页面：保留本次会话已有的内存数据，界面给降级提示；
        // 一条都没有时落到整页失败态（带重试）。
        console.debug('[mobile-friend-groups] read snapshots failed:', error);
        const detail = describeMobileCommandError(error);
        setState({ loaded: true, loading: false, snapshotError: detail });
        const next = useMobileFriendGroupsStore.getState();
        next.setStatus(groupsById.size ? 'ready' : 'error', detail);
    }

    startMissingSnapshotFetch(friendNames);
}

/**
 * 强制刷新：清空缓存并重新拉取全部好友的群组（后台 1 人/秒）。
 *
 * 不等待完成 —— 确认框已经提示过预计耗时，界面用 fetchRunning / fetchDone 展示进度。
 */
export function refreshMobileFriendGroups(
    names?: ReadonlyMap<string, string> | null
): void {
    if (!isMobileHostAvailable()) {
        useMobileFriendGroupsStore.getState().setStatus('host-unavailable');
        return;
    }
    const scope = currentScope();
    if (!scope.ownerUserId) {
        return;
    }
    if (ownerUserId && ownerUserId !== scope.ownerUserId) {
        resetMobileFriendGroups();
    }
    ownerUserId = scope.ownerUserId;
    actingUserId = scope.actingUserId;
    useMobileFriendGroupsStore.getState().setOwnerUserId(ownerUserId);

    const friendNames = names ?? new Map<string, string>();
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
 * 后台补齐可见群组的总成员数（1 群/秒，已有 / 已排队的跳过）。
 *
 * 冷却命中时原地等待冷却结束再继续（设上限避免被其它流程反复续期导致死等）；
 * 超时放弃本轮，群组未入 memberCounts，下次渲染时会重新入队。
 */
export function ensureMobileFriendGroupMemberCounts(
    groups: readonly { id: string }[]
): void {
    if (!isMobileHostAvailable()) {
        return;
    }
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
                    if (epochAtStart !== epoch || !isScopeActive()) {
                        return;
                    }
                    if (!isGroupApiCoolingDown()) {
                        break;
                    }
                }
                const response = await commands.appVrchatGroupGet({
                    groupId,
                    includeRoles: false,
                    ...(actingUserId ? { actingUserId } : {})
                });
                if (epochAtStart !== epoch) {
                    return;
                }
                const memberCount = normalizeGroupMemberCount(
                    unwrapGroupResponse(response, `groups/${groupId}`)
                );
                if (memberCount > 0) {
                    memberCounts.set(groupId, memberCount);
                    bumpMemberCounts();
                }
                noteSuccess();
            } catch (error) {
                // 隐藏群组等取不到人数：静默跳过；429 时暂停全部群组后台任务。
                if (isRateLimitedError(error)) {
                    noteRateLimited();
                }
            } finally {
                memberCountQueued.delete(groupId);
            }
        })();
    }
}

/** 登出 / 切换账号 / 聚焦变化时清空，防止旧账号数据污染新账号。 */
export function resetMobileFriendGroups(): void {
    epoch += 1;
    fetchToken += 1;
    fetchLoopRunning = false;
    groupsById = new Map();
    memberCounts.clear();
    memberCountQueued.clear();
    resolvedUserIds.clear();
    persistenceUnavailable = false;
    ownerUserId = '';
    actingUserId = undefined;
    resetFriendGroupsPacing();
    useMobileFriendGroupsStore.getState().reset();
}
