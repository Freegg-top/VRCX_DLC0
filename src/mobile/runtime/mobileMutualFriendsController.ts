import {
    isValidMutualFriendId,
    normalizeMutualFriendId
} from '@/lib/mutual-friends/mutualFriendsSettings';
import { subscribeRuntimeEvent } from '@/services/runtime-event-bridge/subscription';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type MutualGraphFetchStatus,
    type MutualGraphSnapshotOutput
} from '../bindings';
import {
    normalizeScopeUserId,
    resolveMobileAccountScopeMode
} from '../components/accounts/mobileAccountScopeModel';
import {
    resolveMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../components/friendworlds/accountBoundScope';
import { isMobileMutualGraphFetchActive } from '../components/mutualfriends/mutualFriendsModel';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import { useMobileMutualFriendsStore } from '../state/mobileMutualFriendsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 共同好友页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 与桌面「缓存图谱 + 抓取进度 + 单个好友刷新」同一批命令、同一套去重 / 合并规则：
 *
 * - 读缓存：`app__mutual_graph_snapshot_get(ownerUserId)` —— **聚焦账号**的缓存图谱
 *   （桌面 `useMutualFriendsPageState` 的 `ownerUserId` 口径）；
 * - 开始抓取：`app__mutual_graph_fetch_start({ ownerUserId, endpoint, friendIds })`，
 *   `friendIds` 由调用方给（当前视角账号的名册，桌面 `readMutualGraphFriendIds`）；
 * - 取消：`app__mutual_graph_fetch_cancel({ ownerUserId })`；
 * - 单个好友刷新：`app__mutual_graph_friend_refresh({ ownerUserId, friendId })`，
 *   成功后重读缓存快照；
 * - 进度：命令返回值 + `mutualGraphFetchStatus` 事件，写进本页自己的镜像
 *   （runId / revision 的新旧判定与桌面 `mutualGraphFetchService` 相同）。
 *
 * 宿主不可用（浏览器预览）时落到 `host-unavailable` 空态；聚合态不发任何命令。
 */

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

/** 已经处理过「完成 / 失败」的抓取轮次（同一轮只处理一次）。 */
let lastHandledRunId = 0;

let statusSubscription: Promise<() => void> | null = null;
let statusUnsubscriber: (() => void) | null = null;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 当前取数账号（与页面 hook 同一口径的命令式读取）。 */
export function currentMobileMutualFriendsOwner(): MobileAccountBoundOwner {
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

function isNewerStatus(
    status: MutualGraphFetchStatus,
    current: MutualGraphFetchStatus | null
): boolean {
    if (!current) {
        return true;
    }
    return (
        status.runId > current.runId ||
        (status.runId === current.runId && status.revision > current.revision)
    );
}

/** 读当前视角账号的缓存图谱快照。 */
export async function loadMobileMutualFriendsSnapshot(): Promise<void> {
    const store = useMobileMutualFriendsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentMobileMutualFriendsOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令。
        store.setOwnerUserId('');
        store.setSnapshot(null);
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const hadSnapshot = Boolean(store.snapshot);
    store.setOwnerUserId(owner.ownerUserId);
    if (hadSnapshot) {
        store.setStatus('ready');
    } else {
        store.setStatus('loading');
    }

    try {
        const snapshot: MutualGraphSnapshotOutput =
            await commands.appMutualGraphSnapshotGet(owner.ownerUserId);
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileMutualFriendsStore.getState();
        next.setSnapshot(snapshot);
        next.setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        useMobileMutualFriendsStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 刷新：保留当前选中的好友，重读一次缓存快照。 */
export async function refreshMobileMutualFriendsSnapshot(): Promise<void> {
    const store = useMobileMutualFriendsStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileMutualFriendsSnapshot();
    } finally {
        useMobileMutualFriendsStore.getState().setRefreshing(false);
    }
}

/** 选中好友（清掉上一个好友的动作提示）。 */
export function selectMobileMutualFriend(userId: string): void {
    const normalized = userId.trim();
    const store = useMobileMutualFriendsStore.getState();
    if (store.selectedFriendId === normalized) {
        return;
    }
    store.setSelectedFriendId(normalized);
    store.setActionError(null);
    store.setActionNote(null);
}

/**
 * 应用一条抓取进度（命令返回值 / 后台事件）。
 *
 * 顺序判定照桌面 `mutualGraphFetchService.applyMutualGraphFetchStatus`：
 * 迟到的旧状态直接丢弃；抓取完成时重读一次缓存快照；失败时把 `lastError`
 * 交给界面（原始串只进「查看详情」）。**别的账号的抓取进度不进本页**
 * （桌面同口径：`statusOwnerUserId` 不是当前视角账号就不算自己的进度）。
 */
export function applyMobileMutualGraphFetchStatus(
    status: MutualGraphFetchStatus | null | undefined
): void {
    if (!status) {
        return;
    }
    const owner = currentMobileMutualFriendsOwner();
    const isOwnerRun =
        !status.ownerUserId || status.ownerUserId === owner.ownerUserId;
    if (!isOwnerRun) {
        return;
    }
    const store = useMobileMutualFriendsStore.getState();
    if (!isNewerStatus(status, store.fetchStatus)) {
        return;
    }
    store.setFetchStatus(status);

    if (status.runId === lastHandledRunId) {
        return;
    }
    if (status.status === 'completed') {
        lastHandledRunId = status.runId;
        void loadMobileMutualFriendsSnapshot();
        return;
    }
    if (status.status === 'error') {
        lastHandledRunId = status.runId;
        store.setActionError('fetch', status.lastError ?? null);
    }
}

/**
 * 订阅后台抓取进度。
 *
 * 必须**先订阅再调 start 命令**（后端在 start 返回前就可能推第一条进度事件）。
 * 订阅失败只影响进度显示，不影响抓取本身；下次触发时再试。
 */
export function ensureMobileMutualGraphStatusSubscription(): Promise<
    () => void
> {
    statusSubscription ??= subscribeRuntimeEvent(
        'mutualGraphFetchStatus',
        (payload) => {
            applyMobileMutualGraphFetchStatus(payload);
        }
    )
        .then((unsubscribe) => {
            statusUnsubscriber = unsubscribe;
            return unsubscribe;
        })
        .catch((error: unknown) => {
            console.debug(
                '[mobile-mutual-friends] fetch status subscription failed:',
                error
            );
            statusSubscription = null;
            return () => undefined;
        });
    return statusSubscription;
}

/** 开始抓取：把当前视角账号的好友名册交给后端在后台逐个抓。 */
export async function startMobileMutualGraphFetch(
    friendIds: readonly string[]
): Promise<void> {
    const store = useMobileMutualFriendsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentMobileMutualFriendsOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    if (isMobileMutualGraphFetchActive(store.fetchStatus?.status)) {
        return;
    }

    const ids: string[] = [];
    const seen = new Set<string>();
    for (const rawId of friendIds) {
        const friendId = normalizeMutualFriendId(rawId);
        if (!isValidMutualFriendId(friendId) || seen.has(friendId)) {
            continue;
        }
        seen.add(friendId);
        ids.push(friendId);
    }
    if (!ids.length) {
        // 桌面这里给「没有可抓取的好友」的提示；手机端没有 toast，交给界面显示一行。
        store.setActionError('no-friends', null);
        return;
    }

    store.setActionError(null);
    store.setActionNote(null);
    try {
        await ensureMobileMutualGraphStatusSubscription();
        const auth = useRuntimeStore.getState().auth;
        const endpoint =
            normalizeScopeUserId(auth.currentUserId) === owner.ownerUserId
                ? String(auth.currentUserEndpoint ?? '')
                : '';
        const status = await commands.appMutualGraphFetchStart({
            ownerUserId: owner.ownerUserId,
            endpoint,
            friendIds: ids
        });
        applyMobileMutualGraphFetchStatus(status);
    } catch (error) {
        useMobileMutualFriendsStore
            .getState()
            .setActionError('fetch', describeMobileCommandError(error));
    }
}

/** 取消正在跑的抓取（后端幂等：不在运行时直接返回当前状态）。 */
export async function cancelMobileMutualGraphFetch(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const owner = currentMobileMutualFriendsOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    try {
        const status = await commands.appMutualGraphFetchCancel({
            ownerUserId: owner.ownerUserId
        });
        applyMobileMutualGraphFetchStatus(status);
    } catch (error) {
        useMobileMutualFriendsStore
            .getState()
            .setActionError('cancel', describeMobileCommandError(error));
    }
}

/** 刷新某个好友的共同好友（抓一次远端并写回缓存，然后重读快照）。 */
export async function refreshMobileMutualFriend(
    friendId: string
): Promise<void> {
    const normalized = friendId.trim();
    const store = useMobileMutualFriendsStore.getState();
    if (!normalized || store.refreshingFriendId) {
        return;
    }
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = currentMobileMutualFriendsOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }

    store.setRefreshingFriendId(normalized);
    store.setActionError(null);
    store.setActionNote(null);
    try {
        const result = await commands.appMutualGraphFriendRefresh({
            ownerUserId: owner.ownerUserId,
            friendId: normalized
        });
        await loadMobileMutualFriendsSnapshot();
        useMobileMutualFriendsStore
            .getState()
            .setActionNote(
                result.status === 'optedOut' ? 'optedOut' : 'refreshed',
                normalized
            );
    } catch (error) {
        useMobileMutualFriendsStore
            .getState()
            .setActionError('refresh', describeMobileCommandError(error));
    } finally {
        useMobileMutualFriendsStore.getState().setRefreshingFriendId('');
    }
}

/** 登出 / 换账号 / 换视角时清空镜像（同时摘掉上一视角的进度订阅）。 */
export function resetMobileMutualFriends(): void {
    requestSeq += 1;
    lastHandledRunId = 0;
    const unsubscribe = statusUnsubscriber;
    statusUnsubscriber = null;
    statusSubscription = null;
    if (unsubscribe) {
        try {
            unsubscribe();
        } catch (error) {
            console.debug('[mobile-mutual-friends] unsubscribe failed:', error);
        }
    }
    useMobileMutualFriendsStore.getState().reset();
}
