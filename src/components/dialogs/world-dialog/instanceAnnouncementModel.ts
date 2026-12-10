import { hasGroupIdPrefix } from '@/shared/constants/vrchatIds';
import { parseLocation } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';

/**
 * 房间公告（纯逻辑）。
 *
 * 机制照旧版 InstanceAnnouncementDialog：
 * - 正文必填（trim 后不能为空，后端对空 message 也会报错）；
 * - 标题可缺省 —— 缺省时**不传 title**，由后端用 `Instance Announcement`；
 * - 配图可选：画廊选图（fileId + 最新版本号），可清除。
 *
 * 旧版在未选图时会静默带上「群组横幅」当配图；新版没有群组缓存可用，
 * 这里不做这个隐式默认（差异见报告），只保留显式选图。
 */

export const INSTANCE_ANNOUNCEMENT_GALLERY_PAGE_SIZE = 100;

/** 旧版上传上限（100MB）。 */
export const INSTANCE_ANNOUNCEMENT_IMAGE_MAX_BYTES = 100_000_000;

export type InstanceAnnouncementImage = {
    fileId: string;
    fileVersion?: number;
    /** 原始文件 url（预览时再转缩略图）。 */
    imageUrl: string;
    label: string;
};

export type InstanceAnnouncementParams = {
    title?: string;
    message: string;
    imageId?: string;
    imageVersion?: number;
};

function firstText(...values: unknown[]): string {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) {
            return value.trim();
        }
    }
    return '';
}

function positiveVersion(value: unknown): number | undefined {
    const version = Number(value);
    return Number.isFinite(version) && version > 0 ? version : undefined;
}

/**
 * 相册文件行 → 可选配图。
 *
 * 与旧版 GallerySelectDialog 一致：取 `versions` 最后一项，要求有 `file.url`。
 */
export function announcementImageFromFileRow(
    row: unknown
): InstanceAnnouncementImage | null {
    if (!isRecord(row)) {
        return null;
    }
    const fileId = firstText(row.id, row.fileId, row.file_id);
    if (!fileId) {
        return null;
    }
    const versions = Array.isArray(row.versions) ? row.versions : [];
    const latest = isRecord(versions[versions.length - 1])
        ? versions[versions.length - 1]
        : null;
    const file = latest && isRecord(latest.file) ? latest.file : null;
    const imageUrl = firstText(file?.url);
    if (!imageUrl) {
        return null;
    }
    return {
        fileId,
        fileVersion: positiveVersion(latest?.version),
        imageUrl,
        label: firstText(row.name, row.displayName) || fileId
    };
}

export function announcementImagesFromFileRows(
    rows: unknown
): InstanceAnnouncementImage[] {
    const list = Array.isArray(rows) ? rows : [];
    const images: InstanceAnnouncementImage[] = [];
    const seen = new Set<string>();
    for (const row of list) {
        const image = announcementImageFromFileRow(row);
        if (!image || seen.has(image.fileId)) {
            continue;
        }
        seen.add(image.fileId);
        images.push(image);
    }
    return images;
}

/** 正文 trim 后非空才允许提交。 */
export function canSubmitInstanceAnnouncement({
    message,
    busy = false,
    locked = false
}: {
    message: string;
    busy?: boolean;
    locked?: boolean;
}): boolean {
    return !busy && !locked && message.trim().length > 0;
}

/** 组装命令入参：标题缺省不传，配图缺省不传。 */
export function buildInstanceAnnouncementParams({
    title = '',
    message,
    image = null
}: {
    title?: string;
    message: string;
    image?: InstanceAnnouncementImage | null;
}): InstanceAnnouncementParams {
    const params: InstanceAnnouncementParams = {
        message: message.trim()
    };
    const normalizedTitle = title.trim();
    if (normalizedTitle) {
        params.title = normalizedTitle;
    }
    if (image?.fileId) {
        params.imageId = image.fileId;
        const version = positiveVersion(image.fileVersion);
        if (version !== undefined) {
            params.imageVersion = version;
        }
    }
    return params;
}

/**
 * 同一个实例（worldId + 实例号相同即同一个房间）。
 *
 * `~region(...)` / `~group(...)` 这类 tag 只是同一个房间的修饰符，
 * 同一房间在不同来源（房间列表 vs 当前所在位置）里 tag 可能不一致，
 * 所以比较「实例号本体」（`~` 之前的部分）。
 */
export function sameAnnouncementInstance(
    left: unknown,
    right: unknown
): boolean {
    const leftText = firstText(left);
    const rightText = firstText(right);
    if (!leftText || !rightText) {
        return false;
    }
    if (leftText === rightText) {
        return true;
    }
    const leftParsed = parseLocation(leftText);
    const rightParsed = parseLocation(rightText);
    return Boolean(
        leftParsed.worldId &&
        rightParsed.worldId &&
        leftParsed.worldId === rightParsed.worldId &&
        baseInstanceId(leftParsed.instanceId) &&
        baseInstanceId(leftParsed.instanceId) ===
            baseInstanceId(rightParsed.instanceId)
    );
}

function baseInstanceId(instanceId: unknown): string {
    const text = firstText(instanceId);
    const separator = text.indexOf('~');
    return separator >= 0 ? text.slice(0, separator) : text;
}

function hasInstanceGroupPermission(group: unknown, permission: string) {
    if (!isRecord(group)) {
        return false;
    }
    const myMember = isRecord(group.myMember) ? group.myMember : {};
    const direct = Array.isArray(myMember.permissions)
        ? myMember.permissions
        : [];
    if (direct.includes('*') || direct.includes(permission)) {
        return true;
    }
    const roleIds = Array.isArray(myMember.roleIds) ? myMember.roleIds : [];
    const roles = Array.isArray(group.roles)
        ? group.roles.filter(isRecord)
        : [];
    return roles
        .filter((role) => roleIds.includes(role.id))
        .some(
            (role) =>
                Array.isArray(role.permissions) &&
                (role.permissions.includes('*') ||
                    role.permissions.includes(permission))
        );
}

/**
 * 是否显示公告入口（旧版 InstanceActionBar 的 `permissions.announce`）：
 * - 必须是**自己当前所在**的房间（VRChat 只允许在房间内发公告）；
 * - 房间归属群组，且该群组给了 `group-instance-announcement-create`。
 */
export function canCreateInstanceAnnouncement({
    location,
    currentLocation,
    instance
}: {
    location: unknown;
    currentLocation: unknown;
    instance: unknown;
}): boolean {
    if (!sameAnnouncementInstance(location, currentLocation)) {
        return false;
    }
    const source = isRecord(instance) ? instance : {};
    const ref = isRecord(source.ref) ? source.ref : {};
    const merged = { ...ref, ...source };
    const ownerId = firstText(merged.ownerId);
    if (!hasGroupIdPrefix(ownerId)) {
        return false;
    }
    return [merged.group, merged.owner].some((group) =>
        hasInstanceGroupPermission(group, 'group-instance-announcement-create')
    );
}
