import { isRecord } from '@/shared/utils/record';
import { replaceBioSymbols } from '@/shared/utils/string';

import type { MobileAccountScopeMode } from '../../accounts/mobileAccountScopeModel';

/**
 * 群组详情页的纯逻辑：归一化 + 权限 + 动作身份 + 转让条件。
 *
 * 口径全部照桌面（`src/components/dialogs/group-dialog/*`，只读参考）：
 * - 群组资料 / 成员 / 封禁 / 邀请 / 申请 / 角色 / 公告的字段取值顺序与桌面一致；
 * - 权限判定走**后端给的** `myMember.permissions` + 该成员所属角色的 `permissions`
 *   （桌面 `hasGroupPermission`），前端不自造权限规则；
 * - 动作身份照桌面 `actingIdentityService.resolveActingUserId()`：
 *   单账号 / 聚合（页面已被外壳整页锁定）/ 聚焦活跃账号自己 → 不带 `actingUserId`
 *   （走主会话）；聚焦非活跃账号 → 带聚焦账号 id。
 */

/* ------------------------------------------------------------------ */
/* 类型                                                                 */
/* ------------------------------------------------------------------ */

export type MobileGroupRoleRow = {
    id: string;
    name: string;
    description: string;
    order: number | null;
    isManagementRole: boolean;
    isSelfAssignable: boolean;
    isAddedOnJoin: boolean;
    defaultRole: boolean;
    permissions: string[];
};

export type MobileGroupAnnouncement = {
    id: string;
    title: string;
    text: string;
    imageUrl: string;
    roleIds: string[];
    createdAt: string;
    updatedAt: string;
    authorId: string;
    authorLabel: string;
    editorId: string;
    editorLabel: string;
    visibility: string;
    sendNotification: boolean;
    imageId: string;
};

export type MobileGroupProfile = {
    id: string;
    name: string;
    displayName: string;
    shortCode: string;
    discriminator: string;
    description: string;
    rules: string;
    bannerUrl: string;
    iconUrl: string;
    privacy: string;
    joinState: string;
    memberCount: number;
    onlineMemberCount: number;
    ownerId: string;
    ownerDisplayName: string;
    /** 群组级的成员状态（`membershipStatus`）。 */
    membershipStatus: string;
    /** `myMember.membershipStatus`（有则优先）。 */
    myMemberStatus: string;
    myMemberRoleIds: string[];
    myMemberPermissions: string[];
    isRepresenting: boolean;
    roles: MobileGroupRoleRow[];
    languages: string[];
    links: string[];
    transferTargetId: string;
    announcement: MobileGroupAnnouncement | null;
    url: string;
};

export type MobileGroupMemberRow = {
    userId: string;
    displayName: string;
    iconUrl: string;
    roleIds: string[];
    membershipStatus: string;
    joinedAt: string;
    isRepresenting: boolean;
    visibility: string;
};

export type MobileGroupModerationRow = {
    userId: string;
    displayName: string;
    iconUrl: string;
    createdAt: string;
    reason: string;
    roleIds: string[];
};

/* ------------------------------------------------------------------ */
/* 取值小工具                                                           */
/* ------------------------------------------------------------------ */

function text(value: unknown): string {
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed === '[object Object]' ? '' : trimmed;
    }
    if (typeof value === 'number' || typeof value === 'bigint') {
        return String(value);
    }
    return '';
}

function bioText(value: unknown): string {
    const raw = text(value);
    return raw ? replaceBioSymbols(raw).trim() : '';
}

function firstText(...values: unknown[]): string {
    for (const value of values) {
        const next = text(value);
        if (next) {
            return next;
        }
    }
    return '';
}

function idText(value: unknown): string {
    const next = text(value);
    return next === '[object Object]' ? '' : next;
}

/** 只收字符串的列表（权限 / 角色 id；桌面 `groupRoleRules.stringList` 同口径）。 */
function stringList(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean);
}

/** 允许数字的文本列表（语言 / 链接；桌面 `normalizeArray` 同口径）。 */
function textList(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.map((entry) => text(entry)).filter(Boolean);
}

function integer(value: unknown): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) ? parsed : 0;
}

function record(value: unknown): Record<string, unknown> {
    return isRecord(value) ? value : {};
}

/** 列表载荷 → 行（数组本体 / `{ [key]: [] }` / `{ results: [] }`）。 */
export function groupResponseRows(json: unknown, key: string): unknown[] {
    if (Array.isArray(json)) {
        return json;
    }
    const source = record(json);
    if (key && Array.isArray(source[key])) {
        return source[key] as unknown[];
    }
    if (Array.isArray(source.results)) {
        return source.results as unknown[];
    }
    return [];
}

/* ------------------------------------------------------------------ */
/* 归一化                                                               */
/* ------------------------------------------------------------------ */

export function normalizeGroupRoleRow(value: unknown): MobileGroupRoleRow {
    const role = record(value);
    return {
        id: idText(role.id),
        name: bioText(role.name),
        description: bioText(role.description),
        order:
            typeof role.order === 'number' && Number.isFinite(role.order)
                ? role.order
                : null,
        isManagementRole: role.isManagementRole === true,
        isSelfAssignable: role.isSelfAssignable === true,
        isAddedOnJoin: role.isAddedOnJoin === true,
        defaultRole: role.defaultRole === true,
        permissions: stringList(role.permissions)
    };
}

export function normalizeGroupAnnouncement(
    value: unknown
): MobileGroupAnnouncement | null {
    if (!isRecord(value)) {
        return null;
    }
    const source = value;
    const author = record(source.author);
    const editor = record(source.editor);
    const id = idText(source.id);
    const title = bioText(source.title);
    const body = bioText(source.text);
    // 既没有 id 也没有标题 / 正文的空壳不算公告（桌面同判据：`announcement?.id || announcement?.title`）。
    if (!id && !title && !body) {
        return null;
    }
    return {
        id,
        title,
        text: body,
        imageUrl: firstText(source.imageUrl),
        roleIds: stringList(source.roleIds),
        createdAt: firstText(source.createdAt),
        updatedAt: firstText(source.updatedAt),
        authorId: firstText(
            source.authorId,
            source.authorUserId,
            author.id,
            author.userId
        ),
        authorLabel: firstText(
            source.authorDisplayName,
            source.authorName,
            source.authorUsername
        ),
        editorId: firstText(
            source.editorId,
            source.editorUserId,
            editor.id,
            editor.userId
        ),
        editorLabel: firstText(
            source.editorDisplayName,
            source.editorName,
            source.editorUsername
        ),
        visibility: firstText(source.visibility),
        sendNotification: source.sendNotification !== false,
        imageId: firstText(source.imageId)
    };
}

export function normalizeGroupProfile(
    value: unknown
): MobileGroupProfile | null {
    if (!isRecord(value)) {
        return null;
    }
    const source = value;
    const owner = record(source.owner);
    const myMember = record(source.myMember);
    const shortCode = text(source.shortCode);
    const discriminator = text(source.discriminator);
    const name = bioText(source.name);
    const roles = (Array.isArray(source.roles) ? source.roles : [])
        .map(normalizeGroupRoleRow)
        .filter((role) => Boolean(role.id));

    return {
        id: idText(source.groupId) || idText(source.id),
        name,
        displayName: bioText(source.displayName) || name,
        shortCode,
        discriminator,
        description: bioText(source.description),
        rules: bioText(source.rules),
        bannerUrl: text(source.bannerUrl),
        iconUrl: text(source.iconUrl),
        privacy: text(source.privacy),
        joinState: text(source.joinState),
        memberCount: integer(source.memberCount),
        onlineMemberCount: integer(source.onlineMemberCount),
        ownerId:
            idText(source.ownerId) || idText(owner.id) || idText(owner.userId),
        ownerDisplayName:
            bioText(source.ownerDisplayName) ||
            bioText(source.ownerName) ||
            bioText(owner.displayName) ||
            bioText(owner.username) ||
            bioText(owner.name),
        membershipStatus: text(source.membershipStatus),
        myMemberStatus: text(myMember.membershipStatus),
        myMemberRoleIds: stringList(myMember.roleIds),
        myMemberPermissions: stringList(myMember.permissions),
        isRepresenting: myMember.isRepresenting === true,
        roles,
        languages: textList(source.languages),
        links: textList(source.links),
        transferTargetId: idText(source.transferTargetId),
        announcement: normalizeGroupAnnouncement(source.announcement),
        url:
            shortCode && discriminator
                ? `https://vrc.group/${shortCode}.${discriminator}`
                : ''
    };
}

export type MobileGroupPermissionDefinition = {
    name: string;
    displayName: string;
    help: string;
};

/** 权限目录（`app__vrchat_group_permissions_get`；桌面 `groupPermissionDefinitions` 同口径）。 */
export function normalizeGroupPermissionDefinitions(
    value: unknown
): MobileGroupPermissionDefinition[] {
    return (Array.isArray(value) ? value : [])
        .filter(isRecord)
        .map((permission) => ({
            name: text(permission.name),
            displayName: text(permission.displayName),
            help: text(permission.help)
        }))
        .filter((permission) => permission.name && permission.name !== '*');
}

/** 角色按 `order` 升序（桌面 `sortGroupRoles`；缺省 order = 0）。 */
export function sortGroupRoleRows(
    roles: readonly MobileGroupRoleRow[]
): MobileGroupRoleRow[] {
    return [...roles].sort(
        (left, right) => (left.order ?? 0) - (right.order ?? 0)
    );
}

export function normalizeGroupMemberRow(value: unknown): MobileGroupMemberRow {
    const row = record(value);
    const user = record(row.user);
    const userId = idText(row.userId) || idText(user.id) || idText(row.id);
    return {
        userId,
        displayName:
            bioText(user.displayName) ||
            bioText(row.displayName) ||
            bioText(row.name) ||
            userId,
        iconUrl: firstText(user.iconUrl, row.iconUrl),
        roleIds: Array.isArray(row.roleIds)
            ? stringList(row.roleIds)
            : stringList(row.mRoleIds),
        membershipStatus: text(row.membershipStatus),
        joinedAt: firstText(row.joinedAt, row.createdAt),
        isRepresenting: row.isRepresenting === true,
        visibility: text(row.visibility)
    };
}

/** 封禁 / 邀请 / 申请行（桌面 `moderationRowUserId` / `moderationRowLabel` 同口径）。 */
export function normalizeGroupModerationRow(
    value: unknown
): MobileGroupModerationRow {
    const row = record(value);
    const user = record(row.user);
    const userId =
        idText(row.userId) ||
        idText(row.targetUserId) ||
        idText(user.id) ||
        idText(row.actorId) ||
        idText(row.id);
    return {
        userId,
        displayName:
            bioText(user.displayName) ||
            bioText(row.displayName) ||
            bioText(row.targetDisplayName) ||
            bioText(row.actorDisplayName) ||
            userId,
        iconUrl: firstText(user.iconUrl, row.iconUrl),
        createdAt: firstText(row.createdAt, row.created_at),
        reason: firstText(row.reason, row.banReason),
        roleIds: Array.isArray(row.roleIds)
            ? stringList(row.roleIds)
            : stringList(user.roleIds)
    };
}

/** 追加不重复的成员行（桌面 `appendUniqueMemberRows` 同口径）。 */
export function appendUniqueGroupRows<T>(
    current: readonly T[],
    incoming: readonly T[],
    getKey: (row: T) => string
): T[] {
    const seen = new Set(current.map(getKey).filter(Boolean));
    const appended = incoming.filter((row) => {
        const key = getKey(row);
        if (!key) {
            return true;
        }
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
    return [...current, ...appended];
}

/* ------------------------------------------------------------------ */
/* 权限（后端数据，不自造）                                             */
/* ------------------------------------------------------------------ */

/**
 * 当前账号在该群组里有没有某项权限。
 *
 * 判据全部来自后端返回的群组资料：`myMember.permissions`（含 `*`），
 * 或 `myMember.roleIds` 命中的角色 `permissions`（含 `*`）。桌面
 * `groupDialogUtils.hasGroupPermission` 同一口径。
 */
export function hasGroupPermission(
    group: MobileGroupProfile | null,
    permission: string
): boolean {
    if (!group) {
        return false;
    }
    if (
        group.myMemberPermissions.includes('*') ||
        group.myMemberPermissions.includes(permission)
    ) {
        return true;
    }
    return group.roles
        .filter((role) => group.myMemberRoleIds.includes(role.id))
        .some(
            (role) =>
                role.permissions.includes('*') ||
                role.permissions.includes(permission)
        );
}

/** 群组管理页签需要的权限（桌面 `groupModerationTabPermissions`）。 */
export const GROUP_PERMISSION_MEMBERS_REMOVE = 'group-members-remove';
export const GROUP_PERMISSION_BANS_MANAGE = 'group-bans-manage';
export const GROUP_PERMISSION_ROLES_ASSIGN = 'group-roles-assign';
export const GROUP_PERMISSION_INVITES_MANAGE = 'group-invites-manage';
export const GROUP_PERMISSION_ANNOUNCEMENT_MANAGE = 'group-announcement-manage';

/* ------------------------------------------------------------------ */
/* 动作身份                                                             */
/* ------------------------------------------------------------------ */

/**
 * 群组命令的动作身份。
 *
 * - `null` = 不带 `actingUserId`（主会话：单账号 / 聚焦活跃账号自己）；
 * - 非空 = 聚焦的非活跃账号（命令输入里的 `actingUserId` / 转让命令的尾参）。
 *
 * 聚合态页面已被外壳整页锁定，这里不处理聚合（拿不到确定账号就不该发命令）。
 */
export function resolveGroupActingUserId({
    mode,
    focusedUserId,
    activeUserId
}: {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
}): string | null {
    if (mode !== 'focused') {
        return null;
    }
    const focused = text(focusedUserId);
    const active = text(activeUserId);
    if (!focused || focused === active) {
        return null;
    }
    return focused;
}

/** 执行动作的账号 id（聚焦账号优先；缺省 = 当前会话账号）。 */
export function resolveGroupActingAccountId({
    mode,
    focusedUserId,
    activeUserId
}: {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
}): string {
    const active = text(activeUserId);
    if (mode !== 'focused') {
        return active;
    }
    return text(focusedUserId) || active;
}

/* ------------------------------------------------------------------ */
/* 头部视图（桌面 `buildGroupDialogViewState` 同口径）                   */
/* ------------------------------------------------------------------ */

export type MobileGroupDetailView = {
    memberStatus: string;
    isMember: boolean;
    isOwner: boolean;
    isBlocked: boolean;
    isInvited: boolean;
    isRequested: boolean;
    isRepresenting: boolean;
    canJoin: boolean;
    canLeave: boolean;
    canDelete: boolean;
    hasPendingTransfer: boolean;
};

export function buildGroupDetailView(
    group: MobileGroupProfile | null,
    actingAccountId: string
): MobileGroupDetailView {
    const memberStatus = (
        text(group?.myMemberStatus) || text(group?.membershipStatus)
    ).toLowerCase();
    const isMember = memberStatus === 'member';
    const isOwner =
        Boolean(actingAccountId) && group?.ownerId === actingAccountId;
    const joinState = text(group?.joinState).toLowerCase();
    const isBlocked = memberStatus === 'userblocked';
    const isInvited = memberStatus === 'invited';
    const isRequested = memberStatus === 'requested';

    return {
        memberStatus,
        isMember,
        isOwner,
        isBlocked,
        isInvited,
        isRequested,
        isRepresenting: Boolean(group?.isRepresenting),
        // 桌面：非成员、未申请、未被屏蔽，且（自由加入 / 需申请 / 已收到邀请）。
        canJoin:
            !isMember &&
            !isRequested &&
            !isBlocked &&
            (joinState === 'open' || joinState === 'request' || isInvited),
        canLeave: isMember && !isOwner,
        canDelete: isMember && isOwner && (group?.memberCount ?? 0) <= 1,
        hasPendingTransfer: Boolean(text(group?.transferTargetId))
    };
}

/* ------------------------------------------------------------------ */
/* 转让（桌面 `groupTransferModel` 同口径）                              */
/* ------------------------------------------------------------------ */

export const GROUP_TRANSFER_MIN_SEARCH_LENGTH = 3;
export const GROUP_TRANSFER_SEARCH_PAGE_SIZE = 100;

const TRANSFER_REQUIREMENT_KEYS = [
    'groupNotMonetized',
    'hasVRCPlus',
    'hasVerifiedEmail',
    'targetCanOwnMoreGroups',
    'targetIsGroupMember'
] as const;

const TRANSFER_REQUIREMENT_LABEL_KEYS: Record<string, string> = {
    groupNotMonetized: 'groupdetail.transfer_req_group_not_monetized',
    hasVRCPlus: 'groupdetail.transfer_req_has_vrc_plus',
    hasVerifiedEmail: 'groupdetail.transfer_req_has_verified_email',
    targetCanOwnMoreGroups:
        'groupdetail.transfer_req_target_can_own_more_groups',
    targetIsGroupMember: 'groupdetail.transfer_req_target_is_group_member'
};

const TRANSFER_REQUIREMENT_REASON_KEYS: Record<string, string> = {
    groupNotMonetized: 'groupdetail.transfer_req_group_not_monetized_reason',
    hasVRCPlus: 'groupdetail.transfer_req_has_vrc_plus_reason',
    hasVerifiedEmail: 'groupdetail.transfer_req_has_verified_email_reason',
    targetCanOwnMoreGroups:
        'groupdetail.transfer_req_target_can_own_more_groups_reason',
    targetIsGroupMember:
        'groupdetail.transfer_req_target_is_group_member_reason'
};

const TRANSFER_UNKNOWN_REQUIREMENT_LABEL_KEY =
    'groupdetail.transfer_req_unknown';

export type MobileGroupTransferRequirement = {
    key: string;
    met: boolean;
    labelKey: string;
    reasonKey: string;
    known: boolean;
};

function transferRequirementRow(
    key: string,
    value: unknown
): MobileGroupTransferRequirement {
    const known = (TRANSFER_REQUIREMENT_KEYS as readonly string[]).includes(
        key
    );
    return {
        key,
        met: Boolean(value),
        labelKey: known
            ? TRANSFER_REQUIREMENT_LABEL_KEYS[key]
            : TRANSFER_UNKNOWN_REQUIREMENT_LABEL_KEY,
        reasonKey: known ? TRANSFER_REQUIREMENT_REASON_KEYS[key] : '',
        known
    };
}

/** 解析 `TransferCheck` 返回的 JSON（`{ requirements }` 或 requirements 本体）。 */
export function parseGroupTransferRequirements(
    json: unknown
): MobileGroupTransferRequirement[] {
    const source = record(json);
    const requirements = isRecord(source.requirements)
        ? source.requirements
        : source;

    const rows: MobileGroupTransferRequirement[] = [];
    const seen = new Set<string>();
    for (const key of TRANSFER_REQUIREMENT_KEYS) {
        if (!(key in requirements)) {
            continue;
        }
        rows.push(transferRequirementRow(key, requirements[key]));
        seen.add(key);
    }
    for (const [key, value] of Object.entries(requirements)) {
        if (seen.has(key)) {
            continue;
        }
        rows.push(transferRequirementRow(key, value));
    }
    return rows;
}

/** 全部满足才允许转让（空列表 = 后端没给要求，按桌面旧版放行）。 */
export function groupTransferRequirementsMet(
    rows: readonly MobileGroupTransferRequirement[]
): boolean {
    return rows.every((row) => row.met);
}

/** 候选成员剔除群主自己（不能把群组转给自己）。 */
export function filterTransferCandidates(
    rows: readonly MobileGroupMemberRow[],
    ownerId: string
): MobileGroupMemberRow[] {
    const normalizedOwnerId = text(ownerId);
    if (!normalizedOwnerId) {
        return [...rows];
    }
    return rows.filter((row) => row.userId !== normalizedOwnerId);
}
