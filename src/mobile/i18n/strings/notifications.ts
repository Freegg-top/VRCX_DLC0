/**
 * 通知页文案（由「社交核心」波次的代理维护）。
 *
 * 键都在 `notifications.*` 下。动作名沿用桌面 `view.notification.actions.*`
 * 的口径（接受 / 拒绝 / 忽略 / 标记已读），类型名按 VRChat 通知 type 归类。
 *
 * 注意：i18next 用 `.` 做路径分隔，类型键里的点统一换成下划线
 * （`group.invite` → `group_invite`）。
 */
export const notificationsZhCN = {
    notifications: {
        title: '通知',
        refresh: '刷新通知',
        refreshing: '正在同步…',
        mark_all_read: '全部已读',
        marking_all_read: '正在标记…',
        unread_count: '未读 {count}',
        loading: '正在加载通知…',
        error: '通知加载失败',
        error_detail: '通知加载失败：{message}',
        empty: '还没有通知',
        empty_unread: '没有未读通知',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '通知来自后端通知表与 VRChat 同步；在安卓宿主内运行后即可显示。',
        load_more: '加载更早的通知',
        loading_more: '正在加载…',
        all_loaded: '已经到底了',
        unread: '未读',
        expired: '已过期',
        unknown_sender: '未知发送者',
        unknown_type: '通知',
        expires_in: '{time}后过期',
        mark_read_done: '已标为已读',
        mark_all_done: '已全部标为已读',
        action_failed: '操作失败：{message}',
        type: {
            invite: '邀请',
            requestInvite: '邀请请求',
            friendRequest: '好友请求',
            boop: '戳一戳',
            inviteResponse: '邀请回应',
            requestInviteResponse: '邀请请求回应',
            message: '消息',
            group_invite: '群组邀请',
            group_event: '群组活动',
            group_change: '群组变动',
            group_announcement: '群组公告',
            moderation: '玩家管理',
            instance_closed: '实例关闭',
            economy_alert: '商店提醒',
            unknown: '通知'
        },
        actions: {
            accept: '接受',
            decline: '拒绝',
            ignore: '忽略',
            reply_boop: '回应',
            hide: '隐藏并过期',
            mark_read: '标为已读',
            open_profile: '查看资料',
            more: '更多操作'
        },
        row_actions: {
            title: '通知操作',
            close: '关闭'
        },
        /**
         * 通知历史页（推入页）。
         *
         * 口径：完整存档（已过期 / 已隐藏 / 更早的记录），只读为主 ——
         * 行上只有「标为已读」「隐藏并过期」，不做接受邀请之类的写操作。
         */
        history_title: '通知历史',
        history_entry: '查看历史',
        history_entry_desc: '已过期、已隐藏与更早的通知记录',
        history_hint:
            '这里包含已过期、已隐藏与更早的通知记录；只读为主，不做接受邀请等操作。',
        history_count: '已加载 {count} 条',
        history_refresh: '刷新历史',
        history_load_more: '加载更早的记录',
        history_empty: '还没有历史记录',
        /**
         * 标题栏副标题的同步状态（数据来自 `app__mobile_sync_status_get`）。
         * 键名带 `sync_status`，一眼能看出是同步状态而不是通知文案。
         */
        sync_status: {
            last_sync: '上次同步 {time}',
            never: '尚未同步',
            background_paused: '后台已暂停同步'
        },
        /** 系统通知点击后，功能落点页上带出的目标（标题栏按路由读查询串）。 */
        activation: {
            group: '群组 {groupId}',
            location: '位置 {location}'
        }
    }
};

export const notificationsEn = {
    notifications: {
        title: 'Notifications',
        refresh: 'Refresh notifications',
        refreshing: 'Syncing…',
        mark_all_read: 'Mark all read',
        marking_all_read: 'Marking…',
        unread_count: '{count} unread',
        loading: 'Loading notifications…',
        error: 'Failed to load notifications',
        error_detail: 'Failed to load notifications: {message}',
        empty: 'No notifications yet',
        empty_unread: 'No unread notifications',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Notifications come from the backend notification tables and the VRChat sync. Run the app inside the Android host to see them.',
        load_more: 'Load older notifications',
        loading_more: 'Loading…',
        all_loaded: 'That is everything',
        unread: 'Unread',
        expired: 'Expired',
        unknown_sender: 'Unknown sender',
        unknown_type: 'Notification',
        expires_in: 'expires in {time}',
        mark_read_done: 'Marked as read',
        mark_all_done: 'All marked as read',
        action_failed: 'Action failed: {message}',
        type: {
            invite: 'Invite',
            requestInvite: 'Invite request',
            friendRequest: 'Friend request',
            boop: 'Boop',
            inviteResponse: 'Invite response',
            requestInviteResponse: 'Invite request response',
            message: 'Message',
            group_invite: 'Group invite',
            group_event: 'Group event',
            group_change: 'Group change',
            group_announcement: 'Group announcement',
            moderation: 'Moderation',
            instance_closed: 'Instance closed',
            economy_alert: 'Store alert',
            unknown: 'Notification'
        },
        actions: {
            accept: 'Accept',
            decline: 'Decline',
            ignore: 'Ignore',
            reply_boop: 'Reply',
            hide: 'Hide and expire',
            mark_read: 'Mark as read',
            open_profile: 'View profile',
            more: 'More actions'
        },
        row_actions: {
            title: 'Notification actions',
            close: 'Close'
        },
        /**
         * Notification history page (pushed page).
         *
         * Full archive (expired / hidden / older records), read-only first:
         * rows only offer "Mark as read" and "Hide and expire".
         */
        history_title: 'Notification history',
        history_entry: 'View history',
        history_entry_desc: 'Expired, hidden and older notifications',
        history_hint:
            'Expired, hidden and older notifications live here. It is read-only first: no accepting invites from this page.',
        history_count: '{count} loaded',
        history_refresh: 'Refresh history',
        history_load_more: 'Load older records',
        history_empty: 'No history yet',
        sync_status: {
            last_sync: 'Last sync {time}',
            never: 'Not synced yet',
            background_paused: 'Background sync paused'
        },
        activation: {
            group: 'Group {groupId}',
            location: 'Location {location}'
        }
    }
};
