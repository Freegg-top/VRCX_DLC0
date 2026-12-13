/**
 * 好友分组页文案（第 3 波）。
 *
 * 页面口径与桌面「群组中的好友」一致：读某账号已保存的好友群组快照 →
 * 快照里没有的好友在后台逐个补拉（1 人/秒）并写回快照 → 可见群组的总成员数
 * 后台补拉（1 群/秒）。这里的键对应桌面 `view.friend_groups.*`，按触屏重写。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型）。
 */
export const friendgroupsZhCN = {
    friendgroups: {
        title: '好友分组',
        description: '统计你的好友加入的群组，按人数排序查看哪些群组比较热门。',
        account_label: '账号：{name}',
        loading: '正在加载…',
        empty: '暂无数据，后台逐个拉取好友群组后自动显示（1 人/秒）。',
        error: '读取好友分组失败',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '好友分组来自本地快照与 VRChat 群组接口；在安卓宿主内运行后即可显示。',
        not_signed_in: '登录后即可查看好友分组',
        snapshot_error: '读取已保存的群组快照失败，仅显示本次会话的数据。',
        search_placeholder: '搜索群组…',
        sort_label: '排序',
        sort_friends: '按好友数',
        sort_members: '按成员数',
        count: '共 {count} 个群组',
        friends_count: '好友 {count}',
        members_total: '成员 {count}',
        members_unknown: '成员数未知',
        no_members: '该群组暂无已知好友',
        toggle_members: '展开成员',
        collapse_members: '收起成员',
        member_page: '第 {page} / {total} 页',
        prev_page: '上一页',
        next_page: '下一页',
        refresh: '刷新',
        refresh_confirm_title: '刷新好友分组',
        refresh_confirm:
            '将在后台重新拉取 {count} 位好友的群组（1 人/秒），预计约 {minutes} 分钟。确定继续吗？',
        refresh_confirm_ok: '开始刷新',
        refresh_confirm_cancel: '取消',
        fetch_progress: '正在拉取好友群组… {done}/{total}',
        rate_limited: '群组接口限流，已暂停后台拉取，稍后自动继续',
        open_group: '查看群组',
        open_user: '查看资料',
        retry: '重试'
    }
};

export const friendgroupsEn = {
    friendgroups: {
        title: 'Friend groups',
        description:
            'See which groups your friends have joined, ranked by head count to spot the popular ones.',
        account_label: 'Account: {name}',
        loading: 'Loading…',
        empty: 'No data yet. Groups are fetched for each friend in the background (1/s) and will appear here automatically.',
        error: 'Failed to read friend groups',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Friend groups come from local snapshots and the VRChat group API. Run the app inside the Android host to see them.',
        not_signed_in: 'Sign in to see friend groups',
        snapshot_error:
            'Saved group snapshots could not be read; showing this session’s data only.',
        search_placeholder: 'Search groups…',
        sort_label: 'Sort',
        sort_friends: 'By friends',
        sort_members: 'By members',
        count: '{count} groups',
        friends_count: '{count} friends',
        members_total: '{count} members',
        members_unknown: 'Member count unknown',
        no_members: 'No known friends in this group',
        toggle_members: 'Show members',
        collapse_members: 'Hide members',
        member_page: 'Page {page} / {total}',
        prev_page: 'Previous page',
        next_page: 'Next page',
        refresh: 'Refresh',
        refresh_confirm_title: 'Refresh friend groups',
        refresh_confirm:
            'This re-fetches the groups of {count} friends in the background (1/s), about {minutes} min. Continue?',
        refresh_confirm_ok: 'Start refresh',
        refresh_confirm_cancel: 'Cancel',
        fetch_progress: 'Fetching friend groups… {done}/{total}',
        rate_limited:
            'The group API is rate limited; background fetching is paused and resumes later',
        open_group: 'View group',
        open_user: 'View profile',
        retry: 'Retry'
    }
};
