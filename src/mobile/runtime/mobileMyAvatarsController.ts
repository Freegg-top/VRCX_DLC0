import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { useRuntimeStore } from '@/state/runtimeStore';

import { commands } from '../bindings';
import {
    readMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../components/accounts/mobileAccountBoundOwner';
import type {
    MobileAvatarActionFailureReason,
    MobileAvatarActionResult,
    MobileAvatarMemoResult
} from '../components/avatars/avatarActionResult';
import {
    normalizeMobileAvatarRecords,
    type MobileAvatarTag
} from '../components/avatars/avatarRecord';
import {
    MOBILE_MY_AVATARS_PAGE_STEP,
    useMobileMyAvatarsStore
} from '../state/mobileMyAvatarsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 我的模型页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 读：`app__my_avatars_get` —— 按**动作身份**取数（`actingUserId` 的传法照桌面
 * `myAvatarRepository.getMyAvatars`：单账号 / 聚焦活跃账号不传字段，聚焦其他账号才带）。
 * 聚焦其他账号时不传「当前模型 / 上次换模时间」：那是提供会话的账号的实时穿戴数据，
 * 喂给副号会把时长算到副号头上（桌面 `useMyAvatarsRows` 同口径）。
 *
 * 写：穿戴 / 备用模型 / 公开状态 / 删除都带同一个 `actingUserId`（聚合态整页锁定，
 * `locked` 时一条命令都不发）。标签走本地的 `app__avatar_tags_patch`，
 * 只有前后不一致时才发（桌面 `updateAvatarTags` 同口径）。
 *
 * 与桌面唯一的有意差异：
 * - 删除 / 备用模型在桌面的模型对话框里只对「会话账号自己的模型」开放，所以没带
 *   `actingUserId`；这一页的行可以属于聚焦的副号，命令本身支持 `actingUserId`，
 *   不带就会用错账号去改，所以这里统一带上。
 * - 命令失败时**保留已加载的行**（刷新失败不清空列表，只在页面上方给一行失败提示），
 *   首次加载就失败才整页落到失败态。
 */

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

function failure(
    reason: MobileAvatarActionFailureReason,
    detail = ''
): MobileAvatarActionResult {
    return { ok: false, reason, detail };
}

function failureMemo(
    reason: MobileAvatarActionFailureReason,
    detail = ''
): MobileAvatarMemoResult {
    return { ok: false, reason, detail };
}

/** 动作身份：聚合态 / 没有确定账号时拒绝，绝不回退到当前会话账号。 */
function readActionOwner(): MobileAccountBoundOwner | null {
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        return null;
    }
    return owner;
}

/** 命令飞行期间账号 / 视角变了没有。 */
function isSameOwner(owner: MobileAccountBoundOwner): boolean {
    const next = readMobileAccountBoundOwner();
    return (
        !next.locked &&
        next.ownerUserId === owner.ownerUserId &&
        next.actingUserId === owner.actingUserId
    );
}

function actingFields(owner: MobileAccountBoundOwner) {
    return owner.actingUserId ? { actingUserId: owner.actingUserId } : {};
}

/** 主会话账号的「当前模型 / 上次换模时间」（仅在读的是会话账号时使用）。 */
function readSessionAvatarContext() {
    const snapshot = useRuntimeStore.getState().auth.currentUserSnapshot;
    const previousAvatarSwapTime = Number(snapshot?.$previousAvatarSwapTime);
    return {
        currentAvatarId: String(snapshot?.currentAvatar ?? '').trim(),
        previousAvatarSwapTime: Number.isFinite(previousAvatarSwapTime)
            ? previousAvatarSwapTime
            : 0
    };
}

function unwrapAvatarResponse(
    response: { status: number; data: string },
    path: string
) {
    return unwrapVrchatResponse(response, path, {
        fallbackMessage: 'VRChat avatar request failed'
    });
}

/** 切换模型返回的必须是「当前用户」对象（桌面 `isCurrentUserResponse`）。 */
function isCurrentUserResponse(value: unknown): boolean {
    return Boolean(
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        'id' in value &&
        typeof (value as { id?: unknown }).id === 'string' &&
        Boolean((value as { id: string }).id.trim())
    );
}

function rowNameById(avatarId: string): string {
    const row = useMobileMyAvatarsStore
        .getState()
        .rows.find((entry) => entry.id === avatarId);
    return row?.name || avatarId;
}

/** 拉当前取数账号的模型（首屏 / 换账号 / 刷新都走这里）。 */
export async function loadMobileMyAvatars(): Promise<void> {
    const store = useMobileMyAvatarsStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令；飞行中的旧请求一并作废。
        nextRequestSeq();
        store.setOwner('', null);
        store.setRows([]);
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const hadRows = store.rows.length > 0;
    store.setOwner(owner.ownerUserId, owner.actingUserId);
    if (hadRows) {
        // 已有行：保持可看，只清掉上一次的失败提示。
        store.setStatus('ready');
    } else {
        store.setStatus('loading');
    }

    const session = owner.actingUserId
        ? { currentAvatarId: '', previousAvatarSwapTime: 0 }
        : readSessionAvatarContext();

    try {
        const rows = await commands.appMyAvatarsGet({
            currentAvatarId: session.currentAvatarId,
            previousAvatarSwapTime: session.previousAvatarSwapTime,
            ...actingFields(owner)
        });
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileMyAvatarsStore.getState();
        next.setRows(normalizeMobileAvatarRecords(rows));
        next.setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        // 失败只标记错误态：**保留已加载的行**。
        useMobileMyAvatarsStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 手动刷新：保留当前行直到新数据到达。 */
export async function refreshMobileMyAvatars(): Promise<void> {
    const store = useMobileMyAvatarsStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileMyAvatars();
    } finally {
        useMobileMyAvatarsStore.getState().setRefreshing(false);
    }
}

/** 「加载更多」：多渲染一页。 */
export function showMoreMobileMyAvatars(): void {
    const store = useMobileMyAvatarsStore.getState();
    store.setVisibleCount(store.visibleCount + MOBILE_MY_AVATARS_PAGE_STEP);
}

/** 搜索 / 筛选 / 排序变化后回到第一页。 */
export function resetMobileMyAvatarsPaging(): void {
    useMobileMyAvatarsStore
        .getState()
        .setVisibleCount(MOBILE_MY_AVATARS_PAGE_STEP);
}

/** 穿戴（切换当前模型）。 */
export async function wearMobileMyAvatar(
    avatarId: string
): Promise<MobileAvatarActionResult> {
    const id = avatarId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const owner = readActionOwner();
    if (!owner) {
        return failure('locked');
    }

    useMobileMyAvatarsStore.getState().setPendingAvatarId(id);
    try {
        const outcome = await commands.appVrchatAvatarSelect({
            avatarId: id,
            ...actingFields(owner)
        });
        if (!isSameOwner(owner)) {
            return failure('stale');
        }
        if (!outcome.applied) {
            // 桌面口径：未生效（认证目标已变）时不提示。
            return failure('stale');
        }
        const json = unwrapAvatarResponse(
            outcome.response,
            `avatars/${encodeURIComponent(id)}/select`
        ).json;
        if (!isCurrentUserResponse(json)) {
            throw new Error(
                'VRChat avatar selection returned an invalid current user.'
            );
        }
        const next = useMobileMyAvatarsStore.getState();
        next.setNotice({
            tone: 'success',
            kind: 'selected',
            value: rowNameById(id),
            detail: ''
        });
        return { ok: true };
    } catch (error) {
        const detail = describeMobileCommandError(error);
        if (isSameOwner(owner)) {
            useMobileMyAvatarsStore.getState().setNotice({
                tone: 'error',
                kind: 'failed',
                value: rowNameById(id),
                detail
            });
        }
        return failure('failed', detail);
    } finally {
        const next = useMobileMyAvatarsStore.getState();
        if (next.pendingAvatarId === id) {
            next.setPendingAvatarId('');
        }
    }
}

/** 设为 VRChat 备用模型（只有带 Android / iOS 包的模型可用，界面层已按桌面口径禁用）。 */
export async function selectMobileMyAvatarFallback(
    avatarId: string
): Promise<MobileAvatarActionResult> {
    const id = avatarId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const owner = readActionOwner();
    if (!owner) {
        return failure('locked');
    }

    useMobileMyAvatarsStore.getState().setPendingAvatarId(id);
    try {
        const outcome = await commands.appVrchatAvatarSelectFallback({
            avatarId: id,
            ...actingFields(owner)
        });
        if (!isSameOwner(owner)) {
            return failure('stale');
        }
        if (!outcome.applied) {
            return failure('stale');
        }
        const json = unwrapAvatarResponse(
            outcome.response,
            `avatars/${encodeURIComponent(id)}/selectfallback`
        ).json;
        if (!isCurrentUserResponse(json)) {
            throw new Error(
                'VRChat avatar selection returned an invalid current user.'
            );
        }
        const next = useMobileMyAvatarsStore.getState();
        next.setNotice({
            tone: 'success',
            kind: 'fallbackSelected',
            value: rowNameById(id),
            detail: ''
        });
        return { ok: true };
    } catch (error) {
        const detail = describeMobileCommandError(error);
        if (isSameOwner(owner)) {
            useMobileMyAvatarsStore.getState().setNotice({
                tone: 'error',
                kind: 'failed',
                value: rowNameById(id),
                detail
            });
        }
        return failure('failed', detail);
    } finally {
        const next = useMobileMyAvatarsStore.getState();
        if (next.pendingAvatarId === id) {
            next.setPendingAvatarId('');
        }
    }
}

/** 切换公开 / 私密（桌面 `toggleAvatarReleaseStatus` → `saveAvatar`）。 */
export async function setMobileMyAvatarReleaseStatus(
    avatarId: string,
    nextStatus: 'public' | 'private'
): Promise<MobileAvatarActionResult> {
    const id = avatarId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const owner = readActionOwner();
    if (!owner) {
        return failure('locked');
    }

    useMobileMyAvatarsStore.getState().setPendingAvatarId(id);
    try {
        const response = await commands.appVrchatAvatarSave({
            avatarId: id,
            params: { id, releaseStatus: nextStatus },
            ...actingFields(owner)
        });
        if (!isSameOwner(owner)) {
            return failure('stale');
        }
        unwrapAvatarResponse(response, `avatars/${encodeURIComponent(id)}`);
        const next = useMobileMyAvatarsStore.getState();
        next.applyRowUpdate(id, { releaseStatus: nextStatus });
        next.setNotice({
            tone: 'success',
            kind: nextStatus === 'public' ? 'madePublic' : 'madePrivate',
            value: rowNameById(id),
            detail: ''
        });
        return { ok: true };
    } catch (error) {
        const detail = describeMobileCommandError(error);
        if (isSameOwner(owner)) {
            useMobileMyAvatarsStore.getState().setNotice({
                tone: 'error',
                kind: 'failed',
                value: rowNameById(id),
                detail
            });
        }
        return failure('failed', detail);
    } finally {
        const next = useMobileMyAvatarsStore.getState();
        if (next.pendingAvatarId === id) {
            next.setPendingAvatarId('');
        }
    }
}

/**
 * 删除模型（二次确认在界面层）。
 *
 * 删除后照桌面刷新一次当前用户快照（`app__current_user_refresh`）：失败不影响删除
 * 成功，只把提示换成「已删除，但当前用户快照刷新失败」。
 */
export async function deleteMobileMyAvatar(
    avatarId: string
): Promise<MobileAvatarActionResult> {
    const id = avatarId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const owner = readActionOwner();
    if (!owner) {
        return failure('locked');
    }

    const name = rowNameById(id);
    useMobileMyAvatarsStore.getState().setPendingAvatarId(id);
    try {
        const response = await commands.appVrchatAvatarDelete({
            avatarId: id,
            ...actingFields(owner)
        });
        if (!isSameOwner(owner)) {
            return failure('stale');
        }
        unwrapAvatarResponse(response, `avatars/${encodeURIComponent(id)}`);
        let refreshFailed = false;
        try {
            await commands.appCurrentUserRefresh();
        } catch {
            refreshFailed = true;
        }
        if (!isSameOwner(owner)) {
            return failure('stale');
        }
        const next = useMobileMyAvatarsStore.getState();
        next.removeRow(id);
        next.setNotice({
            tone: 'success',
            kind: refreshFailed ? 'deletedRefreshFailed' : 'deleted',
            value: name,
            detail: ''
        });
        return { ok: true };
    } catch (error) {
        const detail = describeMobileCommandError(error);
        if (isSameOwner(owner)) {
            useMobileMyAvatarsStore.getState().setNotice({
                tone: 'error',
                kind: 'failed',
                value: name,
                detail
            });
        }
        return failure('failed', detail);
    } finally {
        const next = useMobileMyAvatarsStore.getState();
        if (next.pendingAvatarId === id) {
            next.setPendingAvatarId('');
        }
    }
}

/** 本地标签条目 → 命令入参（去空白 / 去重 / 空标签丢弃，桌面 `updateAvatarTags` 同口径）。 */
function normalizeTagEntries(
    entries: readonly MobileAvatarTag[]
): { tag: string; color: string | null }[] {
    const map = new Map<string, { tag: string; color: string | null }>();
    for (const entry of entries || []) {
        const tag = String(entry?.tag ?? '').trim();
        if (!tag) {
            continue;
        }
        map.set(tag, { tag, color: entry?.color || null });
    }
    return Array.from(map.values());
}

/** 保存本地标签（只有前后不一致才发命令）。 */
export async function saveMobileMyAvatarTags(
    avatarId: string,
    nextTags: readonly MobileAvatarTag[]
): Promise<MobileAvatarActionResult> {
    const id = avatarId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    if (!isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const owner = readActionOwner();
    if (!owner) {
        return failure('locked');
    }

    const store = useMobileMyAvatarsStore.getState();
    const row = store.rows.find((entry) => entry.id === id);
    const previousEntries = normalizeTagEntries(row?.tags || []);
    const nextEntries = normalizeTagEntries(nextTags);
    store.setSavingTagsAvatarId(id);
    try {
        if (JSON.stringify(previousEntries) !== JSON.stringify(nextEntries)) {
            await commands.appAvatarTagsPatch(id, {
                previousEntries,
                nextEntries
            });
        }
        if (!isSameOwner(owner)) {
            return failure('stale');
        }
        const next = useMobileMyAvatarsStore.getState();
        next.applyRowTags(id, nextEntries);
        next.setNotice({
            tone: 'success',
            kind: 'tagsUpdated',
            value: row?.name || id,
            detail: ''
        });
        return { ok: true };
    } catch (error) {
        const detail = describeMobileCommandError(error);
        if (isSameOwner(owner)) {
            useMobileMyAvatarsStore.getState().setNotice({
                tone: 'error',
                kind: 'failed',
                value: row?.name || id,
                detail
            });
        }
        return failure('failed', detail);
    } finally {
        const next = useMobileMyAvatarsStore.getState();
        if (next.savingTagsAvatarId === id) {
            next.setSavingTagsAvatarId('');
        }
    }
}

/** 读本地备注（详情抽屉用）。 */
export async function loadMobileMyAvatarMemo(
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
export async function saveMobileMyAvatarMemo(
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
export function resetMobileMyAvatars(): void {
    requestSeq += 1;
    useMobileMyAvatarsStore.getState().reset();
}
