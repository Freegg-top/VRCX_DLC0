// 群组里发生的事 → 群组频道里的卡片（公告 / 开房 / 活动）。
//
// 只给「我已核实加入的群组频道」上报（store 的 `list`）：别的群组一个 VRChat 请求都不发。
// 三个来源：
//   1. 通知 store 里新出现的 `group.announcement` / `group.event.created` /
//      `group.event.starting`（只认当前账号自己的行；启动时已经在 store 里的算旧的，不补报）；
//   2. 群组实例投影（`runtimeGroupInstancesProjection` → `runtimeStore.groupInstances`）：
//      与 Rust 侧 `GroupInstanceMonitor` 同一套「基线 diff」——第一次见到某个群只记基线，
//      之后新出现的 location 才算「有人开了新房间」；
//   3. 群组资料（实体缓存里的群组资料、群组对话框带来的种子数据）里的 `announcement`：
//      打开群组对话框或刷新资料时，当前公告还没上报过就补一张。
//
// 约定：任何失败都只 `console.debug`，绝不往通知 / 活动管线里抛；拿不到频道凭证
// （「允许好友找到我」没打开）时一个请求都不发、静默跳过；同一个 (群, 类型, key) 不重复上报；
// 每人每分钟最多 10 条（与服务器限速一致）；服务器明确拒绝（被禁言 / 不是成员 / 核实过期）
// 的群 10 分钟内不再发；切换账号 / 卸载时整体失效。

import { queryClient } from '@/lib/queryClient';
import { commands } from '@/platform/tauri/bindings';
import { unwrapVrchatGroupResponse } from '@/repositories/group-profile/shared';
import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';
import i18n from '@/services/i18nService';
import { isRecord } from '@/shared/utils/record';
import { useDialogStore } from '@/state/dialogStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import { useChannelStore } from '../../channel/channelStore';
import { groupChannelApi, groupChannelApiErrorKind } from '../groupChannelApi';
import type { GroupCard, GroupChannelListItem } from '../groupChannelProtocol';
import { useGroupChannelStore } from '../groupChannelStore';
import { loadGroupChannelController } from '../ui/core';
import {
    buildAnnouncementCard,
    buildEventNotificationCard,
    buildInstanceCard,
    parseCardAtMs,
    readGroupAnnouncement,
    readGroupInstanceOpened,
    readNotificationAtMs,
    readNotificationGroupId,
    type GroupAnnouncement,
    type GroupInstanceOpened
} from './groupCardPayloads';

/** 每人每分钟最多上报多少条（约定 §3：`POST /{groupId}/cards` 限速 10 条 / 分钟）。 */
export const GROUP_CARD_REPORT_LIMIT_PER_MINUTE = 10;

/** 限速窗口。 */
export const GROUP_CARD_REPORT_WINDOW_MS = 60_000;

/** 同一个群组最多多久向 VRChat 取一次公告。 */
export const GROUP_ANNOUNCEMENT_FETCH_INTERVAL_MS = 10 * 60_000;

/** 频道列表还没拉过（`list === null`）时，最多多久补拉一次。 */
export const GROUP_CARD_LIST_REFRESH_MS = 60_000;

/** 比这更早的通知不上报（翻「更早的通知」时别把陈年公告灌进频道）。 */
export const GROUP_CARD_NOTIFICATION_MAX_AGE_MS = 24 * 60 * 60_000;

/**
 * 服务器说「你在这个频道里不能写」（被禁言 / 已经不是成员 / 核实过期）之后，
 * 同一个群多久之内不再白跑。
 */
export const GROUP_CARD_REJECTED_BACKOFF_MS = 10 * 60_000;

/** 这几种失败说明换个事件来也还是会被拒绝：退避，不重试。 */
const REJECTED_ERROR_KINDS = new Set([
    'muted',
    'forbidden',
    'not_a_member',
    'banned',
    'reverify_required'
]);

/** 「这个群已经上报过哪条公告」的存储键前缀（按群组 id）。 */
export const GROUP_ANNOUNCEMENT_STORAGE_PREFIX =
    'VRCX_0_GroupChannel.announcement.';

/** 群组实例投影里与上报有关的那几项。 */
export type GroupInstancesSnapshot = {
    userId: string;
    endpoint: string;
    status: string;
    fetchedAt: string | null;
    instances: readonly unknown[] | null;
};

export type GroupChannelCardReporterDeps = {
    /** 上报一张卡片（单例：直接走 `groupChannelApi.reportCard`）。 */
    reportCard(groupId: string, card: GroupCard): Promise<void>;
    /** 我已核实加入的群组频道；还没拉过为 `null`。 */
    readList(): GroupChannelListItem[] | null;
    refreshList(): Promise<void>;
    readUserId(): string | null;
    /** 「允许好友找到我」是否打开（没打开就没有频道凭证）。 */
    isPresenceEnabled(): boolean;
    /** 取群组资料里的当前公告。 */
    fetchGroupAnnouncement(groupId: string): Promise<GroupAnnouncement | null>;
    readNotificationRows(): Record<string, readonly NotificationRow[]>;
    subscribeNotifications(
        listener: (
            rowsByOwner: Record<string, readonly NotificationRow[]>
        ) => void
    ): () => void;
    subscribeGroupInstances(
        listener: (snapshot: GroupInstancesSnapshot) => void
    ): () => void;
    /** 群组资料落进实体缓存 / 被刷新时。 */
    subscribeGroupProfiles(
        listener: (groupId: string, profile: unknown) => void
    ): () => void;
    /** 群组对话框打开时（带种子数据）。 */
    subscribeGroupDialogs(
        listener: (groupId: string, seedData: unknown) => void
    ): () => void;
    readStorage(key: string): string | null;
    writeStorage(key: string, value: string): void;
    now(): number;
    translate(key: string): string;
    log(...args: unknown[]): void;
};

export type GroupChannelCardReporterApi = {
    start(): void;
    stop(): void;
    handleIdentityChange(): void;
};

export function createGroupChannelCardReporter(
    deps: GroupChannelCardReporterDeps
): GroupChannelCardReporterApi {
    /** 每次停止 / 切换账号加一：在飞的上报与查询结果一律作废。 */
    let generation = 0;
    let userId: string | null = null;
    let unsubscribers: Array<() => void> = [];
    const reportedKeys = new Set<string>();
    const pendingKeys = new Set<string>();
    let reportTimes: number[] = [];
    const seenNotifications = new Map<string, Set<string>>();
    let instanceScope = '';
    const instanceBaseline = new Map<string, Set<string>>();
    const announcementCache = new Map<string, GroupAnnouncement | null>();
    const announcementFetchedAt = new Map<string, number>();
    const announcementInFlight = new Map<
        string,
        Promise<GroupAnnouncement | null>
    >();
    /** 群组 id → 退避到什么时候（服务器明确拒绝过这个频道的写入）。 */
    const rejectedUntil = new Map<string, number>();
    let lastListRefreshAt = Number.NEGATIVE_INFINITY;

    function guard(action: string, run: () => void): void {
        try {
            run();
        } catch (error) {
            deps.log(`${action} failed:`, error);
        }
    }

    async function runSafely(
        action: string,
        run: () => Promise<void> | void
    ): Promise<void> {
        try {
            await run();
        } catch (error) {
            deps.log(`${action} failed:`, error);
        }
    }

    function findListItem(groupId: string): GroupChannelListItem | null {
        const list = deps.readList();
        if (!Array.isArray(list)) {
            return null;
        }
        return list.find((item) => item?.groupId === groupId) ?? null;
    }

    /** 核实过期的频道服务器一定拒绝（约定 §3.3.6），不去白跑一趟。 */
    function isReportableItem(item: GroupChannelListItem | null): boolean {
        return Boolean(item && item.reverifyRequired !== true);
    }

    async function refreshListIfStale(): Promise<void> {
        const now = deps.now();
        if (now - lastListRefreshAt < GROUP_CARD_LIST_REFRESH_MS) {
            return;
        }
        lastListRefreshAt = now;
        try {
            await deps.refreshList();
        } catch (error) {
            if (groupChannelApiErrorKind(error) !== 'presence_disabled') {
                deps.log('list refresh failed:', error);
            }
        }
    }

    /** 这个群的频道我能不能发卡片；列表还没拉过就先补拉一次。 */
    async function ensureReportable(groupId: string): Promise<boolean> {
        let item = findListItem(groupId);
        if (!item && deps.readList() === null) {
            await refreshListIfStale();
            item = findListItem(groupId);
        }
        return isReportableItem(item);
    }

    function takeRateSlot(): boolean {
        const now = deps.now();
        reportTimes = reportTimes.filter(
            (at) => now - at < GROUP_CARD_REPORT_WINDOW_MS
        );
        if (reportTimes.length >= GROUP_CARD_REPORT_LIMIT_PER_MINUTE) {
            return false;
        }
        reportTimes.push(now);
        return true;
    }

    /**
     * 上报一张卡片；成功返回 `true`（已上报过 / 被限速 / 失败都返回 `false`）。
     * `startedGeneration` 是这次事件进来时的代际：期间停止过或换过账号就作废。
     */
    async function report(
        groupId: string,
        card: GroupCard,
        startedGeneration: number
    ): Promise<boolean> {
        if (generation !== startedGeneration) {
            return false;
        }
        const rejected = rejectedUntil.get(groupId);
        if (rejected !== undefined && deps.now() < rejected) {
            return false;
        }
        const dedupKey = `${groupId}|${card.type}|${card.key}`;
        if (reportedKeys.has(dedupKey) || pendingKeys.has(dedupKey)) {
            return false;
        }
        if (!deps.isPresenceEnabled()) {
            return false;
        }
        if (!takeRateSlot()) {
            deps.log('rate limit reached, skipped:', dedupKey);
            return false;
        }
        pendingKeys.add(dedupKey);
        try {
            await deps.reportCard(groupId, card);
            if (generation === startedGeneration) {
                reportedKeys.add(dedupKey);
            }
            return true;
        } catch (error) {
            const kind = groupChannelApiErrorKind(error);
            if (kind !== null && REJECTED_ERROR_KINDS.has(kind)) {
                // 被禁言 / 不是成员 / 核实过期：10 分钟内不再给这个群发
                rejectedUntil.set(
                    groupId,
                    deps.now() + GROUP_CARD_REJECTED_BACKOFF_MS
                );
                deps.log('rejected by server, backing off:', dedupKey, kind);
            } else if (kind !== 'presence_disabled') {
                deps.log('report failed:', dedupKey, error);
            }
            return false;
        } finally {
            if (generation === startedGeneration) {
                pendingKeys.delete(dedupKey);
            }
        }
    }

    function readLastAnnouncementId(groupId: string): string {
        try {
            return (
                deps
                    .readStorage(
                        `${GROUP_ANNOUNCEMENT_STORAGE_PREFIX}${groupId}`
                    )
                    ?.trim() ?? ''
            );
        } catch {
            return '';
        }
    }

    function writeLastAnnouncementId(groupId: string, id: string): void {
        try {
            deps.writeStorage(
                `${GROUP_ANNOUNCEMENT_STORAGE_PREFIX}${groupId}`,
                id
            );
        } catch (error) {
            deps.log('announcement id persist failed:', groupId, error);
        }
    }

    async function reportAnnouncement(
        groupId: string,
        announcement: GroupAnnouncement,
        startedGeneration: number
    ): Promise<void> {
        const card = buildAnnouncementCard(announcement, deps.now());
        if (!card) {
            return;
        }
        if (readLastAnnouncementId(groupId) === card.key) {
            return;
        }
        // 服务器按 (groupId, type, key) 去重；这里记下来只是省掉重复请求
        if (await report(groupId, card, startedGeneration)) {
            writeLastAnnouncementId(groupId, card.key);
        }
    }

    /** 取某个群的当前公告：同一个群 10 分钟内最多问 VRChat 一次。 */
    async function requestAnnouncement(
        groupId: string
    ): Promise<GroupAnnouncement | null> {
        const fetchedAt = announcementFetchedAt.get(groupId);
        if (
            fetchedAt !== undefined &&
            deps.now() - fetchedAt < GROUP_ANNOUNCEMENT_FETCH_INTERVAL_MS
        ) {
            return announcementCache.get(groupId) ?? null;
        }
        const inFlight = announcementInFlight.get(groupId);
        if (inFlight) {
            return inFlight;
        }
        const startedGeneration = generation;
        const request = (async (): Promise<GroupAnnouncement | null> => {
            try {
                const announcement = await deps.fetchGroupAnnouncement(groupId);
                if (generation === startedGeneration) {
                    announcementCache.set(groupId, announcement);
                    announcementFetchedAt.set(groupId, deps.now());
                }
                return announcement;
            } catch (error) {
                deps.log('announcement fetch failed:', groupId, error);
                return null;
            } finally {
                if (generation === startedGeneration) {
                    announcementInFlight.delete(groupId);
                }
            }
        })();
        announcementInFlight.set(groupId, request);
        return request;
    }

    async function handleAnnouncementNotification(
        row: NotificationRow,
        startedGeneration: number
    ): Promise<void> {
        const groupId = readNotificationGroupId(row);
        if (!groupId || !(await ensureReportable(groupId))) {
            return;
        }
        const announcement = await requestAnnouncement(groupId);
        if (announcement) {
            await reportAnnouncement(groupId, announcement, startedGeneration);
        }
    }

    async function handleEventNotification(
        row: NotificationRow,
        startedGeneration: number
    ): Promise<void> {
        const groupId = readNotificationGroupId(row);
        if (!groupId || !(await ensureReportable(groupId))) {
            return;
        }
        const card = buildEventNotificationCard(
            row,
            deps.now(),
            deps.translate
        );
        if (card) {
            await report(groupId, card, startedGeneration);
        }
    }

    /** 通知 store 里当前账号的行：只处理「订阅之后新出现」的通知 id。 */
    function handleNotificationRows(
        rowsByOwner: Record<string, readonly NotificationRow[]>
    ): void {
        // 「允许好友找到我」没打开：没有频道凭证，一个请求都不发
        if (!deps.isPresenceEnabled()) {
            return;
        }
        const currentUserId = deps.readUserId();
        if (!currentUserId) {
            return;
        }
        const rows = rowsByOwner?.[currentUserId];
        if (!Array.isArray(rows)) {
            return;
        }
        let seen = seenNotifications.get(currentUserId);
        if (!seen) {
            seen = new Set();
            seenNotifications.set(currentUserId, seen);
            for (const row of rows) {
                const id = typeof row?.id === 'string' ? row.id.trim() : '';
                if (id) {
                    seen.add(id);
                }
            }
            return;
        }
        const now = deps.now();
        const startedGeneration = generation;
        for (const row of rows) {
            const id = typeof row?.id === 'string' ? row.id.trim() : '';
            if (!id || seen.has(id)) {
                continue;
            }
            seen.add(id);
            const type = typeof row.type === 'string' ? row.type : '';
            if (
                type !== 'group.announcement' &&
                type !== 'group.event.created' &&
                type !== 'group.event.starting'
            ) {
                continue;
            }
            if (
                now - readNotificationAtMs(row, now) >
                GROUP_CARD_NOTIFICATION_MAX_AGE_MS
            ) {
                continue;
            }
            if (type === 'group.announcement') {
                void runSafely('announcement notification', () =>
                    handleAnnouncementNotification(row, startedGeneration)
                );
            } else {
                void runSafely('event notification', () =>
                    handleEventNotification(row, startedGeneration)
                );
            }
        }
    }

    async function reportInstance(
        groupId: string,
        opened: GroupInstanceOpened,
        startedGeneration: number
    ): Promise<void> {
        if (!isReportableItem(findListItem(groupId))) {
            return;
        }
        const card = buildInstanceCard(
            opened,
            deps.translate('view.channel_group.card_instance_opened')
        );
        if (card) {
            await report(groupId, card, startedGeneration);
        }
    }

    /** 群组实例投影：与 Rust 侧 `GroupInstanceMonitor` 同一套基线 diff。 */
    function handleGroupInstances(snapshot: GroupInstancesSnapshot): void {
        if (!deps.isPresenceEnabled()) {
            return;
        }
        const currentUserId = deps.readUserId();
        if (!currentUserId || snapshot.userId !== currentUserId) {
            return;
        }
        const scope = `${snapshot.userId}\u{1f}${snapshot.endpoint}`;
        if (scope !== instanceScope) {
            instanceScope = scope;
            instanceBaseline.clear();
        }
        if (snapshot.status !== 'ready' || !Array.isArray(snapshot.instances)) {
            if (snapshot.status === 'idle') {
                instanceBaseline.clear();
            }
            return;
        }
        if (deps.readList() === null) {
            // 还不知道我有哪些群组频道：先补拉列表，基线先不动（下次投影再比）
            void runSafely('list refresh', refreshListIfStale);
            return;
        }
        const fallbackAtMs = parseCardAtMs(snapshot.fetchedAt, deps.now());
        const startedGeneration = generation;
        const current = new Map<string, Map<string, GroupInstanceOpened>>();
        for (const raw of snapshot.instances) {
            const opened = readGroupInstanceOpened(raw, fallbackAtMs);
            if (!opened) {
                continue;
            }
            const byLocation = current.get(opened.groupId) ?? new Map();
            if (!byLocation.has(opened.location)) {
                byLocation.set(opened.location, opened);
            }
            current.set(opened.groupId, byLocation);
        }
        const groupIds = new Set([
            ...instanceBaseline.keys(),
            ...current.keys()
        ]);
        for (const groupId of groupIds) {
            const previous = instanceBaseline.get(groupId);
            const locations = current.get(groupId);
            instanceBaseline.set(groupId, new Set(locations?.keys() ?? []));
            if (!previous || !locations) {
                // 第一次见到这个群：只记基线
                continue;
            }
            for (const [location, opened] of locations) {
                if (previous.has(location)) {
                    continue;
                }
                void runSafely('instance card', () =>
                    reportInstance(groupId, opened, startedGeneration)
                );
            }
        }
    }

    /** 群组资料 / 对话框种子数据里的公告。 */
    function handleGroupProfile(groupId: string, profile: unknown): void {
        if (!deps.isPresenceEnabled()) {
            return;
        }
        const announcement = readGroupAnnouncement(profile);
        if (!announcement) {
            return;
        }
        const startedGeneration = generation;
        void runSafely('announcement card', async () => {
            if (await ensureReportable(groupId)) {
                await reportAnnouncement(
                    groupId,
                    announcement,
                    startedGeneration
                );
            }
        });
    }

    function resetSession(): void {
        generation += 1;
        reportedKeys.clear();
        pendingKeys.clear();
        reportTimes = [];
        seenNotifications.clear();
        instanceScope = '';
        instanceBaseline.clear();
        announcementCache.clear();
        announcementFetchedAt.clear();
        announcementInFlight.clear();
        rejectedUntil.clear();
        lastListRefreshAt = Number.NEGATIVE_INFINITY;
    }

    function unsubscribeAll(): void {
        for (const unsubscribe of unsubscribers) {
            try {
                unsubscribe();
            } catch (error) {
                deps.log('unsubscribe failed:', error);
            }
        }
        unsubscribers = [];
    }

    return {
        start() {
            if (unsubscribers.length > 0) {
                return;
            }
            userId = deps.readUserId();
            const created: Array<() => void> = [];
            try {
                created.push(
                    deps.subscribeNotifications((rows) => {
                        void runSafely('notifications', () =>
                            handleNotificationRows(rows)
                        );
                    }),
                    deps.subscribeGroupInstances((snapshot) => {
                        void runSafely('group instances', () =>
                            handleGroupInstances(snapshot)
                        );
                    }),
                    deps.subscribeGroupProfiles((groupId, profile) => {
                        guard('group profile', () =>
                            handleGroupProfile(groupId, profile)
                        );
                    }),
                    deps.subscribeGroupDialogs((groupId, seedData) => {
                        guard('group dialog', () =>
                            handleGroupProfile(groupId, seedData)
                        );
                    })
                );
            } catch (error) {
                // 订阅到一半失败：已经订上的照常工作，缺的记一条日志
                deps.log('start failed:', error);
            }
            unsubscribers = created;
            // 订阅之前已经在 store 里的通知算旧的：只记 id，不补报
            guard('notifications seed', () =>
                handleNotificationRows(deps.readNotificationRows())
            );
        },

        stop() {
            resetSession();
            unsubscribeAll();
            userId = null;
        },

        handleIdentityChange() {
            const nextUserId = deps.readUserId();
            if (nextUserId === userId) {
                return;
            }
            userId = nextUserId;
            resetSession();
            if (unsubscribers.length > 0) {
                guard('notifications seed', () =>
                    handleNotificationRows(deps.readNotificationRows())
                );
            }
        }
    };
}

// ---------------------------------------------------------------------------
// 应用里用的实例
// ---------------------------------------------------------------------------

async function fetchGroupAnnouncement(
    groupId: string
): Promise<GroupAnnouncement | null> {
    const response = await commands.appVrchatGroupGet({ groupId });
    const json = unwrapVrchatGroupResponse(
        response,
        `groups/${encodeURIComponent(groupId)}`
    ).json;
    return readGroupAnnouncement(json);
}

async function refreshGroupChannelList(): Promise<void> {
    const controller = await loadGroupChannelController();
    if (controller) {
        await controller.refreshList();
    }
}

function readLocalStorage(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeLocalStorage(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch (error) {
        console.debug('[group-channel] card reporter storage failed:', error);
    }
}

/** 实体缓存里的群组资料（`['group', groupId, includeRoles, …]`）更新时回调。 */
function subscribeGroupProfiles(
    listener: (groupId: string, profile: unknown) => void
): () => void {
    return queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated') {
            return;
        }
        const key = event.query.queryKey;
        if (
            !Array.isArray(key) ||
            key[0] !== 'group' ||
            typeof key[1] !== 'string' ||
            typeof key[2] !== 'boolean'
        ) {
            return;
        }
        // 聚焦到别的账号时，资料是以那个账号的身份取的：不能拿来给当前账号上报
        const currentUserId = String(
            useRuntimeStore.getState().auth.currentUserId || ''
        ).trim();
        const actingUserId = key.find(
            (part) => isRecord(part) && typeof part.actingUserId === 'string'
        );
        if (
            actingUserId &&
            (actingUserId as { actingUserId: string }).actingUserId !==
                currentUserId
        ) {
            return;
        }
        const data = event.query.state.data;
        if (isRecord(data)) {
            listener(key[1], data);
        }
    });
}

/** 群组对话框打开（换了群组 / 换了种子数据）时回调。 */
function subscribeGroupDialogs(
    listener: (groupId: string, seedData: unknown) => void
): () => void {
    let previous = useDialogStore.getState().activeDialog;
    return useDialogStore.subscribe((state) => {
        const dialog = state.activeDialog;
        if (dialog === previous) {
            return;
        }
        const previousDialog = previous;
        previous = dialog;
        if (!dialog || dialog.kind !== 'group' || !dialog.entityId) {
            return;
        }
        if (
            previousDialog &&
            previousDialog.entityId === dialog.entityId &&
            previousDialog.payload === dialog.payload
        ) {
            // 只是改了标题之类的元数据
            return;
        }
        listener(dialog.entityId, dialog.payload?.seedData ?? null);
    });
}

/** 活跃账号的群组实例投影变化时回调。 */
function subscribeGroupInstances(
    listener: (snapshot: GroupInstancesSnapshot) => void
): () => void {
    let previous = useRuntimeStore.getState().groupInstances;
    return useRuntimeStore.subscribe((state) => {
        const next = state.groupInstances;
        if (next === previous) {
            return;
        }
        previous = next;
        listener({
            userId: next.userId,
            endpoint: next.endpoint,
            status: next.status,
            fetchedAt: next.fetchedAt,
            instances: next.instances
        });
    });
}

export const groupChannelCardReporter: GroupChannelCardReporterApi =
    createGroupChannelCardReporter({
        async reportCard(groupId, card) {
            await groupChannelApi.reportCard(groupId, card);
        },
        readList: () => useGroupChannelStore.getState().list,
        refreshList: refreshGroupChannelList,
        readUserId: () =>
            String(
                useRuntimeStore.getState().auth.currentUserId || ''
            ).trim() || null,
        isPresenceEnabled: () => useChannelStore.getState().enabled,
        fetchGroupAnnouncement,
        readNotificationRows: () =>
            useVrcNotificationStore.getState().rowsByOwner,
        subscribeNotifications(listener) {
            let previous = useVrcNotificationStore.getState().rowsByOwner;
            return useVrcNotificationStore.subscribe((state) => {
                if (state.rowsByOwner === previous) {
                    return;
                }
                previous = state.rowsByOwner;
                listener(state.rowsByOwner);
            });
        },
        subscribeGroupInstances,
        subscribeGroupProfiles,
        subscribeGroupDialogs,
        readStorage: readLocalStorage,
        writeStorage: writeLocalStorage,
        now: () => Date.now(),
        translate: (key) => i18n.t(key),
        log: (...args) =>
            console.debug('[group-channel] card reporter:', ...args)
    });
