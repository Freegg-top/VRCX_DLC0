import type { SortingState } from '@tanstack/react-table';

import {
    getDataTableStorageKey,
    readPersistedTableState,
    writePersistedTableState
} from '@/components/data-table/dataTablePersistence';

export const FEED_TABLE_DEFAULT_PAGE_SIZES = [10, 15, 20, 25, 50, 100];
export const FEED_TABLE_DEFAULT_SORTING: SortingState = [];
const FEED_TABLE_SORT_COLUMN_IDS = ['created_at', 'type', 'displayName'];
export const FEED_RESIZABLE_COLUMN_IDS = [
    'created_at',
    'type',
    'displayName',
    'detail'
];
// 默认列序（也是缺失列的补齐顺序）：时间 → 类型 → 玩家 → 详细信息。
// 只影响「没有持久化列序」的用户与升级后新增的列，已存列序的用户保持原样。
const FEED_DATA_COLUMN_IDS = [
    'created_at',
    'type',
    'displayName',
    'detail',
    'owner'
];

/**
 * 来源列（账号归属）宽度：固定、不可调、不可排序，钉在 expander 之后。
 *
 * 单账号一枚 14px 纹章时 28px 足够，但跨账号归并的行要并排两枚
 * （14 + 2 + 14 = 30px）；单元格按内边距盒裁切，28px 会把外侧两枚纹章的
 * 描边各裁掉 1px，所以取两枚的宽度加余量。
 */
export const FEED_OWNER_COLUMN_ID = 'owner';
export const FEED_OWNER_COLUMN_WIDTH = 34;

/**
 * 来源列可见性三态：
 * - auto：账号数 ≥ 2 时显示（默认）
 * - always / never：用户显式选择，尊重用户
 */
export type FeedOwnerColumnMode = 'auto' | 'always' | 'never';
export const FEED_OWNER_COLUMN_MODES: readonly FeedOwnerColumnMode[] = [
    'auto',
    'always',
    'never'
];

export function sanitizeFeedOwnerColumnMode(
    value: unknown
): FeedOwnerColumnMode {
    return FEED_OWNER_COLUMN_MODES.includes(value as FeedOwnerColumnMode)
        ? (value as FeedOwnerColumnMode)
        : 'auto';
}

export function resolveFeedOwnerColumnVisible(
    mode: FeedOwnerColumnMode,
    accountCount: number
): boolean {
    if (mode === 'always') {
        return true;
    }
    if (mode === 'never') {
        return false;
    }
    return accountCount >= 2;
}

const STORAGE_KEY = getDataTableStorageKey('feed');

export function readPersistedFeedTableState() {
    return readPersistedTableState(STORAGE_KEY);
}

export function writePersistedFeedTableState(patch: Record<string, unknown>) {
    writePersistedTableState(STORAGE_KEY, patch);
}

function isFeedSortingEntry(value: unknown): value is SortingState[number] {
    if (!value || typeof value !== 'object') {
        return false;
    }
    const id = 'id' in value ? value.id : undefined;
    return typeof id === 'string' && FEED_TABLE_SORT_COLUMN_IDS.includes(id);
}

export function sanitizeFeedSorting(value: unknown): SortingState {
    if (!Array.isArray(value)) {
        return FEED_TABLE_DEFAULT_SORTING;
    }

    const filtered = value.filter(isFeedSortingEntry);
    return filtered.length ? filtered : FEED_TABLE_DEFAULT_SORTING;
}

export function sanitizeFeedColumnVisibility(
    value: unknown
): Record<string, boolean> {
    const visibility: Record<string, boolean> = {};
    if (!value || typeof value !== 'object') {
        return visibility;
    }
    const source = Object.fromEntries(Object.entries(value));
    for (const columnId of FEED_DATA_COLUMN_IDS) {
        // 来源列走独立的三态（auto/always/never），不接受通用布尔可见性。
        if (columnId === FEED_OWNER_COLUMN_ID) {
            continue;
        }
        if (typeof source[columnId] === 'boolean') {
            visibility[columnId] = source[columnId];
        }
    }
    return visibility;
}

export function sanitizeFeedColumnOrder(value: unknown): string[] {
    const ordered = Array.isArray(value)
        ? value.filter(
              (columnId, index): columnId is string =>
                  typeof columnId === 'string' &&
                  FEED_DATA_COLUMN_IDS.includes(columnId) &&
                  value.indexOf(columnId) === index
          )
        : [];
    const missing = FEED_DATA_COLUMN_IDS.filter(
        (columnId) => !ordered.includes(columnId)
    );
    // expander 与来源列都是固定列：来源列永远钉在 expander 之后。
    return [
        'expander',
        FEED_OWNER_COLUMN_ID,
        ...ordered.filter((columnId) => columnId !== FEED_OWNER_COLUMN_ID),
        ...missing.filter((columnId) => columnId !== FEED_OWNER_COLUMN_ID)
    ];
}

export function sanitizeFeedPageSizes(value: unknown): number[] {
    if (!Array.isArray(value)) {
        return FEED_TABLE_DEFAULT_PAGE_SIZES;
    }

    const sizes = value
        .map((entry: unknown) => Number.parseInt(String(entry), 10))
        .filter(
            (entry) => Number.isFinite(entry) && entry > 0 && entry <= 1000
        );
    return sizes.length
        ? [...new Set(sizes)].sort((left, right) => left - right)
        : FEED_TABLE_DEFAULT_PAGE_SIZES;
}

export function resolveFeedPageSize(
    candidate: unknown,
    pageSizes: number[] = FEED_TABLE_DEFAULT_PAGE_SIZES,
    fallback: number = pageSizes[1] ?? FEED_TABLE_DEFAULT_PAGE_SIZES[1]
): number {
    const allowed = pageSizes.filter(
        (size) => Number.isFinite(size) && size > 0
    );
    const fallbackPageSize = allowed.length
        ? allowed[0]
        : FEED_TABLE_DEFAULT_PAGE_SIZES[0];
    const nearestPageSize = (value: number): number =>
        allowed.length
            ? allowed.reduce((previous, size) =>
                  Math.abs(size - value) < Math.abs(previous - value)
                      ? size
                      : previous
              )
            : fallbackPageSize;
    const parsed = Number.parseInt(String(candidate), 10);
    if (Number.isFinite(parsed) && parsed > 0) {
        return allowed.includes(parsed) ? parsed : nearestPageSize(parsed);
    }

    return allowed.includes(fallback)
        ? fallback
        : nearestPageSize(fallback || fallbackPageSize);
}
