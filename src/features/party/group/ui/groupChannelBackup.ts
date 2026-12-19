// 群组频道聊天记录备份的内容：文件名、JSON 数据文件、可直接打开阅读的 HTML 页面。
//
// 纯计算，不碰 IO：真正落盘在 `groupChannelBackupFiles.ts`。
// 两个文件都不含图片字节（只有图片占位信息），也不含任何凭证 —— 消息按约定的字段
// 逐个字段抄一遍，服务器多给的字段（万一夹带凭证）不会进备份。

import { formatChatClock } from '@/features/party/chat/chatUtils';

import type {
    GroupCard,
    GroupChannelInfo,
    GroupChannelMessage,
    GroupChannelSender
} from './core';
import {
    groupChannelQuoteText,
    groupChannelRoleKey
} from './groupChannelUiUtils';

/** 备份的 JSON 数据文件长这样。 */
export type GroupChannelBackupPayload = {
    /** 导出时刻（毫秒）。 */
    exportedAt: number;
    channel: GroupChannelInfo;
    messageCount: number;
    messages: GroupChannelMessage[];
};

/** 备份页面上的文案：直接传界面的 `t`。 */
export type GroupChannelBackupTranslate = (
    key: string,
    options?: Record<string, unknown>
) => string;

export type GroupChannelBackupHtmlOptions = {
    language: string;
    translate: GroupChannelBackupTranslate;
    /** 这份备份是不是只包含最近的一部分（聊天记录太多、翻页到上限）。 */
    truncated?: boolean;
};

/** 文件名里不能出现的字符（Windows 最严，按它来）。 */
const ILLEGAL_FILE_NAME_CHARS = /[\\/:*?"<>|]/;
const MAX_BASE_NAME_LENGTH = 60;

/** 群组名 → 可以放进文件名的样子：非法字符与控制字符换成下划线。 */
function toFileNamePart(value: string): string {
    let out = '';
    for (const char of value) {
        const code = char.codePointAt(0) ?? 0;
        out += code < 0x20 || ILLEGAL_FILE_NAME_CHARS.test(char) ? '_' : char;
    }
    return out;
}

/**
 * 备份文件的基础名：`<群组名>-<yyyyMMdd-HHmm>`（本地时间）。
 * 群组名里的非法字符换成下划线；群组名为空时退回 `channel`。
 */
export function groupChannelBackupBaseName(
    groupName: string,
    at: Date
): string {
    const cleaned = toFileNamePart(String(groupName ?? ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_BASE_NAME_LENGTH)
        .trim();
    const name = cleaned || 'channel';
    const pad = (value: number) => String(value).padStart(2, '0');
    const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
    return `${name}-${stamp}`;
}

function textOf(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

function numberOf(value: unknown, fallback = 0): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/** 发送者只保留约定里的字段。 */
function sanitizeSender(sender: GroupChannelSender): GroupChannelSender {
    const role =
        sender?.role === 'owner' || sender?.role === 'manager'
            ? sender.role
            : 'member';
    return {
        userId: textOf(sender?.userId),
        displayName: textOf(sender?.displayName),
        avatarUrl: sender?.avatarUrl ? textOf(sender.avatarUrl) : null,
        role
    };
}

function sanitizeCard(card: GroupCard | null): GroupCard | null {
    if (!card) {
        return null;
    }
    const type =
        card.type === 'instance' || card.type === 'event'
            ? card.type
            : 'announcement';
    return {
        type,
        key: textOf(card.key),
        title: textOf(card.title),
        text: textOf(card.text),
        location: card.location ? textOf(card.location) : null,
        worldId: card.worldId ? textOf(card.worldId) : null,
        worldName: card.worldName ? textOf(card.worldName) : null,
        atMs: numberOf(card.atMs)
    };
}

/** 一条消息只保留约定里的字段：没有图片字节，也没有服务器多给的东西。 */
export function sanitizeGroupChannelMessage(
    message: GroupChannelMessage
): GroupChannelMessage {
    const kind =
        message?.kind === 'image' ||
        message?.kind === 'card' ||
        message?.kind === 'system'
            ? message.kind
            : 'text';
    const removed =
        message?.removed === 'recalled' || message?.removed === 'deleted'
            ? message.removed
            : null;
    const reactions: Record<string, string[]> = {};
    for (const [emoji, userIds] of Object.entries(message?.reactions ?? {})) {
        if (Array.isArray(userIds)) {
            reactions[emoji] = userIds.map((userId) => textOf(userId));
        }
    }
    return {
        seq: numberOf(message?.seq),
        atMs: numberOf(message?.atMs),
        from: sanitizeSender(message?.from),
        kind,
        text: textOf(message?.text),
        image: message?.image
            ? {
                  imageId: textOf(message.image.imageId),
                  mime: textOf(message.image.mime),
                  width: numberOf(message.image.width),
                  height: numberOf(message.image.height),
                  expired: Boolean(message.image.expired)
              }
            : null,
        card: sanitizeCard(message?.card ?? null),
        replyTo:
            message?.replyTo === null || message?.replyTo === undefined
                ? null
                : numberOf(message.replyTo),
        mentions: Array.isArray(message?.mentions)
            ? message.mentions.map((userId) => textOf(userId))
            : [],
        reactions,
        removed
    };
}

/** 按 seq 升序排好（服务器本来就升序，这里只是保险）。 */
function sortMessages(
    messages: readonly GroupChannelMessage[]
): GroupChannelMessage[] {
    return messages
        .slice()
        .sort((left, right) => numberOf(left?.seq) - numberOf(right?.seq));
}

/** 备份数据文件的内容（缩进 2 格，方便直接打开看）。 */
export function buildGroupChannelBackupJson(
    payload: GroupChannelBackupPayload
): string {
    return `${JSON.stringify(payload, null, 2)}\n`;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isSameDay(leftMs: number, rightMs: number): boolean {
    return new Date(leftMs).toDateString() === new Date(rightMs).toDateString();
}

/** 日期分隔线上的文字：`2026年12月19日`。 */
function formatDay(atMs: number, language: string): string {
    try {
        return new Intl.DateTimeFormat(language, {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        }).format(new Date(atMs));
    } catch {
        return new Date(atMs).toDateString();
    }
}

function formatExportedAt(atMs: number, language: string): string {
    try {
        return new Intl.DateTimeFormat(language, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(new Date(atMs));
    } catch {
        return new Date(atMs).toISOString();
    }
}

const PAGE_STYLE = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
    margin: 0;
    padding: 24px 16px 48px;
    background: #16171b;
    color: #e6e7ea;
    font-family: -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
    font-size: 14px;
    line-height: 1.6;
}
main { max-width: 760px; margin: 0 auto; }
header { border-bottom: 1px solid #2b2d34; padding-bottom: 14px; margin-bottom: 18px; }
h1 { margin: 0; font-size: 18px; font-weight: 600; }
.sub { margin: 6px 0 0; color: #9a9ca6; font-size: 12px; }
.warn { margin: 10px 0 0; padding: 8px 10px; border-radius: 8px; background: rgba(245, 158, 11, .14); color: #f59e0b; font-size: 12px; }
.day { margin: 22px 0 10px; text-align: center; color: #7c7f8a; font-size: 12px; }
.msg { padding: 6px 0; }
.meta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9a9ca6; }
.name { color: #f2f3f5; font-size: 13px; font-weight: 500; }
.badge { display: inline-flex; align-items: center; height: 16px; padding: 0 4px; border-radius: 4px; font-size: 10px; font-weight: 500; }
.badge.owner { background: rgba(245, 158, 11, .16); color: #f59e0b; }
.badge.manager { background: rgba(79, 140, 255, .16); color: #4f8cff; }
.text { white-space: pre-wrap; word-break: break-word; }
.reply { margin: 2px 0 4px; padding-left: 8px; border-left: 2px solid #3a3d46; color: #9a9ca6; font-size: 12px; }
.card { margin-top: 4px; padding: 10px 12px; border: 1px solid #2b2d34; border-radius: 10px; background: #1d1f25; }
.card-type { color: #7c7f8a; font-size: 11px; }
.card-title { margin-top: 2px; font-weight: 600; }
.card-text { margin-top: 2px; white-space: pre-wrap; word-break: break-word; color: #c9cbd2; }
.card-extra { margin-top: 4px; color: #9a9ca6; font-size: 12px; }
.image { margin-top: 4px; padding: 10px 12px; border: 1px dashed #3a3d46; border-radius: 10px; color: #9a9ca6; font-size: 12px; }
.reactions { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 6px; }
.pill { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border: 1px solid #2b2d34; border-radius: 999px; background: #1d1f25; color: #c9cbd2; font-size: 11px; }
.notice { margin: 10px 0; text-align: center; color: #7c7f8a; font-size: 12px; }
footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid #2b2d34; color: #7c7f8a; font-size: 11px; }
`.trim();

function roleBadgeHtml(
    role: GroupChannelSender['role'],
    translate: GroupChannelBackupTranslate
): string {
    const key = groupChannelRoleKey(role);
    if (!key) {
        return '';
    }
    const label = translate(key);
    return `<span class="badge ${role}">${escapeHtml(label)}</span>`;
}

function cardHtml(
    card: GroupCard,
    translate: GroupChannelBackupTranslate
): string {
    const typeKey = `view.channel_group.card.${card.type}`;
    const parts = [
        `<div class="card-type">${escapeHtml(translate(typeKey))}</div>`,
        `<div class="card-title">${escapeHtml(card.title)}</div>`
    ];
    if (card.text) {
        parts.push(`<div class="card-text">${escapeHtml(card.text)}</div>`);
    }
    if (card.worldName) {
        parts.push(
            `<div class="card-extra">${escapeHtml(card.worldName)}</div>`
        );
    }
    return `<div class="card">${parts.join('')}</div>`;
}

function imageHtml(
    message: GroupChannelMessage,
    translate: GroupChannelBackupTranslate
): string {
    const image = message.image;
    const label = translate('view.channel_group.backup_image');
    if (image?.expired) {
        const expired = translate('view.channel.chat.image_expired');
        return `<div class="image">${escapeHtml(label)} · ${escapeHtml(expired)}</div>`;
    }
    const size =
        image && image.width && image.height
            ? ` ${image.width}×${image.height}`
            : '';
    return `<div class="image">${escapeHtml(label)}${escapeHtml(size)}</div>`;
}

function reactionsHtml(
    message: GroupChannelMessage,
    translate: GroupChannelBackupTranslate
): string {
    const pills: string[] = [];
    for (const [emoji, userIds] of Object.entries(message.reactions ?? {})) {
        if (!Array.isArray(userIds) || !userIds.length) {
            continue;
        }
        const label = translate(`view.channel.chat.reaction_${emoji}`);
        pills.push(
            `<span class="pill">${escapeHtml(label)} ${userIds.length}</span>`
        );
    }
    return pills.length ? `<div class="reactions">${pills.join('')}</div>` : '';
}

function messageHtml(
    message: GroupChannelMessage,
    translate: GroupChannelBackupTranslate,
    language: string,
    bySeq: ReadonlyMap<number, GroupChannelMessage>
): string {
    if (message.removed) {
        const text =
            message.removed === 'recalled'
                ? translate('view.channel_group.message.recalled', {
                      name: message.from.displayName || message.from.userId
                  })
                : translate('view.channel_group.message.deleted');
        return `<div class="notice">${escapeHtml(text)}</div>`;
    }
    if (message.kind === 'system') {
        return `<div class="notice">${escapeHtml(message.text)}</div>`;
    }

    const displayName = message.from.displayName || message.from.userId;
    const parts = [
        '<article class="msg">',
        '<div class="meta">',
        `<span class="name">${escapeHtml(displayName)}</span>`,
        roleBadgeHtml(message.from.role, translate),
        `<time>${escapeHtml(formatChatClock(message.atMs, language))}</time>`,
        '</div>'
    ];
    if (message.replyTo !== null) {
        // 引用：能找到原文就写成「谁：原文」，找不到只留编号。
        const target = bySeq.get(message.replyTo);
        const replyText = target
            ? translate('view.channel.chat.quote_line', {
                  name: target.from.displayName || target.from.userId,
                  text: groupChannelQuoteText(target, translate)
              })
            : `#${message.replyTo}`;
        parts.push(`<div class="reply">${escapeHtml(replyText)}</div>`);
    }
    if (message.kind === 'image') {
        parts.push(imageHtml(message, translate));
    } else if (message.kind === 'card' && message.card) {
        parts.push(cardHtml(message.card, translate));
    } else {
        parts.push(`<div class="text">${escapeHtml(message.text)}</div>`);
    }
    parts.push(reactionsHtml(message, translate));
    parts.push('</article>');
    return parts.join('');
}

/**
 * 备份的阅读页：自包含（样式内联）、深色主题，所有文字都转义过，
 * 双击就能用浏览器打开。
 */
export function buildGroupChannelBackupHtml(
    payload: GroupChannelBackupPayload,
    options: GroupChannelBackupHtmlOptions
): string {
    const { language, translate } = options;
    const messages = sortMessages(payload.messages ?? []);
    const title = payload.channel?.title || payload.channel?.groupName || '';
    const groupName = payload.channel?.groupName || '';

    const rows: string[] = [];
    const bySeq = new Map<number, GroupChannelMessage>();
    for (const message of messages) {
        bySeq.set(message.seq, message);
    }
    let previous: GroupChannelMessage | null = null;
    for (const message of messages) {
        if (!previous || !isSameDay(previous.atMs, message.atMs)) {
            rows.push(
                `<div class="day">${escapeHtml(formatDay(message.atMs, language))}</div>`
            );
        }
        rows.push(messageHtml(message, translate, language, bySeq));
        previous = message;
    }
    if (!messages.length) {
        rows.push(
            `<div class="notice">${escapeHtml(translate('view.channel_group.list.empty'))}</div>`
        );
    }

    const subParts = [
        groupName,
        formatExportedAt(payload.exportedAt, language)
    ];
    const countText = translate('view.channel_group.backup_html_messages', {
        count: messages.length
    });
    subParts.push(countText);

    const html = [
        '<!doctype html>',
        `<html lang="${escapeHtml(language)}">`,
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(title)}</title>`,
        `<style>${PAGE_STYLE}</style>`,
        '</head>',
        '<body>',
        '<main>',
        '<header>',
        `<h1>${escapeHtml(title)}</h1>`,
        `<p class="sub">${escapeHtml(subParts.filter(Boolean).join(' · '))}</p>`,
        options.truncated
            ? `<p class="warn">${escapeHtml(translate('view.channel_group.backup_truncated_saved'))}</p>`
            : '',
        '</header>',
        rows.join('\n'),
        `<footer>${escapeHtml(translate('view.channel_group.backup_html_footer'))}</footer>`,
        '</main>',
        '</body>',
        '</html>',
        ''
    ];
    return html.join('\n');
}
