// 群组频道卡片的载荷构造（纯函数：不碰网络、存储与界面状态）。
//
// 三种卡片（约定 §2）：
//   - 公告：key = 公告 id，标题 / 正文取群组资料里的 `announcement`；
//   - 开房：key = location + 开房时间（取整到分钟），带 location 才显示「加入」；
//   - 活动：key = 活动 id（拿不到就用通知 id），标题 / 正文取通知里的活动信息。
//
// 读法都刻意写得宽容：VRChat 的通知与实例对象字段时多时少，认不出来的就返回 `null`，
// 由调用方跳过这一条，绝不抛异常。

import type { GroupInstanceRecord } from '@/domain/entities/group';
import {
    groupInstanceGroupId,
    groupInstanceLocation,
    isOpenGroupInstance
} from '@/domain/instances/groupInstanceFacts';
import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';
import { hasGroupIdPrefix } from '@/shared/constants/vrchatIds';
import { parseLocation } from '@/shared/utils/location';
import { isRecord } from '@/shared/utils/record';

import type { GroupCard } from '../groupChannelProtocol';

/** 卡片标题的长度上限（约定 §2：≤ 120 字）。 */
export const GROUP_CARD_MAX_TITLE_CHARS = 120;

/** 卡片正文的长度上限（约定 §2：≤ 1000 字）。 */
export const GROUP_CARD_MAX_TEXT_CHARS = 1000;

/** 群组资料里的当前公告。 */
export type GroupAnnouncement = {
    id: string;
    title: string;
    content: string;
    /** VRChat 的原始值（ISO 字符串；解析不了就退回调用方给的当前时间）。 */
    createdAt: unknown;
};

/** 群组实例投影里一条「刚开的房」。 */
export type GroupInstanceOpened = {
    groupId: string;
    location: string;
    worldId: string;
    worldName: string;
    openedAtMs: number;
};

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function firstText(...values: unknown[]): string {
    for (const value of values) {
        const normalized = text(value);
        if (normalized) {
            return normalized;
        }
    }
    return '';
}

function clamp(value: string, max: number): string {
    return value.slice(0, max);
}

/** 时间戳：ISO 字符串，或秒 / 毫秒的数字；认不出来返回 `fallbackMs`。 */
export function parseCardAtMs(value: unknown, fallbackMs: number): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (value >= 1e12) {
            return value;
        }
        return value >= 1e9 ? value * 1000 : fallbackMs;
    }
    const parsed = Date.parse(text(value));
    return Number.isFinite(parsed) ? parsed : fallbackMs;
}

/** 群组资料（`appVrchatGroupGet` 的 json）里的公告；没有公告或没有 id 返回 `null`。 */
export function readGroupAnnouncement(json: unknown): GroupAnnouncement | null {
    if (!isRecord(json)) {
        return null;
    }
    const raw = isRecord(json.announcement) ? json.announcement : null;
    if (!raw) {
        return null;
    }
    const id = text(raw.id);
    if (!id) {
        return null;
    }
    return {
        id,
        title: text(raw.title),
        content: firstText(raw.content, raw.message, raw.text),
        createdAt: raw.createdAt ?? raw.created_at ?? null
    };
}

/** 公告卡片。 */
export function buildAnnouncementCard(
    announcement: GroupAnnouncement,
    nowMs: number
): GroupCard | null {
    if (!announcement.id) {
        return null;
    }
    return {
        type: 'announcement',
        key: announcement.id,
        title: clamp(announcement.title, GROUP_CARD_MAX_TITLE_CHARS),
        text: clamp(announcement.content, GROUP_CARD_MAX_TEXT_CHARS),
        location: null,
        worldId: null,
        worldName: null,
        atMs: parseCardAtMs(announcement.createdAt, nowMs)
    };
}

/**
 * 群组实例投影里的一条实例 → 「刚开的房」。
 * 已经关闭的实例、认不出群组或 location 的都返回 `null`。
 */
export function readGroupInstanceOpened(
    raw: unknown,
    fallbackAtMs: number
): GroupInstanceOpened | null {
    if (!isRecord(raw)) {
        return null;
    }
    const instance = raw as GroupInstanceRecord;
    if (!isOpenGroupInstance(instance)) {
        return null;
    }
    const location = groupInstanceLocation(instance).trim();
    const groupId = groupInstanceGroupId(instance);
    if (!location || !groupId) {
        return null;
    }
    const world = isRecord(instance.world) ? instance.world : null;
    const nested = isRecord(instance.instance) ? instance.instance : null;
    const nestedWorld = nested && isRecord(nested.world) ? nested.world : null;
    return {
        groupId,
        location,
        worldId: firstText(
            instance.worldId,
            world?.id,
            parseLocation(location).worldId
        ),
        worldName: firstText(
            instance.worldName,
            world?.name,
            world?.displayName,
            nestedWorld?.name,
            nestedWorld?.displayName
        ),
        openedAtMs: parseCardAtMs(
            instance.createdAt ?? nested?.createdAt,
            fallbackAtMs
        )
    };
}

/** 开房卡片的去重键：location + 开房时间（取整到分钟）。 */
export function instanceCardKey(location: string, openedAtMs: number): string {
    return `${location}:${Math.floor(openedAtMs / 60_000)}`;
}

/** 开房卡片。世界名拿不到时用 location 里的世界 id 当标题。 */
export function buildInstanceCard(
    opened: GroupInstanceOpened,
    body: string
): GroupCard | null {
    if (!opened.location) {
        return null;
    }
    const title = clamp(
        opened.worldName || opened.worldId,
        GROUP_CARD_MAX_TITLE_CHARS
    );
    if (!title) {
        return null;
    }
    return {
        type: 'instance',
        key: instanceCardKey(opened.location, opened.openedAtMs),
        title,
        text: clamp(body.trim(), GROUP_CARD_MAX_TEXT_CHARS),
        location: opened.location,
        worldId: opened.worldId || null,
        worldName: opened.worldName || null,
        atMs: opened.openedAtMs
    };
}

/** 活动卡片。 */
export function buildEventCard(input: {
    key: string;
    title: string;
    text: string;
    atMs: number;
}): GroupCard | null {
    if (!input.key || !input.title) {
        return null;
    }
    return {
        type: 'event',
        key: input.key,
        title: clamp(input.title, GROUP_CARD_MAX_TITLE_CHARS),
        text: clamp(input.text.trim(), GROUP_CARD_MAX_TEXT_CHARS),
        location: null,
        worldId: null,
        worldName: null,
        atMs: input.atMs
    };
}

function responseRows(row: NotificationRow): unknown[] {
    return Array.isArray(row.responses) ? (row.responses as unknown[]) : [];
}

/** 通知回应里的 `event:<groupId>,<eventId>` 链接。 */
function readEventLink(row: NotificationRow): {
    groupId: string;
    eventId: string;
} {
    for (const response of responseRows(row)) {
        if (!isRecord(response) || response.type !== 'link') {
            continue;
        }
        const link = text(response.data);
        if (!link.startsWith('event:')) {
            continue;
        }
        const [groupId, eventId] = link.slice('event:'.length).split(',');
        return { groupId: text(groupId), eventId: text(eventId) };
    }
    return { groupId: '', eventId: '' };
}

/**
 * 通知属于哪个群组。
 * 取值顺序与通知视图模型（`notificationViewModel.ts` 的 `groupActor`）一致。
 */
export function readNotificationGroupId(row: NotificationRow): string {
    const data = isRecord(row.data) ? row.data : {};
    const details = isRecord(row.details) ? row.details : {};
    const senderUserId = text(row.senderUserId);
    return firstText(
        data.groupId,
        data.ownerId,
        details.groupId,
        readEventLink(row).groupId,
        hasGroupIdPrefix(senderUserId) ? senderUserId : ''
    );
}

/** 通知的创建时间（毫秒）；认不出来返回 `fallbackMs`。 */
export function readNotificationAtMs(
    row: NotificationRow,
    fallbackMs: number
): number {
    return parseCardAtMs(row.createdAt ?? row.created_at, fallbackMs);
}

/**
 * 活动通知（`group.event.created` / `group.event.starting`）→ 活动卡片。
 * 通知里既没有活动标题也没有可用的 id 时返回 `null`（这种通知不上报）。
 */
export function buildEventNotificationCard(
    row: NotificationRow,
    nowMs: number,
    translate: (key: string) => string
): GroupCard | null {
    const data = isRecord(row.data) ? row.data : {};
    const details = isRecord(row.details) ? row.details : {};
    const title = firstText(
        data.eventTitle,
        data.title,
        data.announcementTitle,
        details.eventTitle,
        details.title,
        row.title
    );
    const key =
        firstText(data.eventId, details.eventId, readEventLink(row).eventId) ||
        text(row.id);
    if (!key || !title) {
        return null;
    }
    const fallbackKey =
        text(row.type) === 'group.event.starting'
            ? 'view.channel_group.card_event_starting'
            : 'view.channel_group.card_event_created';
    return buildEventCard({
        key,
        title,
        text:
            firstText(
                data.eventDescription,
                data.description,
                details.description,
                row.message
            ) || text(translate(fallbackKey)),
        atMs: readNotificationAtMs(row, nowMs)
    });
}
