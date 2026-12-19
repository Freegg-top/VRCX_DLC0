// 聊天界面的纯计算：头像、时间、消息分组、链接与 @ 的识别。
//
// 不碰 store / i18n / IO，方便单测。

import { detectLink } from '@/features/link-parse/linkParseModel';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';

/** 聊天面板的两种样式：频道聊天页的完整版、放映厅右侧的精简版。 */
export type ChatDensity = 'full' | 'slim';

// ---------------------------------------------------------------------------
// 头像
// ---------------------------------------------------------------------------

/** 频道成员带回来的头像地址只接受 `https://`；其余一律用占位头像。 */
export function safeChatAvatarUrl(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!/^https:\/\//i.test(trimmed)) {
        return null;
    }
    try {
        const url = new URL(trimmed);
        return url.protocol === 'https:' ? trimmed : null;
    } catch {
        return null;
    }
}

/** 占位头像上的字：显示名的第一个字符。 */
export function avatarInitial(displayName: string): string {
    const trimmed = (displayName ?? '').trim();
    if (!trimmed) {
        return '?';
    }
    return Array.from(trimmed)[0].toUpperCase();
}

const AVATAR_GRADIENTS = [
    'linear-gradient(135deg,#4f8cff,#7b5cff)',
    'linear-gradient(135deg,#f59e0b,#ef4444)',
    'linear-gradient(135deg,#84cc16,#22c55e)',
    'linear-gradient(135deg,#6366f1,#1e3a8a)',
    'linear-gradient(135deg,#ec4899,#8b5cf6)',
    'linear-gradient(135deg,#14b8a6,#0ea5e9)'
] as const;

/** 按 user_id 稳定地挑一个占位头像的渐变。 */
export function avatarGradient(userId: string): string {
    let hash = 0;
    for (let index = 0; index < userId.length; index += 1) {
        hash = (hash * 31 + userId.charCodeAt(index)) >>> 0;
    }
    return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

// ---------------------------------------------------------------------------
// 时间
// ---------------------------------------------------------------------------

function dateTimeFormat(
    language: string | undefined,
    options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
    const locale = language?.trim() || 'en';
    try {
        return new Intl.DateTimeFormat(locale, options);
    } catch {
        return new Intl.DateTimeFormat('en', options);
    }
}

/** 消息头上的时间：`22:02`。 */
export function formatChatClock(atMs: number, language: string): string {
    return dateTimeFormat(language, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(new Date(atMs));
}

function isSameDay(leftMs: number, rightMs: number): boolean {
    return new Date(leftMs).toDateString() === new Date(rightMs).toDateString();
}

export type ChatDividerLabels = {
    today: string;
    yesterday: string;
};

/** 时间分隔线上的文字：`今天 22:02` / `昨天 22:02` / `12月18日 22:02`。 */
export function formatChatDivider(
    atMs: number,
    nowMs: number,
    language: string,
    labels: ChatDividerLabels
): string {
    const time = formatChatClock(atMs, language);
    const now = new Date(nowMs);
    if (isSameDay(atMs, nowMs)) {
        return `${labels.today} ${time}`;
    }
    const yesterday = new Date(nowMs);
    yesterday.setDate(now.getDate() - 1);
    if (isSameDay(atMs, yesterday.getTime())) {
        return `${labels.yesterday} ${time}`;
    }
    const sameYear = new Date(atMs).getFullYear() === now.getFullYear();
    return dateTimeFormat(language, {
        ...(sameYear ? {} : { year: 'numeric' }),
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(new Date(atMs));
}

// ---------------------------------------------------------------------------
// 消息分组
// ---------------------------------------------------------------------------

/** 同一个人的两条消息间隔超过这么久，就不再并成一组，并在中间插一条时间分隔线。 */
export const CHAT_GROUP_GAP_MS = 5 * 60 * 1000;

export type ChatRowKind = 'message' | 'activity' | 'removed' | 'system';

export type ChatRow = {
    key: string;
    message: ChannelChatMessage;
    kind: ChatRowKind;
    /** 这一行是否显示头像和名字（分组的第一条）。 */
    showHeader: boolean;
    /** 这一行前面是否显示时间分隔线。 */
    showTimeDivider: boolean;
    /** 这一行前面是否显示「以下为新消息」。 */
    showUnreadDivider: boolean;
};

function countsAsUnread(message: ChannelChatMessage): boolean {
    return message.pending !== true && message.removed === null;
}

function rowKey(message: ChannelChatMessage): string {
    return message.localId ? `local:${message.localId}` : `seq:${message.seq}`;
}

function rowKindOf(message: ChannelChatMessage): ChatRowKind {
    if (message.system) {
        return 'system';
    }
    if (message.removed) {
        return 'removed';
    }
    return message.kind === 'activity' ? 'activity' : 'message';
}

/**
 * 把消息列表变成要渲染的行：同一人连续发言只在第一条显示头像和名字，
 * 间隔超过 5 分钟（或跨天）插时间分隔线，未读的第一条前面插「以下为新消息」。
 *
 * - 系统行（成员进出、房主变更、戳一戳、撤回 / 删除）只是居中的灰字：不参与时间判断
 *   （不会触发时间分隔线），但会把前后同一个人的消息分成两组。
 * - 被撤回 / 删除的原消息不占行：这件事已经有系统行说明了；只有被别的消息引用时才留一行，
 *   好让引用条有地方可跳。
 * - 活动卡片不带头像，也会让后面同一个人的消息重新开始一组。
 */
export function buildChatRows(
    messages: readonly ChannelChatMessage[],
    lastReadSeq: number
): ChatRow[] {
    const quotedSeqs = new Set<number>();
    for (const message of messages) {
        if (message.replyTo != null) {
            quotedSeqs.add(message.replyTo);
        }
    }

    let firstUnreadIndex = -1;
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        if (countsAsUnread(message) && message.seq > lastReadSeq) {
            firstUnreadIndex = index;
            break;
        }
    }

    const rows: ChatRow[] = [];
    let previous: ChannelChatMessage | null = null;
    let previousKind: ChatRowKind | null = null;
    /** 最近一条参与时间判断的消息（系统行不算）。 */
    let lastTimed: ChannelChatMessage | null = null;
    let unreadDividerPending = false;
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        const kind = rowKindOf(message);
        if (index === firstUnreadIndex) {
            unreadDividerPending = true;
        }
        if (kind === 'removed' && !quotedSeqs.has(message.seq)) {
            continue;
        }

        const showUnreadDivider = unreadDividerPending;
        unreadDividerPending = false;
        const showTimeDivider =
            kind !== 'system' &&
            lastTimed !== null &&
            (message.atMs - lastTimed.atMs > CHAT_GROUP_GAP_MS ||
                !isSameDay(lastTimed.atMs, message.atMs));
        const continues =
            previous !== null &&
            previousKind === 'message' &&
            kind === 'message' &&
            previous.fromUserId === message.fromUserId &&
            message.replyTo == null &&
            !showTimeDivider &&
            !showUnreadDivider;
        rows.push({
            key: rowKey(message),
            message,
            kind,
            showHeader: kind === 'message' && !continues,
            showTimeDivider,
            showUnreadDivider
        });
        previous = message;
        previousKind = kind;
        if (kind !== 'system') {
            lastTimed = message;
        }
    }
    return rows;
}

// ---------------------------------------------------------------------------
// 正文里的链接与 @
// ---------------------------------------------------------------------------

export type ChatMentionTarget = {
    userId: string;
    name: string;
};

export type ChatTextToken =
    | { type: 'text'; value: string }
    | { type: 'link'; value: string; href: string }
    | { type: 'mention'; value: string; userId: string };

type Span = { start: number; end: number };

/**
 * 认地址：带协议的整段地址；不带协议时只认 B 站与网易云（分享文案里经常省掉协议），
 * 免得把 `v1.2`、文件名之类的东西当成链接。
 */
const URL_TOKEN_PATTERN =
    /https?:\/\/[^\s"'<>]+|(?:www\.|m\.)?(?:bilibili\.com|b23\.tv|music\.163\.com|y\.music\.163\.com)(?::\d{1,5})?(?:\/[^\s"'<>]*)?/gi;
const TRAILING_PUNCTUATION_PATTERN =
    /[)\]}>,.!?;:'"，。！？；：、）】》」』]+$/;
const BARE_BVID_PATTERN = /BV[0-9A-Za-z]{10}/g;
const WORD_CHARACTER_PATTERN = /[A-Za-z0-9@._/-]/;

export type ChatUrlToken = {
    value: string;
    href: string;
    start: number;
    end: number;
};

/** 文本里的地址，按出现顺序。 */
export function findChatUrlTokens(text: string): ChatUrlToken[] {
    const tokens: ChatUrlToken[] = [];
    for (const match of text.matchAll(URL_TOKEN_PATTERN)) {
        const raw = match[0];
        const start = match.index ?? 0;
        const before = start > 0 ? text[start - 1] : '';
        const hasScheme = /^https?:\/\//i.test(raw);
        if (!hasScheme && before && WORD_CHARACTER_PATTERN.test(before)) {
            continue;
        }
        const value = raw.replace(TRAILING_PUNCTUATION_PATTERN, '');
        if (!value) {
            continue;
        }
        tokens.push({
            value,
            href: hasScheme ? value : `https://${value}`,
            start,
            end: start + value.length
        });
    }
    return tokens;
}

function findMentionSpans(text: string, target: ChatMentionTarget): Span[] {
    if (!target.name) {
        return [];
    }
    const needle = `@${target.name}`;
    const spans: Span[] = [];
    let index = text.indexOf(needle);
    while (index >= 0) {
        const before = index > 0 ? text[index - 1] : '';
        if (!before || !WORD_CHARACTER_PATTERN.test(before)) {
            spans.push({ start: index, end: index + needle.length });
        }
        index = text.indexOf(needle, index + needle.length);
    }
    return spans;
}

/** 把正文切成普通文字 / 链接 / @ 胶囊三段。 */
export function tokenizeChatText(
    text: string,
    mentions: readonly ChatMentionTarget[]
): ChatTextToken[] {
    const urlTokens = findChatUrlTokens(text);
    const marks: Array<Span & { token: ChatTextToken }> = [];
    for (const url of urlTokens) {
        marks.push({
            start: url.start,
            end: url.end,
            token: { type: 'link', value: url.value, href: url.href }
        });
    }
    for (const target of mentions) {
        for (const span of findMentionSpans(text, target)) {
            const insideUrl = urlTokens.some(
                (url) => span.start < url.end && url.start < span.end
            );
            if (insideUrl) {
                continue;
            }
            marks.push({
                start: span.start,
                end: span.end,
                token: {
                    type: 'mention',
                    value: text.slice(span.start, span.end),
                    userId: target.userId
                }
            });
        }
    }
    marks.sort((left, right) => left.start - right.start);

    const tokens: ChatTextToken[] = [];
    let cursor = 0;
    for (const mark of marks) {
        if (mark.start < cursor) {
            continue;
        }
        if (mark.start > cursor) {
            tokens.push({
                type: 'text',
                value: text.slice(cursor, mark.start)
            });
        }
        tokens.push(mark.token);
        cursor = mark.end;
    }
    if (cursor < text.length) {
        tokens.push({ type: 'text', value: text.slice(cursor) });
    }
    return tokens;
}

/** 正文里 @ 了哪些成员（发送时随消息一起交给控制器）。 */
export function matchChatMentionUserIds(
    text: string,
    targets: readonly ChatMentionTarget[]
): string[] {
    return targets
        .filter((target) => findMentionSpans(text, target).length > 0)
        .map((target) => target.userId);
}

/** 引用条 / 回复预览里显示的原文：图片与活动卡片没有文字，给一句说明。 */
export function chatQuotePreviewText(
    message: ChannelChatMessage | undefined,
    t: (key: string) => string
): string {
    if (!message) {
        return t('view.channel.chat.quote_missing');
    }
    if (message.removed) {
        return t('view.channel.chat.quote_removed');
    }
    if (message.kind === 'image') {
        return t('view.channel.chat.quote_image');
    }
    if (message.kind === 'activity') {
        return t('view.channel.chat.quote_activity');
    }
    return message.text ?? '';
}

export type ChatLinkCard =
    | {
          kind: 'bili';
          key: string;
          url: string;
          bvid: string | null;
          shortLink: boolean;
      }
    | {
          kind: 'netease';
          key: string;
          url: string;
          itemKind: 'song' | 'playlist';
      };

/**
 * 正文里值得做成卡片的链接：B 站视频（长链、短链、裸 BV 号）与网易云歌曲 / 歌单。
 * 归类规则直接复用「解析链接」的识别（`detectLink`），这里只负责逐个地址去看。
 */
export function detectChatLinkCards(text: string): ChatLinkCard[] {
    const cards: ChatLinkCard[] = [];
    const seen = new Set<string>();
    const push = (card: ChatLinkCard) => {
        if (seen.has(card.key)) {
            return;
        }
        seen.add(card.key);
        cards.push(card);
    };

    const urlTokens = findChatUrlTokens(text);
    for (const token of urlTokens) {
        const detected = detectLink(token.value);
        if (detected.kind === 'bili-video') {
            push({
                kind: 'bili',
                key: `bili:${detected.bvid ?? token.href}`,
                url: token.href,
                bvid: detected.bvid,
                shortLink: detected.shortLink
            });
        } else if (
            detected.kind === 'netease-song' ||
            detected.kind === 'netease-playlist'
        ) {
            push({
                kind: 'netease',
                key: `netease:${detected.kind}:${detected.id}`,
                url: token.href,
                itemKind: detected.kind === 'netease-song' ? 'song' : 'playlist'
            });
        }
    }

    for (const match of text.matchAll(BARE_BVID_PATTERN)) {
        const value = match[0];
        const start = match.index ?? 0;
        const insideUrl = urlTokens.some(
            (token) => start < token.end && token.start < start + value.length
        );
        if (insideUrl) {
            continue;
        }
        push({
            kind: 'bili',
            key: `bili:${value}`,
            url: `https://www.bilibili.com/video/${value}`,
            bvid: value,
            shortLink: false
        });
    }
    return cards;
}

/** 链接卡片副标题里用的主机名（去掉 `www.`）。 */ export function chatLinkHost(
    url: string
): string {
    try {
        return new URL(url).hostname.replace(/^www\./i, '');
    } catch {
        return url;
    }
}

/** 去掉协议与查询串的链接文字（取不到标题时显示）。 */
export function chatLinkLabel(url: string): string {
    return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
}

/** 秒 → `m:ss` / `h:mm:ss`。 */
export function formatChatDuration(durationMs: number): string {
    const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    return hours > 0
        ? `${hours}:${pad(minutes)}:${pad(seconds)}`
        : `${minutes}:${pad(seconds)}`;
}
