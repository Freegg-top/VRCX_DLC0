/**
 * 动态页文案（由「社交核心」波次的代理维护）。
 *
 * 键都在 `feed.*` 下，与桌面 `view.feed.*` 保持同一套语义（类型名 / 谓语），
 * 但按触屏重写：桌面那套是表格列与右键菜单，手机端只有单行卡片。
 *
 * 注意：i18next 用 `.` 做路径分隔，键名本身不能带点（`instance.closed` →
 * `instance_closed`）。
 */
export const feedZhCN = {
    feed: {
        title: '动态',
        refresh: '刷新动态',
        refreshing: '正在刷新…',
        filter_all: '全部',
        filter_label: '类型筛选',
        filter: {
            GPS: '位置变动',
            Online: '上线',
            Offline: '下线',
            Status: '状态/签名',
            Avatar: '模型',
            Bio: '简介',
            GroupChange: '群组',
            Mutual: '共同好友'
        },
        type: {
            GPS: '位置变动',
            Online: '上线',
            Offline: '下线',
            Status: '状态/签名变动',
            Avatar: '模型变动',
            Bio: '简介变更',
            GroupChange: '群组变动',
            MutualFriend: '关注玩家共同好友',
            MutualFriendshipStart: '共同好友建立',
            MutualFriendshipEnd: '共同好友解除',
            MutualOptOut: '关闭共同好友显示',
            OnPlayerJoining: '加入实例',
            instance_closed: '实例关闭',
            unknown: '动态'
        },
        group_change: {
            joined: '加入',
            left: '离开'
        },
        mutual_and: ' 与 ',
        mutual_start_predicate: ' 成为好友',
        mutual_end_predicate: ' 不再是好友',
        mutual_opt_out_suffix: ' 关闭了共同好友显示',
        unknown_user: '未知用户',
        status: {
            active: '在线',
            state_active: '在线（网页）',
            join_me: '求加入',
            ask_me: '请先询问',
            busy: '忙碌',
            offline: '离线'
        },
        detail: {
            previous_location: '来自 {value}',
            previous_avatar: '上一个模型：{value}',
            previous_status: '之前：{value}',
            previous_bio: '之前：{value}'
        },
        loading: '正在加载动态…',
        error: '动态加载失败',
        error_detail: '动态加载失败：{message}',
        empty: '还没有动态',
        empty_filtered: '当前筛选下没有动态',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '动态来自后端实时通道；在安卓宿主内运行后即可显示。',
        load_more: '加载更多',
        load_more_remaining: '加载更多（还有 {count} 条）',
        load_more_backend: '加载更早的动态',
        loading_more: '正在加载…',
        all_loaded: '已经到底了',
        new_rows: '{count} 条新动态',
        back_to_top: '回到顶部',
        count: '共 {count} 条',
        exclude: {
            button: '排除用户',
            button_selected: '已排除 {count} 人',
            title: '排除用户',
            description: '被排除的用户不会出现在动态里；名单与桌面设置页共用。',
            search_placeholder: '搜索好友',
            excluded_group: '已排除',
            friends_group: '好友',
            hide_all: '隐藏全部动态',
            hide_all_hint: '关闭时只隐藏位置变动',
            remove: '取消排除',
            add: '排除',
            empty: '还没有排除任何用户',
            no_match: '没有匹配的好友',
            close: '完成'
        },
        row_actions: {
            title: '动态操作',
            open_profile: '查看资料',
            exclude_user: '排除此用户',
            unexclude_user: '取消排除',
            close: '关闭'
        }
    }
};

export const feedEn = {
    feed: {
        title: 'Feed',
        refresh: 'Refresh feed',
        refreshing: 'Refreshing…',
        filter_all: 'All',
        filter_label: 'Type filters',
        filter: {
            GPS: 'Location',
            Online: 'Online',
            Offline: 'Offline',
            Status: 'Status',
            Avatar: 'Avatar',
            Bio: 'Bio',
            GroupChange: 'Group',
            Mutual: 'Mutual'
        },
        type: {
            GPS: 'Location change',
            Online: 'Online',
            Offline: 'Offline',
            Status: 'Status change',
            Avatar: 'Avatar change',
            Bio: 'Bio change',
            GroupChange: 'Group change',
            MutualFriend: 'Mutual friend',
            MutualFriendshipStart: 'Mutual friendship started',
            MutualFriendshipEnd: 'Mutual friendship ended',
            MutualOptOut: 'Mutual friends hidden',
            OnPlayerJoining: 'Joined instance',
            instance_closed: 'Instance closed',
            unknown: 'Feed'
        },
        group_change: {
            joined: 'Joined',
            left: 'Left'
        },
        mutual_and: ' and ',
        mutual_start_predicate: ' became friends',
        mutual_end_predicate: ' are no longer friends',
        mutual_opt_out_suffix: ' hid mutual friends',
        unknown_user: 'Unknown user',
        status: {
            active: 'Online',
            state_active: 'Online (web)',
            join_me: 'Join me',
            ask_me: 'Ask me',
            busy: 'Busy',
            offline: 'Offline'
        },
        detail: {
            previous_location: 'from {value}',
            previous_avatar: 'Previous avatar: {value}',
            previous_status: 'Before: {value}',
            previous_bio: 'Before: {value}'
        },
        loading: 'Loading the feed…',
        error: 'Failed to load the feed',
        error_detail: 'Failed to load the feed: {message}',
        empty: 'No feed entries yet',
        empty_filtered: 'No entries match the current filters',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'The feed comes from the backend realtime channel. Run the app inside the Android host to see it.',
        load_more: 'Load more',
        load_more_remaining: 'Load more ({count} left)',
        load_more_backend: 'Load older entries',
        loading_more: 'Loading…',
        all_loaded: 'That is everything',
        new_rows: '{count} new entries',
        back_to_top: 'Back to top',
        count: '{count} entries',
        exclude: {
            button: 'Exclude users',
            button_selected: '{count} excluded',
            title: 'Exclude users',
            description:
                'Excluded users never show up in the feed. The list is shared with the desktop settings page.',
            search_placeholder: 'Search friends',
            excluded_group: 'Excluded',
            friends_group: 'Friends',
            hide_all: 'Hide all feed entries',
            hide_all_hint: 'When off, only location changes are hidden',
            remove: 'Stop excluding',
            add: 'Exclude',
            empty: 'Nobody is excluded yet',
            no_match: 'No matching friends',
            close: 'Done'
        },
        row_actions: {
            title: 'Entry actions',
            open_profile: 'View profile',
            exclude_user: 'Exclude this user',
            unexclude_user: 'Stop excluding',
            close: 'Close'
        }
    }
};
