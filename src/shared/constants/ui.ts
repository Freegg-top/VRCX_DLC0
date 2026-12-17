import { toolNavDefinitions } from './tools';

const navDefinitions = [
    {
        key: 'feed',
        icon: 'lucide:Rss',
        tooltip: 'nav_tooltip.feed',
        labelKey: 'nav_tooltip.feed',
        routeName: 'feed'
    },
    {
        key: 'friends-locations',
        icon: 'lucide:MapPin',
        tooltip: 'nav_tooltip.friends_locations',
        labelKey: 'nav_tooltip.friends_locations',
        routeName: 'friends-locations'
    },
    {
        key: 'watched-users',
        // 与档案对话框的「关注」动作保持同一图标，避免和收藏好友的 UserStar 撞车。
        icon: 'lucide:ScanEye',
        tooltip: 'watchedUsers.title',
        labelKey: 'watchedUsers.title',
        routeName: 'watched-users'
    },
    {
        // 云端查询: 旧版 ri-cloud-line 沿用云朵语义。
        key: 'cloud-lookup',
        icon: 'lucide:Cloud',
        tooltip: 'view.feed.cloud_lookup.header',
        labelKey: 'view.feed.cloud_lookup.header',
        routeName: 'cloud-lookup'
    },
    {
        // freegg 网站两个常用功能的原生界面：视频/直播解析、歌单/单曲解析。
        key: 'video-live-parse',
        icon: 'lucide:Clapperboard',
        tooltip: 'nav_tooltip.video_live_parse',
        labelKey: 'nav_tooltip.video_live_parse',
        routeName: 'video-live-parse'
    },
    {
        key: 'music-parse',
        icon: 'lucide:ListMusic',
        tooltip: 'nav_tooltip.music_parse',
        labelKey: 'nav_tooltip.music_parse',
        routeName: 'music-parse'
    },
    {
        // 下载管理：解析历史的下载文件、下载进度与本机链接服务。
        key: 'media-library',
        icon: 'lucide:FolderDown',
        tooltip: 'nav_tooltip.media_library',
        labelKey: 'nav_tooltip.media_library',
        routeName: 'media-library'
    },
    {
        // 小B站：在软件里登录 B 站账号浏览、搜索、看历史与收藏。
        key: 'mini-bili',
        icon: 'lucide:MonitorPlay',
        tooltip: 'nav_tooltip.mini_bili',
        labelKey: 'nav_tooltip.mini_bili',
        routeName: 'mini-bili'
    },
    {
        // 网易云：在软件里搜索歌曲、看每日推荐与歌单。
        key: 'netease-music',
        icon: 'lucide:AudioLines',
        tooltip: 'nav_tooltip.netease_music',
        labelKey: 'nav_tooltip.netease_music',
        routeName: 'netease-music'
    },
    {
        key: 'game-log',
        icon: 'lucide:History',
        tooltip: 'nav_tooltip.game_log',
        labelKey: 'nav_tooltip.game_log',
        routeName: 'game-log'
    },
    {
        key: 'player-list',
        icon: 'lucide:Gamepad2',
        tooltip: 'nav_tooltip.player_list',
        labelKey: 'nav_tooltip.player_list',
        routeName: 'player-list'
    },
    {
        key: 'search',
        icon: 'lucide:Search',
        tooltip: 'nav_tooltip.search',
        labelKey: 'nav_tooltip.search',
        routeName: 'search'
    },
    {
        key: 'browse-history',
        icon: 'lucide:Footprints',
        tooltip: 'browse_history.title',
        labelKey: 'browse_history.title',
        routeName: 'browse-history'
    },
    {
        key: 'favorite-friends',
        icon: 'lucide:UserStar',
        tooltip: 'nav_tooltip.favorite_friends',
        labelKey: 'nav_tooltip.favorite_friends',
        routeName: 'favorite-friends'
    },
    {
        key: 'favorite-groups',
        icon: 'lucide:UsersRound',
        tooltip: 'saved_group_favorites.title',
        labelKey: 'saved_group_favorites.title',
        routeName: 'favorite-groups'
    },
    {
        key: 'favorite-worlds',
        icon: 'lucide:MapPinned',
        tooltip: 'nav_tooltip.favorite_worlds',
        labelKey: 'nav_tooltip.favorite_worlds',
        routeName: 'favorite-worlds'
    },
    {
        key: 'favorite-avatars',
        icon: 'lucide:PersonStanding',
        tooltip: 'nav_tooltip.favorite_avatars',
        labelKey: 'nav_tooltip.favorite_avatars',
        routeName: 'favorite-avatars'
    },
    {
        key: 'friend-log',
        icon: 'lucide:Logs',
        tooltip: 'nav_tooltip.friend_log',
        labelKey: 'nav_tooltip.friend_log',
        routeName: 'friend-log'
    },
    {
        key: 'friend-list',
        icon: 'lucide:UserRoundCheck',
        tooltip: 'nav_tooltip.friend_list',
        labelKey: 'nav_tooltip.friend_list',
        routeName: 'friend-list'
    },
    {
        key: 'moderation',
        icon: 'lucide:ShieldUser',
        tooltip: 'nav_tooltip.moderation',
        labelKey: 'nav_tooltip.moderation',
        routeName: 'moderation'
    },
    {
        key: 'notification',
        icon: 'lucide:Bell',
        tooltip: 'nav_tooltip.notification',
        labelKey: 'nav_tooltip.notification',
        routeName: 'notification'
    },
    {
        key: 'my-avatars',
        icon: 'lucide:PersonStanding',
        tooltip: 'nav_tooltip.my_avatars',
        labelKey: 'nav_tooltip.my_avatars',
        routeName: 'my-avatars'
    },
    {
        // 好友的模型：必须与 my-avatars（PersonStanding）和「收藏群组」
        // （UsersRound）区分开；Users 已在 navIcons 注册且默认导航未占用。
        key: 'friend-avatars',
        icon: 'lucide:Users',
        tooltip: 'view.friend_avatars.header',
        labelKey: 'view.friend_avatars.header',
        routeName: 'friend-avatars'
    },
    {
        // 好友的世界：地球图标与「收藏世界」的 MapPinned 区分开。
        key: 'friend-worlds',
        icon: 'lucide:Globe',
        tooltip: 'view.friend_worlds.header',
        labelKey: 'view.friend_worlds.header',
        routeName: 'friend-worlds'
    },
    {
        key: 'activity',
        icon: 'lucide:Activity',
        tooltip: 'view.activity.title',
        labelKey: 'view.activity.title',
        routeName: 'activity'
    },
    {
        key: 'charts-mutual',
        icon: 'lucide:Waypoints',
        tooltip: 'view.charts.mutual_friend.tab_label',
        labelKey: 'view.charts.mutual_friend.tab_label',
        routeName: 'charts-mutual'
    },
    {
        // 好友的好友：与关系图（Waypoints）区分开，用 Network 表示「好友的连接」。
        key: 'friend-network',
        icon: 'lucide:Network',
        tooltip: 'friend_network.header',
        labelKey: 'friend_network.header',
        routeName: 'friend-network'
    },
    {
        // 好友的活动图表：Activity 已被「活动记录」占用，用 ChartBar 表示「按天的活动图表」。
        key: 'charts-friend-activity',
        icon: 'lucide:ChartBar',
        tooltip: 'view.charts.friend_activity.header',
        labelKey: 'view.charts.friend_activity.header',
        routeName: 'charts-friend-activity'
    },
    {
        // 热门世界：旧版用火焰图标（ri-fire-line），沿用火焰语义。
        key: 'charts-hot-worlds',
        icon: 'lucide:Flame',
        tooltip: 'view.charts.hot_worlds.tab_label',
        labelKey: 'view.charts.hot_worlds.tab_label',
        routeName: 'charts-hot-worlds'
    },
    {
        // 群组中的好友：Users 已被「好友的模型」占用、UsersRound 被「收藏群组」占用，
        // 用 Contact（通讯录）表示「按群组归类的好友名单」。
        key: 'friend-groups',
        icon: 'lucide:Contact',
        tooltip: 'view.friend_groups.header',
        labelKey: 'view.friend_groups.header',
        routeName: 'friend-groups'
    },
    {
        key: 'tools',
        icon: 'lucide:Wrench',
        tooltip: 'nav_tooltip.tools',
        labelKey: 'nav_tooltip.tools',
        routeName: 'tools'
    },
    ...toolNavDefinitions
];

export { navDefinitions };

/**
 * 简洁模式下隐藏的导航项 key。
 *
 * 只在渲染层叠加过滤（见 `components/layout/navMenuModel.ts` 的
 * `applySimpleModeNavFilter`）：不写进 `hiddenKeys`、不动用户保存的布局，
 * 切回完整模式后原样恢复。保留项（feed / friends-locations / player-list /
 * search / friend-list / friend-log / notification / tools / 自定义仪表板 /
 * direct-access）不在此列。
 */
export const SIMPLE_MODE_HIDDEN_NAV_KEYS: readonly string[] = Object.freeze([
    'charts-mutual',
    'friend-network',
    'charts-friend-activity',
    'charts-hot-worlds',
    'friend-avatars',
    'friend-worlds',
    'friend-groups',
    'my-avatars',
    'activity',
    'browse-history',
    'watched-users',
    'cloud-lookup',
    'video-live-parse',
    'music-parse',
    'media-library',
    'mini-bili',
    'netease-music',
    'game-log',
    'moderation',
    'favorite-friends',
    'favorite-groups',
    'favorite-worlds',
    'favorite-avatars'
]);
