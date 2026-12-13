import { moderationTypes } from '@/shared/constants/moderation';

import type {
    LocalModerationOutput,
    RemoteModerationRow
} from '../../bindings';
import {
    normalizeScopeUserId,
    type MobileAccountScopeMode
} from '../accounts/mobileAccountScopeModel';

/**
 * 拉黑与举报页的纯逻辑（无 React、无 IPC，方便单测）。
 *
 * 口径与桌面 `features/moderation` 同源，手机端只换排版：
 * - 行 = 远端 `playerModerations` 行（八种类型全保留）；
 * - 远端刷新失败才回落到本地分表快照（`app__local_moderation_list`），按生效标志
 *   展开成 block / mute 两类；
 * - 筛选 = 类型多选 + 来源 / 目标昵称关键词；排序 = 时间倒序。
 */

/** 桌面 `shared/constants/moderation` 的八种类型（顺序照桌面，不自创）。 */
export const MOBILE_MODERATION_TYPES: readonly string[] = moderationTypes;

/** 可以「解除」的类型（后端 `ModerationMutationType` 的四种，其余只是历史记录）。 */
const LIFTABLE_TYPES = new Set(['block', 'mute', 'interactOff', 'muteChat']);

export type MobileModerationScopeReason = 'aggregate' | 'no-account';

/**
 * 拉黑与举报页的「视角账号」。
 *
 * - 聚焦态 → 聚焦账号（远端快照以它的身份拉、解除以它的身份执行）；
 * - 单账号 → 会话账号；
 * - 聚合态整页被外壳锁住（名单是单账号数据），这里仍然拒绝：没有确定账号就
 *   一个命令都不发，绝不悄悄回退到当前会话账号。
 */
export type MobileModerationScope = {
    mode: MobileAccountScopeMode;
    /** 刷新 / 兜底本地列表 / 行操作的 owner 账号；不可用时为空串。 */
    viewUserId: string;
    /**
     * 动作身份：聚焦非活跃账号时为该账号 id，否则 `null`（主会话，
     * `appModerationSyncRefresh` 的末位参数 / `appModerationSyncUpdate` 缺省字段）。
     */
    actingUserId: string | null;
    /**
     * 本地列表的范围参数（照桌面 `ownerDataScope`）：单账号 `null`；
     * 聚焦 `[viewUserId]`（聚焦的就是活跃账号时也照传，否则会退回合流）。
     */
    ownerUserIds: string[] | null;
    /** 不可用的原因；`null` = 可用。 */
    reason: MobileModerationScopeReason | null;
};

export function resolveMobileModerationScope({
    mode,
    focusedUserId,
    activeUserId
}: {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
}): MobileModerationScope {
    const active = normalizeScopeUserId(activeUserId);
    if (mode === 'aggregate') {
        return {
            mode,
            viewUserId: '',
            actingUserId: null,
            ownerUserIds: null,
            reason: 'aggregate'
        };
    }
    const focused = normalizeScopeUserId(focusedUserId);
    const viewUserId = mode === 'focused' ? focused || active : active;
    if (!viewUserId) {
        return {
            mode,
            viewUserId: '',
            actingUserId: null,
            ownerUserIds: null,
            reason: 'no-account'
        };
    }
    return {
        mode,
        viewUserId,
        actingUserId:
            mode === 'focused' && viewUserId !== active ? viewUserId : null,
        ownerUserIds: mode === 'focused' ? [viewUserId] : null,
        reason: null
    };
}

/** 行 key（与桌面 `getModerationRowKey` 同口径）。 */
export function getMobileModerationRowKey(row: RemoteModerationRow): string {
    if (row.id) {
        return `${row.id}:${row.type}`;
    }
    return [row.type, row.sourceUserId, row.targetUserId, row.created].join(
        ':'
    );
}

/** 这一行的目标昵称（缺昵称时回落到 userId，再缺就是空串）。 */
export function moderationTargetLabel(row: RemoteModerationRow): string {
    return row.targetDisplayName?.trim() || row.targetUserId?.trim() || '';
}

/** 这一行的来源昵称（缺昵称时回落到 userId，再缺就是空串）。 */
export function moderationSourceLabel(row: RemoteModerationRow): string {
    return row.sourceDisplayName?.trim() || row.sourceUserId?.trim() || '';
}

function normalizeText(value: string | null | undefined): string {
    return value?.trim() ?? '';
}

/**
 * 本地条目 → 行（**仅远端刷新失败时的兜底**，与桌面 `buildModerationRows` 同口径）。
 *
 * 本地分表只存「当前是否屏蔽 / 静音」，所以兜底行按生效标志展开成 block / mute 两类。
 */
export function buildLocalModerationRows(
    entries: readonly LocalModerationOutput[],
    owner: { userId: string; displayName: string }
): RemoteModerationRow[] {
    const rows: RemoteModerationRow[] = [];
    for (const entry of entries) {
        const targetUserId = normalizeText(entry?.userId);
        if (!targetUserId) {
            continue;
        }
        const types: string[] = [];
        if (entry.block) {
            types.push('block');
        }
        if (entry.mute) {
            types.push('mute');
        }
        for (const type of types) {
            rows.push({
                id: `${owner.userId || 'local'}:${targetUserId}`,
                type,
                sourceUserId: owner.userId,
                sourceDisplayName: owner.displayName,
                targetUserId,
                targetDisplayName:
                    normalizeText(entry.displayName) || targetUserId,
                created: normalizeText(entry.updatedAt)
            });
        }
    }
    return rows;
}

/** 时间倒序（桌面默认排序 `created desc`：时间都有效比时间，否则比 id）。 */
export function sortModerationRowsDesc(
    rows: readonly RemoteModerationRow[]
): RemoteModerationRow[] {
    return [...rows].sort((left, right) => {
        const leftTs = Date.parse(left.created);
        const rightTs = Date.parse(right.created);
        if (
            Number.isFinite(leftTs) &&
            Number.isFinite(rightTs) &&
            leftTs !== rightTs
        ) {
            return rightTs - leftTs;
        }
        return right.id.localeCompare(left.id);
    });
}

/** 关键词匹配来源 / 目标昵称（与桌面 `matchesModerationSearch` 同口径）。 */
export function matchesModerationSearch(
    row: RemoteModerationRow,
    searchQuery: string
): boolean {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
        return true;
    }
    return (
        moderationSourceLabel(row).toLowerCase().includes(query) ||
        moderationTargetLabel(row).toLowerCase().includes(query)
    );
}

/** 类型多选 + 关键词（类型为空 = 全部）。 */
export function filterModerationRows(
    rows: readonly RemoteModerationRow[],
    {
        selectedTypes,
        searchQuery
    }: { selectedTypes: readonly string[]; searchQuery: string }
): RemoteModerationRow[] {
    const activeTypes = selectedTypes.length ? new Set(selectedTypes) : null;
    return rows.filter((row) => {
        if (activeTypes && !activeTypes.has(row.type)) {
            return false;
        }
        return matchesModerationSearch(row, searchQuery);
    });
}

/** 只保留认识的类型（与桌面 `normalizeModerationSelectedTypes` 同口径）。 */
export function normalizeModerationSelectedTypes(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter(
        (entry): entry is string =>
            typeof entry === 'string' && MOBILE_MODERATION_TYPES.includes(entry)
    );
}

/** 类型 → 文案键（未知类型走 `unknown`，不显示后端原值）。 */
export function moderationTypeLabelKey(type: string): string {
    return MOBILE_MODERATION_TYPES.includes(type)
        ? `moderation.type.${type}`
        : 'moderation.type.unknown';
}

/** 这一行能不能「解除」（后端只认 block / mute / interactOff / muteChat）。 */
export function isLiftableModerationType(type: string): boolean {
    return LIFTABLE_TYPES.has(type);
}

/** 行操作按钮的文案键。 */
export function moderationActionLabelKey(type: string): string {
    switch (type) {
        case 'block':
            return 'moderation.action_unblock';
        case 'mute':
            return 'moderation.action_unmute';
        case 'muteChat':
            return 'moderation.action_unmute_chat';
        case 'interactOff':
            return 'moderation.action_interact_on';
        default:
            return 'moderation.action_remove';
    }
}

/**
 * 这一行能不能以视角账号的身份操作。
 *
 * 用户铁律：行自带账号身份的动作按行执行，owner 缺失或不属于视角账号就拒绝
 * （桌面 `useModerationRowActions` 的同一道闸）。
 */
export function canRemoveModerationRow(
    row: RemoteModerationRow,
    scope: MobileModerationScope
): boolean {
    if (scope.reason || !scope.viewUserId) {
        return false;
    }
    const ownerUserId = normalizeText(row.sourceUserId);
    return Boolean(ownerUserId) && ownerUserId === scope.viewUserId;
}
