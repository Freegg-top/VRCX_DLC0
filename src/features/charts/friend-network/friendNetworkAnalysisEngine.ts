import { create } from 'zustand';

import friendNetworkRepository, {
    type FriendNetworkAnalysisRow
} from '@/repositories/friendNetworkRepository';
import userProfileRepository from '@/repositories/userProfileRepository';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { getOwnerDataScope } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 反查引擎（模块级单例，跨页面导航存活 —— 与旧版 friendNetworkCoordinator 一致）。
 *
 * 对池内每个「遇到过的玩家」查 `users/{id}/mutuals/friends`（= TA 是我哪些好友的好友），
 * 1 人/秒限速，后台自动推进直至覆盖全部；结果逐条落库。
 */

/** 持久化结果的保鲜期：14 天内不重复反查（旧版 STALE_MS）。 */
export const FRIEND_NETWORK_STALE_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * 403/404（落库成 `optedOut`）结果的保鲜期：24 小时。
 *
 * 这类目标只是「此刻官方接口不可用」，不等于「没有」，所以只短期落库：
 * 缓存期内不重复反查（省掉每次重启 / 回页都要 1 人/秒重查同一批人），
 * 24 小时后照常重新排队 —— 对方一旦公开好友列表就能补回来。
 */
export const FRIEND_NETWORK_UNAVAILABLE_STALE_MS = 24 * 60 * 60 * 1000;
const LOOKUP_DELAY_MS = 1000;

/**
 * 反查结论：
 * - `some` = 官方有结果（TA 是我某些好友的好友）；
 * - `none` = 官方明确答复「没有」（终态，落库，14 天保鲜）；
 * - `unavailable` = 官方接口不可用（403/404：对方未公开 / 接口不存在）。
 *   这**不是**「确实没有」：按 `optedOut` 短期落库（24 小时保鲜）只为不重复
 *   反查，过期后重新排队；读回时仍映射成 `unavailable`，绝不会被钉死成
 *   「没有」，云端关系照样能把这些人补回查询结果。
 */
export type FriendNetworkAnalysisState = 'some' | 'none' | 'unavailable';

export type FriendNetworkAnalysisEntry = {
    state: FriendNetworkAnalysisState;
    /** TA 是我哪些好友的好友（state !== 'some' 时为空）。 */
    friendIds: Set<string>;
};

type FriendNetworkAnalysisStoreState = {
    running: boolean;
    done: number;
    total: number;
    /** results 每次变化都自增，供界面订阅。 */
    version: number;
};

const initialState: FriendNetworkAnalysisStoreState = {
    running: false,
    done: 0,
    total: 0,
    version: 0
};

export const useFriendNetworkAnalysisStore =
    create<FriendNetworkAnalysisStoreState>(() => ({ ...initialState }));

const results = new Map<string, FriendNetworkAnalysisEntry>();
const queue: string[] = [];
const queuedIds = new Set<string>();
let persistedRows = new Map<string, FriendNetworkAnalysisRow>();
let persistedFreshIds = new Set<string>();
let persistedLoadPromise: Promise<void> | null = null;
let persistenceUnavailable = false;
let ownerUserId = '';
let loopRunning = false;
/** 每次重置/重启都换新令牌：旧循环醒来后立即退出，不再写入新账号的状态。 */
let loopToken = 0;

function bumpResults() {
    useFriendNetworkAnalysisStore.setState((state) => ({
        version: state.version + 1
    }));
}

function setProgress(patch: Partial<FriendNetworkAnalysisStoreState>) {
    useFriendNetworkAnalysisStore.setState(patch);
}

/** 按行类型区分保鲜期：`optedOut`（403/404）只有 24 小时，其余仍是 14 天。 */
function isFresh(row: FriendNetworkAnalysisRow): boolean {
    const fetchedAt = Date.parse(row.lastFetchedAt || '');
    if (!Number.isFinite(fetchedAt)) {
        return false;
    }
    const age = Date.now() - fetchedAt;
    const staleMs = row.optedOut
        ? FRIEND_NETWORK_UNAVAILABLE_STALE_MS
        : FRIEND_NETWORK_STALE_MS;
    return age >= 0 && age < staleMs;
}

/** 目标玩家关闭了共同好友显示（403/404）：官方接口不可用，不是「没有共同好友」。 */
function isMutualsUnavailable(error: unknown): boolean {
    const message =
        error instanceof Error ? error.message : String(error ?? '');
    return /403|404/.test(message) || /unavailable/i.test(message);
}

function sleep(ms: number) {
    return new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });
}

/**
 * 反查目标账号（= 结果归属账号）。
 *
 * 与 `friendNetworkRepository.saveAnalysis` 写分表用的是**同一套解析**
 * （`getOwnerDataScope()`：聚焦 = `[聚焦账号]`，单账号 / 聚合 = 不传 → 活跃会话），
 * 所以「抓取用的账号」与「保存写入的 owner 分表」永远是同一个账号：
 * 聚焦副号时两者都是副号，聚合态两者都是活跃会话。
 * 各账号独立计算，不做跨账号合并。
 */
function resolveTargetOwnerUserId(): string {
    const scope = getOwnerDataScope();
    const scoped = scope && scope.length === 1 ? scope[0].trim() : '';
    return (
        scoped || useRuntimeStore.getState().auth.currentUserId?.trim() || ''
    );
}

function isSessionActive() {
    return Boolean(ownerUserId) && resolveTargetOwnerUserId() === ownerUserId;
}

async function persistAnalysis(
    userId: string,
    friendIds: string[],
    optedOut: boolean,
    expectedOwnerUserId: string
) {
    if (persistenceUnavailable) {
        return;
    }
    // 落库前再核对一次归属：等待期间切了聚焦账号 / 登出就整条丢弃，
    // 绝不能把 A 账号抓到的结果写进 B 账号的分表（写命令按 getOwnerDataScope() 落表）。
    if (resolveTargetOwnerUserId() !== expectedOwnerUserId) {
        return;
    }
    try {
        await friendNetworkRepository.saveAnalysis({
            userId,
            friendIds,
            optedOut
        });
    } catch (error) {
        // 持久化命令缺失/失败时降级为「仅本次会话」，不打断反查本身。
        persistenceUnavailable = true;
        console.error(
            '[friend-network] failed to persist analysis:',
            userId,
            error
        );
    }
}

function pushTarget(userId: string): boolean {
    if (results.has(userId) || queuedIds.has(userId)) {
        return false;
    }
    queuedIds.add(userId);
    queue.push(userId);
    setProgress({
        total: useFriendNetworkAnalysisStore.getState().done + queue.length
    });
    return true;
}

async function runLoop() {
    const token = ++loopToken;
    loopRunning = true;
    setProgress({ running: true });
    while (queue.length) {
        if (token !== loopToken || !isSessionActive()) {
            // 登出 / 切换账号 / 换了聚焦账号：清空队列，防止旧账号数据继续拉取/写入。
            queue.length = 0;
            queuedIds.clear();
            break;
        }
        const userId = queue.shift();
        if (!userId) {
            continue;
        }
        queuedIds.delete(userId);
        try {
            // 抓取身份：聚焦非活跃账号时以该账号身份请求（`actingUserId`），
            // 否则缺省走主会话 —— 与 resolveTargetOwnerUserId() 的归属严格同账号。
            const actingUserId = resolveActingUserId();
            const { rows } = await userProfileRepository.getAllMutualFriends({
                userId,
                ...(actingUserId ? { actingUserId } : {})
            });
            if (token !== loopToken) {
                // 已被 reset 接手：状态由 resetFriendNetworkAnalysis 复位。
                return;
            }
            if (!isSessionActive()) {
                // 抓取期间换了归属账号（切聚焦 / 登出）：这一条既不进内存也不落库，
                // 直接收尾，防止 A 账号的结果挂到 B 账号的名下。
                queue.length = 0;
                queuedIds.clear();
                break;
            }
            const friendIds = new Set<string>();
            for (const row of rows) {
                const id = typeof row?.id === 'string' ? row.id.trim() : '';
                if (id) {
                    friendIds.add(id);
                }
            }
            results.set(userId, {
                state: friendIds.size ? 'some' : 'none',
                friendIds
            });
            bumpResults();
            void persistAnalysis(userId, [...friendIds], false, ownerUserId);
        } catch (error) {
            if (token !== loopToken) {
                return;
            }
            if (!isSessionActive()) {
                // 同上：归属账号换了，403/404 这类「最终答案」也不能记到新账号名下。
                queue.length = 0;
                queuedIds.clear();
                break;
            }
            if (isMutualsUnavailable(error)) {
                // 403/404：对方未公开 / 接口不可用 —— 记成 unavailable 而不是 none，
                // 并按 optedOut 短期落库（24 小时保鲜）：缓存期内不再重复反查，
                // 过期后重新排队；云端同处关系照样能把这些人补回查询结果。
                results.set(userId, {
                    state: 'unavailable',
                    friendIds: new Set()
                });
                bumpResults();
                void persistAnalysis(userId, [], true, ownerUserId);
            } else {
                // 瞬态失败：保持未分析状态，后续刷新可重试。
                console.error(
                    '[friend-network] analysis failed:',
                    userId,
                    error
                );
            }
        }
        setProgress({
            done: useFriendNetworkAnalysisStore.getState().done + 1
        });
        await sleep(LOOKUP_DELAY_MS);
    }
    if (token !== loopToken) {
        return;
    }
    loopRunning = false;
    setProgress({ running: false });
}

/** 读取已持久化的反查结果（每个账号只读一次）。 */
export async function ensurePersistedLoaded(): Promise<void> {
    if (!persistedLoadPromise) {
        persistedLoadPromise = friendNetworkRepository
            .getAnalysis()
            .then((rows) => {
                const byUserId = new Map<string, FriendNetworkAnalysisRow>();
                const fresh = new Set<string>();
                for (const row of rows) {
                    byUserId.set(row.userId, row);
                    if (isFresh(row)) {
                        fresh.add(row.userId);
                    }
                }
                persistedRows = byUserId;
                persistedFreshIds = fresh;
            })
            .catch((error: unknown) => {
                // 持久化命令缺失/读取失败：本次会话从零开始分析。
                persistedLoadPromise = null;
                console.error(
                    '[friend-network] failed to load persisted analysis:',
                    error
                );
            });
    }
    await persistedLoadPromise;
}

/**
 * 用已持久化且未过期的结果填充内存（避免重复反查）。
 * 过期的条目保持未分析状态，等待本轮重新反查。
 *
 * `optedOut` 行（403/404，旧版与现在都这么写）按 `unavailable` 读回
 * （不是 `none`），保鲜期只有 24 小时；其它行仍是 14 天。
 */
export function seedPersistedResults(userIds: readonly string[]): void {
    let changed = false;
    for (const userId of userIds) {
        if (results.has(userId)) {
            continue;
        }
        const row = persistedRows.get(userId);
        if (!row || !persistedFreshIds.has(userId)) {
            continue;
        }
        const friendIds = new Set(row.friendIds);
        results.set(userId, {
            state: row.optedOut
                ? 'unavailable'
                : friendIds.size
                  ? 'some'
                  : 'none',
            friendIds: row.optedOut ? new Set() : friendIds
        });
        changed = true;
    }
    if (changed) {
        bumpResults();
    }
}

/**
 * 入队反查并保持后台循环运行到队列清空。
 * @param userIds 池内玩家 id（最近同房的在前）
 * @param options force: 跳过持久化保鲜集，已分析过的也重查
 */
export async function startFriendNetworkAnalysis(
    userIds: readonly string[],
    { force = false }: { force?: boolean } = {}
): Promise<void> {
    const targetOwnerUserId = resolveTargetOwnerUserId();
    if (!targetOwnerUserId) {
        return;
    }
    if (ownerUserId && ownerUserId !== targetOwnerUserId) {
        resetFriendNetworkAnalysis();
    }
    ownerUserId = targetOwnerUserId;
    await ensurePersistedLoaded();
    if (!isSessionActive()) {
        return;
    }
    for (const userId of userIds) {
        if (!force && persistedFreshIds.has(userId)) {
            continue;
        }
        pushTarget(userId);
    }
    if (queue.length && !loopRunning) {
        void runLoop();
    }
}

/** 强制重新分析：清掉内存结果，再以 force 模式重新入队（绕过持久化保鲜集）。 */
export async function forceRefreshFriendNetworkAnalysis(
    userIds: readonly string[]
): Promise<void> {
    for (const userId of userIds) {
        results.delete(userId);
        persistedFreshIds.delete(userId);
    }
    bumpResults();
    await startFriendNetworkAnalysis(userIds, { force: true });
}

/** 当前内存里的反查结果（只读视图；配合 store.version 订阅）。 */
export function getFriendNetworkAnalysisResults(): ReadonlyMap<
    string,
    FriendNetworkAnalysisEntry
> {
    return results;
}

/** 登出 / 切换账号时清空，防止旧账号数据污染新账号。 */
export function resetFriendNetworkAnalysis(): void {
    loopToken++;
    queue.length = 0;
    queuedIds.clear();
    results.clear();
    persistedRows = new Map();
    persistedFreshIds = new Set();
    persistedLoadPromise = null;
    persistenceUnavailable = false;
    ownerUserId = '';
    loopRunning = false;
    useFriendNetworkAnalysisStore.setState({ ...initialState });
}
