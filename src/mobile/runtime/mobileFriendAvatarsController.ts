import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { isRecord } from '@/shared/utils/record';

import { commands, type FriendAvatarUsageRow } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import type {
    MobileAvatarActionFailureReason,
    MobileAvatarDetailResult,
    MobileAvatarMemoResult
} from '../components/avatars/avatarActionResult';
import {
    normalizeMobileAvatarRecord,
    normalizeMobileAvatarRecords,
    type MobileAvatarRecord
} from '../components/avatars/avatarRecord';
import {
    MOBILE_FRIEND_AVATARS_PAGE_STEP,
    useMobileFriendAvatarsStore,
    type MobileFriendAvatarsSegment
} from '../state/mobileFriendAvatarsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 好友模型页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 取数（两个分段）：
 * - 「穿过的模型」：`app__friend_avatar_usage(friendId, ownerUserIds)` —— 照桌面
 *   `callWithOwnerScope(commands.appFriendAvatarUsage, getOwnerDataScope(), …)`：
 *   单账号不传范围（`null`），聚焦显式传 `[聚焦账号]`；
 * - 「公开模型」：`app__vrchat_avatar_list_by_user_get(userId, releaseStatus=public)`
 *   —— 命令没有 owner / acting 形参（与桌面资料页「公开模型」页签同口径），聚合态
 *   整页锁定时同样不发命令。
 *
 * 已删除探测（照桌面 `useFriendAvatars`）：先读缓存 `app__friend_avatar_deleted`，
 * 未命中的键再逐条懒探测 `app__friend_avatar_probe_deletion`，限流 2 条 / 秒，
 * 会话内已发起的键不重复；网络错误保持未判定、不写缓存。
 *
 * 与桌面唯一的有意差异：命令失败时**保留已加载的行**（刷新失败不清空列表），
 * 首次加载就失败才整页落到失败态。
 */

/** 公开模型只取第一页（与移动端资料页「公开模型」页签同口径）。 */
const PUBLIC_AVATARS_PAGE_SIZE = 100;

/** 已删除探测：与桌面一致，限流 2 条 / 秒。 */
const PROBE_INTERVAL_MS = 1000;
const PROBES_PER_INTERVAL = 2;

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

/** 探测批次序号：登出 / 换好友后迟到的探测结果直接丢弃。 */
let probeSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

function failureMemo(
    reason: MobileAvatarActionFailureReason,
    detail = ''
): MobileAvatarMemoResult {
    return { ok: false, reason, detail };
}

function failureDetail(
    reason: MobileAvatarActionFailureReason,
    detail = ''
): MobileAvatarDetailResult {
    return { ok: false, reason, detail };
}

function normalizeSegment(value: unknown): MobileFriendAvatarsSegment {
    return value === 'public' ? 'public' : 'usage';
}

async function loadUsageRows(
    friendId: string,
    ownerUserIds: string[] | null
): Promise<FriendAvatarUsageRow[]> {
    const rows = await commands.appFriendAvatarUsage(friendId, ownerUserIds);
    return Array.isArray(rows) ? rows : [];
}

async function loadPublicRows(friendId: string): Promise<MobileAvatarRecord[]> {
    const response = await commands.appVrchatAvatarListByUserGet({
        userId: friendId,
        n: PUBLIC_AVATARS_PAGE_SIZE,
        offset: 0,
        sort: 'updated',
        order: 'descending',
        releaseStatus: 'public'
    });
    const json = unwrapVrchatResponse(response, 'avatars', {
        fallbackMessage: 'VRChat avatar request failed'
    }).json;
    return normalizeMobileAvatarRecords(json);
}

/** 拉当前选中好友的模型（首屏 / 换好友 / 换分段 / 刷新都走这里）。 */
export async function loadMobileFriendAvatars(): Promise<void> {
    const store = useMobileFriendAvatarsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令；飞行中的旧请求一并作废。
        nextRequestSeq();
        store.setOwnerUserId('');
        store.setUsageRows([]);
        store.setPublicRows([]);
        store.setStatus('idle');
        return;
    }
    const friendId = store.selectedFriendId;
    if (!friendId) {
        nextRequestSeq();
        store.setUsageRows([]);
        store.setPublicRows([]);
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const segment = store.segment;
    const hadRows =
        segment === 'public'
            ? store.publicRows.length > 0
            : store.usageRows.length > 0;
    store.setOwnerUserId(owner.ownerUserId);
    if (hadRows) {
        // 已有行：保持可看，只清掉上一次的失败提示。
        store.setStatus('ready');
    } else {
        store.setStatus('loading');
    }

    try {
        if (segment === 'public') {
            const rows = await loadPublicRows(friendId);
            if (!isCurrentRequest(seq)) {
                return;
            }
            useMobileFriendAvatarsStore.getState().setPublicRows(rows);
        } else {
            const rows = await loadUsageRows(friendId, owner.ownerUserIds);
            if (!isCurrentRequest(seq)) {
                return;
            }
            useMobileFriendAvatarsStore.getState().setUsageRows(rows);
        }
        if (!isCurrentRequest(seq)) {
            return;
        }
        useMobileFriendAvatarsStore.getState().setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        // 失败只标记错误态：**保留已加载的行**。
        useMobileFriendAvatarsStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 选中好友（清空上一个好友的输出并重置分页）。 */
export function selectMobileFriendAvatarsFriend(userId: string): void {
    const normalized = userId.trim();
    const store = useMobileFriendAvatarsStore.getState();
    if (store.selectedFriendId === normalized) {
        return;
    }
    store.setSelectedFriendId(normalized);
    store.setUsageRows([]);
    store.setPublicRows([]);
    store.setVisibleCount(MOBILE_FRIEND_AVATARS_PAGE_STEP);
    void loadMobileFriendAvatars();
}

/** 切换分段（重置分页后重查）。 */
export function setMobileFriendAvatarsSegment(segment: unknown): void {
    const normalized = normalizeSegment(segment);
    const store = useMobileFriendAvatarsStore.getState();
    if (store.segment === normalized) {
        return;
    }
    store.setSegment(normalized);
    store.setUsageRows([]);
    store.setPublicRows([]);
    store.setVisibleCount(MOBILE_FRIEND_AVATARS_PAGE_STEP);
    void loadMobileFriendAvatars();
}

/** 「加载更多」：多渲染一页。 */
export function showMoreMobileFriendAvatars(): void {
    const store = useMobileFriendAvatarsStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_FRIEND_AVATARS_PAGE_STEP);
}

/** 手动刷新：保留当前好友与分段，重取一次。 */
export async function refreshMobileFriendAvatars(): Promise<void> {
    const store = useMobileFriendAvatarsStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileFriendAvatars();
    } finally {
        useMobileFriendAvatarsStore.getState().setRefreshing(false);
    }
}

/** 会话内已发起过的探测键（不重复探测）。 */
const probedKeys = new Set<string>();

/** 排队等待探测的封面 fileId。 */
const probeQueue = new Set<string>();

let probeTimer: ReturnType<typeof setTimeout> | null = null;

function clearProbeTimer(): void {
    if (probeTimer !== null) {
        clearTimeout(probeTimer);
        probeTimer = null;
    }
}

function scheduleProbeFlush(): void {
    if (probeTimer !== null || !probeQueue.size) {
        return;
    }
    probeTimer = setTimeout(() => {
        probeTimer = null;
        void flushProbes();
    }, PROBE_INTERVAL_MS);
}

async function flushProbes(): Promise<void> {
    const keys = [...probeQueue].slice(0, PROBES_PER_INTERVAL);
    if (!keys.length) {
        return;
    }
    for (const key of keys) {
        probeQueue.delete(key);
        probedKeys.add(key);
    }
    const seq = probeSeq;
    try {
        const statuses = await commands.appFriendAvatarDeleted(keys);
        if (seq !== probeSeq) {
            return;
        }
        const cached = new Set<string>();
        for (const status of statuses || []) {
            if (status?.deleted) {
                cached.add(status.probeKey);
            }
        }
        if (cached.size) {
            useMobileFriendAvatarsStore
                .getState()
                .mergeDeletedProbeKeys([...cached]);
        }
        // 未命中缓存的键逐条懒探测（限流由这里的批次大小保证）。
        for (const fileId of keys.filter((key) => !cached.has(key))) {
            const status = await commands.appFriendAvatarProbeDeletion(
                fileId,
                'file'
            );
            if (seq !== probeSeq) {
                return;
            }
            if (status?.deleted) {
                useMobileFriendAvatarsStore
                    .getState()
                    .mergeDeletedProbeKeys([status.probeKey]);
            }
        }
    } catch {
        // 网络错误等：保持未判定，不写缓存，下次可重试。
    }
    if (seq === probeSeq) {
        scheduleProbeFlush();
    }
}

/**
 * 请求一批封面 fileId 的删除探测（幂等：会话内已发起 / 已排队的自动跳过）。
 *
 * 只有渲染出来的行会触发请求（页面按当前分页窗口传 fileId），限流 2 条 / 秒。
 */
export function requestMobileFriendAvatarDeletionProbes(
    fileIds: readonly string[]
): void {
    if (!isMobileHostAvailable()) {
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    for (const rawId of fileIds) {
        const fileId = String(rawId ?? '').trim();
        if (!fileId || probedKeys.has(fileId)) {
            continue;
        }
        probeQueue.add(fileId);
    }
    scheduleProbeFlush();
}

/** 读模型详情（桌面 `getAvatarProfile`：先取完整快照，失败回落到本地缓存快照）。 */
export async function fetchMobileFriendAvatarDetail(
    avatarId: string
): Promise<MobileAvatarDetailResult> {
    const id = avatarId.trim();
    if (!id) {
        return failureDetail('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failureDetail('host-unavailable');
    }
    try {
        const avatar = await commands.appAvatarGet({
            avatarId: id,
            full: true,
            fresh: false
        });
        if (isRecord(avatar)) {
            return { ok: true, record: normalizeMobileAvatarRecord(avatar) };
        }
    } catch (error) {
        try {
            const cached = await commands.appAvatarGet({
                avatarId: id,
                full: false,
                fresh: false
            });
            if (isRecord(cached)) {
                return {
                    ok: true,
                    record: normalizeMobileAvatarRecord(cached)
                };
            }
        } catch {
            // 回落也失败：按原始错误报。
        }
        return failureDetail('failed', describeMobileCommandError(error));
    }
    return { ok: true, record: null };
}

/** 读本地备注（详情抽屉用）。 */
export async function loadMobileFriendAvatarMemo(
    avatarId: string
): Promise<MobileAvatarMemoResult> {
    const id = avatarId.trim();
    if (!id) {
        return failureMemo('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failureMemo('host-unavailable');
    }
    try {
        const memo = await commands.appMemoGetAvatar(id);
        return {
            ok: true,
            memo: String(memo?.memo ?? ''),
            editedAt: String(memo?.editedAt ?? '')
        };
    } catch (error) {
        return failureMemo('failed', describeMobileCommandError(error));
    }
}

/** 写本地备注（空串 = 清空）。 */
export async function saveMobileFriendAvatarMemo(
    avatarId: string,
    memo: string
): Promise<MobileAvatarMemoResult> {
    const id = avatarId.trim();
    if (!id) {
        return failureMemo('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failureMemo('host-unavailable');
    }
    try {
        const result = await commands.appMemoSaveAvatar(id, memo);
        return {
            ok: true,
            memo: String(result?.memo ?? memo),
            editedAt: String(result?.editedAt ?? '')
        };
    } catch (error) {
        return failureMemo('failed', describeMobileCommandError(error));
    }
}

/** 登出 / 换账号 / 换视角时清空镜像。 */
export function resetMobileFriendAvatars(): void {
    requestSeq += 1;
    probeSeq += 1;
    probeQueue.clear();
    probedKeys.clear();
    clearProbeTimer();
    useMobileFriendAvatarsStore.getState().reset();
}

/** 测试用：清掉探测记忆（不重置镜像）。 */
export function resetMobileFriendAvatarProbeCache(): void {
    probeSeq += 1;
    probeQueue.clear();
    probedKeys.clear();
    clearProbeTimer();
}
