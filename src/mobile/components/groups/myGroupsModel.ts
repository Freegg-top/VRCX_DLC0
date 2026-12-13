import { hasGroupIdPrefix } from '@/shared/constants/vrchatIds';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { isRecord } from '@/shared/utils/record';
import { replaceBioSymbols } from '@/shared/utils/string';

import type {
    GroupMemberVisibility,
    GroupMembershipListStatus,
    HttpApiExecuteResponse
} from '../../bindings';

/**
 * 我的群组列表的纯逻辑（无 React / 无 IPC）。
 *
 * 桌面那套在 `src/features/my-groups/**`（桌面特性模块，移动端不得 import），
 * 这里按同一口径重写移动端需要的部分：
 *
 * - 列表与三个成员名单（受邀 / 申请中 / 已屏蔽）都返回
 *   `HttpApiExecuteResponse { status, data }`，`data` 是 VRChat 响应的 JSON 字符串，
 *   要自己解析 + 判错（与桌面 `unwrapVrchatResponse` 同一口径）；
 * - 行字段按 VRChat 原始命名读取，缺失一律降级成空串 / 0，不抛错；
 * - 分区、搜索、排序口径照桌面 `useMyGroupsPageState`：
 *   「邀请与申请」永远在最前、然后是按创建/加入（或按可见范围）的分区、
 *   最后是「已屏蔽的群组」；搜索只过滤已加入的群组（桌面同口径）；
 * - 桌面默认的「游戏内顺序」排序依赖 `app__vrchat_group_order_get`，
 *   该命令不在移动命令面里，所以这里只提供字母顺序 / 成员数两种。
 */

/** 已加入群组的一行（我创建的 / 我加入的）。 */
export type MobileMyGroupRow = {
    groupId: string;
    name: string;
    shortCode: string;
    discriminator: string;
    iconUrl: string;
    bannerUrl: string;
    /** VRChat 的 `privacy`：`default`（公开）/ `private`（私密）/ 空。 */
    privacy: string;
    /** VRChat 的 `joinState`：`open` / `request` / `invite` / `closed` / 空。 */
    joinState: string;
    memberCount: number;
    ownerId: string;
    /** 我在这个群里的成员可见性（桌面卡片右上角的图标）。 */
    memberVisibility: GroupMemberVisibility;
    membershipStatus: string;
    isRepresenting: boolean;
};

export type MobileMyGroupMembershipKind = 'invited' | 'requested' | 'blocked';

export type MobileMyGroupMembershipRow = MobileMyGroupRow & {
    membershipKind: MobileMyGroupMembershipKind;
};

export type MyGroupsSort = 'alphabetical' | 'members';

export type MyGroupsGroupBy = 'ownership' | 'visibility';

export const MY_GROUPS_SORT_OPTIONS: readonly MyGroupsSort[] = Object.freeze([
    'alphabetical',
    'members'
]);

export const MY_GROUPS_GROUP_BY_OPTIONS: readonly MyGroupsGroupBy[] =
    Object.freeze(['ownership', 'visibility']);

export function isMyGroupsSort(value: string): value is MyGroupsSort {
    return (MY_GROUPS_SORT_OPTIONS as readonly string[]).includes(value);
}

export function isMyGroupsGroupBy(value: string): value is MyGroupsGroupBy {
    return (MY_GROUPS_GROUP_BY_OPTIONS as readonly string[]).includes(value);
}

export type MyGroupsSectionKey =
    | 'own'
    | 'joined'
    | 'visible'
    | 'friends'
    | 'hidden'
    | 'pending'
    | 'blocked';

/** 虚拟滚动的固定行高（px）。 */
export const MY_GROUPS_SECTION_HEADER_HEIGHT = 44;
export const MY_GROUP_ROW_HEIGHT = 72;
export const MY_GROUP_MEMBERSHIP_ROW_HEIGHT = 120;

const MEMBERSHIP_LIST_STATUS: Record<
    MobileMyGroupMembershipKind,
    GroupMembershipListStatus
> = {
    invited: 'invited',
    requested: 'requested',
    blocked: 'userblocked'
};

export function membershipListStatusOf(
    kind: MobileMyGroupMembershipKind
): GroupMembershipListStatus {
    return MEMBERSHIP_LIST_STATUS[kind];
}

function text(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

/** 桌面 `normalizeText`：过一遍 `replaceBioSymbols` 再去空白。 */
function richText(value: unknown): string {
    return typeof value === 'string' ? replaceBioSymbols(value).trim() : '';
}

function count(value: unknown): number {
    const parsed = Number.parseInt(String(value), 10);
    return Number.isFinite(parsed) ? parsed : 0;
}

function record(value: unknown): Record<string, unknown> {
    return isRecord(value) ? value : {};
}

/**
 * 行上的群组 id。
 *
 * 照桌面 `groupIdForRow`：显式的 `groupId` / `group_id` / 嵌套 `group.id` 优先；
 * 都没有时只有带 `grp_` 前缀的 `id` 才认（成员名单的行 id 可能是成员 id）。
 */
export function groupIdOfRow(source: unknown): string {
    const row = record(source);
    const nested = record(row.group);
    const explicit = [
        row.groupId,
        row.group_id,
        nested.id,
        nested.groupId,
        nested.group_id
    ]
        .map(text)
        .find(Boolean);
    if (explicit) {
        return explicit;
    }
    const directId = text(row.id);
    return hasGroupIdPrefix(directId) ? directId : '';
}

function ownerIdOf(row: Record<string, unknown>): string {
    const owner = record(row.owner);
    return (
        text(row.ownerId) ||
        text(owner.id) ||
        text(owner.userId) ||
        text(owner.user_id)
    );
}

function memberVisibilityOf(
    row: Record<string, unknown>
): GroupMemberVisibility {
    const myMember = record(row.myMember ?? row.my_member);
    const value =
        text(row.memberVisibility) ||
        text(row.member_visibility) ||
        text(myMember.visibility);
    return value === 'friends' || value === 'hidden' ? value : 'visible';
}

function imageUrlOf(
    value: unknown,
    endpointDomain: string | null,
    resolution: number
): string {
    const raw = text(value);
    return raw ? convertFileUrlToImageUrl(raw, resolution, endpointDomain) : '';
}

/** VRChat 的一行群组 JSON → 列表行；认不出群组 id 时返回 null。 */
export function normalizeMyGroupRow(
    json: unknown,
    endpointDomain: string | null = null
): MobileMyGroupRow | null {
    if (!isRecord(json)) {
        return null;
    }
    const groupId = groupIdOfRow(json);
    if (!groupId) {
        return null;
    }
    const myMember = record(json.myMember ?? json.my_member);
    return {
        groupId,
        name: richText(json.name) || groupId,
        shortCode: text(json.shortCode),
        discriminator: text(json.discriminator),
        iconUrl: imageUrlOf(json.iconUrl, endpointDomain, 128),
        bannerUrl: imageUrlOf(json.bannerUrl, endpointDomain, 512),
        privacy: text(json.privacy),
        joinState: text(json.joinState),
        memberCount: count(json.memberCount),
        ownerId: ownerIdOf(json),
        memberVisibility: memberVisibilityOf(json),
        membershipStatus: text(json.membershipStatus),
        isRepresenting:
            json.isRepresenting === true || myMember.isRepresenting === true
    };
}

export function normalizeMyGroupMembershipRows(
    json: unknown,
    kind: MobileMyGroupMembershipKind,
    endpointDomain: string | null = null
): MobileMyGroupMembershipRow[] {
    const rows = Array.isArray(json) ? json : [];
    const normalized: MobileMyGroupMembershipRow[] = [];
    for (const entry of rows) {
        const row = normalizeMyGroupRow(entry, endpointDomain);
        if (row) {
            normalized.push({ ...row, membershipKind: kind });
        }
    }
    return normalized;
}

function responseErrorMessage(json: unknown, status: number): string {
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
    return `VRChat group request failed (${status})`;
}

/**
 * 解析群组命令的响应体。
 *
 * 非 2xx、或 JSON 里带 `error` 字段都抛错（与桌面 `unwrapVrchatResponse` 同一口径），
 * 成功时返回解析后的 JSON（列表接口恒为数组）。
 */
export function parseMyGroupResponse(
    response: HttpApiExecuteResponse
): unknown {
    const status = Number(response?.status) || 0;
    const data = typeof response?.data === 'string' ? response.data : '';
    let json: unknown = null;
    if (data.trim()) {
        try {
            json = JSON.parse(data);
        } catch {
            throw new Error(responseErrorMessage(data, status));
        }
    }
    const failed = status < 200 || status >= 300;
    if (
        failed ||
        (isRecord(json) && json.error !== undefined && json.error !== null)
    ) {
        throw new Error(responseErrorMessage(json, status));
    }
    return json;
}

/** 群组短码：`ABCD.1234`（没有短码时为空串）。 */
export function formatGroupCode(
    row: Pick<MobileMyGroupRow, 'shortCode' | 'discriminator'>
): string {
    return row.shortCode
        ? `${row.shortCode}${row.discriminator ? `.${row.discriminator}` : ''}`
        : '';
}

/** 我是不是这个群的所有者（桌面 `isOwnGroup`）。 */
export function isOwnGroup(
    row: Pick<MobileMyGroupRow, 'ownerId'>,
    userId: string | null | undefined
): boolean {
    return Boolean(row.ownerId) && row.ownerId === userId;
}

/** 搜索：群组名或短码，不区分大小写（桌面 `matchesSearch`）。 */
export function matchesMyGroupQuery(
    row: Pick<MobileMyGroupRow, 'name' | 'shortCode'>,
    query: string
): boolean {
    const needle = query.trim().toLowerCase();
    if (!needle) {
        return true;
    }
    return (
        row.name.toLowerCase().includes(needle) ||
        row.shortCode.toLowerCase().includes(needle)
    );
}

function compareByName(
    left: Pick<MobileMyGroupRow, 'name'>,
    right: Pick<MobileMyGroupRow, 'name'>
): number {
    return left.name.localeCompare(right.name);
}

/** 排序（桌面 `sortUserGroupRows` 的字母顺序 / 成员数两种，同名再按名称）。 */
export function sortMyGroupRows(
    rows: readonly MobileMyGroupRow[],
    sort: MyGroupsSort
): MobileMyGroupRow[] {
    const comparer =
        sort === 'members'
            ? (left: MobileMyGroupRow, right: MobileMyGroupRow): number =>
                  left.memberCount - right.memberCount
            : compareByName;
    return [...rows].sort((left, right) => {
        const result = comparer(left, right);
        return Number.isFinite(result) && result !== 0
            ? result
            : compareByName(left, right);
    });
}

export type MyGroupsSection = {
    key: MyGroupsSectionKey;
    /** 已加入的群组（own / joined / visible / friends / hidden）。 */
    groups: MobileMyGroupRow[];
    /** 成员名单行（pending = 受邀 + 申请中；blocked = 已屏蔽）。 */
    memberships: MobileMyGroupMembershipRow[];
};

const SECTION_LAYOUTS: Record<
    MyGroupsGroupBy,
    {
        keys: MyGroupsSectionKey[];
        keyOf(row: MobileMyGroupRow, userId: string): MyGroupsSectionKey;
    }
> = {
    ownership: {
        keys: ['own', 'joined'],
        keyOf: (row, userId) => (isOwnGroup(row, userId) ? 'own' : 'joined')
    },
    visibility: {
        keys: ['hidden', 'friends', 'visible'],
        keyOf: (row) => row.memberVisibility
    }
};

export type BuildMyGroupsSectionsInput = {
    groups: readonly MobileMyGroupRow[];
    invited: readonly MobileMyGroupMembershipRow[];
    requested: readonly MobileMyGroupMembershipRow[];
    blocked: readonly MobileMyGroupMembershipRow[];
    /** 取数的账号（聚焦账号 / 当前会话账号），用来分「我创建的」。 */
    userId: string;
    groupBy: MyGroupsGroupBy;
    sort: MyGroupsSort;
    query: string;
};

/**
 * 行 → 分区（桌面 `useMyGroupsPageState.sections` + 两个成员名单分区）。
 *
 * - 搜索只过滤已加入的群组；「邀请与申请」「已屏蔽的群组」照桌面不过滤；
 * - 空分区不产出。
 */
export function buildMyGroupsSections({
    groups,
    invited,
    requested,
    blocked,
    userId,
    groupBy,
    sort,
    query
}: BuildMyGroupsSectionsInput): MyGroupsSection[] {
    const layout = SECTION_LAYOUTS[groupBy];
    const visibleGroups = sortMyGroupRows(
        groups.filter((row) => matchesMyGroupQuery(row, query)),
        sort
    );
    const bySection = new Map<MyGroupsSectionKey, MobileMyGroupRow[]>(
        layout.keys.map((key) => [key, []])
    );
    for (const row of visibleGroups) {
        bySection.get(layout.keyOf(row, userId))?.push(row);
    }

    const sections: MyGroupsSection[] = [];
    const pending = [...invited, ...requested];
    if (pending.length) {
        sections.push({ key: 'pending', groups: [], memberships: pending });
    }
    for (const key of layout.keys) {
        const sectionGroups = bySection.get(key) ?? [];
        if (sectionGroups.length) {
            sections.push({ key, groups: sectionGroups, memberships: [] });
        }
    }
    if (blocked.length) {
        sections.push({
            key: 'blocked',
            groups: [],
            memberships: [...blocked]
        });
    }
    return sections;
}

export type MyGroupsListRow =
    | {
          kind: 'header';
          key: string;
          section: MyGroupsSectionKey;
          count: number;
          open: boolean;
      }
    | {
          kind: 'group';
          key: string;
          row: MobileMyGroupRow;
          isOwner: boolean;
      }
    | {
          kind: 'membership';
          key: string;
          row: MobileMyGroupMembershipRow;
      };

/** 分区 → 虚拟滚动的扁平行（折叠的分区只留标题行）。 */
export function buildMyGroupsListRows(
    sections: readonly MyGroupsSection[],
    openSections: Readonly<Record<MyGroupsSectionKey, boolean>>,
    userId: string
): MyGroupsListRow[] {
    const rows: MyGroupsListRow[] = [];
    for (const section of sections) {
        const count = section.groups.length + section.memberships.length;
        const open = openSections[section.key] !== false;
        rows.push({
            kind: 'header',
            key: `header:${section.key}`,
            section: section.key,
            count,
            open
        });
        if (!open) {
            continue;
        }
        for (const row of section.groups) {
            rows.push({
                kind: 'group',
                key: `group:${row.groupId}`,
                row,
                isOwner: isOwnGroup(row, userId)
            });
        }
        for (const row of section.memberships) {
            rows.push({
                kind: 'membership',
                key: `${row.membershipKind}:${row.groupId}`,
                row
            });
        }
    }
    return rows;
}

export function getMyGroupsRowHeight(row: MyGroupsListRow): number {
    switch (row.kind) {
        case 'header':
            return MY_GROUPS_SECTION_HEADER_HEIGHT;
        case 'membership':
            return MY_GROUP_MEMBERSHIP_ROW_HEIGHT;
        default:
            return MY_GROUP_ROW_HEIGHT;
    }
}

/** 分区默认展开状态（桌面：已屏蔽默认折叠，其余展开）。 */
export const MY_GROUPS_SECTION_DEFAULTS: Readonly<
    Record<MyGroupsSectionKey, boolean>
> = Object.freeze({
    own: true,
    joined: true,
    visible: true,
    friends: true,
    hidden: true,
    pending: true,
    blocked: false
});
