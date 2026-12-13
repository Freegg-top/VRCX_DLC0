import { useRuntimeStore } from '@/state/runtimeStore';

import { commands, type FriendWorldsSort } from '../bindings';
import {
    normalizeScopeUserId,
    resolveMobileAccountScopeMode
} from '../components/accounts/mobileAccountScopeModel';
import {
    resolveMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../components/friendworlds/accountBoundScope';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import {
    MOBILE_FRIEND_WORLDS_PAGE_STEP,
    useMobileFriendWorldsStore,
    type MobileFriendWorldsSummary
} from '../state/mobileFriendWorldsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 好友的世界页控制器：命令 + 副作用，事实仍然在后端。
 *
 * - 取数：`app__friend_worlds(userId, sort, ownerUserIds)` —— 按**聚焦账号**取
 *   （`ownerUserIds` 的传法照桌面 `callWithOwnerScope(commands.appFriendWorlds,
 *   getOwnerDataScope(), …)`：单账号不传，聚焦显式传 `[聚焦账号]`）；
 * - 世界名 / 缩略图：`app__world_summaries_get(worldIds, ownerUserIds)` 只读本地
 *   摘要表（与桌面 `useActivityWorldNames` 的本地优先口径一致；手机端不做远端补拉）；
 * - 宿主不可用（浏览器预览）时落到 `host-unavailable` 空态，不发命令、不白屏；
 * - 聚合态（页面已被外壳锁住）不发任何命令，绝不悄悄回退到当前会话账号。
 *
 * 与桌面唯一的有意差异：命令失败时**保留已加载的行**（刷新失败不清空列表，
 * 只在页面上方给一行失败提示），首次加载就失败才整页落到失败态 ——
 * 与移动端动态页「失败保留已加载行」的口径一致。
 */

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

/** 世界摘要请求的批次序号：登出 / 换账号后迟到的结果直接丢弃。 */
let summarySeq = 0;

/** 单批世界摘要上限。 */
const SUMMARY_BATCH_SIZE = 40;

/** 未命中 / 失败的世界在 10 分钟内不再重试。 */
const SUMMARY_MISS_TTL_MS = 10 * 60 * 1000;

const summaryQueue = new Set<string>();
let summaryFlushScheduled = false;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 当前取数账号（与页面 hook 同一口径的命令式读取）。 */
export function currentMobileFriendWorldsOwner(): MobileAccountBoundOwner {
    const scope = useMobileAccountScopeStore.getState();
    const auth = useRuntimeStore.getState().auth;
    const activeUserId =
        scope.accounts.find((account) => account.isCurrent)?.userId ??
        normalizeScopeUserId(
            auth.currentUserId || auth.currentUserSnapshot?.id
        );
    return resolveMobileAccountBoundOwner({
        mode: resolveMobileAccountScopeMode({
            multiAccountEnabled: scope.multiAccountEnabled,
            accountCount: scope.accounts.length,
            focusedUserId: scope.focusedUserId
        }),
        focusedUserId: scope.focusedUserId,
        activeUserId
    });
}

/** 拉当前选中好友的世界统计（首屏 / 换好友 / 换排序 / 刷新都走这里）。 */
export async function loadMobileFriendWorlds(): Promise<void> {
    const store = useMobileFriendWorldsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentMobileFriendWorldsOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令。
        store.setOwnerUserId('');
        store.setOutput(null);
        store.setStatus('idle');
        return;
    }
    const friendId = store.selectedFriendId;
    if (!friendId) {
        store.setOutput(null);
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const hadOutput = Boolean(store.output);
    store.setOwnerUserId(owner.ownerUserId);
    if (hadOutput) {
        // 已有行：保持可看，只清掉上一次的失败提示。
        store.setStatus('ready');
    } else {
        store.setStatus('loading');
    }

    try {
        const result = await commands.appFriendWorlds(
            friendId,
            store.sort,
            owner.ownerUserIds
        );
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileFriendWorldsStore.getState();
        next.setOutput(result);
        next.setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        // 失败只标记错误态：**保留已加载的行**（桌面口径是整页报错；手机端与动态页
        // 同一收敛：已有行时不清空，页面给一行可展开的失败提示）。
        useMobileFriendWorldsStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 选中好友（清空上一个好友的输出并重置分页）。 */
export function selectMobileFriendWorldsFriend(userId: string): void {
    const normalized = userId.trim();
    const store = useMobileFriendWorldsStore.getState();
    if (store.selectedFriendId === normalized) {
        return;
    }
    store.setSelectedFriendId(normalized);
    store.setOutput(null);
    store.setVisibleCount(MOBILE_FRIEND_WORLDS_PAGE_STEP);
    void loadMobileFriendWorlds();
}

/** 切换排序（重置分页后重查）。 */
export function setMobileFriendWorldsSort(sort: FriendWorldsSort): void {
    const store = useMobileFriendWorldsStore.getState();
    if (store.sort === sort) {
        return;
    }
    store.setSort(sort);
    store.setVisibleCount(MOBILE_FRIEND_WORLDS_PAGE_STEP);
    void loadMobileFriendWorlds();
}

/** 「加载更多」：多渲染一页。 */
export function showMoreMobileFriendWorlds(): void {
    const store = useMobileFriendWorldsStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_FRIEND_WORLDS_PAGE_STEP);
}

/** 刷新：保留当前好友与排序，重取一次。 */
export async function refreshMobileFriendWorlds(): Promise<void> {
    const store = useMobileFriendWorldsStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileFriendWorlds();
    } finally {
        useMobileFriendWorldsStore.getState().setRefreshing(false);
    }
}

async function resolveSummaryChunk(
    chunk: string[],
    ownerUserIds: string[] | null,
    seq: number
): Promise<void> {
    const attemptedAt = Date.now();
    try {
        const rows = await commands.appWorldSummariesGet(chunk, ownerUserIds);
        if (seq !== summarySeq) {
            return;
        }
        const summaries: Record<string, MobileFriendWorldsSummary> = {};
        const attemptedAtByWorldId: Record<string, number> = {};
        for (const worldId of chunk) {
            const row = rows?.[worldId];
            const name = String(row?.name ?? '').trim();
            if (name) {
                summaries[worldId] = {
                    name,
                    thumbnailUrl:
                        String(row?.thumbnailImageUrl ?? '').trim() ||
                        String(row?.imageUrl ?? '').trim()
                };
            }
            attemptedAtByWorldId[worldId] = attemptedAt;
        }
        useMobileFriendWorldsStore
            .getState()
            .mergeSummaries(summaries, attemptedAtByWorldId);
    } catch (error) {
        console.debug(
            '[mobile-friend-worlds] resolve summaries failed:',
            error
        );
        if (seq !== summarySeq) {
            return;
        }
        useMobileFriendWorldsStore
            .getState()
            .markSummariesAttempted(chunk, attemptedAt);
    }
}

async function flushSummaries(
    ownerUserIds: string[] | null,
    seq: number
): Promise<void> {
    summaryFlushScheduled = false;
    const ids = [...summaryQueue];
    summaryQueue.clear();
    for (let index = 0; index < ids.length; index += SUMMARY_BATCH_SIZE) {
        await resolveSummaryChunk(
            ids.slice(index, index + SUMMARY_BATCH_SIZE),
            ownerUserIds,
            seq
        );
    }
}

/**
 * 请求一批世界名 / 缩略图（幂等：已解析 / 近期尝试过的自动跳过）。
 *
 * 只有渲染出来的行会触发请求（页面按当前分页窗口传 worldId），所以滚动到哪里
 * 就解析到哪里；范围跟着取数账号走（`ownerUserIds` 与 `app__friend_worlds` 同口径）。
 */
export function requestMobileFriendWorldsSummaries(
    worldIds: readonly string[]
): void {
    if (!isMobileHostAvailable()) {
        return;
    }
    const owner = currentMobileFriendWorldsOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    const { summariesByWorldId, attemptedAtByWorldId } =
        useMobileFriendWorldsStore.getState();
    const now = Date.now();
    let queued = false;
    for (const rawId of worldIds) {
        const worldId = String(rawId ?? '').trim();
        if (!worldId || summariesByWorldId[worldId]) {
            continue;
        }
        const attemptedAt = attemptedAtByWorldId[worldId];
        if (attemptedAt && now - attemptedAt < SUMMARY_MISS_TTL_MS) {
            continue;
        }
        summaryQueue.add(worldId);
        queued = true;
    }
    if (!queued || summaryFlushScheduled) {
        return;
    }
    summaryFlushScheduled = true;
    const seq = summarySeq;
    const ownerUserIds = owner.ownerUserIds;
    // 微任务合并：同一渲染周期里所有行提出的 worldId 合成一批。
    void Promise.resolve().then(() => {
        void flushSummaries(ownerUserIds, seq);
    });
}

/** 登出 / 换账号 / 换视角时清空镜像。 */
export function resetMobileFriendWorlds(): void {
    requestSeq += 1;
    summarySeq += 1;
    summaryQueue.clear();
    useMobileFriendWorldsStore.getState().reset();
}
