import type { MobileDlcxLicenseStatus } from '../../state/mobileDlcxStore';

/**
 * 云端 DLCX 查询页的纯函数（时间口径 / 历史分段 / 输入解析 / 错误文案映射）。
 *
 * 逐条移植桌面 `src/features/cloud-lookup/**`：
 * - `cloudLookupTime.ts` → `formatMobileCloudTime`；
 * - `dlcxHistory.ts` → `normalizeMobileCloudHistory`（剔除无效时间戳 → 时间倒序 →
 *   相邻同世界观测合并成一段）；
 * - `CloudLookupTargetInput.tsx` → `extractMobileCloudUserId`；
 * - `dlcxSettingsStore.ts` → `normalizeMobileCloudTargetId` / `parseMobileCloudTargetIds`
 *   / `selectMobileCloudAvailable`；
 * - `CloudLookupRosterSection.tsx` → `isValidMobileCloudLocation`；
 * - `CloudLookupHistorySection.tsx` → 观测明细 / 曾用名去重 / 游标归一。
 *
 * 云端返回的载荷一律当**不可信输入**：字段全部按「可能缺失 / 可能是别的类型」处理，
 * 文本只当纯文本渲染，图片地址只放行 https（`sanitizeMobileCloudImageUrl`）。
 */

/* ------------------------------------------------------------------ */
/* 载荷形状（云端返回，字段都可能缺）                                     */
/* ------------------------------------------------------------------ */

export type MobileCloudHistoryEntry = {
    at?: string;
    detected_at?: string;
    location?: string;
    world_id?: string;
    instance_id?: string;
    world?: { id?: string; name?: string } | string;
    raw?: Record<string, unknown> | null;
    [key: string]: unknown;
};

export type MobileCloudPreviousName = {
    display_name?: string;
    first_seen?: string;
    last_seen?: string;
    observations?: number;
};

export type MobileCloudHistoryCursor = { at: string; location: string };

export type MobileCloudHistoryPayload = {
    user?: Record<string, unknown> | null;
    history?: MobileCloudHistoryEntry[];
    previous_names?: MobileCloudPreviousName[];
    archive?: string;
    count?: number;
    has_more?: boolean;
    next_cursor?: { at?: string; location?: string } | null;
};

export type MobileCloudConnectionEntry = {
    other_id?: string;
    display_name?: string;
    avatar_url?: string;
    instance_id?: string;
    co_seen_count?: number;
    first_seen?: string;
    last_seen?: string;
};

export type MobileCloudRosterEntry = {
    user_id?: string;
    display_name?: string;
    at?: string;
    location?: string;
    world_id?: string;
};

export type MobileCloudHistorySegment = {
    key: string;
    at: string;
    startAt: string;
    endAt: string;
    location: string;
    worldId: string;
    worldName: string;
    worldKey: string;
    durationMs: number;
    observations: MobileCloudHistoryEntry[];
};

/* ------------------------------------------------------------------ */
/* 时间口径                                                             */
/* ------------------------------------------------------------------ */

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/**
 * 本地时间 `YYYY-MM-DD HH:mm`（桌面 `formatCloudLookupTime` 同口径）。
 * 解析失败 / 空值返回空串，调用方以 '—' 兜底展示。
 */
export function formatMobileCloudTime(value: unknown): string {
    if (value == null || value === '') {
        return '';
    }
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
        date.getDate()
    )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/* ------------------------------------------------------------------ */
/* 历史分段                                                             */
/* ------------------------------------------------------------------ */

type NormalizedEntry = {
    key: string;
    at: string;
    location: string;
    worldId: string;
    worldName: string;
    rawEntry: MobileCloudHistoryEntry;
};

type BuildingSegment = NormalizedEntry & {
    worldKey: string;
    startAt: string;
    endAt: string;
    durationMs: number;
    observations: MobileCloudHistoryEntry[];
};

/**
 * 归一化 history 载荷：无效时间戳剔除、按时间倒序、相邻同世界观测合并为同一分段。
 * （桌面 `normalizeDlcxHistory` 逐条同口径。）
 */
export function normalizeMobileCloudHistory(
    payload:
        | MobileCloudHistoryPayload
        | MobileCloudHistoryEntry[]
        | null
        | undefined
): MobileCloudHistorySegment[] {
    const rows = Array.isArray(payload) ? payload : payload?.history;
    if (!Array.isArray(rows)) {
        return [];
    }

    const entries = rows
        .map((entry, index): NormalizedEntry | null => {
            const at = String(entry?.at || entry?.detected_at || '');
            if (!Number.isFinite(Date.parse(at))) {
                return null;
            }
            const location = String(entry?.location || '');
            const world = entry?.world;
            const worldId = String(
                entry?.world_id ||
                    entry?.worldId ||
                    (typeof world === 'object' ? world?.id : world) ||
                    location.split(':')[0] ||
                    ''
            );
            const worldName = String(
                entry?.world_name ||
                    entry?.worldName ||
                    (typeof world === 'object' ? world?.name : '') ||
                    ''
            );
            return {
                key: `${at}-${location || worldId}-${index}`,
                at,
                location,
                worldId,
                worldName,
                rawEntry: entry
            };
        })
        .filter((entry): entry is NormalizedEntry => entry !== null)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

    const segments: BuildingSegment[] = [];
    for (const entry of entries) {
        const worldKey = entry.worldId || entry.location;
        const previous = segments[segments.length - 1];
        if (previous && worldKey && previous.worldKey === worldKey) {
            previous.startAt = entry.at;
            previous.worldName = previous.worldName || entry.worldName;
            previous.observations.push(entry.rawEntry);
            continue;
        }
        segments.push({
            ...entry,
            worldKey,
            startAt: entry.at,
            endAt: entry.at,
            durationMs: 0,
            observations: [entry.rawEntry]
        });
    }

    for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        const newer = segments[index - 1];
        segment.endAt = newer ? newer.startAt : segment.at;
        const durationMs =
            Date.parse(segment.endAt) - Date.parse(segment.startAt);
        segment.durationMs = Number.isFinite(durationMs)
            ? Math.max(0, durationMs)
            : 0;
    }
    return segments;
}

export function mobileCloudRowKey(entry: MobileCloudHistoryEntry): string {
    return `${entry?.at || entry?.detected_at || ''}\u0000${entry?.location || ''}`;
}

/** 合并两批观测行，按 `at + location` 去重（先到的那批优先）。 */
export function mergeMobileCloudRows(
    primary: MobileCloudHistoryEntry[],
    secondary: MobileCloudHistoryEntry[]
): MobileCloudHistoryEntry[] {
    const seen = new Set<string>();
    return primary.concat(secondary).filter((entry) => {
        const key = mobileCloudRowKey(entry);
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}

export function normalizeMobileCloudNextCursor(
    cursor: MobileCloudHistoryPayload['next_cursor']
): MobileCloudHistoryCursor | null {
    if (cursor?.at == null || cursor?.location == null) {
        return null;
    }
    return { at: String(cursor.at), location: String(cursor.location) };
}

export function mobileCloudRecordedAt(entry: MobileCloudHistoryEntry): string {
    return String(entry?.at || entry?.detected_at || '');
}

export function mobileCloudEntryLocation(
    entry: MobileCloudHistoryEntry
): string {
    const world = entry?.world;
    return String(
        entry?.location ||
            entry?.instance_id ||
            entry?.world_id ||
            entry?.worldId ||
            (typeof world === 'object' ? world?.id : world) ||
            ''
    );
}

export function mobileCloudAccessRegion(
    entry: MobileCloudHistoryEntry
): string {
    const raw = entry?.raw as Record<string, unknown> | null | undefined;
    return String(
        raw?.access_region ||
            raw?.region ||
            entry?.access_region ||
            entry?.region ||
            ''
    );
}

function rawValue(
    entry: MobileCloudHistoryEntry,
    ...keys: string[]
): string | number | boolean | string[] | null {
    const raw = entry?.raw as Record<string, unknown> | null | undefined;
    for (const source of [entry as Record<string, unknown>, raw]) {
        if (!source) {
            continue;
        }
        for (const key of keys) {
            const value = source[key];
            if (value !== null && value !== undefined && value !== '') {
                return value as string | number | boolean | string[];
            }
        }
    }
    return null;
}

/** 观测明细里展示的结构化字段（键 → 候选别名），与桌面 `DETAIL_FIELDS` 同。 */
const DETAIL_FIELDS: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['nickname', ['display_name', 'displayName', 'nickname']],
    ['statusDescription', ['statusDescription', 'status_description']],
    ['inVR', ['inVR', 'in_vr']],
    ['avatarId', ['avatarId', 'avatar_id']],
    ['iconUrl', ['iconUrl', 'icon_url']],
    ['tags', ['tags']],
    ['userId', ['userId', 'user_id', 'usr_id']]
];

export type MobileCloudHistoryDetail = {
    key: string;
    label: string;
    value: string;
};

function formatDetailValue(
    value: string | number | boolean | string[],
    t: (key: string) => string
): string {
    if (Array.isArray(value)) {
        return value.join(', ');
    }
    if (typeof value === 'boolean') {
        return t(value ? 'cloudlookup.yes' : 'cloudlookup.no');
    }
    return String(value);
}

/** 一条观测的结构化明细（没有值的字段不出现）。 */
export function mobileCloudStructuredDetails(
    entry: MobileCloudHistoryEntry,
    t: (key: string) => string
): MobileCloudHistoryDetail[] {
    return DETAIL_FIELDS.map(([key, aliases]) => ({
        key,
        value: rawValue(entry, ...aliases)
    }))
        .filter(
            (
                detail
            ): detail is {
                key: string;
                value: string | number | boolean | string[];
            } => detail.value !== null
        )
        .map((detail) => ({
            key: detail.key,
            label: t(`cloudlookup.detail_${detail.key}`),
            value: formatDetailValue(detail.value, t)
        }));
}

/** 曾用名去重：当前显示名 + 重复昵称都跳过（桌面 `dedupePreviousNames` 同口径）。 */
export function dedupeMobileCloudPreviousNames(
    historyUser: Record<string, unknown> | null | undefined,
    previousNames: readonly MobileCloudPreviousName[]
): MobileCloudPreviousName[] {
    const currentDisplayName = String(
        (historyUser?.display_name as string) ||
            (historyUser?.displayName as string) ||
            ''
    )
        .trim()
        .toLowerCase();
    const seen = new Set(currentDisplayName ? [currentDisplayName] : []);
    const names: MobileCloudPreviousName[] = [];
    for (const entry of previousNames) {
        const name = String(entry?.display_name || '').trim();
        const key = name.toLowerCase();
        if (!name || seen.has(key)) {
            continue;
        }
        seen.add(key);
        names.push({ ...entry, display_name: name });
    }
    return names;
}

/* ------------------------------------------------------------------ */
/* 目标输入                                                             */
/* ------------------------------------------------------------------ */

const PROFILE_URL_PATTERN = /\/home\/user\/(usr_[a-zA-Z0-9-]+)/;

/** 从输入里提取 user id：`usr_...` 直接命中，或从 VRChat 资料链接里截出来。 */
export function extractMobileCloudUserId(raw: string): string {
    const value = String(raw ?? '').trim();
    if (!value) {
        return '';
    }
    const direct = value.match(/^(usr_[a-zA-Z0-9-]+)$/);
    if (direct) {
        return direct[1];
    }
    const fromUrl = value.match(PROFILE_URL_PATTERN);
    if (fromUrl) {
        return fromUrl[1];
    }
    return '';
}

/**
 * 校验并规范化查询目标 ID：trim + 转小写 + `usr_` 前缀（桌面 `normalizeCloudLookupId`）。
 * 非法值返回空串。
 */
export function normalizeMobileCloudTargetId(id: unknown): string {
    const userId = String(id ?? '')
        .trim()
        .toLowerCase();
    return /^usr_[a-z0-9-]+$/.test(userId) ? userId : '';
}

/** 解析落库的 targets：非法 JSON / 非数组回退空列表，逐项校验去重。 */
export function parseMobileCloudTargetIds(raw: unknown): string[] {
    let parsed: unknown = raw;
    if (typeof raw === 'string') {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(parsed)) {
        return [];
    }
    return Array.from(
        new Set(
            parsed.map((id) => normalizeMobileCloudTargetId(id)).filter(Boolean)
        )
    );
}

/* ------------------------------------------------------------------ */
/* 实例名册输入                                                         */
/* ------------------------------------------------------------------ */

/** 宽松校验：以 `wrld_` 开头且不含空白即可（实例号 / 地区 / 邀请参数形态繁多）。 */
export function isValidMobileCloudLocation(value: string): boolean {
    const trimmed = String(value ?? '').trim();
    return /^wrld_[a-z0-9]+/i.test(trimmed) && !/\s/.test(trimmed);
}

/* ------------------------------------------------------------------ */
/* 不可信输入兜底                                                       */
/* ------------------------------------------------------------------ */

/**
 * 云端给的图片地址只放行 https（其余一律丢弃，避免 `javascript:` / `data:` 之类）。
 * 不对地址做任何拼接 —— 原样透传或丢弃。
 */
export function sanitizeMobileCloudImageUrl(value: unknown): string {
    const raw = String(value ?? '').trim();
    if (!raw) {
        return '';
    }
    try {
        const url = new URL(raw);
        return url.protocol === 'https:' ? url.toString() : '';
    } catch {
        return '';
    }
}

/** 世界 id（用于跳世界详情页）：只认 `wrld_` 形态，其余返回空串。 */
export function mobileCloudWorldId(value: unknown): string {
    const raw = String(value ?? '').trim();
    return /^wrld_[a-z0-9-]+$/i.test(raw) ? raw : '';
}

/* ------------------------------------------------------------------ */
/* 卡密门                                                               */
/* ------------------------------------------------------------------ */

const AVAILABLE_LICENSE_STATUSES = new Set<MobileDlcxLicenseStatus>([
    'ok',
    'unknown',
    'checking'
]);

/**
 * License 门控（桌面 `selectDLCXAvailable` 同口径）：未填 key 或已知不可用
 * （invalid / expired / offline）时，所有云端数据区块保持不加载；
 * unknown / checking 允许尝试请求。
 */
export function selectMobileCloudAvailable(state: {
    licenseKey: string;
    licenseStatus: MobileDlcxLicenseStatus;
}): boolean {
    return (
        Boolean(String(state.licenseKey ?? '').trim()) &&
        AVAILABLE_LICENSE_STATUSES.has(state.licenseStatus)
    );
}

/* ------------------------------------------------------------------ */
/* 行文案兜底                                                           */
/* ------------------------------------------------------------------ */

export function mobileCloudCompanionName(
    entry: MobileCloudConnectionEntry
): string {
    return String(entry?.display_name || '').trim() || entry?.other_id || '';
}

export function mobileCloudRosterName(entry: MobileCloudRosterEntry): string {
    return String(entry?.display_name || '').trim() || entry?.user_id || '';
}

/* ------------------------------------------------------------------ */
/* 错误文案映射                                                         */
/* ------------------------------------------------------------------ */

const AUTHORIZATION_KINDS = ['unauthorized', 'forbidden', 'notConfigured'];

/** 历史区块：network → 网络错误；授权类 → 授权错误；其余 → 查询失败。 */
export function mobileCloudHistoryErrorKey(errorKind: string): string {
    if (errorKind === 'network') {
        return 'cloudlookup.network_error';
    }
    if (AUTHORIZATION_KINDS.includes(errorKind)) {
        return 'cloudlookup.authorization_error';
    }
    return 'cloudlookup.query_error';
}

/** 实例名册：network / 授权类分别给文案，其余统一「名册加载失败」。 */
export function mobileCloudRosterErrorKey(errorKind: string): string {
    if (errorKind === 'network') {
        return 'cloudlookup.network_error';
    }
    if (AUTHORIZATION_KINDS.includes(errorKind)) {
        return 'cloudlookup.authorization_error';
    }
    return 'cloudlookup.roster_error';
}

/** 轻量搜索（回溯）：桌面 `useCloudLookupSearch` 的 `searchErrorMessage` 逐条同口径。 */
export function mobileCloudSearchErrorKey(errorKind: string): string {
    switch (errorKind) {
        case 'noQuota':
            return 'cloudlookup.no_quota';
        case 'quotaUnavailable':
            return 'cloudlookup.quota_unavailable';
        case 'createQuota':
            return 'cloudlookup.backfill_quota';
        case 'createBusy':
            return 'cloudlookup.backfill_busy';
        case 'createFailed':
            return 'cloudlookup.backfill_failed';
        case 'createIsolated':
            return 'cloudlookup.isolated_target';
        case 'searchFailed':
            return 'cloudlookup.search_failed';
        case 'pollFailed':
            return 'cloudlookup.poll_failed';
        case 'unknownStatus':
            return 'cloudlookup.search_unknown_status';
        case 'network':
            return 'cloudlookup.network_error';
        case 'unauthorized':
        case 'forbidden':
        case 'notConfigured':
            return 'cloudlookup.authorization_error';
        default:
            return 'cloudlookup.query_error';
    }
}

/** 全量回溯：桌面 `CloudLookupLookupSection` 的 `errorMessage` 逐条同口径。 */
export function mobileCloudLookupErrorKey(errorKind: string): string {
    switch (errorKind) {
        case 'lookupBusy':
            return 'cloudlookup.lookup_busy';
        case 'network':
            return 'cloudlookup.network_error';
        case 'authorization':
            return 'cloudlookup.authorization_error';
        case 'pollFailed':
            return 'cloudlookup.poll_failed';
        case 'lookupUnknownStatus':
            return 'cloudlookup.lookup_unknown_status';
        case 'lookupIsolated':
            return 'cloudlookup.isolated_target';
        default:
            return 'cloudlookup.lookup_failed';
    }
}
