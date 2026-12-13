import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { userImage } from '@/shared/utils/entityMedia';
import { isRecord } from '@/shared/utils/record';
import { useRuntimeStore } from '@/state/runtimeStore';

import { commands, type WatchedUser } from '../bindings';
import { normalizeScopeUserId } from '../components/accounts/mobileAccountScopeModel';
import {
    extractWatchedUserId,
    mergeWatchedOwnerSlices,
    normalizeWatchedMutualSnapshot,
    resolveWatchedAddOwner,
    resolveWatchedRowOwner,
    sortWatchedRows,
    toWatchedRows,
    watchedActionMode,
    type MobileWatchedActionFailureReason,
    type MobileWatchedActionResult,
    type MobileWatchedAddResult,
    type MobileWatchedMutualSnapshot,
    type MobileWatchedRow
} from '../components/watched/watchedModel';
import {
    useMobileWatchedStore,
    type MobileWatchedProfile
} from '../state/mobileWatchedStore';
import {
    currentMobileUserId,
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import {
    mobileQueryScopeKey,
    readMobileQueryScope,
    type MobileQueryScope
} from './mobileQueryScope';
import { readMobileWatchedPreviewApi } from './mobileWatchedPreviewFlag';

/**
 * 关注玩家页控制器：命令 + 副作用，事实仍然在后端（按账号隔离的关注表）。
 *
 * 读：
 * - 单账号 / 聚焦活跃账号：`app__watched_users_list(null)`（主会话原路径，零回归）；
 * - 聚焦其他账号：`app__watched_users_list([focused])`；
 * - 聚合：**逐账号各取一次**再在前端合并 —— 后端合并结果不带 owner，而手机端每行要挂
 *   账号纹章、行上动作要按行执行。合并口径与后端一致（同一玩家保留最早加入的一条）。
 *
 * 写：
 * - `add` / `remove` / `toggle` 都带确定的 `ownerUserId`（聚焦账号 / 行 owner）；
 *   owner 不确定（聚合态没有行 owner、或一行被多个账号关注）就**拒绝**，
 *   绝不悄悄回退到当前会话账号；
 * - 写成功后整表重取一次：后端是唯一事实源，失败时界面不丢行（桌面同口径）。
 *
 * 共同好友：`app__watched_user_mutual_friends_get` 的 owner 由后端从活跃会话推导，
 * 没有 owner 参数 —— 聚合态与聚焦副号时入口在界面层禁用（见 `watchedModel`）。
 *
 * 命令一律从 `@/mobile/bindings` 取；宿主不可用时落到 `host-unavailable` 空态。
 */

export type { MobileWatchedActionResult, MobileWatchedAddResult };

function failure(
    reason: MobileWatchedActionFailureReason,
    detail = ''
): MobileWatchedActionResult<never> {
    return { ok: false, reason, detail };
}

/** 进行中的列表请求序号：迟到的结果直接丢弃。 */
let requestSeq = 0;

function nextRequestSeq(): number {
    requestSeq += 1;
    return requestSeq;
}

function isCurrentRequest(seq: number): boolean {
    return seq === requestSeq;
}

/** 行上 / 添加动作的身份事实（范围里只剩当前会话账号时按单账号执行）。 */
function readActionScope() {
    const scope = readMobileQueryScope();
    return {
        mode: watchedActionMode(scope),
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId
    };
}

type WatchedLister = (ownerUserIds: string[] | null) => Promise<WatchedUser[]>;

async function readWatchedRows(
    scope: MobileQueryScope,
    list: WatchedLister
): Promise<MobileWatchedRow[]> {
    if (!scope.ownerUserIds) {
        return sortWatchedRows(toWatchedRows(await list(null)));
    }
    if (scope.mode === 'focused') {
        return sortWatchedRows(toWatchedRows(await list(scope.ownerUserIds)));
    }
    // 聚合：逐账号取数后在前端合并（任一账号失败 = 整页失败，桌面合并查询同口径）。
    const slices = await Promise.all(
        scope.ownerUserIds.map(async (ownerUserId) => ({
            ownerUserId,
            rows: await list([ownerUserId])
        }))
    );
    return sortWatchedRows(mergeWatchedOwnerSlices(slices));
}

/** 取当前账号范围下的关注列表（首屏 / 范围变化 / 写操作后都走这里）。 */
export async function loadMobileWatchedUsers(): Promise<void> {
    const store = useMobileWatchedStore.getState();
    const preview = await readMobileWatchedPreviewApi();
    if (!preview && !isMobileHostAvailable()) {
        store.setRows([]);
        store.setStatus('host-unavailable');
        return;
    }
    if (!preview && !currentMobileUserId()) {
        store.setRows([]);
        store.setStatus('idle');
        return;
    }

    const seq = nextRequestSeq();
    const scope = readMobileQueryScope();
    const scopeKey = mobileQueryScopeKey(scope);
    if (store.scopeKey !== scopeKey) {
        // 范围变了：旧范围的行必须整个作废（聚焦 A 不能显示 B 的名单）。
        store.setRows([]);
        store.setStatus('loading');
    } else if (!store.rows.length) {
        store.setStatus('loading');
    }
    try {
        const rows = await readWatchedRows(
            scope,
            preview
                ? (ownerUserIds) => Promise.resolve(preview.list(ownerUserIds))
                : (ownerUserIds) => commands.appWatchedUsersList(ownerUserIds)
        );
        if (!isCurrentRequest(seq)) {
            return;
        }
        const next = useMobileWatchedStore.getState();
        next.setRows(rows);
        next.setScopeKey(scopeKey);
        next.setStatus('ready');
    } catch (error) {
        if (!isCurrentRequest(seq)) {
            return;
        }
        useMobileWatchedStore
            .getState()
            .setStatus('error', describeMobileCommandError(error));
    }
}

/** 手动刷新：保留当前行直到新数据到达。 */
export async function refreshMobileWatchedUsers(): Promise<void> {
    const store = useMobileWatchedStore.getState();
    if (store.refreshing) {
        return;
    }
    store.setRefreshing(true);
    try {
        await loadMobileWatchedUsers();
    } finally {
        useMobileWatchedStore.getState().setRefreshing(false);
    }
}

/** 添加关注（重复添加只刷新展示名）。 */
export async function addMobileWatchedUser({
    userId,
    displayName
}: {
    userId: string;
    displayName: string;
}): Promise<MobileWatchedActionResult<MobileWatchedAddResult>> {
    const id = extractWatchedUserId(userId);
    if (!id) {
        return failure('invalid-id');
    }
    const preview = await readMobileWatchedPreviewApi();
    if (!preview && !isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const scope = readActionScope();
    const owner = resolveWatchedAddOwner(scope);
    if (!owner.ok) {
        return failure(owner.reason);
    }
    const name = displayName.trim() || id;
    const refreshed = useMobileWatchedStore
        .getState()
        .rows.some((row) => row.userId === id);
    useMobileWatchedStore.getState().setPending(id, true);
    try {
        if (preview) {
            preview.add(id, name, owner.ownerUserId ?? scope.activeUserId);
        } else {
            await commands.appWatchedUsersAdd(id, name, owner.ownerUserId);
        }
    } catch (error) {
        return failure('failed', describeMobileCommandError(error));
    } finally {
        useMobileWatchedStore.getState().setPending(id, false);
    }
    await loadMobileWatchedUsers();
    return { ok: true, data: { userId: id, displayName: name, refreshed } };
}

/** 取消关注（按行 owner / 聚焦账号写入；owner 不确定就拒绝）。 */
export async function removeMobileWatchedUser({
    userId,
    ownerUserIds
}: {
    userId: string;
    ownerUserIds?: readonly string[];
}): Promise<MobileWatchedActionResult> {
    const id = userId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    const preview = await readMobileWatchedPreviewApi();
    if (!preview && !isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const scope = readActionScope();
    const owner = resolveWatchedRowOwner({
        ...scope,
        rowOwnerUserIds: ownerUserIds ?? []
    });
    if (!owner.ok) {
        return failure(owner.reason);
    }
    useMobileWatchedStore.getState().setPending(id, true);
    try {
        if (preview) {
            preview.remove(id, owner.ownerUserId ?? scope.activeUserId);
        } else {
            await commands.appWatchedUsersRemove(id, owner.ownerUserId);
        }
    } catch (error) {
        return failure('failed', describeMobileCommandError(error));
    } finally {
        useMobileWatchedStore.getState().setPending(id, false);
    }
    await loadMobileWatchedUsers();
    return { ok: true, data: undefined };
}

/** 切换关注状态（共同好友抽屉里的「关注 / 取消关注」）。 */
export async function toggleMobileWatchedUser({
    userId,
    displayName
}: {
    userId: string;
    displayName: string;
}): Promise<MobileWatchedActionResult<{ watched: boolean }>> {
    // 这里的 userId 来自后端快照（共同好友 / 关注玩家 id），不是用户输入：
    // 只做去空白，不按 `usr_` 形状再校验一遍（否则形状不同的合法 id 会被误拒）。
    const id = normalizeScopeUserId(userId);
    if (!id) {
        return failure('invalid-id');
    }
    const preview = await readMobileWatchedPreviewApi();
    if (!preview && !isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    const scope = readActionScope();
    const owner = resolveWatchedAddOwner(scope);
    if (!owner.ok) {
        return failure(owner.reason);
    }
    const name = displayName.trim() || id;
    useMobileWatchedStore.getState().setPending(id, true);
    let watched = false;
    try {
        watched = preview
            ? preview.toggle(id, name, owner.ownerUserId ?? scope.activeUserId)
            : Boolean(
                  await commands.appWatchedUsersToggle(
                      id,
                      name,
                      owner.ownerUserId
                  )
              );
    } catch (error) {
        return failure('failed', describeMobileCommandError(error));
    } finally {
        useMobileWatchedStore.getState().setPending(id, false);
    }
    await loadMobileWatchedUsers();
    return { ok: true, data: { watched } };
}

/** 关注玩家的共同好友快照（owner 由后端从活跃会话推导）。 */
export async function loadMobileWatchedMutualFriends(
    userId: string
): Promise<MobileWatchedActionResult<MobileWatchedMutualSnapshot>> {
    const id = userId.trim();
    if (!id) {
        return failure('invalid-id');
    }
    const preview = await readMobileWatchedPreviewApi();
    if (!preview && !isMobileHostAvailable()) {
        return failure('host-unavailable');
    }
    try {
        const output = preview
            ? preview.mutualFriends(id)
            : await commands.appWatchedUserMutualFriendsGet(id);
        return { ok: true, data: normalizeWatchedMutualSnapshot(id, output) };
    } catch (error) {
        return failure('failed', describeMobileCommandError(error));
    }
}

const PROFILE_TTL_MS = 60 * 1000;

/** 行档案的并发去重（同一「用户 + 动作身份」只发一次请求）。 */
const profileInFlight = new Map<string, Promise<void>>();

/**
 * 行的实时档案（头像 / 展示名）。
 *
 * 与桌面行同口径：实时档案优先，关注时的快照名只作兜底。动作身份按行 / 聚焦账号给
 * （`actingUserId`），缺省 = 主会话；失败静默 —— 行退回快照名，不打断列表。
 */
export function loadMobileWatchedProfile(
    userId: string,
    actingUserId: string | null
): Promise<void> {
    const id = userId.trim();
    if (!id) {
        return Promise.resolve();
    }
    const store = useMobileWatchedStore.getState();
    const existing = store.profilesById[id];
    if (existing && Date.now() - existing.fetchedAt < PROFILE_TTL_MS) {
        return Promise.resolve();
    }
    const key = `${id}::${actingUserId ?? ''}`;
    const inFlight = profileInFlight.get(key);
    if (inFlight) {
        return inFlight;
    }

    const task = (async () => {
        try {
            const preview = await readMobileWatchedPreviewApi();
            if (preview) {
                useMobileWatchedStore.getState().setProfile(id, {
                    ...preview.profile(id),
                    fetchedAt: Date.now()
                });
                return;
            }
            if (!isMobileHostAvailable()) {
                return;
            }
            const response = await commands.appVrchatUserGet({
                userId: id,
                force: false,
                dialog: true,
                // 关注玩家按「非好友」取（后端据此选查询类型）。
                isFriend: false,
                ...(actingUserId ? { actingUserId } : {})
            });
            const json = unwrapVrchatResponse(response, `users/${id}`, {
                fallbackMessage: 'VRChat user request failed'
            }).json;
            const record = isRecord(json) ? json : {};
            const profile: MobileWatchedProfile = {
                displayName: String(record.displayName ?? '').trim(),
                iconUrl: userImage(
                    record,
                    96,
                    useRuntimeStore.getState().auth.currentUserEndpoint
                ),
                fetchedAt: Date.now()
            };
            useMobileWatchedStore.getState().setProfile(id, profile);
        } catch (error) {
            console.debug('[mobile-watched] profile load failed:', error);
        } finally {
            profileInFlight.delete(key);
        }
    })();
    profileInFlight.set(key, task);
    return task;
}

/** 登出 / 切账号时清空镜像。 */
export function resetMobileWatched(): void {
    requestSeq += 1;
    profileInFlight.clear();
    useMobileWatchedStore.getState().reset();
}

/** 测试用：清掉行档案的并发记忆。 */
export function resetMobileWatchedProfileCache(): void {
    profileInFlight.clear();
}
