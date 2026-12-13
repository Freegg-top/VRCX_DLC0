import type { FeedRowOutput } from '../bindings';
import type { MobileNotificationRow } from '../components/notifications/notificationRowModel';
import type {
    MobileSearchResult,
    MobileSearchTab
} from '../components/search/searchResultModel';
import { useMobileFeedStore } from '../state/mobileFeedStore';
import { useMobileNotificationsStore } from '../state/mobileNotificationsStore';
import { useMobileSearchStore } from '../state/mobileSearchStore';

/**
 * 仅供本地视觉自检的假数据（动态 / 通知 / 搜索）。
 *
 * **只能被 `./mobilePreviewFlag` 动态 import**：正式构建里那个 `import()` 分支
 * 是死代码，这个模块不会进产物（见 `mobilePreviewFlag.ts` 的说明）。
 *
 * 目的只有一个：在浏览器里用手机尺寸核对虚拟滚动、触控目标与长文案截断。
 */

let installed = false;

const FEED_TYPES = [
    'GPS',
    'Online',
    'Offline',
    'Status',
    'Avatar',
    'Bio',
    'GroupChange',
    'MutualFriendshipStart',
    'MutualFriendshipEnd',
    'MutualOptOut'
] as const;

const FEED_NAMES = [
    'Alice',
    'Bob',
    'Carol',
    'Dave',
    'Erin',
    'Frank',
    'Grace',
    'Heidi'
];

function mockFeedRows(count: number): FeedRowOutput[] {
    const now = Date.now();
    const rows: FeedRowOutput[] = [];
    for (let index = 0; index < count; index += 1) {
        const type = FEED_TYPES[index % FEED_TYPES.length];
        const userId = `usr_mock_${index % 40}`;
        const displayName = `${FEED_NAMES[index % FEED_NAMES.length]} ${index % 40}`;
        const createdAt = new Date(now - index * 60_000).toISOString();
        const row: FeedRowOutput = {
            rowId: count - index,
            sourceRank: 1,
            type,
            created_at: createdAt,
            userId,
            displayName
        };
        switch (type) {
            case 'GPS':
                row.worldName = `World ${index % 12}`;
                row.location = `wrld_mock_${index % 12}:${1000 + index}~region(us)`;
                row.previousLocation = `wrld_mock_${(index + 3) % 12}:${2000 + index}~region(eu)`;
                break;
            case 'Online':
            case 'Offline':
                row.worldName = `World ${index % 12}`;
                row.location = `wrld_mock_${index % 12}:${1000 + index}~region(us)`;
                break;
            case 'Status':
                row.status = index % 2 ? 'busy' : 'join me';
                row.previousStatus = 'active';
                row.statusDescription =
                    index % 3 === 0
                        ? '正在做一件很长很长的事情，长到需要截断显示'
                        : '';
                row.previousStatusDescription =
                    index % 3 === 0 ? '之前的状态签名' : '';
                break;
            case 'Avatar':
                row.avatarName = `Avatar ${index % 25}`;
                row.previousAvatarName = `Old Avatar ${index % 25}`;
                break;
            case 'Bio':
                row.bio = `这是第 ${index} 条简介，写得比较长，用来检查截断。`;
                row.previousBio = '上一版简介';
                break;
            case 'GroupChange':
                row.location = `grp_mock_${index % 5}`;
                row.groupName = `Group ${index % 5}`;
                row.changeType = index % 2 ? 'joined' : 'left';
                break;
            default:
                row.friendId = `usr_mock_${(index + 7) % 40}`;
                row.friendDisplayName = `${FEED_NAMES[(index + 3) % FEED_NAMES.length]} ${(index + 7) % 40}`;
                break;
        }
        rows.push(row);
    }
    return rows;
}

const NOTIFICATION_TYPES = [
    'invite',
    'friendRequest',
    'boop',
    'requestInvite',
    'message',
    'group.invite'
] as const;

function mockNotificationRows(count: number): MobileNotificationRow[] {
    const now = Date.now();
    const rows: MobileNotificationRow[] = [];
    for (let index = 0; index < count; index += 1) {
        const type = NOTIFICATION_TYPES[index % NOTIFICATION_TYPES.length];
        const createdAt = new Date(now - index * 120_000).toISOString();
        rows.push({
            id: `notif_mock_${index}`,
            version: 2,
            createdAt,
            created_at: createdAt,
            type,
            link: '',
            linkText: '',
            message: `${FEED_NAMES[index % FEED_NAMES.length]} 发来一条 ${type} 通知，文案可能比较长需要截断`,
            title: `${FEED_NAMES[index % FEED_NAMES.length]} ${index % 40}`,
            imageUrl: '',
            seen: index % 3 === 0,
            senderUserId: `usr_mock_${index % 40}`,
            senderUsername: `user_${index % 40}`,
            data: null,
            responses: null,
            details: {
                worldName: `World ${index % 12}`,
                responseSlot: 0,
                inviteMessage: index % 2 ? '来玩呀' : ''
            },
            expired: false
        });
    }
    return rows;
}

function mockSearchResults(
    tab: MobileSearchTab,
    count: number
): MobileSearchResult[] {
    const results: MobileSearchResult[] = [];
    for (let index = 0; index < count; index += 1) {
        if (tab === 'user') {
            results.push({
                kind: 'user',
                id: `usr_search_${index}`,
                displayName: `Search User ${index}`,
                username: `search_user_${index}`,
                imageUrl: '',
                status: index % 2 ? 'active' : 'offline',
                statusDescription: index % 4 ? '' : '状态签名',
                isFriend: index % 5 === 0
            });
        } else if (tab === 'world') {
            results.push({
                kind: 'world',
                id: `wrld_search_${index}`,
                name: `Search World ${index}`,
                authorName: `Author ${index % 7}`,
                imageUrl: '',
                capacity: 16 + (index % 4) * 8,
                occupants: index % 20,
                favorites: index * 3,
                heat: index % 9,
                releaseStatus: 'public'
            });
        } else {
            results.push({
                kind: 'group',
                id: `grp_search_${index}`,
                name: `Search Group ${index}`,
                shortCode: `GRP${index}`,
                discriminator: String(1000 + index),
                imageUrl: '',
                memberCount: index * 7,
                membershipStatus: index % 3 === 0 ? 'member' : ''
            });
        }
    }
    return results;
}

/** 灌入假数据；重复调用只生效一次（之后由控制器保持现状）。 */
export function installMobileListPreviewMock(): void {
    if (installed) {
        return;
    }
    installed = true;

    const feed = useMobileFeedStore.getState();
    feed.setRows(mockFeedRows(600));
    feed.setPaging(
        { createdAt: new Date().toISOString(), sourceRank: 1, rowId: 1 },
        true
    );
    feed.setVisibleCount(600);
    feed.setStatus('ready');

    const notifications = useMobileNotificationsStore.getState();
    notifications.setRows(mockNotificationRows(400));
    notifications.setPaging(
        { createdAt: new Date().toISOString(), id: 'notif_mock_0' },
        true
    );
    notifications.setUnreadCount(128);
    notifications.setStatus('ready');

    fillMobileSearchPreviewMock('user');
}

export function fillMobileSearchPreviewMock(tab: MobileSearchTab): void {
    const search = useMobileSearchStore.getState();
    const results = mockSearchResults(tab, 300);
    search.setTab(tab);
    search.setQuery('mock');
    search.setResults(results, results.length, true);
    search.setStatus('ready');
}
