import type { WatchedUser } from '../../bindings';
import {
    isFocusedActiveAccount,
    normalizeScopeUserId,
    resolveMobileRowActionIdentity,
    type MobileAccountScopeMode
} from '../accounts/mobileAccountScopeModel';

/**
 * 关注玩家页的纯逻辑：行归一化 / 跨账号合并 / 排序 / 搜索 / 输入解析 / 动作身份。
 *
 * 口径与桌面同源：
 * - 排序照桌面 `WatchedUsersPage`：最新关注的在最上，解析失败的时间按最早处理；
 * - 跨账号合并照后端 `watched_users_list_for_owners`：同一玩家只出一行，保留最早
 *   加入的那条（相同时间保留靠前账号的展示名）；
 * - 输入解析照桌面 `dlcxResolve.extractUsrId`：`usr_` ID / 含 ID 的资料链接 / 分享文本；
 * - 动作身份走共享的 `resolveMobileRowActionIdentity`（行自带账号身份的动作按行执行，
 *   owner 缺失即拒绝，绝不悄悄回退到当前会话账号）。
 *
 * 与桌面唯一的有意差异：聚合态**逐账号取数后在前端合并**（桌面一次合并查询），
 * 因为后端合并结果不带 owner，而手机端每行要挂账号纹章、行上动作要按行执行。
 */

export type MobileWatchedRow = {
    userId: string;
    /** 关注时记录的展示名快照（行组件优先用实时档案里的名字）。 */
    displayName: string;
    /** 加入关注的 ISO-8601 时间戳（云端 / 未知时为空串）。 */
    addedAt: string;
    /**
     * 归属账号（按账号显示顺序）。
     * 只有聚合态的行带 owner；单账号 / 聚焦态为空数组（只看一个账号，标识没有意义）。
     */
    ownerUserIds: readonly string[];
};

export type WatchedUserFacts = Omit<MobileWatchedRow, 'ownerUserIds'>;

/** 关注动作被拒绝的原因（界面据此选本地化文案）。 */
export type MobileWatchedActionFailureReason =
    | 'host-unavailable'
    | 'invalid-id'
    | 'missing-owner'
    | 'ambiguous-owner'
    | 'failed';

/** 控制器动作的统一结果（成功带数据，失败带原因 + 可展开的原始详情）。 */
export type MobileWatchedActionResult<T = void> =
    | { ok: true; data: T }
    | {
          ok: false;
          reason: MobileWatchedActionFailureReason;
          /** 原始错误串（界面折叠展示，不直接出现在主文案里）。 */
          detail: string;
      };

export type MobileWatchedAddResult = {
    userId: string;
    displayName: string;
    /** 该用户此前已在关注列表里（本次只刷新了展示名）。 */
    refreshed: boolean;
};

/** 失败原因 → `mobile` 命名空间的文案键。 */
export function watchedActionFailureKey(
    reason: MobileWatchedActionFailureReason
): string {
    switch (reason) {
        case 'host-unavailable':
            return 'watched.action_failed.host_unavailable';
        case 'invalid-id':
            return 'watched.add.invalid';
        case 'missing-owner':
            return 'watched.action_failed.owner_missing';
        case 'ambiguous-owner':
            return 'watched.action_failed.owner_ambiguous';
        default:
            return 'watched.action_failed.generic';
    }
}

/** 后端行 → 归一化事实；userId 缺失的行直接丢弃（不合成假行）。 */
export function normalizeWatchedUser(value: unknown): WatchedUserFacts | null {
    if (!value || typeof value !== 'object') {
        return null;
    }
    const raw = value as Partial<WatchedUser> | null;
    const userId = normalizeScopeUserId(raw?.userId);
    if (!userId) {
        return null;
    }
    return {
        userId,
        displayName:
            typeof raw?.displayName === 'string' ? raw.displayName.trim() : '',
        addedAt: typeof raw?.addedAt === 'string' ? raw.addedAt.trim() : ''
    };
}

/** 单次查询结果 → 行（同一 userId 只留第一条）。 */
export function toWatchedRows(
    rows: readonly WatchedUser[] | null | undefined,
    ownerUserIds: readonly string[] = []
): MobileWatchedRow[] {
    const owners = ownerUserIds
        .map((ownerUserId) => normalizeScopeUserId(ownerUserId))
        .filter(Boolean);
    const next: MobileWatchedRow[] = [];
    const seen = new Set<string>();
    for (const raw of rows ?? []) {
        const facts = normalizeWatchedUser(raw);
        if (!facts || seen.has(facts.userId)) {
            continue;
        }
        seen.add(facts.userId);
        next.push({ ...facts, ownerUserIds: owners });
    }
    return next;
}

export type WatchedOwnerSlice = {
    ownerUserId: string;
    rows: readonly WatchedUser[] | null | undefined;
};

/**
 * 逐账号结果 → 合并行（聚合态）。
 *
 * 与后端 `watched_users_list_for_owners` 同口径：同一玩家被多个账号关注时只出一行，
 * `addedAt` 取最早（相同时间保留靠前账号的展示名）；这里额外把**所有**归属账号
 * 记在行上（后端合并结果不带 owner）。
 */
export function mergeWatchedOwnerSlices(
    slices: readonly WatchedOwnerSlice[]
): MobileWatchedRow[] {
    const byUserId = new Map<
        string,
        { facts: WatchedUserFacts; owners: string[] }
    >();
    for (const slice of slices) {
        const ownerUserId = normalizeScopeUserId(slice.ownerUserId);
        if (!ownerUserId) {
            continue;
        }
        for (const raw of slice.rows ?? []) {
            const facts = normalizeWatchedUser(raw);
            if (!facts) {
                continue;
            }
            const existing = byUserId.get(facts.userId);
            if (!existing) {
                byUserId.set(facts.userId, { facts, owners: [ownerUserId] });
                continue;
            }
            if (!existing.owners.includes(ownerUserId)) {
                existing.owners.push(ownerUserId);
            }
            if (facts.addedAt < existing.facts.addedAt) {
                existing.facts = facts;
            }
        }
    }
    return [...byUserId.values()].map(({ facts, owners }) => ({
        ...facts,
        ownerUserIds: owners
    }));
}

/** ISO 时间戳 → 毫秒；解析失败按最早（0）处理，避免顺序抖动。 */
export function addedAtTimestamp(value: string): number {
    const timestamp = Date.parse(value);
    return Number.isNaN(timestamp) ? 0 : timestamp;
}

/** 最新关注的在最上；时间相同按 userId 稳定排序。 */
export function sortWatchedRows(
    rows: readonly MobileWatchedRow[]
): MobileWatchedRow[] {
    return [...rows].sort((left, right) => {
        const diff =
            addedAtTimestamp(right.addedAt) - addedAtTimestamp(left.addedAt);
        return diff !== 0 ? diff : left.userId.localeCompare(right.userId);
    });
}

/** 搜索：显示名（可传实时档案解析函数）或 userId 任一命中即可（桌面同口径）。 */
export function filterWatchedRows(
    rows: readonly MobileWatchedRow[],
    query: string,
    resolveDisplayName: (row: MobileWatchedRow) => string = (row) =>
        row.displayName
): MobileWatchedRow[] {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
        return [...rows];
    }
    return rows.filter(
        (row) =>
            resolveDisplayName(row).toLowerCase().includes(normalized) ||
            row.userId.toLowerCase().includes(normalized)
    );
}

// 旧版 VRCX / VRCX_DLC 的 `dlcxMerge.extractUsrId`：从任意文本里提取 usr_id。
const USR_ID_PATTERN = /usr_[0-9a-f-]{36}/i;
// v-next 的 ID 归一形态：整串就是 ID 时即使长度不足 36 也按 ID 处理。
const BARE_USR_ID_PATTERN = /^usr_[a-z0-9-]+$/i;

/** 从任意文本（usr_ ID / 资料链接 / 分享文本）提取 userId；未命中返回空串。 */
export function extractWatchedUserId(text: unknown): string {
    const value = String(text ?? '').trim();
    if (!value) {
        return '';
    }
    const match = value.match(USR_ID_PATTERN);
    if (match) {
        return match[0];
    }
    return BARE_USR_ID_PATTERN.test(value) ? value : '';
}

export type WatchedScopeFacts = {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null;
    activeUserId: string;
};

/**
 * 范围里只有当前会话账号时（单账号 / 聚焦活跃账号 / 聚合只剩一个账号），
 * 写操作的目标账号是确定的 —— 按单账号路径执行，不猜、不回退。
 */
export function watchedActionMode(scope: {
    mode: MobileAccountScopeMode;
    ownerUserIds: readonly string[] | null;
}): MobileAccountScopeMode {
    return scope.ownerUserIds ? scope.mode : 'single';
}

export type WatchedOwnerFailureReason = 'missing-owner' | 'ambiguous-owner';

export type WatchedOwnerResolution =
    | { ok: true; ownerUserId: string | null }
    | { ok: false; reason: WatchedOwnerFailureReason };

/**
 * 行上动作（取消关注）该写到哪个账号的关注名单。
 *
 * - 单账号 / 聚焦：`ownerUserId` 为 `null`（当前会话）或聚焦账号；
 * - 聚合：只认行上的 owner —— 没有 owner 拒绝；被多个账号同时关注时**也拒绝**
 *   （这一行到底从哪个账号的名单里拿掉没有答案，不猜）。
 */
export function resolveWatchedRowOwner({
    mode,
    focusedUserId,
    activeUserId,
    rowOwnerUserIds
}: WatchedScopeFacts & {
    rowOwnerUserIds: readonly string[] | null | undefined;
}): WatchedOwnerResolution {
    const owners = (rowOwnerUserIds ?? [])
        .map((ownerUserId) => normalizeScopeUserId(ownerUserId))
        .filter(Boolean);
    if (mode === 'aggregate') {
        if (!owners.length) {
            return { ok: false, reason: 'missing-owner' };
        }
        if (owners.length > 1) {
            return { ok: false, reason: 'ambiguous-owner' };
        }
    }
    const identity = resolveMobileRowActionIdentity({
        mode,
        focusedUserId,
        activeUserId,
        rowOwnerUserId: owners[0] ?? null
    });
    if (!identity.ok) {
        return { ok: false, reason: 'missing-owner' };
    }
    return { ok: true, ownerUserId: identity.actingUserId ?? null };
}

/**
 * 添加 / 切换该写到哪个账号的关注名单。
 *
 * 这两个动作没有「行」可借身份：聚合态没有确定账号，一律拒绝
 * （桌面同一口径：聚合态账号绑定动作被 `blockAccountBoundAction` 拦下）。
 */
export function resolveWatchedAddOwner(
    scope: WatchedScopeFacts
): WatchedOwnerResolution {
    if (scope.mode === 'aggregate') {
        return { ok: false, reason: 'missing-owner' };
    }
    const identity = resolveMobileRowActionIdentity({
        mode: scope.mode,
        focusedUserId: scope.focusedUserId,
        activeUserId: scope.activeUserId,
        rowOwnerUserId: null
    });
    if (!identity.ok) {
        return { ok: false, reason: 'missing-owner' };
    }
    return { ok: true, ownerUserId: identity.actingUserId ?? null };
}

/**
 * 行的实时档案该用哪个账号的身份去取（行 owner / 聚焦账号；活跃账号 = null）。
 *
 * 档案本身是公开资料，取谁的身份都拿到同一份；用行所属账号的身份取是为了不把别的
 * 账号视角的档案写进主会话的缓存（与资料页 `useProfileRemoteDetail` 同一口径）。
 * 聚合态一行被多个账号关注时取显示顺序里的第一个（确定性，不猜业务语义）。
 */
export function resolveWatchedRowActingUserId({
    mode,
    focusedUserId,
    activeUserId,
    rowOwnerUserIds
}: WatchedScopeFacts & {
    rowOwnerUserIds: readonly string[] | null | undefined;
}): string | null {
    const active = normalizeScopeUserId(activeUserId);
    if (mode === 'aggregate') {
        const owner = (rowOwnerUserIds ?? [])
            .map((ownerUserId) => normalizeScopeUserId(ownerUserId))
            .find(Boolean);
        return owner && owner !== active ? owner : null;
    }
    if (mode === 'focused') {
        const focused = normalizeScopeUserId(focusedUserId);
        return focused && focused !== active ? focused : null;
    }
    return null;
}

/**
 * 共同好友快照能否读取。
 *
 * `app__watched_user_mutual_friends_get` 的 owner 由后端从**活跃会话**推导，
 * 没有 owner / acting 参数：聚合态与「聚焦其他账号」时读到的不是这一行所属账号的
 * 视角，所以这两种情况下入口禁用（不做假数据，也不悄悄用会话账号顶替）。
 */
export function canReadWatchedMutualSnapshot(
    scope: WatchedScopeFacts
): boolean {
    if (scope.mode === 'aggregate') {
        return false;
    }
    if (scope.mode === 'focused') {
        return isFocusedActiveAccount({
            focusedUserId: scope.focusedUserId,
            activeUserId: scope.activeUserId
        });
    }
    return true;
}

export type MobileWatchedMutualSnapshot = {
    userId: string;
    /** 目标是关注玩家时：后台比对得出的共同好友（我的好友 id）。 */
    mutualFriendIds: string[];
    /** 目标是我的好友时：把该好友记为共同好友的关注玩家 id 列表（反向可见）。 */
    watchedMutualUserIds: string[];
    /** 最近一次成功比对的 ISO-8601 时间戳（未比对过为空串）。 */
    lastRefreshedAt: string;
};

function normalizeIdList(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const entry of value) {
        const userId = normalizeScopeUserId(entry);
        if (!userId || seen.has(userId)) {
            continue;
        }
        seen.add(userId);
        ids.push(userId);
    }
    return ids;
}

/** 共同好友快照归一化（后端只给 id，名字由界面按名册 / 档案解析）。 */
export function normalizeWatchedMutualSnapshot(
    userId: string,
    value: unknown
): MobileWatchedMutualSnapshot {
    const raw = (value ?? {}) as Record<string, unknown>;
    return {
        userId: normalizeScopeUserId(userId),
        mutualFriendIds: normalizeIdList(raw.mutualFriendIds),
        watchedMutualUserIds: normalizeIdList(raw.watchedMutualUserIds),
        lastRefreshedAt:
            typeof raw.lastRefreshedAt === 'string'
                ? raw.lastRefreshedAt.trim()
                : ''
    };
}
