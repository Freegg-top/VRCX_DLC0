// 卡片载荷构造：三种卡片的字段、去重键、长度上限，以及认不出来的输入一律返回 `null`。

import { describe, expect, it } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';

import {
    buildAnnouncementCard,
    buildEventNotificationCard,
    buildInstanceCard,
    instanceCardKey,
    parseCardAtMs,
    readGroupAnnouncement,
    readGroupInstanceOpened,
    readNotificationGroupId
} from './groupCardPayloads';

const NOW = 1_700_000_000_000;
const CREATED_AT = '2026-12-19T08:30:00.000Z';
const CREATED_AT_MS = Date.parse(CREATED_AT);

describe('公告卡片', () => {
    it('从群组资料里读出当前公告', () => {
        expect(
            readGroupAnnouncement({
                id: 'grp_a',
                announcement: {
                    id: 'ann_1',
                    title: '周五聚会',
                    content: '  晚上九点见  ',
                    createdAt: CREATED_AT
                }
            })
        ).toEqual({
            id: 'ann_1',
            title: '周五聚会',
            content: '晚上九点见',
            createdAt: CREATED_AT
        });
    });

    it('没有公告 / 没有 id：返回 null', () => {
        expect(readGroupAnnouncement({ id: 'grp_a' })).toBeNull();
        expect(
            readGroupAnnouncement({ announcement: { title: 'x' } })
        ).toBeNull();
        expect(readGroupAnnouncement(null)).toBeNull();
        expect(readGroupAnnouncement('grp_a')).toBeNull();
    });

    it('卡片：key = 公告 id，标题 / 正文取公告，其余位置字段为空', () => {
        const announcement = readGroupAnnouncement({
            announcement: {
                id: 'ann_1',
                title: '周五聚会',
                content: '晚上九点见',
                createdAt: CREATED_AT
            }
        });
        expect(buildAnnouncementCard(announcement!, NOW)).toEqual({
            type: 'announcement',
            key: 'ann_1',
            title: '周五聚会',
            text: '晚上九点见',
            location: null,
            worldId: null,
            worldName: null,
            atMs: CREATED_AT_MS
        });
    });

    it('正文超过 1000 字截断；时间解析不了就用当前时间', () => {
        const card = buildAnnouncementCard(
            {
                id: 'ann_2',
                title: '长公告',
                content: '字'.repeat(1200),
                createdAt: 'not-a-date'
            },
            NOW
        );
        expect(card?.text).toHaveLength(1000);
        expect(card?.atMs).toBe(NOW);
    });
});

describe('开房卡片', () => {
    const instance = {
        location: 'wrld_abc:12345~group(grp_a)~groupAccessType(plus)',
        group: { id: 'grp_a', name: '枫叶社' },
        world: { id: 'wrld_abc', name: '星空小镇' },
        createdAt: CREATED_AT
    };

    it('读出群组、location、世界与开房时间', () => {
        expect(readGroupInstanceOpened(instance, NOW)).toEqual({
            groupId: 'grp_a',
            location: 'wrld_abc:12345~group(grp_a)~groupAccessType(plus)',
            worldId: 'wrld_abc',
            worldName: '星空小镇',
            openedAtMs: CREATED_AT_MS
        });
    });

    it('没有 createdAt：用投影的抓取时间；已关闭的实例不认', () => {
        expect(
            readGroupInstanceOpened(
                { location: 'wrld_abc:1~group(grp_a)', worldId: 'wrld_abc' },
                NOW
            )?.openedAtMs
        ).toBe(NOW);
        expect(
            readGroupInstanceOpened({ ...instance, closedAt: CREATED_AT }, NOW)
        ).toBeNull();
        expect(
            readGroupInstanceOpened({ location: 'wrld_abc:1' }, NOW)
        ).toBeNull();
        expect(readGroupInstanceOpened('wrld_abc:1', NOW)).toBeNull();
    });

    it('卡片：key = location + 开房时间（取整到分钟），带 location 才显示「加入」', () => {
        const opened = readGroupInstanceOpened(instance, NOW)!;
        const card = buildInstanceCard(opened, '  群里有人开了新房间  ');
        expect(card).toEqual({
            type: 'instance',
            key: `wrld_abc:12345~group(grp_a)~groupAccessType(plus):${Math.floor(
                CREATED_AT_MS / 60_000
            )}`,
            title: '星空小镇',
            text: '群里有人开了新房间',
            location: 'wrld_abc:12345~group(grp_a)~groupAccessType(plus)',
            worldId: 'wrld_abc',
            worldName: '星空小镇',
            atMs: CREATED_AT_MS
        });
        expect(instanceCardKey('wrld_abc:1', 60_000 * 5 + 59_999)).toBe(
            'wrld_abc:1:5'
        );
    });

    it('世界名拿不到：用 location 里的世界 id 当标题', () => {
        const card = buildInstanceCard(
            {
                groupId: 'grp_a',
                location: 'wrld_abc:12345~group(grp_a)',
                worldId: 'wrld_abc',
                worldName: '',
                openedAtMs: NOW
            },
            ''
        );
        expect(card?.title).toBe('wrld_abc');
        expect(card?.worldName).toBeNull();
        expect(card?.text).toBe('');
    });
});

describe('活动卡片', () => {
    const translate = (key: string) => key;

    it('通知属于哪个群组：data / details / 回应链接 / 发送者', () => {
        expect(
            readNotificationGroupId({
                id: 'not_1',
                type: 'group.event.created',
                data: { groupId: 'grp_a' }
            })
        ).toBe('grp_a');
        expect(
            readNotificationGroupId({
                id: 'not_2',
                type: 'group.event.created',
                details: { groupId: 'grp_b' }
            })
        ).toBe('grp_b');
        expect(
            readNotificationGroupId({
                id: 'not_3',
                type: 'group.event.created',
                responses: [{ type: 'link', data: 'event:grp_c,evt_9' }]
            })
        ).toBe('grp_c');
        expect(
            readNotificationGroupId({
                id: 'not_4',
                type: 'group.announcement',
                senderUserId: 'grp_d'
            })
        ).toBe('grp_d');
        expect(
            readNotificationGroupId({
                id: 'not_5',
                type: 'group.announcement',
                senderUserId: 'usr_x'
            })
        ).toBe('');
    });

    it('有活动 id 用活动 id，否则用通知 id；正文取描述', () => {
        const row: NotificationRow = {
            id: 'not_e1',
            type: 'group.event.created',
            createdAt: CREATED_AT,
            message: '周五晚上九点',
            data: { groupId: 'grp_a', title: '周五聚会' },
            responses: [{ type: 'link', data: 'event:grp_a,evt_9' }]
        };
        expect(buildEventNotificationCard(row, NOW, translate)).toEqual({
            type: 'event',
            key: 'evt_9',
            title: '周五聚会',
            text: '周五晚上九点',
            location: null,
            worldId: null,
            worldName: null,
            atMs: CREATED_AT_MS
        });
        expect(
            buildEventNotificationCard(
                { ...row, responses: undefined },
                NOW,
                translate
            )?.key
        ).toBe('not_e1');
    });

    it('没有描述：用一句本地化的话；没有标题：不上报', () => {
        expect(
            buildEventNotificationCard(
                {
                    id: 'not_e2',
                    type: 'group.event.starting',
                    data: { groupId: 'grp_a', eventTitle: '周五聚会' }
                },
                NOW,
                translate
            )
        ).toEqual({
            type: 'event',
            key: 'not_e2',
            title: '周五聚会',
            text: 'view.channel_group.card_event_starting',
            location: null,
            worldId: null,
            worldName: null,
            atMs: NOW
        });
        expect(
            buildEventNotificationCard(
                { id: 'not_e3', type: 'group.event.created', message: 'x' },
                NOW,
                translate
            )
        ).toBeNull();
    });
});

describe('时间戳', () => {
    it('ISO 字符串、秒、毫秒；认不出来退回给定值', () => {
        expect(parseCardAtMs(CREATED_AT, NOW)).toBe(CREATED_AT_MS);
        expect(parseCardAtMs(1_700_000_000, NOW)).toBe(1_700_000_000_000);
        expect(parseCardAtMs(1_700_000_000_000, NOW)).toBe(1_700_000_000_000);
        expect(parseCardAtMs('nope', NOW)).toBe(NOW);
        expect(parseCardAtMs(null, NOW)).toBe(NOW);
    });
});
