/**
 * 好友的世界页文案（第 3 波）。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 */
export const friendworldsZhCN = {
    friendworlds: {
        title: '好友的世界',
        // 好友选择器（与共同好友页共用同一个面板，标题 / 搜索框文案由调用方传）
        select_friend: '选择好友',
        change_friend: '更换好友',
        picker_title: '选择好友',
        picker_search: '搜索好友',
        picker_empty: '这个账号还没有好友',
        picker_no_match: '没有匹配的好友',
        // 工具条
        sort_time: '按时长',
        sort_count: '按次数',
        refresh: '刷新',
        summary: '{name} 去过 {total} 个世界，合计 {time}',
        // 状态
        select_hint: '选择一个好友，查看 ta 去过的世界。',
        loading: '正在读取世界记录…',
        error: '读取世界记录失败',
        empty: '本机还没有观察到这个人去过的世界',
        host_unavailable: '未连接宿主',
        host_unavailable_hint: '世界记录来自后端；在安卓宿主内运行后即可显示。',
        // 行
        visits: '{count} 次',
        last_seen: '最近 {time}',
        current_badge: '当前所在',
        show_more: '加载更多',
        all_loaded: '已全部显示'
    }
};

export const friendworldsEn = {
    friendworlds: {
        title: 'Friend worlds',
        // Friend picker (shared with the mutual friends page; title / search text are passed in)
        select_friend: 'Select a friend',
        change_friend: 'Change friend',
        picker_title: 'Select a friend',
        picker_search: 'Search friends',
        picker_empty: 'This account has no friends yet',
        picker_no_match: 'No matching friends',
        // Toolbar
        sort_time: 'By time',
        sort_count: 'By visits',
        refresh: 'Refresh',
        summary: '{name} visited {total} worlds, {time} in total',
        // States
        select_hint: 'Pick a friend to see the worlds they visited.',
        loading: 'Loading world records…',
        error: 'Failed to load world records',
        empty: 'No worlds visited by this user have been observed on this device yet',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'World records come from the backend. Run the app inside the Android host to see them.',
        // Rows
        visits: '{count} visits',
        last_seen: 'Last {time}',
        current_badge: 'Current',
        show_more: 'Load more',
        all_loaded: 'All shown'
    }
};
