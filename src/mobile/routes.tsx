import {
    BellIcon,
    MenuIcon,
    RssIcon,
    SearchIcon,
    UsersIcon,
    type LucideIcon
} from 'lucide-react';
import { Navigate, matchPath, type RouteObject } from 'react-router';

import { CloudLookupPage } from './pages/CloudLookupPage';
import { ExploreInstancesPage } from './pages/ExploreInstancesPage';
import { FavoriteImportPage } from './pages/FavoriteImportPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { FeedPage } from './pages/FeedPage';
import { FriendAvatarsPage } from './pages/FriendAvatarsPage';
import { FriendDetailPage } from './pages/FriendDetailPage';
import { FriendGroupsPage } from './pages/FriendGroupsPage';
import { FriendLogPage } from './pages/FriendLogPage';
import { FriendNetworkPage } from './pages/FriendNetworkPage';
import { FriendsPage } from './pages/FriendsPage';
import { FriendWorldsPage } from './pages/FriendWorldsPage';
import { GroupDetailPage } from './pages/GroupDetailPage';
import { HotWorldsPage } from './pages/HotWorldsPage';
import { InstanceDetailPage } from './pages/InstanceDetailPage';
import { InventoryPage } from './pages/InventoryPage';
import { LoginPage } from './pages/LoginPage';
import { ModerationPage } from './pages/ModerationPage';
import { MorePage } from './pages/MorePage';
import { MutualFriendsPage } from './pages/MutualFriendsPage';
import { MyAvatarsPage } from './pages/MyAvatarsPage';
import { MyGroupsPage } from './pages/MyGroupsPage';
import { NotificationHistoryPage } from './pages/NotificationHistoryPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { ThemesPage } from './pages/ThemesPage';
import { VrchatStorePage } from './pages/VrchatStorePage';
import { WatchedUsersPage } from './pages/WatchedUsersPage';
import { WorldDetailPage } from './pages/WorldDetailPage';

export type MobileTabId =
    | 'friends'
    | 'feed'
    | 'notifications'
    | 'search'
    | 'more';

export type MobileRoute = RouteObject & {
    /** 底部标签栏高亮项；`null` = 全屏页（登录页 / 推入页），不显示标签栏。 */
    tab: MobileTabId | null;
    /** 是否显示系统风格标题栏。 */
    header: boolean;
    /** 标题文案（`mobile` 命名空间 key）。 */
    titleKey: string;
    /** 推入页：显示返回按钮。 */
    back?: boolean;
    /** 没有可回退历史时的兜底落地页。 */
    backTo?: string;
    /** 动态路由标题（优先于 `titleKey`）。 */
    resolveTitle?: (
        params: Readonly<Record<string, string | undefined>>
    ) => string;
};

/**
 * 移动端路由表。
 *
 * 标签页（好友 / 动态 / 通知 / 搜索 / 更多）常驻底部标签栏；
 * 设置、好友资料与各功能页属于「推入页」：隐藏标签栏、标题栏带返回按钮。
 */
export const mobileRoutes: MobileRoute[] = [
    {
        path: '/login',
        element: <LoginPage />,
        tab: null,
        header: false,
        titleKey: 'login.title'
    },
    {
        path: '/friends',
        element: <FriendsPage />,
        tab: 'friends',
        header: true,
        titleKey: 'friends.title'
    },
    {
        path: '/feed',
        element: <FeedPage />,
        tab: 'feed',
        header: true,
        titleKey: 'feed.title'
    },
    {
        path: '/notifications',
        element: <NotificationsPage />,
        tab: 'notifications',
        header: true,
        titleKey: 'notifications.title'
    },
    {
        path: '/notifications/history',
        element: <NotificationHistoryPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/notifications',
        titleKey: 'notifications.history_title'
    },
    {
        path: '/search',
        element: <SearchPage />,
        tab: 'search',
        header: true,
        titleKey: 'search.title'
    },
    {
        path: '/more',
        element: <MorePage />,
        tab: 'more',
        header: true,
        titleKey: 'more.title'
    },
    {
        path: '/settings',
        element: <SettingsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'settings.title'
    },
    {
        path: '/friend/:userId',
        element: <FriendDetailPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/friends',
        titleKey: 'friends.title'
    },
    // 第 3 波：社交扩展（页面主体由各代理在独占地盘内实现，这里只接线）。
    {
        path: '/watched-users',
        element: <WatchedUsersPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'watched.title'
    },
    {
        path: '/friend-log',
        element: <FriendLogPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'friendlog.title'
    },
    {
        path: '/friend-groups',
        element: <FriendGroupsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'friendgroups.title'
    },
    {
        path: '/friend-worlds',
        element: <FriendWorldsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'friendworlds.title'
    },
    {
        path: '/mutual-friends',
        element: <MutualFriendsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'mutualfriends.title'
    },
    {
        path: '/moderation',
        element: <ModerationPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'moderation.title'
    },
    {
        path: '/groups',
        element: <MyGroupsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'groups.title'
    },
    {
        path: '/groups/:groupId',
        element: <GroupDetailPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/groups',
        titleKey: 'groups.detail_title'
    },
    // 第 4 波：内容页（页面主体由各代理在独占地盘内实现，这里只接线）。
    // 这些页面在桌面都包在 `AccountBoundPageGate` 里 → 聚合态整页锁定
    // （见 `components/accounts/mobileAccountBoundRoutes.ts`）。
    {
        path: '/explore-instances',
        element: <ExploreInstancesPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'explore.title'
    },
    {
        path: '/worlds/:worldId',
        element: <WorldDetailPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/friends',
        titleKey: 'worlddetail.world_title'
    },
    {
        path: '/instance',
        element: <InstanceDetailPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/friends',
        titleKey: 'worlddetail.instance_title'
    },
    {
        path: '/favorites',
        element: <FavoritesPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'favorites.title'
    },
    {
        // 类别从 `?kind=world|avatar|friend` 读；非法值由页面自己跳回 `/favorites`。
        path: '/favorites/import',
        element: <FavoriteImportPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/favorites',
        titleKey: 'favorites.title'
    },
    {
        path: '/store',
        element: <VrchatStorePage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'store.title'
    },
    {
        path: '/avatars',
        element: <MyAvatarsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'avatars.title'
    },
    {
        path: '/friend-avatars',
        element: <FriendAvatarsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'avatars.friend_title'
    },
    {
        path: '/inventory',
        element: <InventoryPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'inventory.title'
    },
    // 第 5 波：数据与外观（页面主体由各代理在独占地盘内实现，这里只接线）。
    {
        // 桌面这一页不在 `AccountBoundPageGate` 里：聚合态照常取数，不锁定。
        path: '/hot-worlds',
        element: <HotWorldsPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'hotworlds.title'
    },
    {
        // 桌面这一页包在 `AccountBoundPageGate` 里：聚合态整页锁定。
        path: '/friend-network',
        element: <FriendNetworkPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'friendnetwork.title'
    },
    {
        // 主题是机器级设置，与账号无关：不进聚合态锁定清单。入口在设置页「界面与显示」。
        path: '/themes',
        element: <ThemesPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/settings',
        titleKey: 'themes.title'
    },
    {
        // 桌面整页包在 `AccountBoundPageGate` 里：聚合态整页锁定。
        path: '/cloud-lookup',
        element: <CloudLookupPage />,
        tab: null,
        header: true,
        back: true,
        backTo: '/more',
        titleKey: 'cloudlookup.title'
    },
    {
        path: '*',
        element: <Navigate to="/friends" replace />,
        tab: null,
        header: false,
        titleKey: 'friends.title'
    }
];

export const mobileTabs: ReadonlyArray<{
    id: MobileTabId;
    path: string;
    labelKey: string;
    Icon: LucideIcon;
}> = [
    {
        id: 'friends',
        path: '/friends',
        labelKey: 'tab.friends',
        Icon: UsersIcon
    },
    { id: 'feed', path: '/feed', labelKey: 'tab.feed', Icon: RssIcon },
    {
        id: 'notifications',
        path: '/notifications',
        labelKey: 'tab.notifications',
        Icon: BellIcon
    },
    { id: 'search', path: '/search', labelKey: 'tab.search', Icon: SearchIcon },
    { id: 'more', path: '/more', labelKey: 'tab.more', Icon: MenuIcon }
];

export function findMobileRoute(pathname: string): {
    route: MobileRoute;
    params: Readonly<Record<string, string | undefined>>;
} | null {
    for (const route of mobileRoutes) {
        if (!route.path) {
            continue;
        }
        const match = matchPath(route.path, pathname);
        if (match) {
            return { route, params: match.params };
        }
    }
    return null;
}
