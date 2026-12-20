// 群组频道界面的纯计算：消息分组成行、角色、回应、引用预览、错误码文案。
//
// 不碰 store / IO，方便单测。头像、时间这些低层规则直接复用频道聊天（`chat/chatUtils.ts`）。

import type {
    ChannelMember,
    ChannelReaction,
    ChannelReactionKind
} from '@/features/party/channel/channelProtocol';
import { CHANNEL_REACTION_KINDS } from '@/features/party/channel/channelProtocol';
import { CHAT_GROUP_GAP_MS } from '@/features/party/chat/chatUtils';

import type {
    GroupChannelMessage,
    GroupChannelPresent,
    GroupChannelRole,
    GroupChannelSnapshot
} from './core';

/** store 里 `active` 的形状（契约 §5）；界面组件按这个结构接收。 */
export type GroupChannelActiveView = {
    groupId: string;
    snapshot: GroupChannelSnapshot;
    messages: Record<number, GroupChannelMessage>;
    order: number[];
    present: GroupChannelPresent[];
    hasOlder: boolean;
    loadingOlder: boolean;
    unread: number;
};

/** 一条消息在列表里怎么渲染。 */
export type GroupChannelRow = {
    key: string;
    message: GroupChannelMessage;
    /** 这一行是否显示头像、名字、角色标记与时间（同一人连续发言只在第一条显示）。 */
    showHeader: boolean;
    /** 这一行前面是否显示时间分隔线。 */
    showTimeDivider: boolean;
    /** 这一行前面是否显示「以下为新消息」。 */
    showUnreadDivider: boolean;
};

function isSameDay(leftMs: number, rightMs: number): boolean {
    return new Date(leftMs).toDateString() === new Date(rightMs).toDateString();
}

/** 消息是不是「还没读到的」：被撤回 / 删除的不算。 */
function countsAsUnread(message: GroupChannelMessage): boolean {
    return message.removed === null;
}

/** 这一行本身是不是「居中灰字」（系统行、被撤回 / 删除的消息）。 */
export function isGroupChannelNotice(message: GroupChannelMessage): boolean {
    return message.kind === 'system' || message.removed !== null;
}

/**
 * 把消息列表变成要渲染的行：
 * - 同一人连续发言（间隔不超过 5 分钟、不跨天、不是引用回复）只在第一条显示头像和名字；
 * - 间隔过长或跨天插一条时间分隔线；
 * - 未读的第一条前面插「以下为新消息」。
 */
export function buildGroupChannelRows(
    messages: readonly GroupChannelMessage[],
    lastReadSeq: number
): GroupChannelRow[] {
    let firstUnreadIndex = -1;
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        if (countsAsUnread(message) && message.seq > lastReadSeq) {
            firstUnreadIndex = index;
            break;
        }
    }

    const rows: GroupChannelRow[] = [];
    let previous: GroupChannelMessage | null = null;
    let lastTimed: GroupChannelMessage | null = null;
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        const notice = isGroupChannelNotice(message);
        const showUnreadDivider = index === firstUnreadIndex;
        const showTimeDivider =
            !notice &&
            lastTimed !== null &&
            (message.atMs - lastTimed.atMs > CHAT_GROUP_GAP_MS ||
                !isSameDay(lastTimed.atMs, message.atMs));
        const continues =
            previous !== null &&
            !isGroupChannelNotice(previous) &&
            !notice &&
            previous.from.userId === message.from.userId &&
            message.replyTo === null &&
            !showTimeDivider &&
            !showUnreadDivider;
        rows.push({
            key: `seq:${message.seq}`,
            message,
            showHeader: !notice && !continues,
            showTimeDivider,
            showUnreadDivider
        });
        previous = message;
        if (!notice) {
            lastTimed = message;
        }
    }
    return rows;
}

/** 角色标记的文案键（群主 / 管理员；普通成员不显示标记）。 */
export function groupChannelRoleKey(role: GroupChannelRole): string | null {
    if (role === 'owner') {
        return 'view.channel_group.message.role_owner';
    }
    if (role === 'manager') {
        return 'view.channel_group.message.role_manager';
    }
    return null;
}

/** 我能不能管人（禁言 / 封禁 / 删别人的消息 / 置顶）。 */
export function isGroupChannelModerator(
    role: GroupChannelRole | null
): boolean {
    return role === 'owner' || role === 'manager';
}

/**
 * 能不能对这个人动手：群主能动任何人；管理员只能动普通成员。
 */
export function canModerateGroupChannelMember(
    myRole: GroupChannelRole | null,
    targetRole: GroupChannelRole
): boolean {
    if (myRole === 'owner') {
        return true;
    }
    if (myRole === 'manager') {
        return targetRole === 'member';
    }
    return false;
}

/**
 * 禁言解除时间：`12月19日 18:30`（按界面语言）。
 */
export function groupChannelMutedUntilText(
    untilMs: number,
    language: string
): string {
    try {
        return new Intl.DateTimeFormat(language, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(new Date(untilMs));
    } catch {
        return new Date(untilMs).toLocaleString();
    }
}

/** 消息上的回应（`表情 -> userId 列表`）→ 频道聊天那套胶囊要的结构，顺序固定。 */
export function groupChannelReactions(
    message: GroupChannelMessage
): ChannelReaction[] {
    const reactions = message.reactions ?? {};
    const rows: ChannelReaction[] = [];
    for (const kind of CHANNEL_REACTION_KINDS) {
        const userIds = reactions[kind];
        if (Array.isArray(userIds) && userIds.length) {
            rows.push({ kind, count: userIds.length, userIds });
        }
    }
    return rows;
}

/** 这个表情我点过没有。 */
export function hasGroupChannelReaction(
    message: GroupChannelMessage,
    kind: ChannelReactionKind,
    myUserId: string | null
): boolean {
    if (!myUserId) {
        return false;
    }
    return (message.reactions?.[kind] ?? []).includes(myUserId);
}

/** 在线成员 → 现有输入区（`ChatComposer`）认的成员结构（它只用到 userId 与 displayName）。 */
export function groupChannelComposerMembers(
    present: readonly GroupChannelPresent[]
): ChannelMember[] {
    return present.map((member) => ({
        userId: member.userId,
        displayName: member.displayName,
        avatarUrl: member.avatarUrl ?? '',
        joinedAtMs: 0,
        role: member.role === 'owner' ? 'host' : 'member',
        stage: null,
        report: null,
        synced: true
    }));
}

/** 引用条 / 回复预览里显示的原文。 */
export function groupChannelQuoteText(
    message: GroupChannelMessage | undefined,
    t: (key: string) => string
): string {
    if (!message) {
        return t('view.channel_group.message.quote_missing');
    }
    if (message.removed) {
        return t('view.channel_group.message.quote_removed');
    }
    if (message.kind === 'image') {
        return t('view.channel_group.message.quote_image');
    }
    if (message.kind === 'card') {
        return (
            message.card?.title || t('view.channel_group.message.quote_card')
        );
    }
    if (message.kind === 'system') {
        return message.text || t('view.channel_group.message.quote_missing');
    }
    return message.text ?? '';
}

// ---------------------------------------------------------------------------
// 错误码
// ---------------------------------------------------------------------------

/** 已知错误码（界面有对应文案）；其余一律落到 `unknown`。 */
const GROUP_CHANNEL_ERROR_CODES = new Set([
    'not_logged_in',
    'not_configured',
    'unauthorized',
    'rate_limited',
    'not_found',
    'forbidden',
    'too_large',
    'busy',
    'verify_unavailable',
    'verify_timeout',
    'already_exists',
    'not_a_member',
    'banned',
    'muted',
    'creator_not_owner',
    'presence_disabled',
    'reverify_required',
    'export_truncated',
    'host_only',
    'not_in_stage',
    'network'
]);

/** 错误码 → 文案键。 */
export function groupChannelErrorKey(code: string | null | undefined): string {
    const normalized = String(code ?? '').trim();
    return GROUP_CHANNEL_ERROR_CODES.has(normalized)
        ? `view.channel_group.errors.${normalized}`
        : 'view.channel_group.errors.unknown';
}

/** 从控制器抛出来的异常里认错误码（`code` / `kind` 字段），认不出返回 null。 */
export function groupChannelErrorCodeOf(error: unknown): string | null {
    if (!error || typeof error !== 'object') {
        return null;
    }
    const record = error as { code?: unknown; kind?: unknown };
    const code = record.code ?? record.kind;
    return typeof code === 'string' && code ? code : null;
}

/** 「邀请进入频道」失败时专门给一句话的三种原因（约定 §9）。 */
const CHANNEL_INVITE_ERROR_KEYS: Record<string, string> = {
    target_offline: 'view.channel_group.invite_target_offline',
    target_outdated: 'view.channel_group.invite_target_outdated',
    target_banned: 'view.channel_group.invite_target_banned'
};

/**
 * 频道邀请失败的原因 → 文案键：三种专门的原因各有一句话，其余走通用错误文案。
 * 邀请浮层与「按用户 ID 邀请」共用这一份映射。
 */
export function groupChannelInviteErrorKey(
    code: string | null | undefined
): string {
    const normalized = String(code ?? '').trim();
    return (
        CHANNEL_INVITE_ERROR_KEYS[normalized] ??
        groupChannelErrorKey(normalized)
    );
}
