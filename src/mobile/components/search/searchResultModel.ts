import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { isRecord } from '@/shared/utils/record';

import type { HttpApiExecuteResponse } from '../../bindings';

/**
 * 搜索结果的纯逻辑（无 React / 无 IPC）。
 *
 * 桌面那套在 `src/features/search/**`（桌面特性模块，移动端不得 import），
 * 这里按同一口径重写移动端需要的最小部分：
 *
 * - 三类搜索命令都返回 `HttpApiExecuteResponse { status, data }`，
 *   `data` 是 VRChat 响应的 JSON 字符串，要自己解析 + 判错；
 * - 行字段按 VRChat 原始命名读取，缺失一律降级成空串 / 0，不抛错；
 * - 图片走 `convertFileUrlToImageUrl`（文件 URL → 缩略图地址）。
 */

export type MobileSearchTab = 'user' | 'world' | 'group';

export const MOBILE_SEARCH_TABS: readonly MobileSearchTab[] = Object.freeze([
    'user',
    'world',
    'group'
]);

export type MobileSearchUser = {
    kind: 'user';
    id: string;
    displayName: string;
    username: string;
    imageUrl: string;
    status: string;
    statusDescription: string;
    isFriend: boolean;
};

export type MobileSearchWorld = {
    kind: 'world';
    id: string;
    name: string;
    authorName: string;
    imageUrl: string;
    capacity: number;
    occupants: number;
    favorites: number;
    heat: number;
    releaseStatus: string;
};

export type MobileSearchGroup = {
    kind: 'group';
    id: string;
    name: string;
    shortCode: string;
    discriminator: string;
    imageUrl: string;
    memberCount: number;
    membershipStatus: string;
};

export type MobileSearchResult =
    | MobileSearchUser
    | MobileSearchWorld
    | MobileSearchGroup;

function text(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function count(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function imageUrlOf(
    value: unknown,
    endpointDomain: string | null,
    resolution: number
): string {
    const raw = text(value);
    if (!raw || raw.startsWith('default_')) {
        return '';
    }
    return convertFileUrlToImageUrl(raw, resolution, endpointDomain);
}

export function searchErrorMessage(json: unknown, status: number): string {
    if (typeof json === 'string' && json.trim()) {
        return json.replace(/^"+|"+$/g, '');
    }
    if (isRecord(json)) {
        const rawError = json.error;
        if (typeof rawError === 'string' && rawError.trim()) {
            return rawError.replace(/^"+|"+$/g, '');
        }
        if (isRecord(rawError)) {
            const message = rawError.message;
            if (typeof message === 'string' && message.trim()) {
                return message.replace(/^"+|"+$/g, '');
            }
        }
        const message = json.message;
        if (typeof message === 'string' && message.trim()) {
            return message.replace(/^"+|"+$/g, '');
        }
    }
    return `VRChat request failed (${status})`;
}

/**
 * 解析搜索命令的响应体。
 *
 * 非 2xx、或 JSON 里带 `error` 字段都抛错（与桌面 `unwrapVrchatResponse` 同一口径），
 * 成功时返回数组（VRChat 搜索接口恒返回数组）。
 */
export function parseSearchResponse(
    response: HttpApiExecuteResponse
): unknown[] {
    const status = Number(response?.status) || 0;
    const data = typeof response?.data === 'string' ? response.data : '';
    let json: unknown = null;
    if (data.trim()) {
        try {
            json = JSON.parse(data);
        } catch {
            throw new Error(searchErrorMessage(data, status));
        }
    }
    const failed = status < 200 || status >= 300;
    if (
        failed ||
        (isRecord(json) && json.error !== undefined && json.error !== null)
    ) {
        throw new Error(searchErrorMessage(json, status));
    }
    return Array.isArray(json) ? json : [];
}

export function normalizeUserResult(
    json: unknown,
    endpointDomain: string | null
): MobileSearchUser | null {
    if (!isRecord(json)) {
        return null;
    }
    const id = text(json.id);
    if (!id) {
        return null;
    }
    return {
        kind: 'user',
        id,
        displayName: text(json.displayName) || text(json.username) || id,
        username: text(json.username),
        imageUrl: imageUrlOf(
            json.currentAvatarThumbnailImageUrl ||
                json.profilePicOverride ||
                json.iconUrl ||
                json.currentAvatarImageUrl,
            endpointDomain,
            128
        ),
        status: text(json.status),
        statusDescription: text(json.statusDescription),
        isFriend: json.isFriend === true
    };
}

export function normalizeWorldResult(
    json: unknown,
    endpointDomain: string | null
): MobileSearchWorld | null {
    if (!isRecord(json)) {
        return null;
    }
    const id = text(json.id);
    if (!id) {
        return null;
    }
    return {
        kind: 'world',
        id,
        name: text(json.name) || id,
        authorName: text(json.authorName),
        imageUrl: imageUrlOf(
            json.thumbnailImageUrl || json.imageUrl,
            endpointDomain,
            256
        ),
        capacity: count(json.capacity),
        occupants: count(json.occupants),
        favorites: count(json.favorites),
        heat: count(json.heat),
        releaseStatus: text(json.releaseStatus)
    };
}

export function normalizeGroupResult(
    json: unknown,
    endpointDomain: string | null
): MobileSearchGroup | null {
    if (!isRecord(json)) {
        return null;
    }
    const id = text(json.id);
    if (!id) {
        return null;
    }
    return {
        kind: 'group',
        id,
        name: text(json.name) || id,
        shortCode: text(json.shortCode),
        discriminator: text(json.discriminator),
        imageUrl: imageUrlOf(json.iconUrl, endpointDomain, 128),
        memberCount: count(json.memberCount),
        membershipStatus: text(json.membershipStatus)
    };
}

/** 按当前搜索类型把一行 JSON 归一成结果行；无法识别时返回 null。 */
export function normalizeSearchResult(
    tab: MobileSearchTab,
    json: unknown,
    endpointDomain: string | null
): MobileSearchResult | null {
    switch (tab) {
        case 'user':
            return normalizeUserResult(json, endpointDomain);
        case 'world':
            return normalizeWorldResult(json, endpointDomain);
        case 'group':
            return normalizeGroupResult(json, endpointDomain);
        default:
            return null;
    }
}

/** 用户状态文案键（`search.user.status_*`）。 */
export function searchUserStatusLabelKey(status: string): string {
    switch (status.toLowerCase()) {
        case 'active':
            return 'search.user.status_active';
        case 'join me':
            return 'search.user.status_join_me';
        case 'ask me':
            return 'search.user.status_ask_me';
        case 'busy':
            return 'search.user.status_busy';
        default:
            return 'search.user.status_offline';
    }
}
