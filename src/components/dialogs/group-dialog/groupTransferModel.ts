import { isRecord } from '@/shared/utils/record';

/**
 * 群组转让（纯逻辑）。
 *
 * 机制照旧版 GroupTransferDialog：
 * 1. 成员搜索（≥3 字符，n=100 / offset=0），结果里剔除群主自己；
 * 2. 选中成员 → 调可行性检查，拿 `requirements`；
 * 3. 逐条展示 requirements，任一条不满足 → 不允许选中（提交按钮保持禁用）；
 * 4. 二次确认（不可逆写操作）→ 发起转让。
 *
 * 这里只放可单测的纯函数，命令调用在 groupTransferService。
 */

export const GROUP_TRANSFER_MIN_SEARCH_LENGTH = 3;
export const GROUP_TRANSFER_SEARCH_PAGE_SIZE = 100;
export const GROUP_TRANSFER_SEARCH_DEBOUNCE_MS = 200;

/** 后端 `requirements` 的键（顺序即展示顺序）。 */
export const GROUP_TRANSFER_REQUIREMENT_KEYS = [
    'groupNotMonetized',
    'hasVRCPlus',
    'hasVerifiedEmail',
    'targetCanOwnMoreGroups',
    'targetIsGroupMember'
] as const;

export type GroupTransferRequirementKey =
    (typeof GROUP_TRANSFER_REQUIREMENT_KEYS)[number];

const REQUIREMENT_LABEL_KEYS: Record<GroupTransferRequirementKey, string> = {
    groupNotMonetized: 'dialog.group.transfer.requirements.group_not_monetized',
    hasVRCPlus: 'dialog.group.transfer.requirements.has_vrc_plus',
    hasVerifiedEmail: 'dialog.group.transfer.requirements.has_verified_email',
    targetCanOwnMoreGroups:
        'dialog.group.transfer.requirements.can_own_more_groups',
    targetIsGroupMember: 'dialog.group.transfer.requirements.is_group_member'
};

const REQUIREMENT_REASON_KEYS: Record<GroupTransferRequirementKey, string> = {
    groupNotMonetized:
        'dialog.group.transfer.requirements.group_not_monetized_reason',
    hasVRCPlus: 'dialog.group.transfer.requirements.has_vrc_plus_reason',
    hasVerifiedEmail:
        'dialog.group.transfer.requirements.has_verified_email_reason',
    targetCanOwnMoreGroups:
        'dialog.group.transfer.requirements.can_own_more_groups_reason',
    targetIsGroupMember:
        'dialog.group.transfer.requirements.is_group_member_reason'
};

/** 后端新增的未知 requirement 键的兜底文案键。 */
export const GROUP_TRANSFER_UNKNOWN_REQUIREMENT_LABEL_KEY =
    'dialog.group.transfer.requirements.unknown';

export type GroupTransferRequirementRow = {
    /** 后端原始键。 */
    key: string;
    met: boolean;
    labelKey: string;
    /** 不满足时给用户看的原因（未知键为空串）。 */
    reasonKey: string;
    known: boolean;
};

function requirementRow(
    key: string,
    value: unknown
): GroupTransferRequirementRow {
    const known = (
        GROUP_TRANSFER_REQUIREMENT_KEYS as readonly string[]
    ).includes(key);
    return {
        key,
        met: Boolean(value),
        labelKey: known
            ? REQUIREMENT_LABEL_KEYS[key as GroupTransferRequirementKey]
            : GROUP_TRANSFER_UNKNOWN_REQUIREMENT_LABEL_KEY,
        reasonKey: known
            ? REQUIREMENT_REASON_KEYS[key as GroupTransferRequirementKey]
            : '',
        known
    };
}

/**
 * 解析可行性检查返回的原始 JSON。
 *
 * 正常形态是 `{ requirements: { ... } }`；后端若直接给 requirements 本体也能吃。
 * 已知键按固定顺序排前面，后端新增的未知键按原顺序追加（不吞）。
 */
export function parseGroupTransferRequirements(
    json: unknown
): GroupTransferRequirementRow[] {
    const record = isRecord(json) ? json : {};
    const source = isRecord(record.requirements) ? record.requirements : record;

    const rows: GroupTransferRequirementRow[] = [];
    const seen = new Set<string>();
    for (const key of GROUP_TRANSFER_REQUIREMENT_KEYS) {
        if (!(key in source)) {
            continue;
        }
        rows.push(requirementRow(key, source[key]));
        seen.add(key);
    }
    for (const [key, value] of Object.entries(source)) {
        if (seen.has(key)) {
            continue;
        }
        rows.push(requirementRow(key, value));
    }
    return rows;
}

/** 全部满足才允许转让（空列表 = 后端没给要求，按旧版放行）。 */
export function groupTransferRequirementsMet(
    rows: readonly GroupTransferRequirementRow[]
): boolean {
    return rows.every((row) => row.met);
}

export function failedGroupTransferRequirements(
    rows: readonly GroupTransferRequirementRow[]
): GroupTransferRequirementRow[] {
    return rows.filter((row) => !row.met);
}

function firstText(...values: unknown[]): string {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) {
            return value.trim();
        }
    }
    return '';
}

/** 候选成员的用户 id（成员行 → userId，退化到 user.id）。 */
export function transferCandidateUserId(row: unknown): string {
    if (!isRecord(row)) {
        return '';
    }
    const user = isRecord(row.user) ? row.user : {};
    return firstText(row.userId, user.id, row.id);
}

/** 候选成员展示名（displayName 优先，退化到 userId）。 */
export function transferCandidateDisplayName(row: unknown): string {
    if (!isRecord(row)) {
        return '';
    }
    const user = isRecord(row.user) ? row.user : {};
    return (
        firstText(user.displayName, row.displayName, row.name) ||
        transferCandidateUserId(row)
    );
}

/** 搜索结果剔除群主自己（不能把群组转给自己）。 */
export function filterTransferCandidates<T>(
    rows: readonly T[],
    ownerId: string
): T[] {
    const normalizedOwnerId = ownerId.trim();
    if (!normalizedOwnerId) {
        return [...rows];
    }
    return rows.filter(
        (row) => transferCandidateUserId(row) !== normalizedOwnerId
    );
}
