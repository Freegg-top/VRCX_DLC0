// 卡片上报器：只给「我有频道的群组」上报；公告 / 开房 / 活动三种来源；去重、限速、
// 失败只记日志；切换账号 / 停止后整体失效。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';

import { GroupChannelApiError } from '../groupChannelApi';
import type { GroupChannelListItem } from '../groupChannelProtocol';
import type { GroupAnnouncement } from './groupCardPayloads';
import {
    createGroupChannelCardReporter,
    GROUP_ANNOUNCEMENT_STORAGE_PREFIX,
    GROUP_CARD_REPORT_LIMIT_PER_MINUTE,
    type GroupChannelCardReporterDeps,
    type GroupInstancesSnapshot
} from './groupChannelCardReporter';

const ME = 'usr_me';
const GROUP = 'grp_a';
const OTHER_GROUP = 'grp_b';
const NOW = Date.parse('2026-12-19T08:30:00.000Z');
const CREATED_AT = '2026-12-19T08:29:00.000Z';
const CREATED_AT_MS = Date.parse(CREATED_AT);

function listItem(
    groupId: string,
    overrides: Partial<GroupChannelListItem> = {}
): GroupChannelListItem {
    return {
        groupId,
        title: '枫叶社',
        groupName: '枫叶社',
        groupIconUrl: null,
        role: 'member',
        memberCount: 3,
        presentCount: 1,
        lastSeq: 0,
        lastReadSeq: 0,
        unread: 0,
        muted: false,
        lastMessage: null,
        ...overrides
    };
}

function flush(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

/** 一个还没完成的 Promise（测试里用来控制查询什么时候返回）。 */
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((next) => {
        resolve = next;
    });
    return { promise, resolve };
}

function createHarness(overrides: Partial<GroupChannelCardReporterDeps> = {}) {
    let now = NOW;
    let userId: string | null = ME;
    let presenceEnabled = true;
    let list: GroupChannelListItem[] | null = [listItem(GROUP)];
    let rowsByOwner: Record<string, readonly NotificationRow[]> = { [ME]: [] };
    const announcements: Record<string, unknown> = {
        [GROUP]: {
            id: 'ann_1',
            title: '周五聚会',
            content: '晚上九点见',
            createdAt: CREATED_AT
        }
    };
    const storage = new Map<string, string>();
    const listeners: {
        notifications:
            | ((rows: Record<string, readonly NotificationRow[]>) => void)
            | null;
        instances: ((snapshot: GroupInstancesSnapshot) => void) | null;
        profiles: ((groupId: string, profile: unknown) => void) | null;
        dialogs: ((groupId: string, seedData: unknown) => void) | null;
    } = {
        notifications: null,
        instances: null,
        profiles: null,
        dialogs: null
    };
    const reportCard = vi.fn<(groupId: string, card: unknown) => Promise<void>>(
        async () => undefined
    );
    const refreshList = vi.fn(async () => undefined);
    const fetchGroupAnnouncement = vi.fn(async (groupId: string) => {
        const raw = announcements[groupId];
        return raw === undefined
            ? null
            : (raw as Awaited<
                  ReturnType<
                      GroupChannelCardReporterDeps['fetchGroupAnnouncement']
                  >
              >);
    });
    const log = vi.fn();
    const reporter = createGroupChannelCardReporter({
        reportCard,
        readList: () => list,
        refreshList,
        readUserId: () => userId,
        isPresenceEnabled: () => presenceEnabled,
        fetchGroupAnnouncement,
        readNotificationRows: () => rowsByOwner,
        subscribeNotifications(listener) {
            listeners.notifications = listener;
            return () => {
                listeners.notifications = null;
            };
        },
        subscribeGroupInstances(listener) {
            listeners.instances = listener;
            return () => {
                listeners.instances = null;
            };
        },
        subscribeGroupProfiles(listener) {
            listeners.profiles = listener;
            return () => {
                listeners.profiles = null;
            };
        },
        subscribeGroupDialogs(listener) {
            listeners.dialogs = listener;
            return () => {
                listeners.dialogs = null;
            };
        },
        readStorage: (key) => storage.get(key) ?? null,
        writeStorage: (key, value) => {
            storage.set(key, value);
        },
        now: () => now,
        translate: (key) => key,
        log,
        ...overrides
    });
    reporter.start();
    return {
        reporter,
        reportCard,
        refreshList,
        fetchGroupAnnouncement,
        log,
        storage,
        listeners,
        announcements,
        setList: (next: GroupChannelListItem[] | null) => {
            list = next;
        },
        setNow: (next: number) => {
            now = next;
        },
        setUserId: (next: string | null) => {
            userId = next;
        },
        setPresenceEnabled: (next: boolean) => {
            presenceEnabled = next;
        },
        /** 往当前账号的通知行里加一条并通知订阅者。 */
        notify: (row: NotificationRow) => {
            rowsByOwner = { [ME]: [row, ...(rowsByOwner[ME] ?? [])] };
            listeners.notifications?.(rowsByOwner);
        },
        setRows: (rows: Record<string, readonly NotificationRow[]>) => {
            rowsByOwner = rows;
        },
        instances: (snapshot: Partial<GroupInstancesSnapshot>) => {
            listeners.instances?.({
                userId: ME,
                endpoint: 'https://api.vrchat.cloud/api/1',
                status: 'ready',
                fetchedAt: CREATED_AT,
                instances: [],
                ...snapshot
            });
        }
    };
}

function announcementNotification(
    id: string,
    groupId = GROUP
): NotificationRow {
    return {
        id,
        type: 'group.announcement',
        createdAt: CREATED_AT,
        data: { groupId, announcementTitle: '周五聚会' }
    };
}

function instance(location: string, worldName: string, groupId = GROUP) {
    return {
        location,
        group: { id: groupId, name: '枫叶社' },
        world: { name: worldName },
        createdAt: CREATED_AT
    };
}

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('公告卡片', () => {
    it('公告通知到达：取群组资料里的公告，上报一张卡片并记下公告 id', async () => {
        const harness = createHarness();

        harness.notify(announcementNotification('not_1'));
        await flush();

        expect(harness.fetchGroupAnnouncement).toHaveBeenCalledWith(GROUP);
        expect(harness.reportCard).toHaveBeenCalledTimes(1);
        expect(harness.reportCard).toHaveBeenCalledWith(GROUP, {
            type: 'announcement',
            key: 'ann_1',
            title: '周五聚会',
            text: '晚上九点见',
            location: null,
            worldId: null,
            worldName: null,
            atMs: CREATED_AT_MS
        });
        expect(
            harness.storage.get(`${GROUP_ANNOUNCEMENT_STORAGE_PREFIX}${GROUP}`)
        ).toBe('ann_1');
    });

    it('同一条公告不重复上报：第二条通知、对话框种子、资料刷新都认得出来', async () => {
        const harness = createHarness();

        harness.notify(announcementNotification('not_1'));
        await flush();
        harness.notify(announcementNotification('not_2'));
        await flush();
        harness.listeners.dialogs?.(GROUP, {
            id: GROUP,
            announcement: {
                id: 'ann_1',
                title: '周五聚会',
                content: '晚上九点见'
            }
        });
        harness.listeners.profiles?.(GROUP, {
            id: GROUP,
            announcement: {
                id: 'ann_1',
                title: '周五聚会',
                content: '晚上九点见'
            }
        });
        await flush();

        expect(harness.reportCard).toHaveBeenCalledTimes(1);
    });

    it('换了新公告（资料刷新）才再上报', async () => {
        const harness = createHarness();

        harness.listeners.profiles?.(GROUP, {
            announcement: {
                id: 'ann_1',
                title: '周五聚会',
                content: '晚上九点见'
            }
        });
        await flush();
        harness.listeners.profiles?.(GROUP, {
            announcement: {
                id: 'ann_2',
                title: '周六聚会',
                content: '改到周六'
            }
        });
        await flush();

        expect(harness.reportCard).toHaveBeenCalledTimes(2);
        expect(harness.reportCard.mock.calls[1]?.[1]).toMatchObject({
            type: 'announcement',
            key: 'ann_2',
            title: '周六聚会',
            text: '改到周六'
        });
    });

    it('同一个群 10 分钟内最多问 VRChat 一次', async () => {
        const harness = createHarness();

        harness.notify(announcementNotification('not_1'));
        await flush();
        harness.setNow(NOW + 60_000);
        harness.announcements[GROUP] = {
            id: 'ann_2',
            title: '周六聚会',
            content: '改到周六',
            createdAt: CREATED_AT
        };
        harness.notify(announcementNotification('not_2'));
        await flush();
        expect(harness.fetchGroupAnnouncement).toHaveBeenCalledTimes(1);
        expect(harness.reportCard).toHaveBeenCalledTimes(1);

        harness.setNow(NOW + 11 * 60_000);
        harness.notify(announcementNotification('not_3'));
        await flush();
        expect(harness.fetchGroupAnnouncement).toHaveBeenCalledTimes(2);
        expect(harness.reportCard).toHaveBeenCalledTimes(2);
        expect(harness.reportCard.mock.calls[1]?.[1]).toMatchObject({
            key: 'ann_2'
        });
    });

    it('上报失败：只记日志，不写存储', async () => {
        const harness = createHarness({
            reportCard: vi.fn(async () => {
                throw new Error('server exploded');
            })
        });

        harness.notify(announcementNotification('not_1'));
        await flush();

        expect(harness.log).toHaveBeenCalled();
        expect(
            harness.storage.get(`${GROUP_ANNOUNCEMENT_STORAGE_PREFIX}${GROUP}`)
        ).toBeUndefined();
    });
});

describe('开房卡片', () => {
    it('第一次投影只记基线；之后新出现的 location 上报一张', async () => {
        const harness = createHarness();
        const first = instance(
            'wrld_abc:1~group(grp_a)~groupAccessType(plus)',
            '星空小镇'
        );
        const second = instance(
            'wrld_def:2~group(grp_a)~groupAccessType(plus)',
            '海边小屋'
        );

        harness.instances({ instances: [first] });
        await flush();
        expect(harness.reportCard).not.toHaveBeenCalled();

        harness.instances({ instances: [first, second] });
        await flush();
        expect(harness.reportCard).toHaveBeenCalledTimes(1);
        expect(harness.reportCard).toHaveBeenCalledWith(GROUP, {
            type: 'instance',
            key: `wrld_def:2~group(grp_a)~groupAccessType(plus):${Math.floor(
                CREATED_AT_MS / 60_000
            )}`,
            title: '海边小屋',
            text: 'view.channel_group.card_instance_opened',
            location: 'wrld_def:2~group(grp_a)~groupAccessType(plus)',
            worldId: 'wrld_def',
            worldName: '海边小屋',
            atMs: CREATED_AT_MS
        });

        harness.instances({ instances: [first, second] });
        await flush();
        expect(harness.reportCard).toHaveBeenCalledTimes(1);
    });

    it('别的账号的投影不处理', async () => {
        const harness = createHarness();

        harness.instances({
            userId: 'usr_other',
            instances: [instance('wrld_abc:1~group(grp_a)', '星空小镇')]
        });
        harness.instances({
            userId: 'usr_other',
            instances: [
                instance('wrld_abc:1~group(grp_a)', '星空小镇'),
                instance('wrld_def:2~group(grp_a)', '海边小屋')
            ]
        });
        await flush();

        expect(harness.reportCard).not.toHaveBeenCalled();
    });
});

describe('活动卡片', () => {
    it('活动通知带标题：上报；没有标题：跳过', async () => {
        const harness = createHarness();

        harness.notify({
            id: 'not_e1',
            type: 'group.event.created',
            createdAt: CREATED_AT,
            message: '周五晚上九点',
            data: { groupId: GROUP, title: '周五聚会' },
            responses: [{ type: 'link', data: `event:${GROUP},evt_9` }]
        });
        harness.notify({
            id: 'not_e2',
            type: 'group.event.starting',
            createdAt: CREATED_AT,
            data: { groupId: GROUP }
        });
        await flush();

        expect(harness.reportCard).toHaveBeenCalledTimes(1);
        expect(harness.reportCard).toHaveBeenCalledWith(GROUP, {
            type: 'event',
            key: 'evt_9',
            title: '周五聚会',
            text: '周五晚上九点',
            location: null,
            worldId: null,
            worldName: null,
            atMs: CREATED_AT_MS
        });
    });
});

describe('哪些群组上报', () => {
    it('没有频道的群组：不上报，也不问 VRChat', async () => {
        const harness = createHarness();

        harness.notify(announcementNotification('not_1', OTHER_GROUP));
        harness.notify({
            id: 'not_e1',
            type: 'group.event.created',
            data: { groupId: OTHER_GROUP, title: '周五聚会' }
        });
        harness.listeners.profiles?.(OTHER_GROUP, {
            announcement: { id: 'ann_9', title: 'x', content: 'y' }
        });
        harness.instances({
            instances: [
                instance('wrld_abc:1~group(grp_b)', '星空小镇', OTHER_GROUP)
            ]
        });
        harness.instances({
            instances: [
                instance('wrld_abc:1~group(grp_b)', '星空小镇', OTHER_GROUP),
                instance('wrld_def:2~group(grp_b)', '海边小屋', OTHER_GROUP)
            ]
        });
        await flush();

        expect(harness.fetchGroupAnnouncement).not.toHaveBeenCalled();
        expect(harness.reportCard).not.toHaveBeenCalled();
    });

    it('核实过期的频道：不上报，也不问 VRChat', async () => {
        const harness = createHarness();
        harness.setList([listItem(GROUP, { reverifyRequired: true })]);

        harness.notify(announcementNotification('not_1'));
        harness.listeners.profiles?.(GROUP, {
            announcement: { id: 'ann_1', title: 'x', content: 'y' }
        });
        await flush();

        expect(harness.fetchGroupAnnouncement).not.toHaveBeenCalled();
        expect(harness.reportCard).not.toHaveBeenCalled();
    });

    it('服务器拒绝（被禁言）：记一条日志，10 分钟内不再给这个群发', async () => {
        const reportCard = vi.fn(async () => {
            throw new GroupChannelApiError(403, 'muted', 'muted', 'muted');
        });
        const harness = createHarness({ reportCard });

        harness.notify(announcementNotification('not_1'));
        await flush();
        expect(reportCard).toHaveBeenCalledTimes(1);
        expect(harness.log).toHaveBeenCalledTimes(1);

        harness.listeners.profiles?.(GROUP, {
            announcement: { id: 'ann_2', title: 'x', content: 'y' }
        });
        await flush();
        expect(reportCard).toHaveBeenCalledTimes(1);

        harness.setNow(NOW + 11 * 60_000);
        harness.listeners.profiles?.(GROUP, {
            announcement: { id: 'ann_3', title: 'x', content: 'y' }
        });
        await flush();
        expect(reportCard).toHaveBeenCalledTimes(2);
    });

    it('列表还没拉过：先补拉一次，拉到之后才开始上报', async () => {
        const harness = createHarness();
        harness.setList(null);

        harness.notify(announcementNotification('not_1'));
        harness.notify(announcementNotification('not_2'));
        await flush();
        expect(harness.refreshList).toHaveBeenCalledTimes(1);
        expect(harness.reportCard).not.toHaveBeenCalled();

        harness.setList([listItem(GROUP)]);
        harness.notify(announcementNotification('not_3'));
        await flush();
        expect(harness.reportCard).toHaveBeenCalledTimes(1);
    });
});

describe('限速、凭证与生命周期', () => {
    it('每分钟最多 10 条', async () => {
        const harness = createHarness();
        const opened = Array.from({ length: 12 }, (_, index) =>
            instance(`wrld_${index}:1~group(grp_a)`, `世界 ${index}`)
        );

        harness.instances({ instances: [opened[0]] });
        await flush();
        harness.instances({ instances: opened });
        await flush();

        expect(harness.reportCard).toHaveBeenCalledTimes(
            GROUP_CARD_REPORT_LIMIT_PER_MINUTE
        );

        harness.setNow(NOW + 61_000);
        harness.instances({
            instances: [...opened, instance('wrld_x:1~group(grp_a)', '新世界')]
        });
        await flush();
        expect(harness.reportCard).toHaveBeenCalledTimes(
            GROUP_CARD_REPORT_LIMIT_PER_MINUTE + 1
        );
    });

    it('「允许好友找到我」没打开：一个请求都不发', async () => {
        const harness = createHarness();
        harness.setPresenceEnabled(false);

        harness.notify(announcementNotification('not_1'));
        harness.listeners.profiles?.(GROUP, {
            announcement: { id: 'ann_1', title: 'x', content: 'y' }
        });
        harness.instances({
            instances: [instance('wrld_abc:1~group(grp_a)', '星空小镇')]
        });
        harness.instances({
            instances: [
                instance('wrld_abc:1~group(grp_a)', '星空小镇'),
                instance('wrld_def:2~group(grp_a)', '海边小屋')
            ]
        });
        await flush();

        expect(harness.fetchGroupAnnouncement).not.toHaveBeenCalled();
        expect(harness.refreshList).not.toHaveBeenCalled();
        expect(harness.reportCard).not.toHaveBeenCalled();
    });

    it('拿不到频道凭证（presence_disabled）：静默跳过', async () => {
        const harness = createHarness({
            reportCard: vi.fn(async () => {
                throw new GroupChannelApiError(
                    0,
                    'presence_disabled',
                    null,
                    'no party token'
                );
            })
        });

        harness.notify(announcementNotification('not_1'));
        await flush();

        expect(harness.log).not.toHaveBeenCalled();
        expect(
            harness.storage.get(`${GROUP_ANNOUNCEMENT_STORAGE_PREFIX}${GROUP}`)
        ).toBeUndefined();
    });

    it('启动时已经在 store 里的通知不补报；翻出来的旧通知也不报', async () => {
        const harness = createHarness();
        harness.reporter.stop();
        harness.setRows({ [ME]: [announcementNotification('not_old')] });
        harness.reporter.start();
        await flush();
        expect(harness.reportCard).not.toHaveBeenCalled();

        harness.notify({
            ...announcementNotification('not_ancient'),
            createdAt: '2026-12-01T00:00:00.000Z'
        });
        await flush();
        expect(harness.reportCard).not.toHaveBeenCalled();

        harness.notify(announcementNotification('not_new'));
        await flush();
        expect(harness.reportCard).toHaveBeenCalledTimes(1);
    });

    it('停止后：在飞的查询结果作废，不再上报', async () => {
        const pending = deferred<GroupAnnouncement | null>();
        const harness = createHarness({
            fetchGroupAnnouncement: vi.fn(() => pending.promise)
        });

        harness.notify(announcementNotification('not_1'));
        await flush();
        harness.reporter.stop();
        pending.resolve({
            id: 'ann_1',
            title: '周五聚会',
            content: '晚上九点见',
            createdAt: CREATED_AT
        });
        await flush();

        expect(harness.reportCard).not.toHaveBeenCalled();
        expect(harness.listeners.notifications).toBeNull();
    });

    it('切换账号：旧身份在飞的上报作废，新身份已有的通知不补报', async () => {
        const pending = deferred<GroupAnnouncement | null>();
        const harness = createHarness({
            fetchGroupAnnouncement: vi.fn(() => pending.promise)
        });

        harness.notify(announcementNotification('not_1'));
        await flush();
        harness.setUserId('usr_other');
        harness.setRows({
            usr_other: [
                {
                    ...announcementNotification('not_other'),
                    data: { groupId: GROUP }
                }
            ]
        });
        harness.reporter.handleIdentityChange();
        pending.resolve({
            id: 'ann_1',
            title: '周五聚会',
            content: '晚上九点见',
            createdAt: CREATED_AT
        });
        await flush();

        expect(harness.reportCard).not.toHaveBeenCalled();

        harness.listeners.profiles?.(GROUP, {
            announcement: {
                id: 'ann_2',
                title: '周六聚会',
                content: '改到周六'
            }
        });
        await flush();
        expect(harness.reportCard).toHaveBeenCalledTimes(1);
        expect(harness.reportCard.mock.calls[0]?.[1]).toMatchObject({
            key: 'ann_2'
        });
    });
});
