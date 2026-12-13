import {
    getMobileAvatarPlatforms,
    type MobileAvatarRecord,
    type MobileAvatarTag
} from './avatarRecord';

/**
 * 我的模型（移动端）的纯逻辑：筛选 / 排序 / 标签集合。
 *
 * 逐条照桌面 `features/my-avatars/myAvatarsFilters.ts` 与网格排序下拉：
 * - 搜索：模型名 / 描述 / 本地标签的子串匹配，大小写不敏感；
 * - 可见性筛选：`releaseStatus` 与选项严格相等（`all` 不筛）；
 * - 平台筛选：`unityPackages` 里有对应平台（PC / Android / iOS）；
 * - 标签筛选：多选，命中任意一个即保留（桌面 `[...selected].some(...)`）；
 * - 排序：桌面网格排序下拉的四档（名称升序 / 时长降序 / 更新降序 / 创建降序），
 *   默认「最近更新」降序（桌面 `MY_AVATARS_DEFAULT_SORTING`）。
 *
 * 桌面表格视图的列排序（标签 / 可见性 / 版本 / 各平台性能）在手机端没有对应呈现，
 * 不移植（见报告）。
 */

export type MobileMyAvatarsReleaseStatusFilter = 'all' | 'public' | 'private';
export type MobileMyAvatarsPlatformFilter = 'all' | 'pc' | 'android' | 'ios';
export type MobileMyAvatarsSortId =
    | 'name'
    | 'timeSpent'
    | 'updated_at'
    | 'created_at';

export const MOBILE_MY_AVATARS_RELEASE_STATUS_OPTIONS = [
    'all',
    'public',
    'private'
] as const satisfies readonly MobileMyAvatarsReleaseStatusFilter[];

export const MOBILE_MY_AVATARS_PLATFORM_OPTIONS = [
    'all',
    'pc',
    'android',
    'ios'
] as const satisfies readonly MobileMyAvatarsPlatformFilter[];

/** 排序档位（方向与桌面网格排序下拉逐条一致）。 */
export const MOBILE_MY_AVATARS_SORT_OPTIONS = [
    { id: 'name', desc: false },
    { id: 'timeSpent', desc: true },
    { id: 'updated_at', desc: true },
    { id: 'created_at', desc: true }
] as const satisfies readonly {
    id: MobileMyAvatarsSortId;
    desc: boolean;
}[];

/** 默认排序：最近更新降序。 */
export const MOBILE_MY_AVATARS_DEFAULT_SORT_ID: MobileMyAvatarsSortId =
    'updated_at';

export function isMobileMyAvatarsReleaseStatusFilter(
    value: unknown
): value is MobileMyAvatarsReleaseStatusFilter {
    return value === 'all' || value === 'public' || value === 'private';
}

export function isMobileMyAvatarsPlatformFilter(
    value: unknown
): value is MobileMyAvatarsPlatformFilter {
    return (
        value === 'all' ||
        value === 'pc' ||
        value === 'android' ||
        value === 'ios'
    );
}

/** 校验排序值（界面回传防呆）。 */
export function normalizeMobileMyAvatarsSort(
    value: unknown
): MobileMyAvatarsSortId {
    return MOBILE_MY_AVATARS_SORT_OPTIONS.some((option) => option.id === value)
        ? (value as MobileMyAvatarsSortId)
        : MOBILE_MY_AVATARS_DEFAULT_SORT_ID;
}

/** 标签筛选开关（返回新集合，不改入参）。 */
export function toggleMobileMyAvatarsTagFilter(
    currentTags: Iterable<string> | null | undefined,
    tag: string
): Set<string> {
    const next = new Set(currentTags);
    if (next.has(tag)) {
        next.delete(tag);
    } else {
        next.add(tag);
    }
    return next;
}

/** 全部本地标签（去重 + 按名称排序），用于筛选面板。 */
export function collectMobileMyAvatarTags(
    rows: readonly MobileAvatarRecord[]
): string[] {
    const tagSet = new Set<string>();
    for (const row of rows) {
        for (const entry of row?.tags || []) {
            if (entry?.tag) {
                tagSet.add(entry.tag);
            }
        }
    }
    return Array.from(tagSet).sort((left, right) => left.localeCompare(right));
}

export function matchesMobileMyAvatarsPlatformFilter(
    row: MobileAvatarRecord,
    platformFilter: MobileMyAvatarsPlatformFilter
): boolean {
    if (platformFilter === 'all') {
        return true;
    }
    const platforms = getMobileAvatarPlatforms(row);
    return (
        Boolean(platforms?.isPC && platformFilter === 'pc') ||
        Boolean(platforms?.isQuest && platformFilter === 'android') ||
        Boolean(platforms?.isIos && platformFilter === 'ios')
    );
}

export type FilterMobileMyAvatarsInput = {
    rows: readonly MobileAvatarRecord[] | null | undefined;
    searchQuery?: string;
    platformFilter: MobileMyAvatarsPlatformFilter;
    releaseStatusFilter: MobileMyAvatarsReleaseStatusFilter;
    tagFilters?: Set<string>;
};

export function filterMobileMyAvatars({
    rows,
    searchQuery,
    platformFilter,
    releaseStatusFilter,
    tagFilters
}: FilterMobileMyAvatarsInput): MobileAvatarRecord[] {
    const searchValue = (searchQuery || '').trim().toLowerCase();
    const selectedTags =
        tagFilters instanceof Set ? tagFilters : new Set<string>();
    const avatarRows: readonly MobileAvatarRecord[] = Array.isArray(rows)
        ? rows
        : [];

    return avatarRows.filter((row) => {
        if (
            releaseStatusFilter !== 'all' &&
            row?.releaseStatus !== releaseStatusFilter
        ) {
            return false;
        }

        if (!matchesMobileMyAvatarsPlatformFilter(row, platformFilter)) {
            return false;
        }

        if (selectedTags.size > 0) {
            const rowTags = new Set(
                (row?.tags || []).map((entry: MobileAvatarTag) => entry.tag)
            );
            if (![...selectedTags].some((tag) => rowTags.has(tag))) {
                return false;
            }
        }

        if (!searchValue) {
            return true;
        }

        return (
            (row.name || '').toLowerCase().includes(searchValue) ||
            (row.description || '').toLowerCase().includes(searchValue) ||
            (row.tags || []).some((entry) =>
                (entry.tag || '').toLowerCase().includes(searchValue)
            )
        );
    });
}

/** 生效的筛选数（桌面工具条的筛选计数）。 */
export function countActiveMobileMyAvatarsFilters({
    releaseStatusFilter,
    platformFilter,
    tagFilters
}: {
    releaseStatusFilter: MobileMyAvatarsReleaseStatusFilter;
    platformFilter: MobileMyAvatarsPlatformFilter;
    tagFilters: Set<string>;
}): number {
    return (
        (releaseStatusFilter !== 'all' ? 1 : 0) +
        (platformFilter !== 'all' ? 1 : 0) +
        tagFilters.size
    );
}

function sortValue(
    row: MobileAvatarRecord,
    sortId: MobileMyAvatarsSortId
): string | number {
    switch (sortId) {
        case 'name':
            return row.name || '';
        case 'timeSpent':
            return Number(row.timeSpent) || 0;
        case 'created_at':
            return row.createdAt || '';
        case 'updated_at':
        default:
            return row.updatedAt || '';
    }
}

/** 默认排序档位（找不到时的兜底，方向与 `updated_at` 一致）。 */
const DEFAULT_SORT_OPTION = {
    id: MOBILE_MY_AVATARS_DEFAULT_SORT_ID,
    desc: true
} as const;

/** 按桌面网格排序下拉的口径重排（不改入参）。 */
export function sortMobileMyAvatars(
    rows: readonly MobileAvatarRecord[],
    sortId: MobileMyAvatarsSortId
): MobileAvatarRecord[] {
    const option =
        MOBILE_MY_AVATARS_SORT_OPTIONS.find((entry) => entry.id === sortId) ??
        DEFAULT_SORT_OPTION;
    const sorted = [...rows];
    sorted.sort((left, right) => {
        const leftValue = sortValue(left, option.id);
        const rightValue = sortValue(right, option.id);
        const result =
            typeof leftValue === 'number' && typeof rightValue === 'number'
                ? leftValue - rightValue
                : String(leftValue).localeCompare(String(rightValue));
        return option.desc ? -result : result;
    });
    return sorted;
}
