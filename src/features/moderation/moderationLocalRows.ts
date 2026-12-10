import type { ModerationRow } from './moderationPageTypes';

/** 本地屏蔽 / 静音分表的一行（`appLocalModerationList` 的输出）。 */
export type LocalModerationEntry = {
    userId: string;
    updatedAt: string;
    displayName: string;
    block: boolean;
    mute: boolean;
};

export type ModerationRowOwner = {
    sourceUserId: string;
    sourceDisplayName: string;
};

/**
 * 本地条目 → 表格行（**仅远端刷新失败时的兜底**）。
 *
 * 列表主数据源是远端 `playerModerations`（八种类型全保留）；本地分表只存
 * 「当前是否屏蔽 / 静音」，所以兜底行按生效标志展开成 block / mute 两类。
 */
export function buildModerationRows(
    entries: readonly LocalModerationEntry[],
    owner: ModerationRowOwner
): ModerationRow[] {
    const rows: ModerationRow[] = [];
    for (const entry of entries) {
        const targetUserId = entry.userId?.trim() ?? '';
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
                id: `${owner.sourceUserId || 'local'}:${targetUserId}`,
                type,
                sourceUserId: owner.sourceUserId,
                sourceDisplayName: owner.sourceDisplayName,
                targetUserId,
                targetDisplayName: entry.displayName?.trim() || targetUserId,
                created: entry.updatedAt ?? ''
            });
        }
    }
    return rows;
}
