import type { CSSProperties } from 'react';

import { getTagColor } from '@/shared/constants/tags';
import {
    getAvailablePlatforms,
    getPlatformInfo
} from '@/shared/utils/avatarPlatform';
import { isRecord } from '@/shared/utils/record';

/**
 * 模型记录的归一化（我的模型 / 好友的公开模型共用）。
 *
 * 后端给的是 VRChat 的原始模型 JSON（`app__my_avatars_get` 额外带 `$tags` /
 * `$timeSpent` 两个派生键），手机端只挑界面用得上的字段，规则照桌面
 * `myAvatarsTypes` / `myAvatarsDisplay`：
 * - 本地标签 `$tags`：`{ tag, color }`，`color` 为空时按标签名哈希出色（`getTagColor`）；
 * - 平台：`unityPackages` → PC / Android / iOS（`getAvailablePlatforms` 同一份实现）；
 * - 时间字段保留原始 ISO 串（排序按字符串比较，与桌面表格列一致）。
 *
 * 没有 `id` 的行直接丢掉：VRChat 的模型记录一定带 id，而手机端每个条目动作都要
 * 以 id 定位；桌面对无 id 的行只是禁用动作。
 */

export type MobileAvatarTag = {
    tag: string;
    color?: string | null;
};

export type MobileAvatarRecord = {
    id: string;
    name: string;
    description: string;
    authorId: string;
    authorName: string;
    /** `public` / `private`（其余取值原样保留，筛选时按相等比较）。 */
    releaseStatus: string;
    thumbnailImageUrl: string;
    imageUrl: string;
    version: number | null;
    /** `updated_at`（ISO 串）。 */
    updatedAt: string;
    /** `created_at`（ISO 串）。 */
    createdAt: string;
    unityPackages: unknown[];
    /** 本地标签（`$tags`）。 */
    tags: MobileAvatarTag[];
    /** 穿戴时长（`$timeSpent`，与桌面同单位）。 */
    timeSpent: number;
};

function readText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function readNumberOrNull(value: unknown): number | null {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

/** 归一化本地标签：去空白、去重，`color` 非字符串时按「未指定」处理。 */
export function normalizeMobileAvatarTags(value: unknown): MobileAvatarTag[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const tags: MobileAvatarTag[] = [];
    for (const entry of value) {
        const record = isRecord(entry) ? entry : null;
        const tag = readText(record?.tag ?? entry);
        if (!tag || seen.has(tag)) {
            continue;
        }
        seen.add(tag);
        const color = record?.color;
        tags.push({
            tag,
            color:
                typeof color === 'string' && color.trim() ? color.trim() : null
        });
    }
    return tags;
}

/** 单条模型记录 → 手机端行；不是对象 / 没有 id 时返回 `null`。 */
export function normalizeMobileAvatarRecord(
    value: unknown
): MobileAvatarRecord | null {
    if (!isRecord(value)) {
        return null;
    }
    const id = readText(value.id);
    if (!id) {
        return null;
    }
    return {
        id,
        name: readText(value.name),
        description: readText(value.description),
        authorId: readText(value.authorId),
        authorName: readText(value.authorName),
        releaseStatus: readText(value.releaseStatus),
        thumbnailImageUrl: readText(value.thumbnailImageUrl),
        imageUrl: readText(value.imageUrl),
        version: readNumberOrNull(value.version),
        updatedAt: readText(value.updated_at),
        createdAt: readText(value.created_at),
        unityPackages: Array.isArray(value.unityPackages)
            ? value.unityPackages
            : [],
        tags: normalizeMobileAvatarTags(value.$tags),
        timeSpent: Number.isFinite(Number(value.$timeSpent))
            ? Number(value.$timeSpent)
            : 0
    };
}

/** 一批模型记录 → 行（丢掉无法定位的条目）。 */
export function normalizeMobileAvatarRecords(
    value: unknown
): MobileAvatarRecord[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const rows: MobileAvatarRecord[] = [];
    for (const entry of value) {
        const row = normalizeMobileAvatarRecord(entry);
        if (row) {
            rows.push(row);
        }
    }
    return rows;
}

/** 平台可用性（与桌面 `getAvailablePlatforms` 同一份实现）。 */
export function getMobileAvatarPlatforms(
    record: Pick<MobileAvatarRecord, 'unityPackages'> | null | undefined
) {
    return getAvailablePlatforms(record?.unityPackages);
}

/** 各平台的性能评级（与桌面 `getMyAvatarPlatformInfo` 同口径）。 */
export function getMobileAvatarPlatformInfo(
    record: Pick<MobileAvatarRecord, 'unityPackages'> | null | undefined
) {
    return getPlatformInfo(record?.unityPackages);
}

/** 性能评级展示（空值显示 `-`，与桌面一致）。 */
export function resolveMobileAvatarPerformanceLabel(
    value: string | null | undefined
) {
    return value ? value : '-';
}

/**
 * 能不能设为「备用模型」。
 *
 * 桌面模型对话框的口径：模型带 Android / iOS 包才允许（`canSelectFallbackAvatar`）。
 */
export function canSelectMobileFallbackAvatar(
    record: Pick<MobileAvatarRecord, 'id' | 'unityPackages'> | null | undefined
): boolean {
    if (!record?.id) {
        return false;
    }
    const platforms = getMobileAvatarPlatforms(record);
    return platforms.isQuest || platforms.isIos;
}

/** 条目动作是否禁用（行正在写 / 没有 id），与桌面 `resolveMyAvatarActionDisabled` 一致。 */
export function resolveMobileAvatarActionDisabled(
    record: Pick<MobileAvatarRecord, 'id'> | null | undefined,
    isUpdating: boolean
): boolean {
    return isUpdating || !record?.id;
}

export const MOBILE_AVATAR_TAG_BADGE_CLASS_NAME =
    'rounded-sm px-1 py-0 text-xs leading-tight';

/** 标签徽章配色（与桌面 `resolveMyAvatarTagBadgeStyle` 一致）。 */
export function resolveMobileAvatarTagBadgeStyle(
    entry: Pick<MobileAvatarTag, 'tag' | 'color'>
): CSSProperties {
    const color = entry?.color
        ? {
              bg: entry.color,
              text: entry.color.replace(/\/ [\d.]+\)$/, ')')
          }
        : getTagColor(entry?.tag || '');
    return {
        backgroundColor: color.bg,
        color: color.text
    };
}

/** 使用日期展示：YYYY-MM-DD（与桌面好友模型页的 `formatSeenDate` 一致）。 */
export function formatMobileAvatarSeenDate(iso: string): string {
    const date = new Date(iso);
    if (!iso || Number.isNaN(date.getTime())) {
        return '-';
    }
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/** 从 URL 提取 `file_xxx…`（与 Rust 侧 / 桌面 `extractFriendAvatarFileId` 同一张用例表）。 */
export function extractMobileAvatarFileId(value: string): string {
    const match = String(value ?? '').match(/file_[0-9A-Za-z-]+/);
    return match?.[0] ?? '';
}
