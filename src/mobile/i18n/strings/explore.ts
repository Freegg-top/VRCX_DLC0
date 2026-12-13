/**
 * 探索实例页文案（第 4 波）。
 *
 * 中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在
 * 类型检查时暴露）。插值用**单花括号** `{count}`：共用的 i18next 实例把插值定成单花括号，
 * 写 `{{count}}` 会在界面上原样显示出来。
 */
export const exploreZhCN = {
    explore: {
        title: '探索实例',
        shelf_label: '货架',
        refresh: '刷新',
        // 货架（与桌面静态货架表一一对应）
        shelf: {
            discover: '探索',
            discover_subtitle: 'VRChat 推荐的公开实例',
            active: '活跃实例',
            active_subtitle: '当前最热闹的公开实例',
            live_events: '正在进行的活动',
            live_events_subtitle: '正在进行的群组活动',
            upcoming_events: '即将开始的活动',
            upcoming_events_subtitle: '即将开始的群组活动'
        },
        // 状态
        loading: '正在读取…',
        loading_more: '正在加载更多…',
        load_failed: '加载此栏失败',
        no_results: '这里暂时没有内容',
        no_account: '登录后即可查看探索实例',
        host_unavailable: '未连接宿主',
        host_unavailable_hint: '探索实例来自后端；在安卓宿主内运行后即可显示。',
        show_more: '加载更多',
        all_loaded: '已全部显示',
        // 实例卡片
        open_instance: '查看实例详情',
        open_world: '查看世界',
        open_group: '查看群组',
        open_user: '查看用户',
        open_users: '查看实例里的用户',
        users_sheet_title: '实例里的用户',
        unknown_world: '未知世界',
        occupants: '{count} / {capacity} 人',
        friends_count: '{count} 位好友',
        friends_in_instance: '在这个实例里的好友',
        access_type: {
            public: '公开',
            group: '群组',
            friend_plus: '好友+',
            friend: '仅限好友',
            invite_plus: '邀请+',
            invite: '仅限邀请',
            group_public: '群组公开',
            group_plus: '群组+',
            group_members: '仅限群组成员'
        },
        // 活动
        event: {
            untitled: '未命名活动',
            unknown_group: '未知群组',
            open_group: '查看群组',
            status_live: '进行中',
            status_upcoming: '未开始',
            status_ended: '已结束',
            cancelled: '已取消',
            interested: '{count} 人感兴趣',
            follow: '关注',
            unfollow: '取消关注',
            follow_failed: '关注状态更新失败'
        }
    }
};

export const exploreEn = {
    explore: {
        title: 'Explore instances',
        shelf_label: 'Shelves',
        refresh: 'Refresh',
        // Shelves (one-to-one with the static shelf table)
        shelf: {
            discover: 'Discover',
            discover_subtitle: 'Public instances recommended by VRChat',
            active: 'Active instances',
            active_subtitle: 'The busiest public instances right now',
            live_events: 'Happening now',
            live_events_subtitle: 'Group events happening now',
            upcoming_events: 'Upcoming events',
            upcoming_events_subtitle: 'Group events starting soon'
        },
        // States
        loading: 'Loading…',
        loading_more: 'Loading more…',
        load_failed: 'Failed to load this shelf',
        no_results: 'Nothing here right now',
        no_account: 'Sign in to explore instances',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Explore instances come from the backend. Run the app inside the Android host to see them.',
        show_more: 'Load more',
        all_loaded: 'All shown',
        // Instance card
        open_instance: 'Open instance details',
        open_world: 'Open world',
        open_group: 'Open group',
        open_user: 'Open user',
        open_users: 'Show users in this instance',
        users_sheet_title: 'Users in this instance',
        unknown_world: 'Unknown world',
        occupants: '{count} / {capacity} users',
        friends_count: '{count} friends',
        friends_in_instance: 'Friends in this instance',
        access_type: {
            public: 'Public',
            group: 'Group',
            friend_plus: 'Friends+',
            friend: 'Friends only',
            invite_plus: 'Invite+',
            invite: 'Invite only',
            group_public: 'Group Public',
            group_plus: 'Group+',
            group_members: 'Group members only'
        },
        // Events
        event: {
            untitled: 'Untitled event',
            unknown_group: 'Unknown group',
            open_group: 'Open group',
            status_live: 'Live',
            status_upcoming: 'Upcoming',
            status_ended: 'Ended',
            cancelled: 'Cancelled',
            interested: '{count} interested',
            follow: 'Follow',
            unfollow: 'Unfollow',
            follow_failed: 'Failed to update follow state'
        }
    }
};
