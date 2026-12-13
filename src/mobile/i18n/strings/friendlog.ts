/**
 * 好友日志页文案（第 3 波）。
 *
 * 键都在 `friendlog.*` 下，语义与桌面 `view.friend_log.*` 一一对应（类型名 /
 * 分组 / 搜索 / 日期范围），但按触屏重写：桌面那套是表格列 + 右键菜单，
 * 手机端只有「顶部一条工具栏 + 行卡片 + 底部抽屉」。
 *
 * 注意：i18next 用 `.` 做路径分隔，键名本身不能带点。
 * 只写有后端命令支撑的项；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型）。
 */
export const friendlogZhCN = {
    friendlog: {
        title: '好友日志',
        loading: '正在加载好友日志…',
        error: '好友日志加载失败',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '好友日志来自本地数据库；在安卓宿主内运行后即可显示。',
        not_signed_in: '登录后即可查看好友日志',
        empty: '还没有好友日志',
        empty_filtered: '没有符合当前筛选的好友日志',
        count: '共 {count} 条',
        refresh: '刷新好友日志',
        unknown_user: '未知用户',
        type: {
            Friend: '新的好友',
            Unfriend: '删除好友',
            FriendRequest: '好友请求',
            CancelFriendRequest: '取消好友申请',
            DisplayName: '昵称变动',
            TrustLevel: '等级变动',
            unknown: '好友日志'
        },
        detail: {
            display_name: '{previous} → {current}',
            trust_level: '{previous} → {current}'
        },
        target_user: '只看 {name}',
        target_user_clear: '取消只看该用户',
        filter: {
            button: '筛选',
            button_active: '筛选（{count}）',
            title: '筛选好友日志',
            types: '类型',
            types_all: '全部类型',
            group_relationships: '好友关系',
            group_requests: '好友请求',
            group_profile_changes: '资料变化',
            search: '关键词',
            search_placeholder: '搜索好友昵称',
            date_range: '日期范围',
            date_from: '开始日期',
            date_to: '结束日期',
            date_hint: '留空表示不限；按本地时间计算。',
            apply: '应用筛选',
            clear: '清除筛选',
            close: '关闭'
        },
        load_more: '加载更早的记录',
        loading_more: '正在加载…',
        load_more_failed: '加载更早的记录失败',
        all_loaded: '已经到底了',
        window_full: '已加载 {count} 条上限',
        back_to_latest: '回到最新',
        row_actions: {
            title: '日志操作',
            open_profile: '查看资料',
            only_user: '只看这个用户',
            delete: '删除这条记录',
            close: '关闭'
        },
        delete: {
            confirm_title: '删除这条好友日志？',
            confirm_description: '删除后无法恢复；只会删除这一条记录。',
            confirm: '删除',
            cancel: '取消',
            failed: '删除失败',
            none_deleted: '没有删除任何记录，请刷新后重试',
            scope_changed: '账号范围已变化，请刷新后重试',
            owner_missing: '无法确认这一行属于哪个账号，操作已拒绝'
        }
    }
};

export const friendlogEn = {
    friendlog: {
        title: 'Friend log',
        loading: 'Loading the friend log…',
        error: 'Failed to load the friend log',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'The friend log comes from the local database. Run the app inside the Android host to see it.',
        not_signed_in: 'Sign in to see the friend log',
        empty: 'No friend log entries yet',
        empty_filtered: 'No friend log entries match the current filters',
        count: '{count} entries',
        refresh: 'Refresh friend log',
        unknown_user: 'Unknown user',
        type: {
            Friend: 'New friend',
            Unfriend: 'Friend removed',
            FriendRequest: 'Friend request',
            CancelFriendRequest: 'Friend request canceled',
            DisplayName: 'Display name',
            TrustLevel: 'Trust level',
            unknown: 'Friend log'
        },
        detail: {
            display_name: '{previous} → {current}',
            trust_level: '{previous} → {current}'
        },
        target_user: 'Only {name}',
        target_user_clear: 'Stop filtering by this user',
        filter: {
            button: 'Filter',
            button_active: 'Filter ({count})',
            title: 'Filter the friend log',
            types: 'Types',
            types_all: 'All types',
            group_relationships: 'Friend relationships',
            group_requests: 'Friend requests',
            group_profile_changes: 'Profile changes',
            search: 'Keyword',
            search_placeholder: 'Search friend names',
            date_range: 'Date range',
            date_from: 'From',
            date_to: 'To',
            date_hint: 'Leave empty for no limit; uses local time.',
            apply: 'Apply filters',
            clear: 'Clear filters',
            close: 'Close'
        },
        load_more: 'Load older entries',
        loading_more: 'Loading…',
        load_more_failed: 'Could not load older entries',
        all_loaded: 'That is everything',
        window_full: 'Loaded the {count} entry limit',
        back_to_latest: 'Back to latest',
        row_actions: {
            title: 'Entry actions',
            open_profile: 'View profile',
            only_user: 'Only this user',
            delete: 'Delete this entry',
            close: 'Close'
        },
        delete: {
            confirm_title: 'Delete this friend log entry?',
            confirm_description:
                'This cannot be undone; only this single entry is deleted.',
            confirm: 'Delete',
            cancel: 'Cancel',
            failed: 'Delete failed',
            none_deleted: 'No entry was deleted; refresh and try again',
            scope_changed: 'The account scope changed; refresh and try again',
            owner_missing:
                'Cannot tell which account this row belongs to; action refused'
        }
    }
};
