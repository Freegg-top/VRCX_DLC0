import {
    resolveAccountIdentities,
    type AccountIdentity,
    type AccountRecord
} from '@/shared/accounts/identity';

import type { AccountFriendEntry } from '../bindings';
import {
    buildMobileRosterSlice,
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import type { MobileAccountSyncMode } from '../state/mobileAccountSyncMode';
import { useMobileFeedStore } from '../state/mobileFeedStore';
import { useMobileNotificationsStore } from '../state/mobileNotificationsStore';

/**
 * 仅供本地视觉自检的账号范围假数据（聚合 / 聚焦 / 切换抽屉）。
 *
 * **只能被 `./mobileAccountScopePreviewFlag` 动态 import**：正式构建里那个
 * `import()` 分支是死代码，这个模块不会进产物。
 *
 * 目的：在浏览器里用手机尺寸核对切换抽屉、合流名册的账号标识与锁定态。
 * 与 `preview/mockRuntime.ts` 的 1500 行名册配套：副号名册里故意放几条
 * 与活跃名册同 id 的好友（`usr_mock_000x`），用来核对「同名好友只出一行」。
 *
 * 列表页的假数据（`mobileListPreviewMock`）不带归属账号，这里顺手给动态 / 通知的
 * 行轮换盖上三个账号之一，用来核对聚合态的行账号角标（真实链路的 owner 来自
 * 后端跨账号查询）。
 */

const SELF = 'usr_preview_self';
const ALT = 'usr_preview_alt';
const THIRD = 'usr_preview_third';
const OWNERS = [SELF, ALT, THIRD];

function stampRowOwners<T extends { ownerUserId?: string | null }>(
    rows: T[]
): T[] | null {
    if (!rows.length || rows.every((row) => Boolean(row.ownerUserId))) {
        return null;
    }
    return rows.map((row, index) =>
        row.ownerUserId
            ? row
            : { ...row, ownerUserId: OWNERS[index % OWNERS.length] }
    );
}

/** 给预览里的动态 / 通知行盖上归属账号（盖满即停，不会自激）。 */
function stampListRowOwners(): void {
    const feed = useMobileFeedStore.getState();
    const nextFeed = stampRowOwners(feed.rows);
    if (nextFeed) {
        feed.setRows(nextFeed);
    }
    const notifications = useMobileNotificationsStore.getState();
    const nextNotifications = stampRowOwners(notifications.rows);
    if (nextNotifications) {
        notifications.setRows(nextNotifications);
    }
}

function entry(
    userId: string,
    displayName: string,
    state: 'online' | 'offline' | null,
    location = ''
): AccountFriendEntry {
    return {
        userId,
        displayName,
        avatarUrl: '',
        friendNumber: 0,
        state,
        location: state === 'online' ? location : null,
        status: state === 'online' ? 'active' : 'offline',
        statusDescription: '',
        onlineSinceMs: null,
        lastSeenAt: '2026-12-10T08:00:00.000Z'
    };
}

function records(): AccountRecord[] {
    return [
        {
            userId: SELF,
            displayName: 'Preview User',
            username: 'preview_user',
            avatarUrl: null,
            session: 'active',
            friendCount: 1500,
            feedCount: 320,
            unreadNotificationCount: 3,
            syncStatus: 'realtime'
        },
        {
            userId: ALT,
            displayName: '第二账号',
            username: 'second_account',
            avatarUrl: null,
            session: 'active',
            friendCount: 8,
            feedCount: 42,
            unreadNotificationCount: 12,
            syncStatus: 'realtime'
        },
        {
            userId: THIRD,
            displayName: '离线账号',
            username: 'offline_account',
            avatarUrl: null,
            session: 'offline',
            friendCount: 4,
            feedCount: 0,
            unreadNotificationCount: 0,
            syncStatus: 'logged_out'
        }
    ];
}

export function installMobileAccountScopePreviewMock(): void {
    const accountRecords = records();
    const resolved = resolveAccountIdentities({
        records: accountRecords,
        order: [],
        persisted: {}
    });
    const identitiesById: Record<string, AccountIdentity> = {};
    for (const identity of resolved.identities) {
        identitiesById[identity.userId] = identity;
    }
    const presence: Record<
        string,
        Pick<
            MobileScopeAccount,
            'presenceState' | 'presenceStatusDescription' | 'presenceLocation'
        >
    > = {
        [SELF]: {
            presenceState: 'online',
            presenceStatusDescription: '',
            presenceLocation: ''
        },
        [ALT]: {
            presenceState: 'idle',
            presenceStatusDescription: '',
            presenceLocation: ''
        },
        [THIRD]: {
            presenceState: 'offline',
            presenceStatusDescription: '',
            presenceLocation: ''
        }
    };
    const syncModes: Record<string, MobileAccountSyncMode | null> = {
        [SELF]: 'realtime',
        [ALT]: 'polling',
        [THIRD]: 'off'
    };

    const accounts: MobileScopeAccount[] = resolved.order
        .map((userId) => accountRecords.find((row) => row.userId === userId))
        .filter((row): row is AccountRecord => Boolean(row))
        .map((row) => ({
            userId: row.userId,
            displayName: row.displayName,
            username: row.username,
            iconUrl: row.avatarUrl ?? '',
            isCurrent: row.userId === SELF,
            presenceState: presence[row.userId]?.presenceState ?? 'offline',
            presenceStatusDescription:
                presence[row.userId]?.presenceStatusDescription ?? '',
            presenceLocation: presence[row.userId]?.presenceLocation ?? '',
            friendCount: row.friendCount,
            feedCount: row.feedCount,
            unreadNotificationCount: row.unreadNotificationCount,
            syncStatus: row.syncStatus ?? null,
            syncMode: syncModes[row.userId] ?? null
        }));

    const altFriends: AccountFriendEntry[] = [
        // 与活跃名册同 id：合流后只出一行（按 presence 档位决胜）。
        entry(
            'usr_mock_0000',
            'Mock Friend 0',
            'online',
            'wrld_mock_1:10000~region(us)'
        ),
        entry('usr_mock_0001', 'Mock Friend 1', 'offline'),
        // 副号独有的好友。
        entry(
            'usr_alt_0000',
            '副号好友 A',
            'online',
            'wrld_mock_2:20000~region(eu)'
        ),
        entry(
            'usr_alt_0001',
            '副号好友 B',
            'online',
            'wrld_mock_3:30000~region(us)'
        ),
        entry('usr_alt_0002', '副号好友 C', 'offline'),
        entry('usr_alt_0003', '副号好友 D', 'offline')
    ];
    const thirdFriends: AccountFriendEntry[] = [
        entry('usr_mock_0002', 'Mock Friend 2', 'offline'),
        entry('usr_third_0000', '离线账号好友 A', 'offline'),
        entry('usr_third_0001', '离线账号好友 B', 'offline')
    ];

    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: resolved.order,
        identitiesById,
        rostersByOwner: {
            [ALT]: buildMobileRosterSlice(
                altFriends.map((row) => row.userId),
                altFriends
            ),
            [THIRD]: buildMobileRosterSlice(
                thirdFriends.map((row) => row.userId),
                thirdFriends
            )
        }
    });

    // 列表页假数据可能先于 / 晚于这里灌入：先盖一次，再跟着两个 store 的变化盖。
    stampListRowOwners();
    useMobileFeedStore.subscribe(() => stampListRowOwners());
    useMobileNotificationsStore.subscribe(() => stampListRowOwners());
}
